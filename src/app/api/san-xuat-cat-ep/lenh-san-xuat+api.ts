import {
  db,
  ensureLayoutBundleCache,
  getLayoutBundleCacheRefreshStatements,
  initDatabase,
} from '@/lib/db';
import { authorizeProductionRequest } from '@/lib/server-auth';

const NO_STORE = { 'Cache-Control': 'no-store' };

const HISTORY_PAGE_SIZE = 50;
const OVERDUE_DAYS = 2; // phải khớp với OVERDUE_DAYS ở giao diện

// Các cột chữ được phép lọc ở bảng Phiếu lệnh chưa sản xuất (whitelist chống SQL injection)
const PENDING_TEXT_COLUMNS = [
  'qr_code',
  'tensanpham',
  'daydien',
  'chieudai',
  'tera',
  'seala',
  'terb',
  'sealb',
  'gc',
] as const;

const PENDING_SELECT = `
  SELECT
    id, qr_code, quantity, tensanpham, daydien, chieudai,
    gctera, gcseala, gcterb, gcsealb,
    tera, seala, terb, sealb, tg, gc, scanned_at
  FROM phieu_lenh_chua_san_xuat
`;

function formatLocal(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(
    d.getHours()
  )}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function formatNowLocal(): string {
  return formatLocal(new Date());
}

// Escape ký tự đặc biệt của LIKE để tìm đúng chuỗi người dùng gõ (vd: mã QR có "_" hoặc "%")
function escapeLike(s: string): string {
  return s.replace(/[\\%_]/g, '\\$&');
}

// Thống kê + version. Chuỗi version phải GIỐNG HỆT version+api.ts
async function getStats(cutoff: string) {
  const r = await db.execute({
    sql: `
      SELECT
        (SELECT COUNT(*) FROM lich_su_in_phieu) AS hc,
        (SELECT COALESCE(MAX(id), 0) FROM lich_su_in_phieu) AS hm,
        (SELECT COALESCE(SUM(id), 0) FROM lich_su_in_phieu) AS hs,
        (SELECT COUNT(*) FROM phieu_lenh_chua_san_xuat) AS pc,
        (SELECT COALESCE(MAX(id), 0) FROM phieu_lenh_chua_san_xuat) AS pm,
        (SELECT COALESCE(SUM(id), 0) FROM phieu_lenh_chua_san_xuat) AS ps,
        (SELECT COUNT(*) FROM phieu_lenh_chua_san_xuat
          WHERE COALESCE(scanned_at, '') <> '' AND scanned_at < ?) AS po
    `,
    args: [cutoff],
  });
  const x = r.rows[0] as any;
  return {
    v: `${x.hc}-${x.hm}-${x.hs}|${x.pc}-${x.pm}-${x.ps}`,
    historyTotal: Number(x.hc),
    pendingTotal: Number(x.pc),
    overdueTotal: Number(x.po),
  };
}

export async function GET(request: Request) {
  try {
    const authorization = await authorizeProductionRequest(request);
    if (!authorization.ok) return authorization.response;

    await initDatabase();
    const permissionResult = authorization.actor.isAdmin
      ? { rows: [] }
      : await db.execute({
          sql: `
            SELECT action FROM user_permissions
            WHERE username = ? AND resource = ?
          `,
          args: [authorization.actor.username, 'lenh-san-xuat'],
        });
    const grantedActions = new Set(permissionResult.rows.map((row) => String(row.action)));
    const permissions = authorization.actor.isAdmin
      ? { add: true, edit: true, delete: true, deleteOld: true }
      : {
          add: grantedActions.has('add'),
          edit: grantedActions.has('edit'),
          delete: grantedActions.has('delete'),
          deleteOld: grantedActions.has('delete_old'),
        };
    const permissionVersion = authorization.actor.isAdmin
      ? 'admin'
      : [...grantedActions].sort().join(',');
    const url = new URL(request.url);
    const sp = url.searchParams;

    // ===== Xuất Excel: trả toàn bộ lịch sử; không dùng phân trang màn hình =====
    if (sp.get('all') === '1') {
      const historyAll = await db.execute(
        'SELECT id, qr_code, quantity, scanned_at FROM lich_su_in_phieu ORDER BY id DESC'
      );
      return Response.json({ history: historyAll.rows }, { headers: NO_STORE });
    }

    // Mốc quá hạn tính theo giờ của server (cùng múi giờ với lúc ghi scanned_at)
    const cutoff = formatLocal(new Date(Date.now() - OVERDUE_DAYS * 24 * 60 * 60 * 1000));

    const historyBeforeParam = sp.get('h_before');
    if (
      historyBeforeParam !== null &&
      (!/^[1-9]\d*$/.test(historyBeforeParam) ||
        !Number.isSafeInteger(Number(historyBeforeParam)))
    ) {
      return Response.json({ error: 'Cursor phân trang không hợp lệ' }, { status: 400 });
    }

    // Lấy thống kê/version TRƯỚC khi đọc dữ liệu: nếu có thay đổi xen giữa,
    // lần poll sau sẽ thấy version khác và tải lại (không bao giờ bỏ sót).
    const stats = historyBeforeParam === null ? await getStats(cutoff) : null;

    // ===== Bảng Lịch sử in phiếu =====
    const hq = (sp.get('hq') || '').trim();
    const hWhere: string[] = [];
    const hArgs: string[] = [];
    if (hq) {
      const like = `%${escapeLike(hq)}%`;
      hWhere.push(
        `(LOWER(qr_code) LIKE LOWER(?) ESCAPE '\\' OR LOWER(scanned_at) LIKE LOWER(?) ESCAPE '\\')`
      );
      hArgs.push(like, like);
    }
    const historyFilterWhere = [...hWhere];
    const historyFilterArgs = [...hArgs];
    if (historyBeforeParam !== null) {
      hWhere.push('id < ?');
      hArgs.push(historyBeforeParam);
    }
    const historySql = `
      SELECT id, qr_code, quantity, scanned_at
      FROM lich_su_in_phieu
      ${hWhere.length > 0 ? `WHERE ${hWhere.join(' AND ')}` : ''}
      ORDER BY id DESC
      LIMIT ${HISTORY_PAGE_SIZE + 1}
    `;

    // ===== Bảng Phiếu lệnh chưa sản xuất (mỗi cột 1 bộ lọc) =====
    const pWhere: string[] = [];
    const pArgs: string[] = [];

    const mobileQuery = (sp.get('p_q') || '').trim();
    if (mobileQuery) {
      const like = `%${escapeLike(mobileQuery)}%`;
      pWhere.push(
        `(${PENDING_TEXT_COLUMNS.map((col) => `LOWER(CAST(${col} AS TEXT)) LIKE LOWER(?) ESCAPE '\\'`).join(
          ' OR '
        )})`
      );
      pArgs.push(...PENDING_TEXT_COLUMNS.map(() => like));
    }

    for (const col of PENDING_TEXT_COLUMNS) {
      const val = (sp.get(`p_${col}`) || '').trim();
      if (!val) continue;
      pWhere.push(`LOWER(CAST(${col} AS TEXT)) LIKE LOWER(?) ESCAPE '\\'`);
      pArgs.push(`%${escapeLike(val)}%`);
    }

    const overdueCond = `(COALESCE(scanned_at, '') <> '' AND scanned_at < ?)`;
    const timeFilter = sp.get('p_time');
    if (timeFilter === 'overdue') {
      pWhere.push(overdueCond);
      pArgs.push(cutoff);
    } else if (timeFilter === 'normal') {
      pWhere.push(`NOT ${overdueCond}`);
      pArgs.push(cutoff);
    }

    const pendingFilterWhere = [...pWhere];
    const pendingFilterArgs = [...pArgs];

    const pendingSql = `
      ${PENDING_SELECT}
      ${pWhere.length > 0 ? `WHERE ${pWhere.join(' AND ')}` : ''}
      ORDER BY id DESC
    `;

    const includeAggregate = historyBeforeParam === null;
    const [
      historyRes,
      pendingRes,
      historyAggregate,
      pendingAggregate,
    ] = await Promise.all([
      db.execute({ sql: historySql, args: hArgs }),
      historyBeforeParam === null
        ? db.execute({ sql: pendingSql, args: pArgs })
        : Promise.resolve({ rows: [] }),
      includeAggregate
        ? db.execute({
            sql: `
              SELECT COUNT(*) AS total, COALESCE(SUM(quantity), 0) AS quantityTotal
              FROM lich_su_in_phieu
              ${historyFilterWhere.length ? `WHERE ${historyFilterWhere.join(' AND ')}` : ''}
            `,
            args: historyFilterArgs,
          })
        : Promise.resolve({ rows: [] }),
      includeAggregate
        ? db.execute({
            sql: `
              SELECT COUNT(*) AS total, COALESCE(SUM(quantity), 0) AS quantityTotal
              FROM phieu_lenh_chua_san_xuat
              ${pendingFilterWhere.length ? `WHERE ${pendingFilterWhere.join(' AND ')}` : ''}
            `,
            args: pendingFilterArgs,
          })
        : Promise.resolve({ rows: [] }),
    ]);

    const historyHasMore = historyRes.rows.length > HISTORY_PAGE_SIZE;

    return Response.json(
      {
        history: historyRes.rows.slice(0, HISTORY_PAGE_SIZE),
        pending: pendingRes.rows,
        permissions,
        currentMonth: formatNowLocal().slice(0, 7),
        historyHasMore,
        ...(includeAggregate
          ? {
              historyMatchTotal: Number(historyAggregate.rows[0]?.total ?? 0),
              historyQuantityTotal: Number(historyAggregate.rows[0]?.quantityTotal ?? 0),
              pendingMatchTotal: Number(pendingAggregate.rows[0]?.total ?? 0),
              pendingQuantityTotal: Number(pendingAggregate.rows[0]?.quantityTotal ?? 0),
            }
          : {}),
        ...(stats
          ? {
              historyTotal: stats.historyTotal,
              pendingTotal: stats.pendingTotal,
              overdueTotal: stats.overdueTotal,
              v: `${stats.v}|${permissionVersion}`,
            }
          : {}),
      },
      { headers: NO_STORE }
    );
  } catch (error) {
    console.error('GET lenh-san-xuat error:', error);
    return Response.json(
      { error: 'Không tải được dữ liệu lệnh sản xuất' },
      { status: 500, headers: NO_STORE }
    );
  }
}

export async function POST(request: Request) {
  try {
    const authorization = await authorizeProductionRequest(request, 'add');
    if (!authorization.ok) return authorization.response;

    await initDatabase();
    await ensureLayoutBundleCache();
    const body = await request.json();
    const qrCode = String(body?.qr_code ?? '').trim();

    if (!qrCode) {
      return Response.json({ error: 'Vui lòng quét hoặc nhập mã QR' }, { status: 400 });
    }

    // 1. Kiểm tra trùng mã QR (độc nhất)
    const dupRes = await db.execute({
      sql: 'SELECT id FROM lich_su_in_phieu WHERE qr_code = ? LIMIT 1',
      args: [qrCode],
    });
    if (dupRes.rows.length > 0) {
      return Response.json(
        { error: `Mã QR "${qrCode}" đã tồn tại trong lịch sử in phiếu` },
        { status: 409 }
      );
    }
    const hqDuplicate = await db.execute({
      sql: 'SELECT 1 FROM layout_tong_btp_hq WHERE qr_code = ? LIMIT 1',
      args: [qrCode],
    });
    if (hqDuplicate.rows.length > 0) {
      return Response.json(
        { error: `Mã QR "${qrCode}" đang được quản lý trong tồn kho BTP HQ` },
        { status: 409 }
      );
    }

    // 2. Tách mã QR theo "/" và kiểm tra đủ 3 thành phần chính
    const parts = qrCode.split('/').map((p) => p.trim());
    const mainParts = parts.filter((p) => p !== '');
    if (mainParts.length < 3 || parts.length < 3 || !parts[0] || !parts[1] || !parts[2]) {
      return Response.json(
        {
          error:
            'Mã QR tách theo "/" không đủ 3 thành phần chính (cần đủ 3 phần: ví dụ A/B/C)',
        },
        { status: 400 }
      );
    }

    const firstItem = parts[0];
    const quantity = Number(parts[2]);
    if (!/^\d+$/.test(parts[2]) || !Number.isSafeInteger(quantity) || quantity <= 0) {
      return Response.json(
        { error: 'Phần thứ ba của mã QR phải là số lượng nguyên lớn hơn 0' },
        { status: 400 }
      );
    }

    // 3. Tìm trong bảng sublist ở trường maday bằng item đầu tiên
    const subRes = await db.execute({
      sql: `
        SELECT
          tensanpham, daydien, chieudai,
          gctera, gcseala, gcterb, gcsealb,
          tera, seala, terb, sealb, tg, gc
        FROM sublist
        WHERE LOWER(TRIM(maday)) = LOWER(?)
        ORDER BY id ASC
        LIMIT 1
      `,
      args: [firstItem],
    });

    const subRow: Record<string, any> = subRes.rows[0] || {};
    const scannedAt = formatNowLocal();
    const insertHistorySql =
      'INSERT INTO lich_su_in_phieu (qr_code, quantity, scanned_at) VALUES (?, ?, ?)';

    const insertPendingSql = `
      INSERT INTO phieu_lenh_chua_san_xuat (
        qr_code, quantity, tensanpham, daydien, chieudai,
        gctera, gcseala, gcterb, gcsealb,
        tera, seala, terb, sealb, tg, gc, scanned_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `;

    const pendingArgs = [
      qrCode,
      quantity,
      String(subRow.tensanpham ?? ''),
      String(subRow.daydien ?? ''),
      String(subRow.chieudai ?? ''),
      String(subRow.gctera ?? ''),
      String(subRow.gcseala ?? ''),
      String(subRow.gcterb ?? ''),
      String(subRow.gcsealb ?? ''),
      String(subRow.tera ?? ''),
      String(subRow.seala ?? ''),
      String(subRow.terb ?? ''),
      String(subRow.sealb ?? ''),
      String(subRow.tg ?? ''),
      String(subRow.gc ?? ''),
      scannedAt,
    ];

    await db.executeBatch([
      { sql: insertHistorySql, args: [qrCode, quantity, scannedAt] },
      { sql: insertPendingSql, args: pendingArgs },
      ...getLayoutBundleCacheRefreshStatements(firstItem),
    ]);

    return Response.json(
      {
        ok: true,
        matchedSublist: subRes.rows.length > 0,
        firstItem,
        quantity,
        scanned_at: scannedAt,
      },
      { status: 201 }
    );
  } catch (error: any) {
    const msg = String(error?.message || '');
    if (msg.includes('UNIQUE constraint failed')) {
      return Response.json(
        { error: 'Mã QR đã tồn tại trong hệ thống' },
        { status: 409 }
      );
    }
    console.error('POST lenh-san-xuat error:', error);
    return Response.json(
      { error: 'Không lưu được dữ liệu quét QR' },
      { status: 500 }
    );
  }
}

export async function DELETE(request: Request) {
  try {
    const authorization = await authorizeProductionRequest(request);
    if (!authorization.ok) return authorization.response;

    await initDatabase();
    await ensureLayoutBundleCache();
    const url = new URL(request.url);
    const idParam = url.searchParams.get('id');
    const requestedQrCode = (url.searchParams.get('qr_code') || '').trim();
    const id = idParam === null ? null : Number(idParam);

    if (idParam !== null && (!Number.isSafeInteger(id) || Number(id) < 1)) {
      return Response.json({ error: 'ID cần xóa không hợp lệ' }, { status: 400 });
    }
    if (id === null && !requestedQrCode) {
      return Response.json({ error: 'Thiếu id hoặc qr_code để xóa' }, { status: 400 });
    }

    const found = await db.execute({
      sql: id !== null
        ? 'SELECT id, qr_code, scanned_at FROM lich_su_in_phieu WHERE id = ? LIMIT 1'
        : 'SELECT id, qr_code, scanned_at FROM lich_su_in_phieu WHERE qr_code = ? LIMIT 1',
      args: [id !== null ? id : requestedQrCode],
    });
    const historyItem = found.rows[0];
    if (!historyItem) {
      return Response.json({ error: 'Không tìm thấy mã QR trong lịch sử' }, { status: 404 });
    }

    const qrCode = String(historyItem.qr_code || '').trim();
    if (requestedQrCode && requestedQrCode !== qrCode) {
      return Response.json({ error: 'Mã QR không khớp với ID lịch sử' }, { status: 400 });
    }

    const scannedAt = String(historyItem.scanned_at || '');
    const recordMonth = scannedAt.match(/^(\d{4}-\d{2})/)?.[1];
    const currentMonth = formatNowLocal().slice(0, 7);
    const requiredAction = !recordMonth || recordMonth < currentMonth ? 'delete_old' : 'delete';
    const deleteAuthorization = await authorizeProductionRequest(request, requiredAction);
    if (!deleteAuthorization.ok) {
      return Response.json(
        {
          error:
            requiredAction === 'delete_old'
              ? 'Dữ liệu tháng trước chỉ Admin hoặc người có quyền xóa dữ liệu cũ mới được xóa'
              : 'Bạn chưa được cấp quyền xóa dữ liệu trong tháng này',
        },
        { status: 403 }
      );
    }

    const maday = qrCode.split('/')[0]?.trim() || '';
    await db.executeBatch([
      {
        sql: 'DELETE FROM lich_su_in_phieu WHERE id = ?',
        args: [historyItem.id],
      },
      {
        sql: 'DELETE FROM phieu_lenh_chua_san_xuat WHERE qr_code = ?',
        args: [qrCode],
      },
      {
        sql: 'DELETE FROM layout_tong_btp_inventory WHERE qr_code = ?',
        args: [qrCode],
      },
      {
        sql: 'DELETE FROM layout_tong_btp_hq WHERE qr_code = ?',
        args: [qrCode],
      },
      {
        sql: 'DELETE FROM layout_tong_btp_history WHERE qr_code = ?',
        args: [qrCode],
      },
      {
        sql: 'DELETE FROM layout_xoan_day_stock WHERE qr_code = ?',
        args: [qrCode],
      },
      {
        sql: 'DELETE FROM layout_xoan_day_history WHERE qr_code = ?',
        args: [qrCode],
      },
      ...getLayoutBundleCacheRefreshStatements(maday),
    ]);

    return Response.json({ ok: true, deletedQr: qrCode });
  } catch (error) {
    console.error('DELETE lenh-san-xuat error:', error);
    return Response.json(
      { error: 'Không xóa được dữ liệu phiếu lệnh' },
      { status: 500 }
    );
  }
}