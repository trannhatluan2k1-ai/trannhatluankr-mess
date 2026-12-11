import { createClient } from '@libsql/client/web';
import { createRequire } from 'node:module';

export type DbRow = Record<string, any>;

export interface QueryResult {
  rows: DbRow[];
}

export type DbStatement = { sql: string; args?: any[] };

const rawUrl = process.env.DB_URL || 'file:./data/dev.db';
const authToken = process.env.DB_AUTH_TOKEN || undefined;

// Dùng require thật của Node ở runtime để Metro không can thiệp vào native module
const nodeRequire =
  typeof import.meta !== 'undefined' && import.meta.url
    ? createRequire(import.meta.url)
    : undefined;

let sqliteDb: any = null;
let tursoClient: ReturnType<typeof createClient> | null = null;
let layoutPermissionsMigrated = false;

function getLocalSqlite() {
  if (sqliteDb) return sqliteDb;
  if (!nodeRequire) {
    throw new Error('Không thể khởi tạo SQLite local trong môi trường này');
  }

  const fs = nodeRequire('node:fs');
  const path = nodeRequire('node:path');
  const { DatabaseSync } = nodeRequire('node:sqlite');

  const filePath = rawUrl.replace(/^file:/, '');
  const resolvedPath = path.resolve(process.cwd(), filePath);
  const dir = path.dirname(resolvedPath);

  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  sqliteDb = new DatabaseSync(resolvedPath);
  return sqliteDb;
}

function getTurso() {
  if (tursoClient) return tursoClient;
  tursoClient = createClient({
    url: rawUrl,
    authToken,
  });
  return tursoClient;
}

export const db = {
  async execute(
    query: string | { sql: string; args?: any[] }
  ): Promise<QueryResult> {
    const sql = typeof query === 'string' ? query : query.sql;
    const args = typeof query === 'string' ? [] : query.args || [];

    if (rawUrl.startsWith('file:')) {
      const local = getLocalSqlite();
      const trimmed = sql.trim().toUpperCase();
      const stmt = local.prepare(sql);

      if (
        trimmed.startsWith('SELECT') ||
        trimmed.startsWith('PRAGMA') ||
        /\bRETURNING\b/i.test(sql)
      ) {
        const rows = stmt.all(...args) as DbRow[];
        return { rows };
      }

      stmt.run(...args);
      return { rows: [] };
    }

    const client = getTurso();
    const res = await client.execute({ sql, args });
    return { rows: res.rows as unknown as DbRow[] };
  },
  async executeBatch(statements: DbStatement[]): Promise<void> {
    if (statements.length === 0) return;

    if (rawUrl.startsWith('file:')) {
      const local = getLocalSqlite();
      local.exec('BEGIN TRANSACTION');
      try {
        for (const statement of statements) {
          local.prepare(statement.sql).run(...(statement.args || []));
        }
        local.exec('COMMIT');
      } catch (error) {
        local.exec('ROLLBACK');
        throw error;
      }
      return;
    }

    await getTurso().batch(
      statements.map(({ sql, args }) => ({ sql, args: args || [] })),
      'write'
    );
  },
};

const LAYOUT_BUNDLE_CACHE_VERSION = 4;

export function getLayoutBundleCacheRebuildStatements(): DbStatement[] {
  return [
    { sql: 'DELETE FROM layout_tong_btp_bundle_summary' },
    { sql: 'DELETE FROM layout_tong_btp_bundle_components' },
    {
      sql: `
        WITH sublist_components AS (
          SELECT
            LOWER(TRIM(masp)) AS masp_key,
            LOWER(TRIM(maday)) AS maday_key,
            MIN(TRIM(masp)) AS masp,
            MIN(TRIM(maday)) AS maday,
            COALESCE(MIN(NULLIF(TRIM(tensanpham), '')), '') AS tensanpham
          FROM sublist
          WHERE TRIM(masp) <> '' AND TRIM(maday) <> ''
          GROUP BY LOWER(TRIM(masp)), LOWER(TRIM(maday))
        ),
        inventory AS (
          SELECT
            LOWER(TRIM(maday)) AS maday_key,
            SUM(CASE WHEN location = 'Sản phẩm lỗi' THEN 0 ELSE quantity END) AS quantity,
            SUM(CASE WHEN location = 'Layout BTP' THEN quantity ELSE 0 END) AS layout_quantity,
            SUM(CASE WHEN location = 'Tồn kho không có kế hoạch' THEN quantity ELSE 0 END) AS unplanned_quantity,
            SUM(CASE WHEN location = 'Sản phẩm lỗi' THEN quantity ELSE 0 END) AS defective_quantity
          FROM layout_tong_btp_inventory
          GROUP BY LOWER(TRIM(maday))
        ),
        btp_hq AS (
          SELECT LOWER(TRIM(maday)) AS maday_key, SUM(quantity) AS quantity
          FROM layout_tong_btp_hq
          GROUP BY LOWER(TRIM(maday))
        ),
        pending AS (
          SELECT
            LOWER(TRIM(substr(qr_code, 1, instr(qr_code, '/') - 1))) AS maday_key,
            SUM(quantity) AS quantity
          FROM phieu_lenh_chua_san_xuat
          WHERE instr(qr_code, '/') > 0
          GROUP BY LOWER(TRIM(substr(qr_code, 1, instr(qr_code, '/') - 1)))
        )
        INSERT INTO layout_tong_btp_bundle_components
          (
            scope, masp_key, maday_key, masp, maday, tensanpham, quantity,
            layout_quantity, hq_quantity, unplanned_quantity, defective_quantity,
            pending_quantity
          )
        SELECT
          'inventory', c.masp_key, c.maday_key, c.masp, c.maday, c.tensanpham,
          COALESCE(i.quantity, 0) + COALESCE(h.quantity, 0),
          COALESCE(i.layout_quantity, 0),
          COALESCE(h.quantity, 0),
          COALESCE(i.unplanned_quantity, 0),
          COALESCE(i.defective_quantity, 0),
          0
        FROM sublist_components c
        LEFT JOIN inventory i ON i.maday_key = c.maday_key
        LEFT JOIN btp_hq h ON h.maday_key = c.maday_key
        UNION ALL
        SELECT
          'total', c.masp_key, c.maday_key, c.masp, c.maday, c.tensanpham,
          COALESCE(i.quantity, 0) + COALESCE(p.quantity, 0),
          COALESCE(i.layout_quantity, 0),
          0,
          COALESCE(i.unplanned_quantity, 0),
          COALESCE(i.defective_quantity, 0),
          COALESCE(p.quantity, 0)
        FROM sublist_components c
        LEFT JOIN inventory i ON i.maday_key = c.maday_key
        LEFT JOIN pending p ON p.maday_key = c.maday_key
      `,
    },
    {
      sql: `
        INSERT INTO layout_tong_btp_bundle_summary
          (scope, masp_key, masp, tensanpham, bundle_count, has_stock)
        SELECT
          scope,
          masp_key,
          MIN(masp),
          MIN(tensanpham),
          MIN(quantity),
          MAX(CASE WHEN quantity > 0 OR defective_quantity > 0 THEN 1 ELSE 0 END)
        FROM layout_tong_btp_bundle_components
        GROUP BY scope, masp_key
      `,
    },
    {
      sql: `
        INSERT INTO layout_tong_btp_cache_meta (cache_name, version, valid)
        VALUES ('bundle-stats', ?, 1)
        ON CONFLICT(cache_name) DO UPDATE SET
          version = excluded.version,
          valid = 1
      `,
      args: [LAYOUT_BUNDLE_CACHE_VERSION],
    },
  ];
}

export function getLayoutBundleCacheRefreshStatements(maday: string): DbStatement[] {
  const madayKey = String(maday || '').trim().toLowerCase();
  if (!madayKey) return [];

  return [
    {
      sql: `
        UPDATE layout_tong_btp_bundle_components
        SET
          layout_quantity = (
            SELECT COALESCE(SUM(quantity), 0)
            FROM layout_tong_btp_inventory
            WHERE LOWER(TRIM(maday)) = ? AND location = 'Layout BTP'
          ),
          unplanned_quantity = (
            SELECT COALESCE(SUM(quantity), 0)
            FROM layout_tong_btp_inventory
            WHERE LOWER(TRIM(maday)) = ? AND location = 'Tồn kho không có kế hoạch'
          ),
          defective_quantity = (
            SELECT COALESCE(SUM(quantity), 0)
            FROM layout_tong_btp_inventory
            WHERE LOWER(TRIM(maday)) = ? AND location = 'Sản phẩm lỗi'
          ),
          hq_quantity = (
            SELECT COALESCE(SUM(quantity), 0)
            FROM layout_tong_btp_hq
            WHERE LOWER(TRIM(maday)) = ?
          ),
          quantity = (
            SELECT COALESCE(SUM(quantity), 0)
            FROM layout_tong_btp_inventory
            WHERE LOWER(TRIM(maday)) = ? AND location <> 'Sản phẩm lỗi'
          ) + (
            SELECT COALESCE(SUM(quantity), 0)
            FROM layout_tong_btp_hq
            WHERE LOWER(TRIM(maday)) = ?
          ),
          pending_quantity = 0
        WHERE scope = 'inventory' AND maday_key = ?
      `,
      args: [madayKey, madayKey, madayKey, madayKey, madayKey, madayKey, madayKey],
    },
    {
      sql: `
        UPDATE layout_tong_btp_bundle_components
        SET
          layout_quantity = (
            SELECT COALESCE(SUM(quantity), 0)
            FROM layout_tong_btp_inventory
            WHERE LOWER(TRIM(maday)) = ? AND location = 'Layout BTP'
          ),
          unplanned_quantity = (
            SELECT COALESCE(SUM(quantity), 0)
            FROM layout_tong_btp_inventory
            WHERE LOWER(TRIM(maday)) = ? AND location = 'Tồn kho không có kế hoạch'
          ),
          defective_quantity = (
            SELECT COALESCE(SUM(quantity), 0)
            FROM layout_tong_btp_inventory
            WHERE LOWER(TRIM(maday)) = ? AND location = 'Sản phẩm lỗi'
          ),
          hq_quantity = 0,
          pending_quantity = (
            SELECT COALESCE(SUM(quantity), 0)
            FROM phieu_lenh_chua_san_xuat
            WHERE instr(qr_code, '/') > 0
              AND LOWER(TRIM(substr(qr_code, 1, instr(qr_code, '/') - 1))) = ?
          ),
          quantity = (
            SELECT COALESCE(SUM(quantity), 0)
            FROM layout_tong_btp_inventory
            WHERE LOWER(TRIM(maday)) = ? AND location <> 'Sản phẩm lỗi'
          ) + (
            SELECT COALESCE(SUM(quantity), 0)
            FROM phieu_lenh_chua_san_xuat
            WHERE instr(qr_code, '/') > 0
              AND LOWER(TRIM(substr(qr_code, 1, instr(qr_code, '/') - 1))) = ?
          )
        WHERE scope = 'total' AND maday_key = ?
      `,
      args: [madayKey, madayKey, madayKey, madayKey, madayKey, madayKey, madayKey],
    },
    ...(['inventory', 'total'] as const).map((scope) => ({
      sql: `
        UPDATE layout_tong_btp_bundle_summary
        SET
          bundle_count = (
            SELECT MIN(quantity)
            FROM layout_tong_btp_bundle_components
            WHERE scope = ? AND masp_key = layout_tong_btp_bundle_summary.masp_key
          ),
          has_stock = CASE WHEN EXISTS (
            SELECT 1
            FROM layout_tong_btp_bundle_components
            WHERE scope = ? AND masp_key = layout_tong_btp_bundle_summary.masp_key
              AND (quantity > 0 OR defective_quantity > 0)
          ) THEN 1 ELSE 0 END
        WHERE scope = ?
          AND masp_key IN (
            SELECT masp_key
            FROM layout_tong_btp_bundle_components
            WHERE scope = ? AND maday_key = ?
          )
      `,
      args: [scope, scope, scope, scope, madayKey],
    })),
    {
      sql: `
        UPDATE layout_tong_btp_cache_meta
        SET valid = 1
        WHERE cache_name = 'bundle-stats'
      `,
    },
  ];
}

export async function ensureLayoutBundleCache() {
  const result = await db.execute({
    sql: 'SELECT version, valid FROM layout_tong_btp_cache_meta WHERE cache_name = ?',
    args: ['bundle-stats'],
  });
  const cache = result.rows[0];
  if (
    Number(cache?.version) !== LAYOUT_BUNDLE_CACHE_VERSION ||
    Number(cache?.valid) !== 1
  ) {
    await db.executeBatch(getLayoutBundleCacheRebuildStatements());
  }
}

let initialized = false;

export async function initDatabase() {
  if (initialized) return;

  await db.execute(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT UNIQUE NOT NULL,
      password TEXT NOT NULL,
      department TEXT NOT NULL DEFAULT 'san-xuat',
      role TEXT NOT NULL DEFAULT 'user',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `);

  const userColumns = await db.execute('PRAGMA table_info(users)');
  if (!userColumns.rows.some((column) => String(column.name) === 'role')) {
    await db.execute("ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'user'");
  }
  if (!userColumns.rows.some((column) => String(column.name) === 'display_name')) {
    await db.execute("ALTER TABLE users ADD COLUMN display_name TEXT NOT NULL DEFAULT ''");
  }
  if (!userColumns.rows.some((column) => String(column.name) === 'is_locked')) {
    await db.execute('ALTER TABLE users ADD COLUMN is_locked INTEGER NOT NULL DEFAULT 0');
  }
  if (!userColumns.rows.some((column) => String(column.name) === 'auth_version')) {
    await db.execute('ALTER TABLE users ADD COLUMN auth_version INTEGER NOT NULL DEFAULT 0');
  }
  await db.execute(`
    UPDATE users SET display_name = username
    WHERE TRIM(display_name) = ''
  `);
  await db.execute(`
    UPDATE users SET department = 'san-xuat-cat-ep'
    WHERE department = 'san-xuat'
  `);
  await db.execute(`
    CREATE TABLE IF NOT EXISTS user_departments (
      user_id INTEGER NOT NULL,
      department TEXT NOT NULL,
      PRIMARY KEY (user_id, department)
    )
  `);
  await db.execute(`
    CREATE INDEX IF NOT EXISTS idx_user_departments_department
    ON user_departments (department, user_id)
  `);
  await db.execute(`
    INSERT OR IGNORE INTO user_departments (user_id, department)
    SELECT id, department FROM users
    WHERE department IN ('san-xuat-cat-ep', 'chat-luong-moi-ep')
  `);
  await db.execute(`
    UPDATE users SET role = 'admin'
    WHERE LOWER(username) = 'trannhatluan' AND role <> 'admin'
  `);

  await db.execute(`
    CREATE TABLE IF NOT EXISTS user_permissions (
      username TEXT NOT NULL,
      resource TEXT NOT NULL,
      action TEXT NOT NULL,
      PRIMARY KEY (username, resource, action)
    )
  `);
  await db.executeBatch([
    { sql: "DELETE FROM user_permissions WHERE resource = 'layout-grommet'" },
    { sql: 'DROP TABLE IF EXISTS layout_grommet_stock' },
    { sql: 'DROP TABLE IF EXISTS layout_grommet_scan_in' },
    { sql: 'DROP TABLE IF EXISTS layout_grommet_scan_out' },
  ]);
  if (!layoutPermissionsMigrated) {
    await db.executeBatch([
      {
        sql: `
          INSERT OR IGNORE INTO user_permissions (username, resource, action)
          SELECT username, resource, 'scan_layout'
          FROM user_permissions
          WHERE resource = 'layout-tong-btp' AND action = 'add'
        `,
      },
      {
        sql: `
          INSERT OR IGNORE INTO user_permissions (username, resource, action)
          SELECT username, resource, 'edit_orders'
          FROM user_permissions
          WHERE resource = 'layout-tong-btp' AND action = 'edit'
        `,
      },
      {
        sql: `
          INSERT OR IGNORE INTO user_permissions (username, resource, action)
          SELECT username, resource, 'delete_layout_history'
          FROM user_permissions
          WHERE resource = 'layout-tong-btp' AND action = 'delete'
        `,
      },
      {
        sql: `
          DELETE FROM user_permissions
          WHERE resource = 'layout-tong-btp' AND action IN ('add', 'edit', 'delete')
        `,
      },
    ]);
    layoutPermissionsMigrated = true;
  }

  await db.execute(`
    CREATE TABLE IF NOT EXISTS production_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL,
      product_name TEXT NOT NULL,
      quantity INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'Đang làm',
      created_by TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await db.execute(`
    CREATE TABLE IF NOT EXISTS sublist (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      masp TEXT NOT NULL DEFAULT '',
      maday TEXT NOT NULL DEFAULT '',
      tensanpham TEXT NOT NULL DEFAULT '',
      daydien TEXT NOT NULL DEFAULT '',
      mauday TEXT NOT NULL DEFAULT '',
      tuota TEXT NOT NULL DEFAULT '',
      tuotb TEXT NOT NULL DEFAULT '',
      chieudai TEXT NOT NULL DEFAULT '',
      gctera TEXT NOT NULL DEFAULT '',
      gcseala TEXT NOT NULL DEFAULT '',
      gcterb TEXT NOT NULL DEFAULT '',
      gcsealb TEXT NOT NULL DEFAULT '',
      tera TEXT NOT NULL DEFAULT '',
      seala TEXT NOT NULL DEFAULT '',
      terb TEXT NOT NULL DEFAULT '',
      sealb TEXT NOT NULL DEFAULT '',
      tg TEXT NOT NULL DEFAULT '',
      gc TEXT NOT NULL DEFAULT '',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await db.execute(`
    CREATE TABLE IF NOT EXISTS tieu_chuan_ep (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      terminal TEXT NOT NULL DEFAULT '',
      tietdien TEXT NOT NULL DEFAULT '',
      daydien TEXT NOT NULL DEFAULT '',
      ma TEXT NOT NULL DEFAULT '',
      ch_min TEXT NOT NULL DEFAULT '',
      ch TEXT NOT NULL DEFAULT '',
      ch_max TEXT NOT NULL DEFAULT '',
      cw_min TEXT NOT NULL DEFAULT '',
      cw TEXT NOT NULL DEFAULT '',
      cw_max TEXT NOT NULL DEFAULT '',
      ih_min TEXT NOT NULL DEFAULT '',
      ih TEXT NOT NULL DEFAULT '',
      ih_max TEXT NOT NULL DEFAULT '',
      iw_min TEXT NOT NULL DEFAULT '',
      iw TEXT NOT NULL DEFAULT '',
      iw_max TEXT NOT NULL DEFAULT '',
      n TEXT NOT NULL DEFAULT '',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await db.execute(`
    CREATE TABLE IF NOT EXISTS vat_tu (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ma_key TEXT NOT NULL DEFAULT '',
      name TEXT NOT NULL DEFAULT '',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await db.execute(`
    CREATE TABLE IF NOT EXISTS applicator (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      no TEXT NOT NULL DEFAULT '',
      name TEXT NOT NULL DEFAULT '',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await db.execute(`
    CREATE TABLE IF NOT EXISTS lich_su_in_phieu (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      qr_code TEXT NOT NULL UNIQUE,
      quantity INTEGER NOT NULL DEFAULT 0,
      scanned_at TEXT NOT NULL
    )
  `);

  await db.execute(`
    CREATE TABLE IF NOT EXISTS phieu_lenh_chua_san_xuat (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      qr_code TEXT NOT NULL UNIQUE,
      quantity INTEGER NOT NULL DEFAULT 0,
      tensanpham TEXT NOT NULL DEFAULT '',
      daydien TEXT NOT NULL DEFAULT '',
      chieudai TEXT NOT NULL DEFAULT '',
      gctera TEXT NOT NULL DEFAULT '',
      gcseala TEXT NOT NULL DEFAULT '',
      gcterb TEXT NOT NULL DEFAULT '',
      gcsealb TEXT NOT NULL DEFAULT '',
      tera TEXT NOT NULL DEFAULT '',
      seala TEXT NOT NULL DEFAULT '',
      terb TEXT NOT NULL DEFAULT '',
      sealb TEXT NOT NULL DEFAULT '',
      tg TEXT NOT NULL DEFAULT '',
      gc TEXT NOT NULL DEFAULT '',
      scanned_at TEXT NOT NULL
    )
  `);

  await db.execute(`
    CREATE TABLE IF NOT EXISTS layout_tong_btp_inventory (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      qr_code TEXT NOT NULL UNIQUE,
      maday TEXT NOT NULL DEFAULT '',
      quantity INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'Hoàn thành',
      location TEXT NOT NULL DEFAULT 'Layout BTP',
      scanned_at TEXT NOT NULL
    )
  `);
  const inventoryColumns = await db.execute('PRAGMA table_info(layout_tong_btp_inventory)');
  if (!inventoryColumns.rows.some((column) => String(column.name) === 'location')) {
    await db.execute(
      "ALTER TABLE layout_tong_btp_inventory ADD COLUMN location TEXT NOT NULL DEFAULT 'Layout BTP'"
    );
  }

  await db.execute(`
    CREATE TABLE IF NOT EXISTS layout_tong_btp_hq (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      qr_code TEXT NOT NULL UNIQUE,
      maday TEXT NOT NULL DEFAULT '',
      quantity INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'Hoàn thành',
      scanned_at TEXT NOT NULL
    )
  `);


  await db.execute(`
    CREATE TABLE IF NOT EXISTS layout_tong_btp_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      qr_code TEXT NOT NULL UNIQUE,
      maday TEXT NOT NULL DEFAULT '',
      quantity INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'Hoàn thành',
      scanned_at TEXT NOT NULL
    )
  `);
  const layoutHistoryColumns = await db.execute('PRAGMA table_info(layout_tong_btp_history)');
  if (!layoutHistoryColumns.rows.some((column) => String(column.name) === 'status')) {
    await db.execute(
      "ALTER TABLE layout_tong_btp_history ADD COLUMN status TEXT NOT NULL DEFAULT 'Hoàn thành'"
    );
  }

  await db.execute(`
    CREATE TABLE IF NOT EXISTS layout_tong_btp_orders (
      masp TEXT PRIMARY KEY COLLATE NOCASE,
      quantity INTEGER NOT NULL CHECK (quantity > 0),
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);
  await db.execute(`
    CREATE TABLE IF NOT EXISTS layout_xoan_day_stock (
      qr_code TEXT PRIMARY KEY,
      maday TEXT NOT NULL DEFAULT '',
      masp TEXT NOT NULL DEFAULT '',
      quantity INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'Chờ xoắn dây',
      location TEXT NOT NULL DEFAULT 'Layout Xoắn dây',
      scanned_at TEXT NOT NULL
    )
  `);
  await db.execute(`
    CREATE TABLE IF NOT EXISTS layout_xoan_day_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      qr_code TEXT NOT NULL,
      maday TEXT NOT NULL DEFAULT '',
      masp TEXT NOT NULL DEFAULT '',
      quantity INTEGER NOT NULL DEFAULT 0,
      action TEXT NOT NULL CHECK (action IN ('in', 'out')),
      status TEXT NOT NULL,
      location TEXT NOT NULL,
      scanned_at TEXT NOT NULL,
      UNIQUE(qr_code, action)
    )
  `);
  await db.execute(`
    CREATE TABLE IF NOT EXISTS layout_xoan_day_groups (
      id TEXT PRIMARY KEY,
      masp TEXT NOT NULL DEFAULT '',
      name TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'Đang tạo',
      updated_at TEXT NOT NULL
    )
  `);
  await db.execute(`
    CREATE TABLE IF NOT EXISTS layout_xoan_day_group_items (
      group_id TEXT NOT NULL,
      maday TEXT NOT NULL,
      masp TEXT NOT NULL DEFAULT '',
      required_quantity INTEGER NOT NULL DEFAULT 0,
      qr_code TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'Chưa quét',
      PRIMARY KEY (group_id, maday),
      FOREIGN KEY (group_id) REFERENCES layout_xoan_day_groups(id) ON DELETE CASCADE
    )
  `);
  await db.execute(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_layout_xoan_group_items_unique_maday
    ON layout_xoan_day_group_items (LOWER(TRIM(maday)))
  `);
  await db.execute(`
    CREATE TABLE IF NOT EXISTS layout_tong_btp_totals (
      source TEXT NOT NULL,
      location TEXT NOT NULL,
      row_count INTEGER NOT NULL DEFAULT 0,
      total_quantity INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (source, location)
    )
  `);
  await db.execute(`
    CREATE TABLE IF NOT EXISTS layout_tong_btp_totals_meta (
      cache_name TEXT PRIMARY KEY,
      version INTEGER NOT NULL
    )
  `);

  await db.execute(`
    CREATE TABLE IF NOT EXISTS layout_tong_btp_bundle_components (
      scope TEXT NOT NULL,
      masp_key TEXT NOT NULL,
      maday_key TEXT NOT NULL,
      masp TEXT NOT NULL,
      maday TEXT NOT NULL,
      tensanpham TEXT NOT NULL DEFAULT '',
      quantity INTEGER NOT NULL DEFAULT 0,
      layout_quantity INTEGER NOT NULL DEFAULT 0,
      hq_quantity INTEGER NOT NULL DEFAULT 0,
      unplanned_quantity INTEGER NOT NULL DEFAULT 0,
      defective_quantity INTEGER NOT NULL DEFAULT 0,
      pending_quantity INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (scope, masp_key, maday_key)
    )
  `);
  const bundleComponentColumns = await db.execute(
    'PRAGMA table_info(layout_tong_btp_bundle_components)'
  );
  for (const column of [
    'layout_quantity',
    'hq_quantity',
    'unplanned_quantity',
    'defective_quantity',
    'pending_quantity',
  ]) {
    if (!bundleComponentColumns.rows.some((item) => String(item.name) === column)) {
      await db.execute(
        `ALTER TABLE layout_tong_btp_bundle_components ADD COLUMN ${column} INTEGER NOT NULL DEFAULT 0`
      );
    }
  }
  await db.execute(`
    CREATE TABLE IF NOT EXISTS layout_tong_btp_bundle_summary (
      scope TEXT NOT NULL,
      masp_key TEXT NOT NULL,
      masp TEXT NOT NULL,
      tensanpham TEXT NOT NULL DEFAULT '',
      bundle_count INTEGER NOT NULL DEFAULT 0,
      has_stock INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (scope, masp_key)
    )
  `);
  await db.execute(`
    CREATE TABLE IF NOT EXISTS layout_tong_btp_cache_meta (
      cache_name TEXT PRIMARY KEY,
      version INTEGER NOT NULL,
      valid INTEGER NOT NULL DEFAULT 0
    )
  `);
  const cacheMetaColumns = await db.execute('PRAGMA table_info(layout_tong_btp_cache_meta)');
  if (!cacheMetaColumns.rows.some((column) => String(column.name) === 'valid')) {
    await db.execute(
      'ALTER TABLE layout_tong_btp_cache_meta ADD COLUMN valid INTEGER NOT NULL DEFAULT 0'
    );
  }
  await db.execute(`
    INSERT OR IGNORE INTO layout_tong_btp_cache_meta (cache_name, version, valid)
    VALUES ('bundle-stats', 0, 0)
  `);

  const ensureQuantityColumn = async (
    tableName: 'lich_su_in_phieu' | 'phieu_lenh_chua_san_xuat'
  ) => {
    const columns = await db.execute(`PRAGMA table_info(${tableName})`);
    if (columns.rows.some((column) => String(column.name) === 'quantity')) return;

    await db.execute(
      `ALTER TABLE ${tableName} ADD COLUMN quantity INTEGER NOT NULL DEFAULT 0`
    );
    await db.execute(`
      WITH first_segment AS (
        SELECT id, qr_code, instr(qr_code, '/') AS first_slash
        FROM ${tableName}
      ),
      second_segment AS (
        SELECT
          id,
          qr_code,
          first_slash + instr(substr(qr_code, first_slash + 1), '/') AS second_slash
        FROM first_segment
      ),
      quantities AS (
        SELECT
          id,
          CAST(
            substr(
              substr(qr_code, second_slash + 1),
              1,
              instr(substr(qr_code, second_slash + 1) || '/', '/') - 1
            ) AS INTEGER
          ) AS quantity
        FROM second_segment
      )
      UPDATE ${tableName}
      SET quantity = (
        SELECT quantity FROM quantities WHERE quantities.id = ${tableName}.id
      )
      WHERE EXISTS (
        SELECT 1 FROM quantities WHERE quantities.id = ${tableName}.id
      )
    `);
  };

  await ensureQuantityColumn('lich_su_in_phieu');
  await ensureQuantityColumn('phieu_lenh_chua_san_xuat');

  await db.execute(`
    CREATE INDEX IF NOT EXISTS idx_phieu_lenh_scanned_at
    ON phieu_lenh_chua_san_xuat (scanned_at)
  `);
  await db.execute(`
    CREATE INDEX IF NOT EXISTS idx_layout_tong_btp_inventory_maday
    ON layout_tong_btp_inventory (maday)
  `);
  await db.execute(`
    CREATE INDEX IF NOT EXISTS idx_layout_tong_btp_inventory_normalized_maday
    ON layout_tong_btp_inventory (LOWER(TRIM(maday)))
  `);
  await db.execute(`
    CREATE INDEX IF NOT EXISTS idx_layout_tong_btp_inventory_location
    ON layout_tong_btp_inventory (location, maday)
  `);
  await db.execute(`
    CREATE INDEX IF NOT EXISTS idx_layout_inventory_scan_page
    ON layout_tong_btp_inventory (scanned_at DESC, qr_code)
  `);
  await db.execute(`
    CREATE INDEX IF NOT EXISTS idx_layout_inventory_location_scan_page
    ON layout_tong_btp_inventory (location, scanned_at DESC, qr_code)
  `);
  await db.execute(`
    CREATE INDEX IF NOT EXISTS idx_layout_tong_btp_hq_maday
    ON layout_tong_btp_hq (maday)
  `);
  await db.execute(`
    CREATE INDEX IF NOT EXISTS idx_layout_hq_scan_page
    ON layout_tong_btp_hq (scanned_at DESC, qr_code)
  `);
  await db.execute(`
    CREATE INDEX IF NOT EXISTS idx_layout_hq_normalized_maday
    ON layout_tong_btp_hq (LOWER(TRIM(maday)))
  `);
  await db.execute(`
    CREATE INDEX IF NOT EXISTS idx_layout_pending_normalized_maday
    ON phieu_lenh_chua_san_xuat (
      LOWER(TRIM(substr(qr_code, 1, instr(qr_code, '/') - 1)))
    )
  `);
  await db.execute(`
    CREATE INDEX IF NOT EXISTS idx_sublist_masp_maday
    ON sublist (masp, maday)
  `);
  await db.execute(`
    CREATE INDEX IF NOT EXISTS idx_layout_xoan_stock_page
    ON layout_xoan_day_stock (scanned_at DESC, qr_code)
  `);
  await db.execute(`
    CREATE INDEX IF NOT EXISTS idx_layout_xoan_history_page
    ON layout_xoan_day_history (scanned_at DESC, id DESC)
  `);
  await db.execute(`
    CREATE INDEX IF NOT EXISTS idx_layout_xoan_history_qr_action
    ON layout_xoan_day_history (qr_code, action)
  `);
  await db.execute(`
    CREATE INDEX IF NOT EXISTS idx_layout_xoan_groups_masp
    ON layout_xoan_day_groups (masp)
  `);
  await db.execute(`
    CREATE INDEX IF NOT EXISTS idx_layout_xoan_group_items_maday
    ON layout_xoan_day_group_items (maday)
  `);
  await db.execute(`
    CREATE INDEX IF NOT EXISTS idx_sublist_normalized_masp_maday
    ON sublist (LOWER(TRIM(masp)), LOWER(TRIM(maday)))
  `);
  await db.execute(`
    CREATE INDEX IF NOT EXISTS idx_layout_orders_normalized_masp
    ON layout_tong_btp_orders (LOWER(TRIM(masp)))
  `);
  await db.execute(`
    CREATE INDEX IF NOT EXISTS idx_layout_bundle_components_maday
    ON layout_tong_btp_bundle_components (scope, maday_key)
  `);
  await db.execute(`
    CREATE INDEX IF NOT EXISTS idx_layout_bundle_summary_stock
    ON layout_tong_btp_bundle_summary (scope, has_stock, masp_key)
  `);

  const totalsMigration = await db.execute(
    "SELECT version FROM layout_tong_btp_totals_meta WHERE cache_name = 'totals-v1'"
  );
  const initializeLayoutTotals = totalsMigration.rows.length === 0;
  const layoutTotalsSeedStatements: DbStatement[] = initializeLayoutTotals
    ? [
        {
          sql: `
            INSERT OR IGNORE INTO layout_tong_btp_totals (source, location, row_count, total_quantity)
            SELECT 'inventory', location, COUNT(*), COALESCE(SUM(quantity), 0)
            FROM layout_tong_btp_inventory GROUP BY location
          `,
        },
        {
          sql: `
            INSERT OR IGNORE INTO layout_tong_btp_totals (source, location, row_count, total_quantity)
            SELECT 'hq', 'BTP HQ', COUNT(*), COALESCE(SUM(quantity), 0)
            FROM layout_tong_btp_hq HAVING COUNT(*) > 0
          `,
        },
        {
          sql: `
            INSERT OR IGNORE INTO layout_tong_btp_totals (source, location, row_count, total_quantity)
            SELECT 'history', 'ALL', COUNT(*), COALESCE(SUM(quantity), 0)
            FROM layout_tong_btp_history HAVING COUNT(*) > 0
          `,
        },
        {
          sql: `
            INSERT OR IGNORE INTO layout_tong_btp_totals (source, location, row_count, total_quantity)
            SELECT 'orders', 'ALL', COUNT(*), COALESCE(SUM(quantity), 0)
            FROM layout_tong_btp_orders HAVING COUNT(*) > 0
          `,
        },
        {
          sql: `
            INSERT OR IGNORE INTO layout_tong_btp_totals_meta (cache_name, version)
            VALUES ('totals-v1', 1)
          `,
        },
      ]
    : [];
  await db.executeBatch([
    ...(['inventory', 'hq', 'history', 'orders'] as const).flatMap((source) => {
      if (source === 'inventory') {
        return [
          {
            sql: `
              CREATE TRIGGER IF NOT EXISTS layout_totals_inventory_insert
              AFTER INSERT ON layout_tong_btp_inventory
              BEGIN
                INSERT INTO layout_tong_btp_totals (source, location, row_count, total_quantity)
                VALUES ('inventory', NEW.location, 1, NEW.quantity)
                ON CONFLICT(source, location) DO UPDATE SET
                  row_count = row_count + 1,
                  total_quantity = total_quantity + NEW.quantity;
              END
            `,
          },
          {
            sql: `
              CREATE TRIGGER IF NOT EXISTS layout_totals_inventory_delete
              AFTER DELETE ON layout_tong_btp_inventory
              BEGIN
                UPDATE layout_tong_btp_totals
                SET row_count = row_count - 1, total_quantity = total_quantity - OLD.quantity
                WHERE source = 'inventory' AND location = OLD.location;
              END
            `,
          },
          {
            sql: `
              CREATE TRIGGER IF NOT EXISTS layout_totals_inventory_update
              AFTER UPDATE OF quantity, location ON layout_tong_btp_inventory
              WHEN OLD.quantity <> NEW.quantity OR OLD.location <> NEW.location
              BEGIN
                INSERT INTO layout_tong_btp_totals (source, location, row_count, total_quantity)
                VALUES ('inventory', OLD.location, -1, -OLD.quantity)
                ON CONFLICT(source, location) DO UPDATE SET
                  row_count = row_count - 1,
                  total_quantity = total_quantity - OLD.quantity;
                INSERT INTO layout_tong_btp_totals (source, location, row_count, total_quantity)
                VALUES ('inventory', NEW.location, 1, NEW.quantity)
                ON CONFLICT(source, location) DO UPDATE SET
                  row_count = row_count + 1,
                  total_quantity = total_quantity + NEW.quantity;
              END
            `,
          },
        ];
      }
      if (source === 'hq') {
        return [
          {
            sql: `
              CREATE TRIGGER IF NOT EXISTS layout_totals_hq_insert
              AFTER INSERT ON layout_tong_btp_hq
              BEGIN
                INSERT INTO layout_tong_btp_totals (source, location, row_count, total_quantity)
                VALUES ('hq', 'BTP HQ', 1, NEW.quantity)
                ON CONFLICT(source, location) DO UPDATE SET
                  row_count = row_count + 1,
                  total_quantity = total_quantity + NEW.quantity;
              END
            `,
          },
          {
            sql: `
              CREATE TRIGGER IF NOT EXISTS layout_totals_hq_delete
              AFTER DELETE ON layout_tong_btp_hq
              BEGIN
                UPDATE layout_tong_btp_totals
                SET row_count = row_count - 1, total_quantity = total_quantity - OLD.quantity
                WHERE source = 'hq' AND location = 'BTP HQ';
              END
            `,
          },
          {
            sql: `
              CREATE TRIGGER IF NOT EXISTS layout_totals_hq_update
              AFTER UPDATE OF quantity ON layout_tong_btp_hq
              WHEN OLD.quantity <> NEW.quantity
              BEGIN
                UPDATE layout_tong_btp_totals
                SET total_quantity = total_quantity + NEW.quantity - OLD.quantity
                WHERE source = 'hq' AND location = 'BTP HQ';
              END
            `,
          },
        ];
      }
      if (source === 'history') {
        return [
          {
            sql: `
              CREATE TRIGGER IF NOT EXISTS layout_totals_history_insert
              AFTER INSERT ON layout_tong_btp_history
              BEGIN
                INSERT INTO layout_tong_btp_totals (source, location, row_count, total_quantity)
                VALUES ('history', 'ALL', 1, NEW.quantity)
                ON CONFLICT(source, location) DO UPDATE SET
                  row_count = row_count + 1,
                  total_quantity = total_quantity + NEW.quantity;
              END
            `,
          },
          {
            sql: `
              CREATE TRIGGER IF NOT EXISTS layout_totals_history_delete
              AFTER DELETE ON layout_tong_btp_history
              BEGIN
                UPDATE layout_tong_btp_totals
                SET row_count = row_count - 1, total_quantity = total_quantity - OLD.quantity
                WHERE source = 'history' AND location = 'ALL';
              END
            `,
          },
          {
            sql: `
              CREATE TRIGGER IF NOT EXISTS layout_totals_history_update
              AFTER UPDATE OF quantity ON layout_tong_btp_history
              WHEN OLD.quantity <> NEW.quantity
              BEGIN
                UPDATE layout_tong_btp_totals
                SET total_quantity = total_quantity + NEW.quantity - OLD.quantity
                WHERE source = 'history' AND location = 'ALL';
              END
            `,
          },
        ];
      }
      return [
        {
          sql: `
            CREATE TRIGGER IF NOT EXISTS layout_totals_orders_insert
            AFTER INSERT ON layout_tong_btp_orders
            BEGIN
              INSERT INTO layout_tong_btp_totals (source, location, row_count, total_quantity)
              VALUES ('orders', 'ALL', 1, NEW.quantity)
              ON CONFLICT(source, location) DO UPDATE SET
                row_count = row_count + 1,
                total_quantity = total_quantity + NEW.quantity;
            END
          `,
        },
        {
          sql: `
            CREATE TRIGGER IF NOT EXISTS layout_totals_orders_delete
            AFTER DELETE ON layout_tong_btp_orders
            BEGIN
              UPDATE layout_tong_btp_totals
              SET row_count = row_count - 1, total_quantity = total_quantity - OLD.quantity
              WHERE source = 'orders' AND location = 'ALL';
            END
          `,
        },
        {
          sql: `
            CREATE TRIGGER IF NOT EXISTS layout_totals_orders_update
            AFTER UPDATE OF quantity ON layout_tong_btp_orders
            WHEN OLD.quantity <> NEW.quantity
            BEGIN
              UPDATE layout_tong_btp_totals
              SET total_quantity = total_quantity + NEW.quantity - OLD.quantity
              WHERE source = 'orders' AND location = 'ALL';
            END
          `,
        },
      ];
    }),
    ...layoutTotalsSeedStatements,
    {
      sql: `
        CREATE TRIGGER IF NOT EXISTS layout_stock_guard_inventory_hq
        BEFORE INSERT ON layout_tong_btp_inventory
        WHEN EXISTS (
          SELECT 1 FROM layout_tong_btp_hq WHERE qr_code = NEW.qr_code
        )
        BEGIN
          SELECT RAISE(ABORT, 'UNIQUE constraint failed: stock_qr_registry.qr_code');
        END
      `,
    },
    {
      sql: `
        CREATE TRIGGER IF NOT EXISTS layout_stock_guard_hq
        BEFORE INSERT ON layout_tong_btp_hq
        WHEN EXISTS (
          SELECT 1 FROM layout_tong_btp_inventory WHERE qr_code = NEW.qr_code
        ) OR EXISTS (
          SELECT 1 FROM phieu_lenh_chua_san_xuat WHERE qr_code = NEW.qr_code
        ) OR EXISTS (
          SELECT 1 FROM lich_su_in_phieu WHERE qr_code = NEW.qr_code
        )
        BEGIN
          SELECT RAISE(ABORT, 'UNIQUE constraint failed: stock_qr_registry.qr_code');
        END
      `,
    },
    {
      sql: `
        CREATE TRIGGER IF NOT EXISTS layout_stock_guard_pending
        BEFORE INSERT ON phieu_lenh_chua_san_xuat
        WHEN EXISTS (
          SELECT 1 FROM layout_tong_btp_inventory WHERE qr_code = NEW.qr_code
        ) OR EXISTS (
          SELECT 1 FROM layout_tong_btp_hq WHERE qr_code = NEW.qr_code
        )
        BEGIN
          SELECT RAISE(ABORT, 'UNIQUE constraint failed: stock_qr_registry.qr_code');
        END
      `,
    },
    {
      sql: `
        CREATE TRIGGER IF NOT EXISTS layout_stock_guard_print_history
        BEFORE INSERT ON lich_su_in_phieu
        WHEN EXISTS (
          SELECT 1 FROM layout_tong_btp_hq WHERE qr_code = NEW.qr_code
        )
        BEGIN
          SELECT RAISE(ABORT, 'UNIQUE constraint failed: stock_qr_registry.qr_code');
        END
      `,
    },
  ]);

  const invalidationTables = [
    'sublist',
    'layout_tong_btp_inventory',
    'layout_tong_btp_hq',
    'phieu_lenh_chua_san_xuat',
    'layout_tong_btp_bundle_components',
    'layout_tong_btp_bundle_summary',
  ] as const;
  const invalidationEvents = ['INSERT', 'UPDATE', 'DELETE'] as const;
  await db.executeBatch(
    invalidationTables.flatMap((table) =>
      invalidationEvents.map((event) => ({
        sql: `
          CREATE TRIGGER IF NOT EXISTS layout_bundle_dirty_${table}_${event.toLowerCase()}
          AFTER ${event} ON ${table}
          BEGIN
            UPDATE layout_tong_btp_cache_meta
            SET valid = 0
            WHERE cache_name = 'bundle-stats';
          END
        `,
      }))
    )
  );

  initialized = true;
  await ensureLayoutBundleCache();
}