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

      if (trimmed.startsWith('SELECT') || trimmed.startsWith('PRAGMA')) {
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
      scanned_at TEXT NOT NULL
    )
  `);

  await db.execute(`
    CREATE TABLE IF NOT EXISTS layout_tong_btp_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      qr_code TEXT NOT NULL UNIQUE,
      maday TEXT NOT NULL DEFAULT '',
      quantity INTEGER NOT NULL DEFAULT 0,
      scanned_at TEXT NOT NULL
    )
  `);

  await db.execute(`
    CREATE TABLE IF NOT EXISTS layout_tong_btp_orders (
      masp TEXT PRIMARY KEY COLLATE NOCASE,
      quantity INTEGER NOT NULL CHECK (quantity > 0),
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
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
    CREATE INDEX IF NOT EXISTS idx_sublist_masp_maday
    ON sublist (masp, maday)
  `);

  initialized = true;
}