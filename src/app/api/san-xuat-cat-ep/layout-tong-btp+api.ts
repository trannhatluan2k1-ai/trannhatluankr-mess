import {
  db,
  getLayoutBundleCacheRebuildStatements,
  getLayoutBundleCacheRefreshStatements,
  ensureLayoutBundleCache,
  initDatabase,
  type DbRow,
} from '@/lib/db';
import {
  authorizeRequest,
  hasActionPermission,
  type ProductionAction,
} from '@/lib/server-auth';

const RESOURCE = 'layout-tong-btp';
const NO_STORE = { 'Cache-Control': 'no-store' };
const HISTORY_PAGE_SIZE = 50;
const DATA_PAGE_SIZE = 100;
const PENDING_COLUMNS = [
  'tensanpham',
  'daydien',
  'chieudai',
  'gctera',
  'gcseala',
  'gcterb',
  'gcsealb',
  'tera',
  'seala',
  'terb',
  'sealb',
  'tg',
  'gc',
] as const;

type ViewName =
  | 'history'
  | 'inventory'
  | 'bundles'
  | 'orders'
  | 'total'
  | 'hq'
  | 'unplanned'
  | 'defective';
type OrderRow = { masp: string; quantity: number };
type StockLocation = 'Layout BTP' | 'Tồn kho không có kế hoạch' | 'Sản phẩm lỗi';

const STOCK_LOCATIONS: Record<string, StockLocation> = {
  layout: 'Layout BTP',
  unplanned: 'Tồn kho không có kế hoạch',
  defective: 'Sản phẩm lỗi',
};

function localTimestamp(): string {
  const date = new Date();
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(
    date.getHours()
  )}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, '\\$&');
}

function parseQrCode(qrCode: string) {
  const parts = qrCode.split('/').map((part) => part.trim());
  const quantity = Number(parts[2]);
  if (
    parts.length < 3 ||
    !parts[0] ||
    !parts[1] ||
    !/^\d+$/.test(parts[2] || '') ||
    !Number.isSafeInteger(quantity) ||
    quantity <= 0
  ) {
    return null;
  }
  return { maday: parts[0], quantity };
}

function getView(value: string | null): ViewName | null {
  if (
    value === 'history' ||
    value === 'inventory' ||
    value === 'bundles' ||
    value === 'orders' ||
    value === 'total' ||
    value === 'hq' ||
    value === 'unplanned' ||
    value === 'defective'
  ) {
    return value;
  }
  return null;
}

async function getPermissions(username: string, isAdmin: boolean) {
  if (isAdmin) {
    return {
      scanLayout: true,
      deleteHistory: true,
      scanHq: true,
      scanHqComplete: true,
      deleteHq: true,
      moveUnplannedIn: true,
      moveUnplannedOut: true,
      deleteUnplanned: true,
      moveDefectiveIn: true,
      moveDefectiveOut: true,
      deleteDefective: true,
      editOrders: true,
      deleteOrders: true,
    };
  }
  const actions = await db.execute({
    sql: 'SELECT action FROM user_permissions WHERE username = ? AND resource = ?',
    args: [username, RESOURCE],
  });
  const granted = new Set(actions.rows.map((row) => String(row.action)));
  return {
    scanLayout: granted.has('scan_layout'),
    deleteHistory: granted.has('delete_layout_history'),
    scanHq: granted.has('scan_hq'),
    scanHqComplete: granted.has('scan_hq_complete'),
    deleteHq: granted.has('delete_hq'),
    moveUnplannedIn: granted.has('move_unplanned_in'),
    moveUnplannedOut: granted.has('move_unplanned_out'),
    deleteUnplanned: granted.has('delete_unplanned'),
    moveDefectiveIn: granted.has('move_defective_in'),
    moveDefectiveOut: granted.has('move_defective_out'),
    deleteDefective: granted.has('delete_defective'),
    editOrders: granted.has('edit_orders'),
    deleteOrders: granted.has('delete_orders'),
  };
}

async function getCachedTotals(source: string, location?: string) {
  const result = await db.execute({
    sql: `
      SELECT COALESCE(SUM(row_count), 0) AS row_count,
             COALESCE(SUM(total_quantity), 0) AS total_quantity
      FROM layout_tong_btp_totals
      WHERE source = ?${location === undefined ? '' : ' AND location = ?'}
    `,
    args: location === undefined ? [source] : [source, location],
  });
  return {
    rows: [
      {
        row_count: Number(result.rows[0]?.row_count) || 0,
        total_quantity: Number(result.rows[0]?.total_quantity) || 0,
      },
    ],
  };
}

async function getBundleRows(
  scope: 'inventory' | 'total',
  filters: URLSearchParams,
  includeDetails = false,
  exactMasp?: string
) {
  const productCode = (filters.get('masp') || '').trim();
  const wireCode = (filters.get('maday') || '').trim();
  const orderStatus = (filters.get('has_order') || '').trim();
  const clauses = ['s.scope = ?', 's.has_stock = 1'];
  const args: (string | number)[] = [scope];
  if (productCode) {
    clauses.push("LOWER(s.masp) LIKE LOWER(?) ESCAPE '\\'");
    args.push(`%${escapeLike(productCode)}%`);
  }
  if (wireCode) {
    clauses.push(`
      EXISTS (
        SELECT 1
        FROM layout_tong_btp_bundle_components searched
        WHERE searched.scope = s.scope
          AND searched.masp_key = s.masp_key
          AND LOWER(searched.maday) LIKE LOWER(?) ESCAPE '\\'
      )
    `);
    args.push(`%${escapeLike(wireCode)}%`);
  }
  if (orderStatus === 'yes') clauses.push('o.masp IS NOT NULL');
  if (orderStatus === 'no') clauses.push('o.masp IS NULL');
  if (exactMasp !== undefined) {
    clauses.push('s.masp_key = LOWER(TRIM(?))');
    args.push(exactMasp);
  }
  const where = clauses.join(' AND ');
  const cursorMasp = exactMasp === undefined ? (filters.get('cursor_masp') || '').trim() : '';
  const pageClauses = [...clauses];
  const pageArgs = [...args];
  if (cursorMasp) {
    pageClauses.push('s.masp_key > ?');
    pageArgs.push(cursorMasp.toLowerCase());
  }
  const paginated = exactMasp === undefined && filters.get('all') !== '1';
  const keysQuery = {
    sql: `
      SELECT s.masp_key
      FROM layout_tong_btp_bundle_summary s
      LEFT JOIN layout_tong_btp_orders o ON LOWER(TRIM(o.masp)) = s.masp_key
      WHERE ${pageClauses.join(' AND ')}
      ORDER BY s.masp_key
      ${paginated ? `LIMIT ${DATA_PAGE_SIZE + 1}` : ''}
    `,
    args: pageArgs,
  };
  const componentQuery = (keys: string[]) => ({
    sql: `
      SELECT
        s.masp_key,
        s.masp,
        s.tensanpham,
        s.bundle_count,
        c.maday_key,
        c.maday,
        c.quantity,
        c.hq_quantity,
        c.defective_quantity,
        c.pending_quantity,
        o.quantity AS order_quantity
      FROM layout_tong_btp_bundle_summary s
      JOIN layout_tong_btp_bundle_components c
        ON c.scope = s.scope AND c.masp_key = s.masp_key
      LEFT JOIN layout_tong_btp_orders o
        ON LOWER(TRIM(o.masp)) = s.masp_key
      WHERE s.scope = ? AND s.masp_key IN (${keys.map(() => '?').join(', ')})
      ORDER BY s.masp_key, LOWER(c.maday)
    `,
    args: [scope, ...keys],
  });
  const loadComponents = async (keys: string[]) => {
    const rows: DbRow[] = [];
    for (let offset = 0; offset < keys.length; offset += 500) {
      const batch = keys.slice(offset, offset + 500);
      const result = await db.execute(componentQuery(batch));
      rows.push(...result.rows);
    }
    return { rows };
  };
  let pageKeys: string[];
  let hasMore = false;
  let result: Awaited<ReturnType<typeof db.execute>>;
  try {
    const keyResult = await db.execute(keysQuery);
    const candidates = keyResult.rows.map((row) => String(row.masp_key));
    hasMore = paginated && candidates.length > DATA_PAGE_SIZE;
    pageKeys = paginated ? candidates.slice(0, DATA_PAGE_SIZE) : candidates;
    result = pageKeys.length ? await loadComponents(pageKeys) : { rows: [] };
  } catch (error) {
    console.error('Layout bundle cache read failed; rebuilding cache:', error);
    await db.executeBatch(getLayoutBundleCacheRebuildStatements());
    const keyResult = await db.execute(keysQuery);
    const candidates = keyResult.rows.map((row) => String(row.masp_key));
    hasMore = paginated && candidates.length > DATA_PAGE_SIZE;
    pageKeys = paginated ? candidates.slice(0, DATA_PAGE_SIZE) : candidates;
    result = pageKeys.length ? await loadComponents(pageKeys) : { rows: [] };
  }
  const totalsResult = await db.execute({
    sql: `
      SELECT COUNT(*) AS row_count, COALESCE(SUM(s.bundle_count), 0) AS total_quantity
      FROM layout_tong_btp_bundle_summary s
      LEFT JOIN layout_tong_btp_orders o ON LOWER(TRIM(o.masp)) = s.masp_key
      WHERE ${where}
    `,
    args,
  });

  const grouped = new Map<
    string,
    {
      masp: string;
      tensanpham: string;
      madays: {
        maday: string;
        madayKey: string;
        quantity: number;
        completedQuantity?: number;
        incompleteQuantity?: number;
        defectiveQuantity: number;
        hqQuantity: number;
        pendingQuantity: number;
      }[];
      bundleCount: number;
      orderQuantity: number | null;
    }
  >();
  for (const row of result.rows) {
    const key = String(row.masp_key);
    let product = grouped.get(key);
    if (!product) {
      product = {
        masp: String(row.masp || ''),
        tensanpham: String(row.tensanpham || ''),
        madays: [],
        bundleCount: Number(row.bundle_count) || 0,
        orderQuantity: row.order_quantity == null ? null : Number(row.order_quantity),
      };
      grouped.set(key, product);
    }
    product.madays.push({
      madayKey: String(row.maday_key || ''),
      maday: String(row.maday || ''),
      quantity: Number(row.quantity) || 0,
      hqQuantity: Number(row.hq_quantity) || 0,
      defectiveQuantity: Number(row.defective_quantity) || 0,
      pendingQuantity: Number(row.pending_quantity) || 0,
    });
  }
  const rows = [...grouped.values()];
  if (includeDetails && rows.length > 0) {
    const madayKeys = [...new Set(rows.flatMap((row) => row.madays.map((item) => item.madayKey)))];
    const statusByMaday = new Map<
      string,
      { completedQuantity: number; incompleteQuantity: number }
    >();
    const statusQueryBatchSize = 500;
    for (let offset = 0; offset < madayKeys.length; offset += statusQueryBatchSize) {
      const batch = madayKeys.slice(offset, offset + statusQueryBatchSize);
      if (batch.length === 0) continue;
      const result = await db.execute({
        sql: `
          SELECT
            LOWER(TRIM(maday)) AS maday_key,
            SUM(CASE WHEN status = 'Chờ gia công' THEN 0 ELSE quantity END) AS completed_quantity,
            SUM(CASE WHEN status = 'Chờ gia công' THEN quantity ELSE 0 END) AS incomplete_quantity
          FROM (
            SELECT maday, quantity, status
            FROM layout_tong_btp_inventory
            WHERE location <> 'Sản phẩm lỗi'
              AND LOWER(TRIM(maday)) IN (${batch.map(() => '?').join(', ')})
            UNION ALL
            SELECT maday, quantity, status
            FROM layout_tong_btp_hq
            WHERE LOWER(TRIM(maday)) IN (${batch.map(() => '?').join(', ')})
          ) stock
          GROUP BY LOWER(TRIM(maday))
        `,
        args: [...batch, ...batch],
      });
      for (const item of result.rows) {
        statusByMaday.set(String(item.maday_key), {
          completedQuantity: Number(item.completed_quantity) || 0,
          incompleteQuantity: Number(item.incomplete_quantity) || 0,
        });
      }
    }

    for (const product of rows) {
      for (const item of product.madays) {
        const status = statusByMaday.get(item.madayKey);
        item.completedQuantity = status?.completedQuantity || 0;
        item.incompleteQuantity =
          (status?.incompleteQuantity || 0) +
          (scope === 'total' ? item.pendingQuantity : 0);
      }
    }
  }
  const responseRows = rows.map((product) => ({
    ...product,
    madays: product.madays.map((item) =>
      includeDetails
        ? {
            maday: item.maday,
            quantity: item.quantity,
            completedQuantity: item.completedQuantity || 0,
            incompleteQuantity: item.incompleteQuantity || 0,
            defectiveQuantity: item.defectiveQuantity,
          }
        : { maday: item.maday, quantity: item.quantity }
    ),
  }));
  return {
    rows: responseRows,
    totalQuantity: Number(totalsResult.rows[0]?.total_quantity) || 0,
    rowCount: Number(totalsResult.rows[0]?.row_count) || 0,
    hasMore,
    nextCursor: hasMore && pageKeys.length > 0 ? { masp: pageKeys[pageKeys.length - 1] } : null,
  };
}

export async function GET(request: Request) {
  try {
    const authorization = await authorizeRequest(request, RESOURCE);
    if (!authorization.ok) return authorization.response;
    await initDatabase();

    const url = new URL(request.url);
    const view = getView(url.searchParams.get('view') || 'history');
    if (!view) {
      return Response.json({ error: 'Bảng Layout Tổng BTP không hợp lệ' }, { status: 400 });
    }
    if (view === 'bundles' || view === 'total') {
      await ensureLayoutBundleCache();
    }
    const permissions = await getPermissions(
      authorization.actor.username,
      authorization.actor.isAdmin
    );

    if (view === 'history') {
      const filterFields = [
        ['qr_code', 'history.qr_code'],
        ['maday', 'history.maday'],
        ['quantity', 'history.quantity'],
        ['status', 'history.status'],
        ['scanned_at', 'history.scanned_at'],
      ] as const;
      const filters = filterFields
        .map(([param, column]) => {
          const value = (url.searchParams.get(param) || '').trim();
          return value
            ? { clause: `LOWER(CAST(${column} AS TEXT)) LIKE LOWER(?) ESCAPE '\\'`, value }
            : null;
        })
        .filter((filter): filter is { clause: string; value: string } => filter !== null);
      const before = url.searchParams.get('before');
      if (
        before !== null &&
        (!/^[1-9]\d*$/.test(before) || !Number.isSafeInteger(Number(before)))
      ) {
        return Response.json({ error: 'Cursor phân trang không hợp lệ' }, { status: 400 });
      }

      const where = filters.map((filter) => filter.clause);
      const args: (string | number)[] = filters.map((filter) => `%${escapeLike(filter.value)}%`);
      const allWhere = where.length ? where.join(' AND ') : '1 = 1';
      if (before !== null) {
        where.push('history.id < ?');
        args.push(Number(before));
      }

      const loadAll = url.searchParams.get('all') === '1';
      const totalsQuery =
        filters.length === 0
          ? getCachedTotals('history')
          : db.execute({
              sql: `
                SELECT COUNT(*) AS row_count, COALESCE(SUM(quantity), 0) AS total_quantity
                FROM layout_tong_btp_history history
                WHERE ${allWhere}
              `,
              args: filters.map((filter) => `%${escapeLike(filter.value)}%`),
            });
      const [result, totals] = await Promise.all([
        db.execute({
        sql: `
          SELECT
            history.id,
            history.qr_code,
            history.maday,
            history.quantity,
            history.status,
            history.scanned_at,
            COALESCE(stock.location, '') AS location
          FROM layout_tong_btp_history history
          LEFT JOIN layout_tong_btp_inventory stock ON stock.qr_code = history.qr_code
          WHERE ${where.length ? where.join(' AND ') : '1 = 1'}
          ORDER BY history.id DESC
          ${loadAll ? '' : `LIMIT ${HISTORY_PAGE_SIZE + 1}`}
        `,
        args,
        }),
        totalsQuery,
      ]);
      const historyHasMore = !loadAll && result.rows.length > HISTORY_PAGE_SIZE;
      const responseRows = loadAll ? result.rows : result.rows.slice(0, HISTORY_PAGE_SIZE);
      return Response.json(
        {
          rows: responseRows.map((row) => {
            const location = String(row.location || '');
            const locationCanBeDeleted =
              (location !== STOCK_LOCATIONS.unplanned || permissions.deleteUnplanned) &&
              (location !== STOCK_LOCATIONS.defective || permissions.deleteDefective);
            return {
              id: Number(row.id),
              qr_code: String(row.qr_code),
              maday: String(row.maday || ''),
              quantity: Number(row.quantity),
              status: String(row.status || 'Hoàn thành'),
              scanned_at: String(row.scanned_at || ''),
              canDelete: permissions.deleteHistory && locationCanBeDeleted,
            };
          }),
          historyHasMore,
          totals: {
            rows: Number(totals.rows[0]?.row_count) || 0,
            quantity: Number(totals.rows[0]?.total_quantity) || 0,
          },
          permissions,
        },
        { headers: NO_STORE }
      );
    }

    if (view === 'inventory' || view === 'hq' || view === 'unplanned' || view === 'defective') {
      const querySource =
        view === 'hq'
          ? `(
              SELECT qr_code, maday, quantity, status, scanned_at, 'BTP HQ' AS location
              FROM layout_tong_btp_hq
            )`
          : view === 'inventory'
            ? `(
                SELECT qr_code, maday, quantity, status, scanned_at, location
                FROM layout_tong_btp_inventory
                UNION ALL
                SELECT qr_code, maday, quantity, status, scanned_at, 'BTP HQ' AS location
                FROM layout_tong_btp_hq
              )`
            : 'layout_tong_btp_inventory';
      const fields = [
        ['qr_code', 'qr_code'],
        ['maday', 'maday'],
        ['quantity', 'quantity'],
        ['status', 'status'],
        ['location', 'location'],
        ['scanned_at', 'scanned_at'],
      ] as const;
      const filters = fields
        .map(([param, column]) => {
          if (param === 'location' && view !== 'inventory') return null;
          const value = (url.searchParams.get(param) || '').trim();
          return value
            ? {
                column,
                clause: `LOWER(CAST(stock.${column} AS TEXT)) LIKE LOWER(?) ESCAPE '\\'`,
                value,
              }
            : null;
        })
        .filter(
          (
            filter
          ): filter is {
            column: (typeof fields)[number][1];
            clause: string;
            value: string;
          } => filter !== null
        );
      const clauses = filters.map((filter) => filter.clause);
      const filterArgs = filters.map((filter) => `%${escapeLike(filter.value)}%`);
      if (view === 'unplanned' || view === 'defective') {
        clauses.push('stock.location = ?');
        filterArgs.push(STOCK_LOCATIONS[view]);
      }
      const allWhere = clauses.length ? clauses.join(' AND ') : '1 = 1';
      const aggregateArgs = [...filterArgs];
      const cursorTime = url.searchParams.get('cursor_time');
      const cursorQr = url.searchParams.get('cursor_qr');
      if ((cursorTime === null) !== (cursorQr === null)) {
        return Response.json({ error: 'Cursor phân trang tồn kho không hợp lệ' }, { status: 400 });
      }
      if (cursorTime !== null && cursorQr !== null) {
        clauses.push('(stock.scanned_at < ? OR (stock.scanned_at = ? AND stock.qr_code > ?))');
        filterArgs.push(cursorTime, cursorTime, cursorQr);
      }
      const where = clauses.length ? clauses.join(' AND ') : '1 = 1';
      const loadAll = url.searchParams.get('all') === '1';
      const totalsQuery =
        filters.length === 0
          ? view === 'inventory'
            ? db.execute({
                sql: `
                  SELECT COALESCE(SUM(row_count), 0) AS row_count,
                         COALESCE(SUM(total_quantity), 0) AS total_quantity
                  FROM layout_tong_btp_totals
                  WHERE source IN ('inventory', 'hq')
                `,
              })
            : getCachedTotals(
                view === 'hq' ? 'hq' : 'inventory',
                view === 'hq' ? 'BTP HQ' : STOCK_LOCATIONS[view]
              )
          : db.execute({
              sql: `
                SELECT COUNT(*) AS row_count, COALESCE(SUM(stock.quantity), 0) AS total_quantity
                FROM ${querySource} stock
                WHERE ${allWhere}
              `,
              args: aggregateArgs,
            });
      const loadStockPage = async (table: string, alias: string, isHq = false) => {
        const branchClauses = filters.map((filter) => {
          const column =
            isHq && filter.column === 'location'
              ? "'BTP HQ'"
              : `${alias}.${filter.column}`;
          return `LOWER(CAST(${column} AS TEXT)) LIKE LOWER(?) ESCAPE '\\'`;
        });
        const branchArgs: (string | number)[] = filters.map((filter) =>
          `%${escapeLike(filter.value)}%`
        );
        if (cursorTime !== null && cursorQr !== null) {
          branchClauses.push(
            `(${alias}.scanned_at < ? OR (${alias}.scanned_at = ? AND ${alias}.qr_code > ?))`
          );
          branchArgs.push(cursorTime, cursorTime, cursorQr);
        }
        return db.execute({
          sql: `
            SELECT ${alias}.qr_code, ${alias}.maday, ${alias}.quantity, ${alias}.status,
                   ${isHq ? "'BTP HQ'" : `${alias}.location`} AS location, ${alias}.scanned_at
            FROM ${table} ${alias}
            WHERE ${branchClauses.length ? branchClauses.join(' AND ') : '1 = 1'}
            ORDER BY ${alias}.scanned_at DESC, ${alias}.qr_code
            LIMIT ${DATA_PAGE_SIZE + 1}
          `,
          args: branchArgs,
        });
      };
      const pageQuery =
        view === 'inventory' && !loadAll
          ? Promise.all([
              loadStockPage('layout_tong_btp_inventory', 'inventory'),
              loadStockPage('layout_tong_btp_hq', 'hq', true),
            ]).then(([inventory, hq]) => ({
              rows: [...inventory.rows, ...hq.rows].sort((a, b) => {
                const timeA = String(a.scanned_at);
                const timeB = String(b.scanned_at);
                if (timeA !== timeB) return timeA > timeB ? -1 : 1;
                return String(a.qr_code) < String(b.qr_code)
                  ? -1
                  : String(a.qr_code) > String(b.qr_code)
                    ? 1
                    : 0;
              }).slice(0, DATA_PAGE_SIZE + 1),
            }))
          : db.execute({
        sql: `
          SELECT stock.qr_code, stock.maday, stock.quantity, stock.status, stock.location, stock.scanned_at
          FROM ${querySource} stock
          WHERE ${where}
          ORDER BY stock.scanned_at DESC, stock.qr_code
          ${loadAll ? '' : `LIMIT ${DATA_PAGE_SIZE + 1}`}
        `,
        args: filterArgs,
        });
      const [result, totals] = await Promise.all([
        pageQuery,
        totalsQuery,
      ]);
      const hasMore = !loadAll && result.rows.length > DATA_PAGE_SIZE;
      const rows = loadAll ? result.rows : result.rows.slice(0, DATA_PAGE_SIZE);
      const lastRow = rows[rows.length - 1];
      return Response.json(
        {
          rows,
          hasMore,
          nextCursor:
            hasMore && lastRow
              ? { scannedAt: String(lastRow.scanned_at), qrCode: String(lastRow.qr_code) }
              : null,
          totals: {
            rows: Number(totals.rows[0]?.row_count) || 0,
            quantity: Number(totals.rows[0]?.total_quantity) || 0,
          },
          permissions,
        },
        { headers: NO_STORE }
      );
    }

    if (view === 'orders') {
      const fields = [
        ['masp', 'masp'],
        ['quantity', 'quantity'],
        ['updated_at', 'updated_at'],
      ] as const;
      const filters = fields
        .map(([param, column]) => {
          const value = (url.searchParams.get(param) || '').trim();
          return value
            ? { clause: `LOWER(CAST(${column} AS TEXT)) LIKE LOWER(?) ESCAPE '\\'`, value }
            : null;
        })
        .filter((filter): filter is { clause: string; value: string } => filter !== null);
      const clauses = filters.map((filter) => filter.clause);
      const args: (string | number)[] = filters.map((filter) => `%${escapeLike(filter.value)}%`);
      const allWhere = clauses.length ? clauses.join(' AND ') : '1 = 1';
      const cursorMasp = url.searchParams.get('cursor_masp');
      if (cursorMasp !== null) {
        clauses.push('masp COLLATE NOCASE > ?');
        args.push(cursorMasp);
      }
      const where = clauses.length ? clauses.join(' AND ') : '1 = 1';
      const loadAll = url.searchParams.get('all') === '1';
      const totalsQuery =
        filters.length === 0
          ? getCachedTotals('orders', 'ALL')
          : db.execute({
              sql: `
                SELECT COUNT(*) AS row_count, COALESCE(SUM(quantity), 0) AS total_quantity
                FROM layout_tong_btp_orders
                WHERE ${allWhere}
              `,
              args: filters.map((filter) => `%${escapeLike(filter.value)}%`),
            });
      const [result, totals] = await Promise.all([
        db.execute({
        sql: `
          SELECT masp, quantity, updated_at
          FROM layout_tong_btp_orders
          WHERE ${where}
          ORDER BY masp COLLATE NOCASE
          ${loadAll ? '' : `LIMIT ${DATA_PAGE_SIZE + 1}`}
        `,
        args,
        }),
        totalsQuery,
      ]);
      const hasMore = !loadAll && result.rows.length > DATA_PAGE_SIZE;
      const rows = loadAll ? result.rows : result.rows.slice(0, DATA_PAGE_SIZE);
      return Response.json(
        {
          rows,
          hasMore,
          nextCursor: hasMore && rows.length ? { masp: String(rows[rows.length - 1].masp) } : null,
          totals: {
            rows: Number(totals.rows[0]?.row_count) || 0,
            quantity: Number(totals.rows[0]?.total_quantity) || 0,
          },
          permissions,
        },
        { headers: NO_STORE }
      );
    }

    const scope = view === 'total' ? 'total' : 'inventory';
    const detailMasp = (url.searchParams.get('detail_masp') || '').trim();
    if (detailMasp) {
      const detail = await getBundleRows(scope, new URLSearchParams(), true, detailMasp);
      if (detail.rows.length === 0) {
        return Response.json({ error: 'Không tìm thấy mã sản phẩm trong thống kê bộ.' }, { status: 404 });
      }
      return Response.json({ row: detail.rows[0], permissions }, { headers: NO_STORE });
    }
    const stats = await getBundleRows(
      scope,
      url.searchParams,
      url.searchParams.get('include_details') === '1'
    );
    return Response.json(
      {
        ...stats,
        totals: { rows: stats.rowCount, quantity: stats.totalQuantity },
        permissions,
      },
      { headers: NO_STORE }
    );
  } catch (error) {
    console.error('GET layout-tong-btp error:', error);
    return Response.json(
      { error: 'Không tải được dữ liệu Layout Tổng BTP' },
      { status: 500, headers: NO_STORE }
    );
  }
}

export async function POST(request: Request) {
  try {
    const authorization = await authorizeRequest(request, RESOURCE);
    if (!authorization.ok) return authorization.response;
    await initDatabase();
    await ensureLayoutBundleCache();

    const body = await request.json();
    const qrCode = String(body?.qr_code || '').trim();
    if (!qrCode) {
      return Response.json({ error: 'Vui lòng quét hoặc nhập mã QR' }, { status: 400 });
    }

    const target = String(body?.target || 'layout');
    if (!['layout', 'hq', 'hq_complete', 'unplanned', 'defective'].includes(target)) {
      return Response.json({ error: 'Vị trí tồn kho không hợp lệ' }, { status: 400 });
    }
    const scannedAt = localTimestamp();
    const existing =
      target === 'hq'
        ? null
        : await db.execute({
            sql: 'SELECT maday, quantity, status, location FROM layout_tong_btp_inventory WHERE qr_code = ? LIMIT 1',
            args: [qrCode],
          });
    const existingStock = existing?.rows[0];
    const existingLocation = String(existingStock?.location || '');
    const requiredActions: ProductionAction[] = [];
    if (target === 'hq' || target === 'hq_complete') {
      requiredActions.push(target === 'hq' ? 'scan_hq' : 'scan_hq_complete');
    } else if (target === 'unplanned') {
      requiredActions.push('move_unplanned_in');
      if (existingLocation === STOCK_LOCATIONS.defective) {
        requiredActions.push('move_defective_out');
      }
    } else if (target === 'defective') {
      requiredActions.push('move_defective_in');
      if (existingLocation === STOCK_LOCATIONS.unplanned) {
        requiredActions.push('move_unplanned_out');
      }
    } else if (existingLocation === STOCK_LOCATIONS.unplanned) {
      requiredActions.push('move_unplanned_out');
    } else if (existingLocation === STOCK_LOCATIONS.defective) {
      requiredActions.push('move_defective_out');
    } else {
      requiredActions.push('scan_layout');
    }
    for (const action of requiredActions) {
      if (
        !(await hasActionPermission(
          authorization.actor.username,
          authorization.actor.isAdmin,
          RESOURCE,
          action
        ))
      ) {
        return Response.json(
          { error: 'Bạn chưa được cấp quyền thực hiện thao tác quét hoặc chuyển tồn kho này' },
          { status: 403 }
        );
      }
    }

    if (target === 'hq' || target === 'hq_complete') {
      const parsed = parseQrCode(qrCode);
      if (!parsed) {
        return Response.json({ error: 'Mã QR cần có định dạng mã dây/lô/số lượng hợp lệ' }, { status: 400 });
      }

      const printHistory = await db.execute({
        sql: 'SELECT 1 FROM lich_su_in_phieu WHERE qr_code = ? LIMIT 1',
        args: [qrCode],
      });
      if (printHistory.rows.length > 0) {
        return Response.json({ error: 'Mã QR đã có trong lịch sử in phiếu, không thể thêm vào BTP HQ' }, { status: 409 });
      }
      const duplicate = await db.execute({
        sql: `
          SELECT 1 FROM layout_tong_btp_hq WHERE qr_code = ?
          UNION ALL
          SELECT 1 FROM layout_tong_btp_inventory WHERE qr_code = ?
          UNION ALL
          SELECT 1 FROM phieu_lenh_chua_san_xuat WHERE qr_code = ?
          LIMIT 1
        `,
        args: [qrCode, qrCode, qrCode],
      });
      if (duplicate.rows.length > 0) {
        return Response.json({ error: 'Mã QR đã tồn tại trong tồn kho hoặc phiếu chờ' }, { status: 409 });
      }

      const sourceResult = await db.execute({
        sql: `
          SELECT gc FROM sublist
          WHERE LOWER(TRIM(maday)) = LOWER(TRIM(?))
          ORDER BY id ASC
          LIMIT 1
        `,
        args: [parsed.maday],
      });
      const status =
        target === 'hq_complete'
          ? 'Hoàn thành'
          : String(sourceResult.rows[0]?.gc || '').trim()
            ? 'Chờ gia công'
            : 'Hoàn thành';
      await db.executeBatch([
        {
          sql: `
            INSERT INTO layout_tong_btp_hq (qr_code, maday, quantity, status, scanned_at)
            VALUES (?, ?, ?, ?, ?)
          `,
          args: [qrCode, parsed.maday, parsed.quantity, status, scannedAt],
        },
        ...getLayoutBundleCacheRefreshStatements(parsed.maday),
      ]);
      return Response.json(
        {
          ok: true,
          qr_code: qrCode,
          maday: parsed.maday,
          quantity: parsed.quantity,
          status,
          location: 'BTP HQ',
          scanned_at: scannedAt,
        },
        { status: 201, headers: NO_STORE }
      );
    }

    const location = STOCK_LOCATIONS[target];
    if (!location) {
      return Response.json({ error: 'Vị trí tồn kho không hợp lệ' }, { status: 400 });
    }

    if (existingStock && String(existingStock.location) === location) {
      return Response.json({ error: `Mã QR đã ở vị trí ${location}` }, { status: 409 });
    }

    if (existingStock) {
      const maday = String(existingStock.maday || '').trim();
      const isAtXoanDay =
        String(existingStock.location || '') === 'Layout Xoắn dây';
      const sourceResult =
        target === 'layout'
          ? await db.execute({
              sql: `
                SELECT gc FROM sublist
                WHERE LOWER(TRIM(maday)) = LOWER(TRIM(?))
                ORDER BY id ASC
                LIMIT 1
              `,
              args: [maday],
            })
          : null;
      const status =
        isAtXoanDay
          ? 'Chờ xoắn dây'
          : target === 'layout'
          ? sourceResult?.rows.length
            ? String(sourceResult.rows[0].gc || '').trim()
              ? 'Chờ gia công'
              : 'Hoàn thành'
            : String(existingStock.status || 'Hoàn thành')
          : String(existingStock.status || 'Hoàn thành');
      const statements: { sql: string; args: (string | number)[] }[] = [
        {
          sql: 'UPDATE layout_tong_btp_inventory SET location = ?, status = ?, scanned_at = ? WHERE qr_code = ?',
          args: [location, status, scannedAt, qrCode],
        },
      ];
      if (target === 'layout') {
        statements.push({
          sql: 'DELETE FROM phieu_lenh_chua_san_xuat WHERE qr_code = ?',
          args: [qrCode],
        });
        statements.push({
          sql: `
            INSERT INTO layout_tong_btp_history
              (qr_code, maday, quantity, status, scanned_at)
            VALUES (?, ?, ?, ?, ?)
            ON CONFLICT(qr_code) DO UPDATE SET
              maday = excluded.maday,
              quantity = excluded.quantity,
              status = excluded.status,
              scanned_at = excluded.scanned_at
          `,
          args: [qrCode, maday, Number(existingStock.quantity), status, scannedAt],
        });
      }
      if (isAtXoanDay && (target === 'layout' || target === 'defective' || target === 'unplanned')) {
        statements.push({
          sql: 'DELETE FROM layout_xoan_day_stock WHERE qr_code = ?',
          args: [qrCode],
        });
        statements.push({
          sql: `
            DELETE FROM layout_xoan_day_history
            WHERE qr_code = ? AND action = 'in'
              AND NOT EXISTS (
                SELECT 1 FROM layout_xoan_day_history out_history
                WHERE out_history.qr_code = layout_xoan_day_history.qr_code
                  AND out_history.action = 'out'
              )
          `,
          args: [qrCode],
        });
      }
      await db.executeBatch([...statements, ...getLayoutBundleCacheRefreshStatements(maday)]);
      return Response.json(
        {
          ok: true,
          qr_code: qrCode,
          maday,
          quantity: Number(existingStock.quantity),
          location,
          status,
          moved: true,
          scanned_at: scannedAt,
        },
        { status: 200, headers: NO_STORE }
      );
    }

    if (target !== 'layout') {
      return Response.json(
        { error: 'Mã QR chưa có trong tồn kho, không thể chuyển vị trí' },
        { status: 404 }
      );
    }

    const hqDuplicate = await db.execute({
      sql: 'SELECT 1 FROM layout_tong_btp_hq WHERE qr_code = ? LIMIT 1',
      args: [qrCode],
    });
    if (hqDuplicate.rows.length > 0) {
      return Response.json({ error: 'Mã QR này đang thuộc tồn kho BTP HQ' }, { status: 409 });
    }

    const pendingResult = await db.execute({
      sql: 'SELECT qr_code, quantity, gc FROM phieu_lenh_chua_san_xuat WHERE qr_code = ? LIMIT 1',
      args: [qrCode],
    });
    const pending = pendingResult.rows[0];
    if (!pending) {
      return Response.json({ error: 'Phiếu không tồn tại trong danh sách chưa sản xuất' }, { status: 404 });
    }

    const parsed = parseQrCode(qrCode);
    const maday = parsed?.maday || '';
    const quantity = Number(pending.quantity);
    if (!parsed || !Number.isSafeInteger(quantity) || quantity <= 0) {
      return Response.json({ error: 'Dữ liệu QR trong phiếu chưa sản xuất không hợp lệ' }, { status: 409 });
    }

    const sourceResult = await db.execute({
      sql: `
        SELECT gc FROM sublist
        WHERE LOWER(TRIM(maday)) = LOWER(TRIM(?))
        ORDER BY id ASC
        LIMIT 1
      `,
      args: [maday],
    });
    const gc = sourceResult.rows.length ? sourceResult.rows[0].gc : pending.gc;
    const status = String(gc || '').trim() ? 'Chờ gia công' : 'Hoàn thành';
    await db.executeBatch([
      {
        sql: `
          INSERT INTO layout_tong_btp_inventory
            (qr_code, maday, quantity, status, location, scanned_at)
          VALUES (?, ?, ?, ?, ?, ?)
        `,
        args: [qrCode, maday, quantity, status, location, scannedAt],
      },
      {
        sql: `
          INSERT INTO layout_tong_btp_history
            (qr_code, maday, quantity, status, scanned_at)
          VALUES (?, ?, ?, ?, ?)
          ON CONFLICT(qr_code) DO UPDATE SET
            maday = excluded.maday,
            quantity = excluded.quantity,
            status = excluded.status,
            scanned_at = excluded.scanned_at
        `,
        args: [qrCode, maday, quantity, status, scannedAt],
      },
      {
        sql: 'DELETE FROM phieu_lenh_chua_san_xuat WHERE qr_code = ?',
        args: [qrCode],
      },
      ...getLayoutBundleCacheRefreshStatements(maday),
    ]);

    return Response.json(
      { ok: true, qr_code: qrCode, maday, quantity, status, location, scanned_at: scannedAt },
      { status: 201, headers: NO_STORE }
    );
  } catch (error) {
    const message = String(error instanceof Error ? error.message : error);
    if (message.includes('UNIQUE constraint failed')) {
      return Response.json({ error: 'Mã QR đã có trong Layout Tổng BTP' }, { status: 409 });
    }
    console.error('POST layout-tong-btp error:', error);
    return Response.json(
      { error: 'Không thể chuyển phiếu vào Layout Tổng BTP' },
      { status: 500 }
    );
  }
}

export async function PUT(request: Request) {
  try {
    const authorization = await authorizeRequest(request, RESOURCE, 'edit_orders');
    if (!authorization.ok) return authorization.response;
    await initDatabase();

    const body = await request.json();
    if (!Array.isArray(body?.orders) || body.orders.length === 0 || body.orders.length > 10000) {
      return Response.json({ error: 'Danh sách đơn kế hoạch không hợp lệ hoặc đang trống' }, { status: 400 });
    }

    const normalized = new Map<string, OrderRow>();
    for (const item of body.orders) {
      const masp = String(item?.masp || '').trim();
      const quantity = Number(item?.quantity);
      if (!masp || masp.length > 120 || !Number.isSafeInteger(quantity) || quantity <= 0) {
        return Response.json({ error: 'Mỗi dòng cần có Mã SP và số lượng nguyên lớn hơn 0' }, { status: 400 });
      }
      const key = masp.toLowerCase();
      const prior = normalized.get(key);
      const total = (prior?.quantity || 0) + quantity;
      if (!Number.isSafeInteger(total)) {
        return Response.json({ error: `Tổng số lượng của ${masp} vượt giới hạn` }, { status: 400 });
      }
      normalized.set(key, { masp: prior?.masp || masp, quantity: total });
    }

    const statements = [
      { sql: 'DELETE FROM layout_tong_btp_orders' },
      ...[...normalized.values()].map(({ masp, quantity }) => ({
        sql: 'INSERT INTO layout_tong_btp_orders (masp, quantity, updated_at) VALUES (?, ?, ?)',
        args: [masp, quantity, localTimestamp()],
      })),
    ];
    await db.executeBatch(statements);
    return Response.json({ ok: true, count: normalized.size }, { headers: NO_STORE });
  } catch (error) {
    console.error('PUT layout-tong-btp orders error:', error);
    return Response.json(
      { error: 'Không lưu được đơn kế hoạch' },
      { status: 500, headers: NO_STORE }
    );
  }
}

export async function DELETE(request: Request) {
  try {
    const authorization = await authorizeRequest(request, RESOURCE);
    if (!authorization.ok) return authorization.response;
    await initDatabase();

    const url = new URL(request.url);
    const target = url.searchParams.get('target');
    const requiredActions: ProductionAction[] =
      target === 'hq'
        ? ['delete_hq']
        : target === 'orders'
          ? ['delete_orders']
          : ['delete_layout_history'];
    let deleteQrCode = '';
    if (target !== 'orders') {
      deleteQrCode = (url.searchParams.get('qr_code') || '').trim();
      if (target !== 'hq' && deleteQrCode) {
        const stock = await db.execute({
          sql: 'SELECT location FROM layout_tong_btp_inventory WHERE qr_code = ? LIMIT 1',
          args: [deleteQrCode],
        });
        const location = String(stock.rows[0]?.location || '');
        if (location === STOCK_LOCATIONS.unplanned) requiredActions.push('delete_unplanned');
        if (location === STOCK_LOCATIONS.defective) requiredActions.push('delete_defective');
      }
    }
    for (const action of requiredActions) {
      if (
        !(await hasActionPermission(
          authorization.actor.username,
          authorization.actor.isAdmin,
          RESOURCE,
          action
        ))
      ) {
        return Response.json(
          { error: 'Bạn chưa được cấp quyền xóa mục dữ liệu này hoặc vị trí tồn kho liên quan' },
          { status: 403 }
        );
      }
    }

    if (target === 'hq') {
      const qrCode = deleteQrCode;
      if (!qrCode) {
        return Response.json({ error: 'Thiếu mã QR BTP HQ cần xóa' }, { status: 400 });
      }
      const found = await db.execute({
        sql: 'SELECT maday FROM layout_tong_btp_hq WHERE qr_code = ? LIMIT 1',
        args: [qrCode],
      });
      if (!found.rows.length) {
        return Response.json({ error: 'Không tìm thấy mã QR trong BTP HQ' }, { status: 404 });
      }
      await db.executeBatch([
        {
          sql: 'DELETE FROM layout_tong_btp_hq WHERE qr_code = ?',
          args: [qrCode],
        },
        ...getLayoutBundleCacheRefreshStatements(String(found.rows[0].maday || '')),
      ]);
      return Response.json({ ok: true, deletedQr: qrCode }, { headers: NO_STORE });
    }
    if (target === 'orders') {
      await db.execute('DELETE FROM layout_tong_btp_orders');
      return Response.json({ ok: true, deletedOrders: true }, { headers: NO_STORE });
    }
    await ensureLayoutBundleCache();

    const qrCode = (url.searchParams.get('qr_code') || '').trim();
    if (!qrCode) {
      return Response.json({ error: 'Thiếu mã QR cần xóa khỏi lịch sử quét Layout' }, { status: 400 });
    }
    const layoutHistoryResult = await db.execute({
      sql: 'SELECT qr_code, maday FROM layout_tong_btp_history WHERE qr_code = ? LIMIT 1',
      args: [qrCode],
    });
    if (layoutHistoryResult.rows.length === 0) {
      return Response.json({ error: 'Không tìm thấy mã QR trong lịch sử quét Layout' }, { status: 404 });
    }

    const productionHistoryResult = await db.execute({
      sql: 'SELECT qr_code FROM lich_su_in_phieu WHERE qr_code = ? LIMIT 1',
      args: [qrCode],
    });
    if (productionHistoryResult.rows.length === 0 && !authorization.actor.isAdmin) {
      return Response.json(
        { error: 'Chỉ Admin mới được xóa lịch sử quét không còn lịch sử in phiếu; phiếu chờ không thể phục hồi' },
        { status: 403 }
      );
    }

    const statements: { sql: string; args?: (string | number)[] }[] = [];
    let pendingRestore: { sql: string; args: (string | number)[] } | null = null;
    const maday =
      String(layoutHistoryResult.rows[0].maday || '').trim() ||
      qrCode.split('/')[0]?.trim() ||
      '';
    if (productionHistoryResult.rows.length > 0) {
      const productionHistory = await db.execute({
        sql: 'SELECT quantity, scanned_at FROM lich_su_in_phieu WHERE qr_code = ? LIMIT 1',
        args: [qrCode],
      });
      const record = productionHistory.rows[0];
      if (!maday) {
        return Response.json({ error: 'Không thể khôi phục phiếu: mã QR không có mã dây' }, { status: 409 });
      }
      const sublistResult = await db.execute({
        sql: `
          SELECT ${PENDING_COLUMNS.join(', ')}
          FROM sublist
          WHERE LOWER(TRIM(maday)) = LOWER(?)
          ORDER BY id ASC
          LIMIT 1
        `,
        args: [maday],
      });
      const sublist = sublistResult.rows[0] || {};
      pendingRestore = {
        sql: `
          INSERT INTO phieu_lenh_chua_san_xuat (
            qr_code, quantity, tensanpham, daydien, chieudai,
            gctera, gcseala, gcterb, gcsealb,
            tera, seala, terb, sealb, tg, gc, scanned_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(qr_code) DO UPDATE SET
            quantity = excluded.quantity,
            tensanpham = excluded.tensanpham,
            daydien = excluded.daydien,
            chieudai = excluded.chieudai,
            gctera = excluded.gctera,
            gcseala = excluded.gcseala,
            gcterb = excluded.gcterb,
            gcsealb = excluded.gcsealb,
            tera = excluded.tera,
            seala = excluded.seala,
            terb = excluded.terb,
            sealb = excluded.sealb,
            tg = excluded.tg,
            gc = excluded.gc,
            scanned_at = excluded.scanned_at
        `,
        args: [
          qrCode,
          Number(record.quantity),
          ...PENDING_COLUMNS.map((column) => String(sublist[column] ?? '')),
          String(record.scanned_at),
        ],
      };
    }
    statements.push({
      sql: 'DELETE FROM layout_tong_btp_inventory WHERE qr_code = ?',
      args: [qrCode],
    });
    statements.push({
      sql: 'DELETE FROM layout_xoan_day_stock WHERE qr_code = ?',
      args: [qrCode],
    });
    statements.push({
      sql: 'DELETE FROM layout_xoan_day_history WHERE qr_code = ?',
      args: [qrCode],
    });
    if (pendingRestore) statements.push(pendingRestore);
    statements.push(
      { sql: 'DELETE FROM layout_tong_btp_history WHERE qr_code = ?', args: [qrCode] },
      ...getLayoutBundleCacheRefreshStatements(maday)
    );
    await db.executeBatch(statements);

    return Response.json(
      { ok: true, deletedQr: qrCode, restoredPending: productionHistoryResult.rows.length > 0 },
      { headers: NO_STORE }
    );
  } catch (error) {
    console.error('DELETE layout-tong-btp error:', error);
    return Response.json(
      { error: 'Không thể xóa mã khỏi Layout Tổng BTP' },
      { status: 500, headers: NO_STORE }
    );
  }
}
