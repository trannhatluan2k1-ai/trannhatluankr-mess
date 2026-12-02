import { db, initDatabase } from '@/lib/db';
import { authorizeProductionRequest } from '@/lib/server-auth';

// Phải giống hệt hàm getVersion trong ../route.ts
export async function GET(request: Request) {
  try {
    const authorization = await authorizeProductionRequest(request);
    if (!authorization.ok) return authorization.response;

    await initDatabase();

    const r = await db.execute(`
      SELECT
        (SELECT COUNT(*) FROM lich_su_in_phieu) AS hc,
        (SELECT COALESCE(MAX(id), 0) FROM lich_su_in_phieu) AS hm,
        (SELECT COALESCE(SUM(id), 0) FROM lich_su_in_phieu) AS hs,
        (SELECT COUNT(*) FROM phieu_lenh_chua_san_xuat) AS pc,
        (SELECT COALESCE(MAX(id), 0) FROM phieu_lenh_chua_san_xuat) AS pm,
        (SELECT COALESCE(SUM(id), 0) FROM phieu_lenh_chua_san_xuat) AS ps
    `);

    const x = r.rows[0] as any;
    const permissionResult = authorization.actor.isAdmin
      ? { rows: [] }
      : await db.execute({
          sql: `
            SELECT action FROM user_permissions
            WHERE username = ? AND resource = ?
          `,
          args: [authorization.actor.username, 'lenh-san-xuat'],
        });
    const permissionVersion = authorization.actor.isAdmin
      ? 'admin'
      : [...new Set(permissionResult.rows.map((row) => String(row.action)))].sort().join(',');
    const v = `${x.hc}-${x.hm}-${x.hs}|${x.pc}-${x.pm}-${x.ps}|${permissionVersion}`;

    return Response.json({ v }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('GET lenh-san-xuat/version error:', error);
    return Response.json(
      { error: 'version error' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } }
    );
  }
}