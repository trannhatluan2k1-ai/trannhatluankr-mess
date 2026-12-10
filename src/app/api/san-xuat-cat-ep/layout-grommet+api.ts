import { db, initDatabase } from '@/lib/db';
import { authorizeRequest, hasActionPermission } from '@/lib/server-auth';

const RESOURCE = 'layout-grommet';
const PAGE_SIZE = 100;
const NO_STORE = { 'Cache-Control': 'no-store' };
const IN_STATUS = 'Gia công Grommet';
const OUT_STATUS = 'Hoàn thành gia công Grommet';

type ViewName = 'history' | 'in' | 'out';
type Cursor = { scannedAt: string; action: 'in' | 'out'; id: number };
type ScanRow = {
  id: number;
  qr_code: string;
  maday: string;
  quantity: number;
  status: string;
  scanned_at: string;
  action: 'in' | 'out';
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

function parseCursor(url: URL): Cursor | null | false {
  const scannedAt = url.searchParams.get('cursor_at');
  const action = url.searchParams.get('cursor_action');
  const id = url.searchParams.get('cursor_id');
  if (scannedAt === null && action === null && id === null) return null;
  if (
    !scannedAt ||
    (action !== 'in' && action !== 'out') ||
    !id ||
    !/^[1-9]\d*$/.test(id) ||
    !Number.isSafeInteger(Number(id))
  ) {
    return false;
  }
  return { scannedAt, action, id: Number(id) };
}

async function getPermissions(username: string, isAdmin: boolean) {
  if (isAdmin) {
    return { scanIn: true, scanOut: true, deleteHistory: true };
  }
  const result = await db.execute({
    sql: 'SELECT action FROM user_permissions WHERE username = ? AND resource = ?',
    args: [username, RESOURCE],
  });
  const actions = new Set(result.rows.map((row) => String(row.action)));
  return {
    scanIn: actions.has('scan_grommet_in'),
    scanOut: actions.has('scan_grommet_out'),
    deleteHistory: actions.has('delete_grommet_history'),
  };
}

export async function GET(request: Request) {
  try {
    const authorization = await authorizeRequest(request, RESOURCE);
    if (!authorization.ok) return authorization.response;
    await initDatabase();

    const url = new URL(request.url);
    const view = (url.searchParams.get('view') || 'history') as ViewName;
    if (!['history', 'in', 'out'].includes(view)) {
      return Response.json({ error: 'Bảng Layout Grommet không hợp lệ' }, { status: 400 });
    }

    const cursor = parseCursor(url);
    if (cursor === false) {
      return Response.json({ error: 'Cursor phân trang không hợp lệ' }, { status: 400 });
    }
    if (cursor && view !== 'history' && cursor.action !== view) {
      return Response.json({ error: 'Cursor không khớp với bảng đang xem' }, { status: 400 });
    }

    const filters = [
      ['qr_code', 'qr_code'],
      ['maday', 'maday'],
      ['quantity', 'quantity'],
      ['status', 'status'],
      ['scanned_at', 'scanned_at'],
    ] as const;
    const filterClauses: string[] = [];
    const filterArgs: string[] = [];
    for (const [param, column] of filters) {
      const value = (url.searchParams.get(param) || '').trim();
      if (!value) continue;
      filterClauses.push(`LOWER(CAST(${column} AS TEXT)) LIKE LOWER(?) ESCAPE '\\'`);
      filterArgs.push(`%${escapeLike(value)}%`);
    }
    const actionFilter = (url.searchParams.get('action') || '').trim();
    if (actionFilter && actionFilter !== 'in' && actionFilter !== 'out') {
      return Response.json({ error: 'Loại quét không hợp lệ' }, { status: 400 });
    }
    const filteredAction =
      actionFilter === 'in' || actionFilter === 'out' ? actionFilter : null;

    const loadAction = async (action: 'in' | 'out'): Promise<ScanRow[]> => {
      const clauses = [...filterClauses];
      const args: (string | number)[] = [...filterArgs];
      if (cursor) {
        if (action < cursor.action) {
          clauses.push('scanned_at <= ?');
          args.push(cursor.scannedAt);
        } else if (action === cursor.action) {
          clauses.push('(scanned_at < ? OR (scanned_at = ? AND id < ?))');
          args.push(cursor.scannedAt, cursor.scannedAt, cursor.id);
        } else {
          clauses.push('scanned_at < ?');
          args.push(cursor.scannedAt);
        }
      }
      const result = await db.execute({
        sql: `
          SELECT id, qr_code, maday, quantity, status, scanned_at
          FROM layout_grommet_scan_${action}
          ${clauses.length ? `WHERE ${clauses.join(' AND ')}` : ''}
          ORDER BY scanned_at DESC, id DESC
          LIMIT ${PAGE_SIZE + 1}
        `,
        args,
      });
      return result.rows.map((row) => ({
        id: Number(row.id),
        qr_code: String(row.qr_code || ''),
        maday: String(row.maday || ''),
        quantity: Number(row.quantity) || 0,
        status: String(row.status || ''),
        scanned_at: String(row.scanned_at || ''),
        action,
      }));
    };

    const actions: ('in' | 'out')[] =
      view === 'history'
        ? filteredAction
          ? [filteredAction]
          : ['in', 'out']
        : [view];
    const results = await Promise.all(actions.map(loadAction));
    const mergedRows = results
      .flat()
      .sort((left, right) => {
        const timeOrder = String(right.scanned_at).localeCompare(String(left.scanned_at));
        if (timeOrder !== 0) return timeOrder;
        const actionOrder = String(right.action).localeCompare(String(left.action));
        return actionOrder || Number(right.id) - Number(left.id);
      });
    const hasMore = mergedRows.length > PAGE_SIZE;
    const rows = mergedRows.slice(0, PAGE_SIZE);
    const lastRow = rows[rows.length - 1];
    return Response.json(
      {
        rows,
        hasMore,
        nextCursor: hasMore && lastRow
          ? {
              scannedAt: lastRow.scanned_at,
              action: lastRow.action,
              id: lastRow.id,
            }
          : null,
        permissions: await getPermissions(
          authorization.actor.username,
          authorization.actor.isAdmin
        ),
      },
      { headers: NO_STORE }
    );
  } catch (error) {
    console.error('GET layout-grommet error:', error);
    return Response.json(
      { error: 'Không tải được dữ liệu Layout Grommet' },
      { status: 500, headers: NO_STORE }
    );
  }
}

export async function POST(request: Request) {
  try {
    const authorization = await authorizeRequest(request, RESOURCE);
    if (!authorization.ok) return authorization.response;
    await initDatabase();

    const body = await request.json();
    const qrCode = String(body?.qr_code || '').trim();
    const target = String(body?.target || '');
    if (!qrCode) {
      return Response.json({ error: 'Vui lòng quét hoặc nhập mã QR' }, { status: 400 });
    }
    if (target !== 'in' && target !== 'out') {
      return Response.json({ error: 'Loại quét Grommet không hợp lệ' }, { status: 400 });
    }
    const action = target === 'in' ? 'scan_grommet_in' : 'scan_grommet_out';
    if (
      !(await hasActionPermission(
        authorization.actor.username,
        authorization.actor.isAdmin,
        RESOURCE,
        action
      ))
    ) {
      return Response.json({ error: 'Bạn chưa được cấp quyền quét tại mục này' }, { status: 403 });
    }

    const stockResult = await db.execute({
      sql: `
        SELECT qr_code, maday, quantity, status
        FROM layout_tong_btp_inventory
        WHERE qr_code = ?
        LIMIT 1
      `,
      args: [qrCode],
    });
    const stock = stockResult.rows[0];
    if (!stock) {
      return Response.json({ error: 'Mã QR chưa có trong tồn kho Layout BTP' }, { status: 404 });
    }

    const expectedStatus = target === 'in' ? IN_STATUS : OUT_STATUS;
    if (String(stock.status || '') === expectedStatus) {
      return Response.json(
        {
          error:
            target === 'in'
              ? 'Mã QR đã được quét nhập gia công Grommet'
              : 'Mã QR đã được quét xuất và hoàn thành gia công Grommet',
        },
        { status: 409 }
      );
    }

    const scannedAt = localTimestamp();
    const table = target === 'in' ? 'layout_grommet_scan_in' : 'layout_grommet_scan_out';
    const inserted = await db.execute({
      sql: `
        INSERT INTO ${table} (qr_code, maday, quantity, status, scanned_at)
        SELECT qr_code, maday, quantity, ?, ?
        FROM layout_tong_btp_inventory
        WHERE qr_code = ? AND status <> ?
        RETURNING id
      `,
      args: [expectedStatus, scannedAt, qrCode, expectedStatus],
    });
    if (inserted.rows.length === 0) {
      return Response.json({ error: 'Trạng thái tồn kho vừa thay đổi; vui lòng quét lại' }, { status: 409 });
    }

    return Response.json(
      {
        ok: true,
        qr_code: qrCode,
        maday: String(stock.maday || ''),
        quantity: Number(stock.quantity) || 0,
        status: expectedStatus,
        action: target,
        scanned_at: scannedAt,
      },
      { status: 201, headers: NO_STORE }
    );
  } catch (error) {
    console.error('POST layout-grommet error:', error);
    return Response.json(
      { error: 'Không thể lưu lượt quét Layout Grommet' },
      { status: 500, headers: NO_STORE }
    );
  }
}

export async function DELETE(request: Request) {
  try {
    const authorization = await authorizeRequest(request, RESOURCE);
    if (!authorization.ok) return authorization.response;
    await initDatabase();

    if (
      !(await hasActionPermission(
        authorization.actor.username,
        authorization.actor.isAdmin,
        RESOURCE,
        'delete_grommet_history'
      ))
    ) {
      return Response.json({ error: 'Bạn chưa được cấp quyền xóa lịch sử Grommet' }, { status: 403 });
    }
    const qrCode = (new URL(request.url).searchParams.get('qr_code') || '').trim();
    if (!qrCode) {
      return Response.json({ error: 'Thiếu mã QR cần xóa khỏi lịch sử Grommet' }, { status: 400 });
    }

    const [inCount, outCount] = await Promise.all([
      db.execute({
        sql: 'SELECT COUNT(*) AS count FROM layout_grommet_scan_in WHERE qr_code = ?',
        args: [qrCode],
      }),
      db.execute({
        sql: 'SELECT COUNT(*) AS count FROM layout_grommet_scan_out WHERE qr_code = ?',
        args: [qrCode],
      }),
    ]);
    const deletedIn = Number(inCount.rows[0]?.count) || 0;
    const deletedOut = Number(outCount.rows[0]?.count) || 0;
    if (deletedIn + deletedOut === 0) {
      return Response.json({ error: 'Không tìm thấy mã QR trong lịch sử Grommet' }, { status: 404 });
    }

    await db.executeBatch([
      {
        sql: 'DELETE FROM layout_grommet_scan_in WHERE qr_code = ?',
        args: [qrCode],
      },
      {
        sql: 'DELETE FROM layout_grommet_scan_out WHERE qr_code = ?',
        args: [qrCode],
      },
    ]);
    return Response.json(
      { ok: true, qr_code: qrCode, deletedIn, deletedOut },
      { headers: NO_STORE }
    );
  } catch (error) {
    console.error('DELETE layout-grommet error:', error);
    return Response.json(
      { error: 'Không thể xóa lịch sử Grommet' },
      { status: 500, headers: NO_STORE }
    );
  }
}
