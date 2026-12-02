import { db, initDatabase } from '@/lib/db';
import { authorizeRequest } from '@/lib/server-auth';

const RESOURCE = 'layout-tong-btp';
const NO_STORE = { 'Cache-Control': 'no-store' };
const HISTORY_PAGE_SIZE = 50;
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

type ViewName = 'history' | 'inventory' | 'bundles' | 'orders' | 'total';
type OrderRow = { masp: string; quantity: number };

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

function getView(value: string | null): ViewName | null {
  if (
    value === 'history' ||
    value === 'inventory' ||
    value === 'bundles' ||
    value === 'orders' ||
    value === 'total'
  ) {
    return value;
  }
  return null;
}

async function getPermissions(username: string, isAdmin: boolean) {
  if (isAdmin) return { scan: true, delete: true, editOrders: true };
  const result = await db.execute({
    sql: 'SELECT action FROM user_permissions WHERE username = ? AND resource = ?',
    args: [username, RESOURCE],
  });
  const actions = new Set(result.rows.map((row) => String(row.action)));
  return {
    scan: actions.has('add'),
    delete: actions.has('delete'),
    editOrders: actions.has('edit'),
  };
}

async function getBundleRows(includePending: boolean, search: string) {
  const [componentResult, inventoryResult, pendingResult, orderResult] = await Promise.all([
    db.execute(`
      SELECT
        MIN(TRIM(masp)) AS masp,
        MIN(TRIM(maday)) AS maday,
        MIN(NULLIF(TRIM(tensanpham), '')) AS tensanpham
      FROM sublist
      WHERE TRIM(masp) <> '' AND TRIM(maday) <> ''
      GROUP BY LOWER(TRIM(masp)), LOWER(TRIM(maday))
      ORDER BY LOWER(TRIM(masp)), LOWER(TRIM(maday))
    `),
    db.execute(`
      SELECT LOWER(TRIM(maday)) AS key, SUM(quantity) AS quantity
      FROM layout_tong_btp_inventory
      GROUP BY LOWER(TRIM(maday))
    `),
    includePending
      ? db.execute(`
          SELECT
            LOWER(TRIM(substr(qr_code, 1, instr(qr_code, '/') - 1))) AS key,
            SUM(quantity) AS quantity
          FROM phieu_lenh_chua_san_xuat
          WHERE instr(qr_code, '/') > 0
          GROUP BY LOWER(TRIM(substr(qr_code, 1, instr(qr_code, '/') - 1)))
        `)
      : Promise.resolve({ rows: [] }),
    db.execute('SELECT masp, quantity FROM layout_tong_btp_orders'),
  ]);

  const inventoryByMaday = new Map(
    inventoryResult.rows.map((row) => [String(row.key), Number(row.quantity) || 0])
  );
  const pendingByMaday = new Map(
    pendingResult.rows.map((row) => [String(row.key), Number(row.quantity) || 0])
  );
  const ordersByMasp = new Map(
    orderResult.rows.map((row) => [
      String(row.masp).trim().toLowerCase(),
      Number(row.quantity) || 0,
    ])
  );
  const grouped = new Map<
    string,
    {
      masp: string;
      tensanpham: string;
      madays: { maday: string; quantity: number }[];
      hasStock: boolean;
      bundleCount: number;
      orderQuantity: number | null;
    }
  >();

  for (const component of componentResult.rows) {
    const masp = String(component.masp || '').trim();
    const maday = String(component.maday || '').trim();
    if (!masp || !maday) continue;

    const key = masp.toLowerCase();
    let product = grouped.get(key);
    if (!product) {
      product = {
        masp,
        tensanpham: String(component.tensanpham || ''),
        madays: [],
        hasStock: false,
        bundleCount: Number.MAX_SAFE_INTEGER,
        orderQuantity: ordersByMasp.get(key) ?? null,
      };
      grouped.set(key, product);
    }

    const normalizedMaday = maday.toLowerCase();
    const inventoryQuantity = inventoryByMaday.get(normalizedMaday) || 0;
    const pendingQuantity = includePending ? pendingByMaday.get(normalizedMaday) || 0 : 0;
    const quantity = inventoryQuantity + pendingQuantity;
    product.madays.push({ maday, quantity });
    product.hasStock ||= quantity > 0;
    product.bundleCount = Math.min(product.bundleCount, quantity);
  }

  const normalizedSearch = search.trim().toLowerCase();
  return [...grouped.values()]
    .filter((product) => product.hasStock)
    .filter(
      (product) =>
        !normalizedSearch ||
        product.masp.toLowerCase().includes(normalizedSearch) ||
        product.tensanpham.toLowerCase().includes(normalizedSearch) ||
        product.madays.some((item) => item.maday.toLowerCase().includes(normalizedSearch))
    )
    .map(({ hasStock: _hasStock, ...product }) => product);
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
    const search = (url.searchParams.get('q') || '').trim();
    const pattern = `%${escapeLike(search)}%`;
    const permissions = await getPermissions(
      authorization.actor.username,
      authorization.actor.isAdmin
    );

    if (view === 'history') {
      const before = url.searchParams.get('before');
      if (
        before !== null &&
        (!/^[1-9]\d*$/.test(before) || !Number.isSafeInteger(Number(before)))
      ) {
        return Response.json({ error: 'Cursor phân trang không hợp lệ' }, { status: 400 });
      }

      const where = [
        `(? = ''
          OR LOWER(qr_code) LIKE LOWER(?) ESCAPE '\\'
          OR LOWER(maday) LIKE LOWER(?) ESCAPE '\\'
          OR LOWER(scanned_at) LIKE LOWER(?) ESCAPE '\\')`,
      ];
      const args: (string | number)[] = [search, pattern, pattern, pattern];
      if (before !== null) {
        where.push('id < ?');
        args.push(Number(before));
      }

      const loadAll = url.searchParams.get('all') === '1';
      const result = await db.execute({
        sql: `
          SELECT id, qr_code, maday, quantity, scanned_at
          FROM layout_tong_btp_history
          WHERE ${where.join(' AND ')}
          ORDER BY id DESC
          ${loadAll ? '' : `LIMIT ${HISTORY_PAGE_SIZE + 1}`}
        `,
        args,
      });
      const historyHasMore = !loadAll && result.rows.length > HISTORY_PAGE_SIZE;
      return Response.json(
        {
          rows: loadAll ? result.rows : result.rows.slice(0, HISTORY_PAGE_SIZE),
          historyHasMore,
          permissions,
        },
        { headers: NO_STORE }
      );
    }

    if (view === 'inventory') {
      const result = await db.execute({
        sql: `
          SELECT qr_code, maday, quantity, status, scanned_at
          FROM layout_tong_btp_inventory
          WHERE ? = ''
             OR LOWER(qr_code) LIKE LOWER(?) ESCAPE '\\'
             OR LOWER(maday) LIKE LOWER(?) ESCAPE '\\'
             OR LOWER(status) LIKE LOWER(?) ESCAPE '\\'
          ORDER BY id DESC
        `,
        args: [search, pattern, pattern, pattern],
      });
      return Response.json({ rows: result.rows, permissions }, { headers: NO_STORE });
    }

    if (view === 'orders') {
      const result = await db.execute({
        sql: `
          SELECT masp, quantity, updated_at
          FROM layout_tong_btp_orders
          WHERE ? = '' OR LOWER(masp) LIKE LOWER(?) ESCAPE '\\'
          ORDER BY LOWER(masp)
        `,
        args: [search, pattern],
      });
      return Response.json({ rows: result.rows, permissions }, { headers: NO_STORE });
    }

    const rows = await getBundleRows(view === 'total', search);
    return Response.json({ rows, permissions }, { headers: NO_STORE });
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
    const authorization = await authorizeRequest(request, RESOURCE, 'add');
    if (!authorization.ok) return authorization.response;
    await initDatabase();

    const body = await request.json();
    const qrCode = String(body?.qr_code || '').trim();
    if (!qrCode) {
      return Response.json({ error: 'Vui lòng quét hoặc nhập mã QR' }, { status: 400 });
    }

    const pendingResult = await db.execute({
      sql: 'SELECT qr_code, quantity, gc FROM phieu_lenh_chua_san_xuat WHERE qr_code = ? LIMIT 1',
      args: [qrCode],
    });
    const pending = pendingResult.rows[0];
    if (!pending) {
      return Response.json({ error: 'Phiếu không tồn tại trong danh sách chưa sản xuất' }, { status: 404 });
    }

    const maday = qrCode.split('/')[0]?.trim() || '';
    const quantity = Number(pending.quantity);
    if (!maday || !Number.isSafeInteger(quantity) || quantity <= 0) {
      return Response.json({ error: 'Dữ liệu QR trong phiếu chưa sản xuất không hợp lệ' }, { status: 409 });
    }

    const scannedAt = localTimestamp();
    const status = String(pending.gc || '').trim() ? 'Chờ gia công' : 'Hoàn thành';
    await db.executeBatch([
      {
        sql: `
          INSERT INTO layout_tong_btp_inventory
            (qr_code, maday, quantity, status, scanned_at)
          VALUES (?, ?, ?, ?, ?)
        `,
        args: [qrCode, maday, quantity, status, scannedAt],
      },
      {
        sql: `
          INSERT INTO layout_tong_btp_history (qr_code, maday, quantity, scanned_at)
          VALUES (?, ?, ?, ?)
        `,
        args: [qrCode, maday, quantity, scannedAt],
      },
      {
        sql: 'DELETE FROM phieu_lenh_chua_san_xuat WHERE qr_code = ?',
        args: [qrCode],
      },
    ]);

    return Response.json(
      { ok: true, qr_code: qrCode, maday, quantity, status, scanned_at: scannedAt },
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
    const authorization = await authorizeRequest(request, RESOURCE, 'edit');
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
    const authorization = await authorizeRequest(request, RESOURCE, 'delete');
    if (!authorization.ok) return authorization.response;
    await initDatabase();

    const url = new URL(request.url);
    if (url.searchParams.get('target') === 'orders') {
      await db.execute('DELETE FROM layout_tong_btp_orders');
      return Response.json({ ok: true, deletedOrders: true }, { headers: NO_STORE });
    }

    const qrCode = (url.searchParams.get('qr_code') || '').trim();
    if (!qrCode) {
      return Response.json({ error: 'Thiếu mã QR cần xóa khỏi lịch sử quét Layout' }, { status: 400 });
    }
    const layoutHistoryResult = await db.execute({
      sql: 'SELECT qr_code FROM layout_tong_btp_history WHERE qr_code = ? LIMIT 1',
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

    const statements = [];
    if (productionHistoryResult.rows.length > 0) {
      const productionHistory = await db.execute({
        sql: 'SELECT quantity, scanned_at FROM lich_su_in_phieu WHERE qr_code = ? LIMIT 1',
        args: [qrCode],
      });
      const record = productionHistory.rows[0];
      const maday = qrCode.split('/')[0]?.trim() || '';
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
      statements.push({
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
      });
    }
    statements.push(
      {
        sql: 'DELETE FROM layout_tong_btp_inventory WHERE qr_code = ?',
        args: [qrCode],
      },
      {
        sql: 'DELETE FROM layout_tong_btp_history WHERE qr_code = ?',
        args: [qrCode],
      }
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
