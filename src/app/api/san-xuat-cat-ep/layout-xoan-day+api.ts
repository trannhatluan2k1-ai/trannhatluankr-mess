import { db, initDatabase } from '@/lib/db';
import { authorizeRequest, hasActionPermission } from '@/lib/server-auth';

const RESOURCE = 'layout-xoan-day';
const PAGE_SIZE = 100;
const NO_STORE = { 'Cache-Control': 'no-store' };
const IN_STATUS = 'Chờ xoắn dây';
const OUT_STATUS = 'Hoàn thành xoắn dây';
const IN_LOCATION = 'Layout Xoắn dây';
const OUT_LOCATION = 'Layout BTP';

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

async function permissions(username: string, isAdmin: boolean) {
  if (isAdmin) {
    return { scanIn: true, scanOut: true, deleteHistory: true, editGroups: true };
  }
  const result = await db.execute({
    sql: 'SELECT action FROM user_permissions WHERE username = ? AND resource = ?',
    args: [username, RESOURCE],
  });
  const actions = new Set(result.rows.map((row) => String(row.action)));
  return {
    scanIn: actions.has('xoan_scan_in'),
    scanOut: actions.has('xoan_scan_out'),
    deleteHistory: actions.has('xoan_delete_history'),
    editGroups: actions.has('xoan_edit_groups'),
  };
}

export async function GET(request: Request) {
  try {
    const authorization = await authorizeRequest(request, RESOURCE);
    if (!authorization.ok) return authorization.response;
    await initDatabase();

    const url = new URL(request.url);
    const target = (url.searchParams.get('target') || '').trim();
    if (target === 'group') {
      const groupId = (url.searchParams.get('group_id') || '').trim();
      if (!groupId) {
        return Response.json({ error: 'Thiếu ID nhóm cần xóa' }, { status: 400 });
      }
      const found = await db.execute({
        sql: 'SELECT 1 FROM layout_xoan_day_groups WHERE id = ? LIMIT 1',
        args: [groupId],
      });
      if (found.rows.length === 0) {
        return Response.json({ error: 'Không tìm thấy nhóm xoắn dây' }, { status: 404 });
      }
      await db.executeBatch([
        { sql: 'DELETE FROM layout_xoan_day_group_items WHERE group_id = ?', args: [groupId] },
        { sql: 'DELETE FROM layout_xoan_day_groups WHERE id = ?', args: [groupId] },
      ]);
      return Response.json({ ok: true, deletedGroup: groupId }, { headers: NO_STORE });
    }
    const view = url.searchParams.get('view') || 'stock';
    if (!['stock', 'history', 'groups', 'group_items'].includes(view)) {
      return Response.json({ error: 'Bảng Layout Xoắn dây không hợp lệ' }, { status: 400 });
    }

    const permission = await permissions(
      authorization.actor.username,
      authorization.actor.isAdmin
    );

    if (view === 'group_items') {
      const groupId = (url.searchParams.get('group_id') || '').trim();
      if (!groupId) {
        return Response.json({ error: 'Thiếu ID nhóm' }, { status: 400 });
      }
      const items = await db.execute({
        sql: `
          SELECT maday, required_quantity, qr_code
          FROM layout_xoan_day_group_items
          WHERE group_id = ?
          ORDER BY maday
        `,
        args: [groupId],
      });
      return Response.json(
        {
          items: items.rows.map((row) => ({
            maday: String(row.maday || ''),
            required_quantity: Number(row.required_quantity) || 0,
            qr_code: String(row.qr_code || ''),
          })),
          permissions: permission,
        },
        { headers: NO_STORE }
      );
    }

    if (view === 'groups') {
      const maday = (url.searchParams.get('maday') || '').trim();
      const clauses: string[] = maday
        ? ["LOWER(CAST(i.maday AS TEXT)) LIKE LOWER(?) ESCAPE '\\'"]
        : [];
      const args: string[] = maday ? [`%${escapeLike(maday)}%`] : [];
      const result = await db.execute({
        sql: `
          SELECT g.id,
                 COUNT(i.maday) AS item_count,
                 SUM(CASE WHEN i.status = 'Hoàn thành' THEN 1 ELSE 0 END) AS completed_count,
                 GROUP_CONCAT(i.maday, ', ') AS madays
          FROM layout_xoan_day_groups g
          LEFT JOIN layout_xoan_day_group_items i ON i.group_id = g.id
          ${clauses.length ? `WHERE ${clauses.join(' AND ')}` : ''}
          GROUP BY g.id
          ORDER BY CAST(g.id AS INTEGER), g.id
          LIMIT ${PAGE_SIZE}
        `,
        args,
      });
      return Response.json(
        {
          rows: result.rows.map((row) => ({
            id: String(row.id),
            masp: '',
            name: String(row.id),
            status: 'Nhóm xoắn dây',
            updated_at: '',
            item_count: Number(row.item_count) || 0,
            completed_count: Number(row.completed_count) || 0,
            madays: String(row.madays || ''),
          })),
          permissions: permission,
        },
        { headers: NO_STORE }
      );
    }

    if (view === 'stats') {
      const masp = (url.searchParams.get('masp') || '').trim();
      const maday = (url.searchParams.get('maday') || '').trim();
      const clauses: string[] = [];
      const args: string[] = [];
      if (masp) {
        clauses.push("LOWER(s.masp) LIKE LOWER(?) ESCAPE '\\'");
        args.push(`%${escapeLike(masp)}%`);
      }
      if (maday) {
        clauses.push("LOWER(s.maday) LIKE LOWER(?) ESCAPE '\\'");
        args.push(`%${escapeLike(maday)}%`);
      }
      const result = await db.execute({
        sql: `
          WITH stock_stats AS (
            SELECT masp, maday,
                   COUNT(*) AS qr_count,
                   SUM(quantity) AS total_quantity,
                   SUM(CASE WHEN status = '${OUT_STATUS}' THEN quantity ELSE 0 END) AS completed_quantity
            FROM layout_xoan_day_stock
            GROUP BY masp, maday
          )
          SELECT
            MIN(s.masp) AS masp,
            s.maday,
            COALESCE(ss.qr_count, 0) AS qr_count,
            COALESCE(ss.total_quantity, 0) AS total_quantity,
            COALESCE(ss.completed_quantity, 0) AS completed_quantity
          FROM sublist s
          LEFT JOIN stock_stats ss
            ON LOWER(TRIM(ss.maday)) = LOWER(TRIM(s.maday))
          WHERE TRIM(s.maday) <> ''
            ${masp ? "AND LOWER(s.masp) LIKE LOWER(?) ESCAPE '\\'" : ''}
            ${maday ? "AND LOWER(s.maday) LIKE LOWER(?) ESCAPE '\\'" : ''}
          GROUP BY LOWER(TRIM(s.maday)), s.maday
          ORDER BY LOWER(MIN(s.masp)), LOWER(s.maday)
        `,
        args: masp || maday ? args : [],
      });
      return Response.json(
        {
          rows: result.rows.map((row) => ({
            qr_code: '',
            maday: String(row.maday || ''),
            masp: String(row.masp || ''),
            quantity: Number(row.total_quantity) || 0,
            status: Number(row.total_quantity) || 0 > 0
              ? 'Có tồn xoắn dây'
              : 'Chưa có tồn',
            location: '',
            scanned_at: '',
          })),
          permissions: permission,
        },
        { headers: NO_STORE }
      );
    }

    const fields =
      view === 'history'
        ? [
            ['qr_code', 'qr_code'],
            ['maday', 'maday'],
            ['masp', 'masp'],
            ['quantity', 'quantity'],
            ['action', 'action'],
            ['status', 'status'],
            ['location', 'location'],
            ['scanned_at', 'scanned_at'],
          ] as const
        : [
            ['qr_code', 'qr_code'],
            ['maday', 'maday'],
            ['masp', 'masp'],
            ['quantity', 'quantity'],
            ['status', 'status'],
            ['location', 'location'],
            ['scanned_at', 'scanned_at'],
          ] as const;
    const clauses: string[] = [];
    const args: (string | number)[] = [];
    for (const [param, column] of fields) {
      const value = (url.searchParams.get(param) || '').trim();
      if (!value) continue;
      clauses.push(`LOWER(CAST(${column} AS TEXT)) LIKE LOWER(?) ESCAPE '\\'`);
      args.push(`%${escapeLike(value)}%`);
    }

    const cursorTime = (url.searchParams.get('cursor_time') || '').trim();
    const cursorId = (url.searchParams.get('cursor_id') || '').trim();
    const table =
      view === 'history' ? 'layout_xoan_day_history' : 'layout_xoan_day_stock';
    if (cursorTime) {
      if (view === 'history') {
        if (!cursorId || !/^\d+$/.test(cursorId)) {
          return Response.json({ error: 'Cursor lịch sử không hợp lệ' }, { status: 400 });
        }
        clauses.push('(scanned_at < ? OR (scanned_at = ? AND id < ?))');
        args.push(cursorTime, cursorTime, Number(cursorId));
      } else {
        const cursorQr = (url.searchParams.get('cursor_qr') || '').trim();
        if (!cursorQr) {
          return Response.json({ error: 'Cursor tồn không hợp lệ' }, { status: 400 });
        }
        clauses.push('(scanned_at < ? OR (scanned_at = ? AND qr_code < ?))');
        args.push(cursorTime, cursorTime, cursorQr);
      }
    }

    const select =
      view === 'history'
        ? 'id, qr_code, maday, masp, quantity, action, status, location, scanned_at'
        : 'qr_code, maday, masp, quantity, status, location, scanned_at';
    const result = await db.execute({
      sql: `
        SELECT ${select}
        FROM ${table}
        ${clauses.length ? `WHERE ${clauses.join(' AND ')}` : ''}
        ORDER BY scanned_at DESC ${view === 'history' ? ', id DESC' : ', qr_code DESC'}
        LIMIT ${PAGE_SIZE + 1}
      `,
      args,
    });
    const hasMore = result.rows.length > PAGE_SIZE;
    const rows = result.rows.slice(0, PAGE_SIZE).map((row) => ({
      id: row.id == null ? undefined : Number(row.id),
      qr_code: String(row.qr_code || ''),
      maday: String(row.maday || ''),
      masp: String(row.masp || ''),
      quantity: Number(row.quantity) || 0,
      action: row.action == null ? undefined : String(row.action),
      status: String(row.status || ''),
      location: String(row.location || ''),
      scanned_at: String(row.scanned_at || ''),
    }));
    const last = rows[rows.length - 1];
    let nextCursor: null | { scannedAt: string; id?: number; qrCode?: string } = null;
    if (hasMore && last) {
      nextCursor =
        view === 'history'
          ? { scannedAt: last.scanned_at, id: last.id }
          : { scannedAt: last.scanned_at, qrCode: last.qr_code };
    }

    return Response.json(
      view === 'stock'
        ? await (async () => {
            const stats = await db.execute(`
              SELECT g.id, g.name, g.masp,
                     COUNT(i.maday) AS item_count,
                     SUM(CASE WHEN i.status = 'Hoàn thành' THEN 1 ELSE 0 END) AS completed_count,
                     COUNT(s.qr_code) AS stock_count
              FROM layout_xoan_day_groups g
              LEFT JOIN layout_xoan_day_group_items i ON i.group_id = g.id
              LEFT JOIN layout_xoan_day_stock s
                ON LOWER(TRIM(s.maday)) = LOWER(TRIM(i.maday))
              GROUP BY g.id, g.name, g.masp
              ORDER BY CAST(g.id AS INTEGER), g.id
            `);
            return {
              rows,
              hasMore,
              nextCursor,
              permissions: permission,
              groupStats: stats.rows.map((row) => ({
                id: String(row.id),
                name: String(row.name || row.id),
                masp: String(row.masp || ''),
                item_count: Number(row.item_count) || 0,
                completed_count: Number(row.completed_count) || 0,
                stock_count: Number(row.stock_count) || 0,
              })),
            };
          })()
        : { rows, hasMore, nextCursor, permissions: permission },
      { headers: NO_STORE }
    );
  } catch (error) {
    console.error('GET layout-xoan-day error:', error);
    return Response.json(
      { error: 'Không tải được dữ liệu Layout Xoắn dây' },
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
    const target = String(body?.target || '');
    const qrCode = String(body?.qr_code || '').trim();
    if (target === 'group') {
      if (!(await hasActionPermission(
        authorization.actor.username,
        authorization.actor.isAdmin,
        RESOURCE,
        'xoan_edit_groups'
      ))) {
        return Response.json({ error: 'Bạn chưa được cấp quyền tạo hoặc sửa nhóm xoắn dây' }, { status: 403 });
      }
      let id = String(body?.id || '').trim();
      const masp = String(body?.masp || '').trim();
      const name = String(body?.name || '').trim();
      const items = Array.isArray(body?.items) ? body.items : [];
      if (items.length === 0) {
        return Response.json({ error: 'Nhóm cần có ít nhất một mã dây' }, { status: 400 });
      }
      const normalizedItems = items.map((item: unknown) => {
        const value = item as Record<string, unknown>;
        return {
          maday: String(value.maday || '').trim(),
          quantity: Number(value.quantity) || 0,
          qrCode: String(value.qr_code || '').trim(),
        };
      }).filter((item: { maday: string }) => item.maday);
      if (normalizedItems.length === 0) {
        return Response.json({ error: 'Danh sách mã dây trong nhóm không hợp lệ' }, { status: 400 });
      }
      if (!id) {
        const nextId = await db.execute(`
          SELECT COALESCE(MAX(CAST(id AS INTEGER)), 0) + 1 AS next_id
          FROM layout_xoan_day_groups
          WHERE id GLOB '[0-9]*'
        `);
        id = String(nextId.rows[0]?.next_id || 1);
      }
      const scannedAt = localTimestamp();
      await db.executeBatch([
        {
          sql: `
            INSERT INTO layout_xoan_day_groups (id, masp, name, status, updated_at)
            VALUES (?, ?, ?, 'Đang tạo', ?)
            ON CONFLICT(id) DO UPDATE SET
              masp = excluded.masp,
              name = excluded.name,
              updated_at = excluded.updated_at
          `,
          args: [id, masp, name || id, scannedAt],
        },
        { sql: 'DELETE FROM layout_xoan_day_group_items WHERE group_id = ?', args: [id] },
        ...normalizedItems.map((item: { maday: string; quantity: number; qrCode: string }) => ({
          sql: `
            INSERT INTO layout_xoan_day_group_items
              (group_id, maday, masp, required_quantity, qr_code, status)
            VALUES (?, ?, ?, ?, ?, 'Chưa quét')
          `,
          args: [id, item.maday, masp, item.quantity, item.qrCode],
        })),
      ]);
      return Response.json(
        { ok: true, id, masp, item_count: normalizedItems.length },
        { status: 201, headers: NO_STORE }
      );
    }

    if (!qrCode) {
      return Response.json({ error: 'Vui lòng quét hoặc nhập mã QR' }, { status: 400 });
    }
    if (target !== 'in' && target !== 'out') {
      return Response.json({ error: 'Loại quét xoắn dây không hợp lệ' }, { status: 400 });
    }
    const action = target === 'in' ? 'xoan_scan_in' : 'xoan_scan_out';
    if (!(await hasActionPermission(
      authorization.actor.username,
      authorization.actor.isAdmin,
      RESOURCE,
      action
    ))) {
      return Response.json({ error: 'Bạn chưa được cấp quyền quét xoắn dây tại mục này' }, { status: 403 });
    }

    const parts = qrCode.split('/').map((part) => part.trim());
    const maday = parts[0] || '';
    const quantity = Number(parts[2]);
    if (!maday || parts.length < 3 || !Number.isSafeInteger(quantity) || quantity <= 0) {
      return Response.json({ error: 'Mã QR không đúng định dạng mã dây/lô/số lượng' }, { status: 400 });
    }
    const scannedAt = localTimestamp();

    if (target === 'in') {
      const stock = await db.execute({
        sql: `
          SELECT qr_code, maday, quantity, status, location
          FROM layout_tong_btp_inventory
          WHERE qr_code = ? LIMIT 1
        `,
        args: [qrCode],
      });
      if (stock.rows.length === 0) {
        return Response.json({ error: 'Mã QR không có trong tồn kho Layout BTP' }, { status: 404 });
      }
      const duplicate = await db.execute({
        sql: 'SELECT 1 FROM layout_xoan_day_stock WHERE qr_code = ? LIMIT 1',
        args: [qrCode],
      });
      if (duplicate.rows.length > 0) {
        return Response.json({ error: 'Mã QR đã ở trong tồn Layout Xoắn dây' }, { status: 409 });
      }

      const sublist = await db.execute({
        sql: `
          SELECT masp
          FROM sublist
          WHERE LOWER(TRIM(maday)) = LOWER(TRIM(?))
          ORDER BY id ASC LIMIT 1
        `,
        args: [maday],
      });
      const masp = String(sublist.rows[0]?.masp || '').trim();
      const groupItem = await db.execute({
        sql: `
          SELECT gi.group_id, g.name
          FROM layout_xoan_day_group_items gi
          JOIN layout_xoan_day_groups g ON g.id = gi.group_id
          WHERE LOWER(TRIM(gi.maday)) = LOWER(TRIM(?))
          LIMIT 1
        `,
        args: [maday],
      });
      if (groupItem.rows.length === 0) {
        return Response.json(
          {
            needs_group: true,
            maday,
            masp,
            quantity,
            error: 'Mã dây chưa có trong nhóm. Hãy cập nhật nhóm mới.',
          },
          { status: 409, headers: NO_STORE }
        );
      }
      await db.executeBatch([
        {
          sql: `
            INSERT INTO layout_xoan_day_stock
              (qr_code, maday, masp, quantity, status, location, scanned_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
          `,
          args: [qrCode, maday, masp, quantity, IN_STATUS, IN_LOCATION, scannedAt],
        },
        {
          sql: `
            INSERT INTO layout_xoan_day_history
              (qr_code, maday, masp, quantity, action, status, location, scanned_at)
            VALUES (?, ?, ?, ?, 'in', ?, ?, ?)
            ON CONFLICT(qr_code, action) DO UPDATE SET
              maday = excluded.maday,
              masp = excluded.masp,
              quantity = excluded.quantity,
              status = excluded.status,
              location = excluded.location,
              scanned_at = excluded.scanned_at
          `,
          args: [qrCode, maday, masp, quantity, IN_STATUS, IN_LOCATION, scannedAt],
        },
        {
          sql: `
            UPDATE layout_tong_btp_inventory
            SET status = ?, location = ?, scanned_at = ?
            WHERE qr_code = ?
          `,
          args: [IN_STATUS, IN_LOCATION, scannedAt, qrCode],
        },
        {
          sql: `
            UPDATE layout_xoan_day_group_items
            SET qr_code = ?, status = 'Đang quét'
            WHERE LOWER(TRIM(maday)) = LOWER(TRIM(?))
          `,
          args: [qrCode, maday],
        },
      ]);

      const group = await db.execute({
        sql: `
          SELECT gi.group_id, g.masp, g.name
          FROM layout_xoan_day_group_items gi
          JOIN layout_xoan_day_groups g ON g.id = gi.group_id
          WHERE LOWER(TRIM(gi.maday)) = LOWER(TRIM(?))
          ORDER BY gi.group_id DESC
          LIMIT 1
        `,
        args: [maday],
      });
      return Response.json(
        {
          ok: true,
          qr_code: qrCode,
          maday,
          masp,
          quantity,
          status: IN_STATUS,
          location: IN_LOCATION,
          group: group.rows[0] || null,
          scanned_at: scannedAt,
        },
        { status: 201, headers: NO_STORE }
      );
    }

    const stock = await db.execute({
      sql: 'SELECT qr_code, maday, masp, quantity FROM layout_xoan_day_stock WHERE qr_code = ? LIMIT 1',
      args: [qrCode],
    });
    if (stock.rows.length === 0) {
      return Response.json({ error: 'Mã QR không có trong tồn Layout Xoắn dây' }, { status: 404 });
    }
    const row = stock.rows[0];
    await db.executeBatch([
      {
        sql: 'DELETE FROM layout_xoan_day_stock WHERE qr_code = ?',
        args: [qrCode],
      },
      {
        sql: `
          INSERT INTO layout_xoan_day_history
            (qr_code, maday, masp, quantity, action, status, location, scanned_at)
          VALUES (?, ?, ?, ?, 'out', ?, ?, ?)
          ON CONFLICT(qr_code, action) DO UPDATE SET
            maday = excluded.maday,
            masp = excluded.masp,
            quantity = excluded.quantity,
            status = excluded.status,
            location = excluded.location,
            scanned_at = excluded.scanned_at
        `,
        args: [
          qrCode,
          String(row.maday || maday),
          String(row.masp || ''),
          Number(row.quantity) || quantity,
          OUT_STATUS,
          OUT_LOCATION,
          scannedAt,
        ],
      },
      {
        sql: `
          UPDATE layout_tong_btp_inventory
          SET status = ?, location = ?, scanned_at = ?
          WHERE qr_code = ?
        `,
        args: [OUT_STATUS, OUT_LOCATION, scannedAt, qrCode],
      },
      {
        sql: `
          UPDATE layout_xoan_day_group_items
          SET status = 'Hoàn thành'
          WHERE LOWER(TRIM(maday)) = LOWER(TRIM(?))
        `,
        args: [String(row.maday || maday)],
      },
    ]);
    return Response.json(
      {
        ok: true,
        qr_code: qrCode,
        maday: String(row.maday || maday),
        masp: String(row.masp || ''),
        quantity: Number(row.quantity) || quantity,
        status: OUT_STATUS,
        location: OUT_LOCATION,
        scanned_at: scannedAt,
      },
      { status: 201, headers: NO_STORE }
    );
  } catch (error) {
    console.error('POST layout-xoan-day error:', error);
    return Response.json(
      { error: 'Không thể xử lý quét Layout Xoắn dây' },
      { status: 500, headers: NO_STORE }
    );
  }
}

export async function DELETE(request: Request) {
  try {
    const authorization = await authorizeRequest(request, RESOURCE);
    if (!authorization.ok) return authorization.response;
    await initDatabase();
    if (!(await hasActionPermission(
      authorization.actor.username,
      authorization.actor.isAdmin,
      RESOURCE,
      'xoan_delete_history'
    ))) {
      return Response.json({ error: 'Bạn chưa được cấp quyền xóa lịch sử xoắn dây' }, { status: 403 });
    }
    const url = new URL(request.url);
    const qrCode = (url.searchParams.get('qr_code') || '').trim();
    const action = (url.searchParams.get('action') || '').trim();
    if (!qrCode) {
      return Response.json({ error: 'Thiếu mã QR cần xóa' }, { status: 400 });
    }
    if (action !== '' && action !== 'in' && action !== 'out') {
      return Response.json({ error: 'Loại lịch sử cần xóa không hợp lệ' }, { status: 400 });
    }
    const found = await db.execute({
      sql: `
        SELECT maday, masp, quantity, action
        FROM layout_xoan_day_history
        WHERE qr_code = ? ${action ? 'AND action = ?' : ''}
        ORDER BY id DESC
        LIMIT 1
      `,
      args: action ? [qrCode, action] : [qrCode],
    });
    if (found.rows.length === 0) {
      return Response.json({ error: 'Không tìm thấy mã trong lịch sử xoắn dây' }, { status: 404 });
    }
    const deletingAction = String(found.rows[0].action || action || '');
    const statements: { sql: string; args: (string | number)[] }[] = [
      {
        sql: 'DELETE FROM layout_xoan_day_history WHERE qr_code = ?' +
          (action ? ' AND action = ?' : ''),
        args: action ? [qrCode, action] : [qrCode],
      },
    ];
    if (!action || action === 'in') {
      statements.push({ sql: 'DELETE FROM layout_xoan_day_history WHERE qr_code = ? AND action = ?', args: [qrCode, 'out'] });
    }
    if (!action || action === 'in' || deletingAction === 'in') {
      statements.push({ sql: 'DELETE FROM layout_xoan_day_stock WHERE qr_code = ?', args: [qrCode] });
      statements.push({
        sql: `
          UPDATE layout_tong_btp_inventory
          SET status = 'Chờ xoắn dây', location = 'Layout BTP'
          WHERE qr_code = ?
        `,
        args: [qrCode],
      });
      statements.push({
        sql: `
          UPDATE layout_xoan_day_group_items
          SET qr_code = '', status = 'Chưa quét'
          WHERE qr_code = ?
        `,
        args: [qrCode],
      });
    } else if (action === 'out') {
      statements.push({
        sql: `
          INSERT OR REPLACE INTO layout_xoan_day_stock
            (qr_code, maday, masp, quantity, status, location, scanned_at)
          SELECT qr_code, maday, masp, quantity, 'Chờ xoắn dây',
                 'Layout Xoắn dây', scanned_at
          FROM layout_xoan_day_history
          WHERE qr_code = ? AND action = 'in'
          LIMIT 1
        `,
        args: [qrCode],
      });
      statements.push({
        sql: `
          UPDATE layout_tong_btp_inventory
          SET status = 'Chờ xoắn dây', location = 'Layout Xoắn dây'
          WHERE qr_code = ?
        `,
        args: [qrCode],
      });
      statements.push({
        sql: `
          UPDATE layout_xoan_day_group_items
          SET status = 'Đang quét'
          WHERE qr_code = ?
        `,
        args: [qrCode],
      });
    }
    await db.executeBatch(statements);
    return Response.json(
      { ok: true, qr_code: qrCode, deletedHistory: true },
      { headers: NO_STORE }
    );
  } catch (error) {
    console.error('DELETE layout-xoan-day error:', error);
    return Response.json(
      { error: 'Không thể xóa lịch sử Layout Xoắn dây' },
      { status: 500, headers: NO_STORE }
    );
  }
}
