import { db } from '@/lib/db';
import { authorizeAdminRequest } from '@/lib/server-auth';

const RESOURCES = ['lenh-san-xuat', 'layout-tong-btp', 'layout-xoan-day'] as const;
type PermissionResource = (typeof RESOURCES)[number];
const ACTIONS_BY_RESOURCE = {
  'lenh-san-xuat': ['add', 'edit', 'delete', 'delete_old'],
  'layout-tong-btp': [
    'scan_layout',
    'delete_layout_history',
    'scan_hq',
    'scan_hq_complete',
    'delete_hq',
    'move_unplanned_in',
    'move_unplanned_out',
    'move_defective_in',
    'move_defective_out',
    'delete_unplanned',
    'delete_defective',
    'edit_orders',
    'delete_orders',
  ],
  'layout-xoan-day': [
    'xoan_scan_in',
    'xoan_scan_out',
    'xoan_delete_history',
    'xoan_edit_groups',
  ],
} as const;
type PermissionAction = (typeof ACTIONS_BY_RESOURCE)[PermissionResource][number];
const NO_STORE = { 'Cache-Control': 'no-store' };

function getResource(value: string | null): PermissionResource | null {
  const resource = value || 'lenh-san-xuat';
  return RESOURCES.includes(resource as PermissionResource)
    ? (resource as PermissionResource)
    : null;
}

export async function GET(request: Request) {
  try {
    const authorization = await authorizeAdminRequest(request);
    if (!authorization.ok) return authorization.response;
    const resource = getResource(new URL(request.url).searchParams.get('resource'));
    if (!resource) {
      return Response.json({ error: 'Phân khu phân quyền không hợp lệ' }, { status: 400 });
    }

    const [usersResult, permissionsResult] = await Promise.all([
      db.execute({
        sql: `
          SELECT DISTINCT u.username, u.role
          FROM users u
          JOIN user_departments ud ON ud.user_id = u.id
          WHERE ud.department = ?
          ORDER BY LOWER(u.username)
        `,
        args: ['san-xuat-cat-ep'],
      }),
      db.execute({
        sql: `
          SELECT username, action FROM user_permissions
          WHERE resource = ?
        `,
        args: [resource],
      }),
    ]);
    const actions = ACTIONS_BY_RESOURCE[resource] as readonly PermissionAction[];

    const permissionsByUser = new Map<string, PermissionAction[]>();
    for (const row of permissionsResult.rows) {
      const username = String(row.username).toLowerCase();
      const action = String(row.action);
      if (!actions.includes(action as PermissionAction)) continue;
      const permissions = permissionsByUser.get(username) || [];
      permissions.push(action as PermissionAction);
      permissionsByUser.set(username, permissions);
    }

    return Response.json(
      {
        users: usersResult.rows.map((row) => {
          const username = String(row.username).toLowerCase();
          return {
            username,
            isAdmin: String(row.role || 'user') === 'admin',
            actions: permissionsByUser.get(username) || [],
          };
        }),
        actions,
        resource,
      },
      { headers: NO_STORE }
    );
  } catch (error) {
    console.error('GET admin permissions error:', error);
    return Response.json(
      { error: 'Không tải được danh sách phân quyền' },
      { status: 500, headers: NO_STORE }
    );
  }
}

export async function PUT(request: Request) {
  try {
    const authorization = await authorizeAdminRequest(request);
    if (!authorization.ok) return authorization.response;

    const body = await request.json();
    const username = String(body?.username || '').trim().toLowerCase();
    const resource = getResource(
      typeof body?.resource === 'string' ? body.resource : null
    );
    const allowedActions: readonly string[] = resource ? ACTIONS_BY_RESOURCE[resource] : [];
    const actions = body?.actions;
    if (
      !username ||
      !resource ||
      !Array.isArray(actions) ||
      actions.some((action: unknown) => typeof action !== 'string' || !allowedActions.includes(action))
    ) {
      return Response.json({ error: 'Thông tin phân quyền không hợp lệ' }, { status: 400 });
    }
    const user = await db.execute({
      sql: `
        SELECT u.username, u.role FROM users u
        JOIN user_departments ud ON ud.user_id = u.id
        WHERE LOWER(u.username) = LOWER(?) AND ud.department = ?
        LIMIT 1
      `,
      args: [username, 'san-xuat-cat-ep'],
    });
    if (user.rows.length === 0) {
      return Response.json({ error: 'Không tìm thấy tài khoản sản xuất cắt ép' }, { status: 404 });
    }
    if (String(user.rows[0].role || 'user') === 'admin') {
      return Response.json({ error: 'Quyền Admin được cấp mặc định và không thể thay đổi' }, { status: 400 });
    }

    const uniqueActions = [...new Set(actions as PermissionAction[])];
    await db.executeBatch([
      {
        sql: 'DELETE FROM user_permissions WHERE username = ? AND resource = ?',
        args: [username, resource],
      },
      ...uniqueActions.map((action) => ({
        sql: `
          INSERT INTO user_permissions (username, resource, action)
          VALUES (?, ?, ?)
        `,
        args: [username, resource, action],
      })),
    ]);

    return Response.json(
      { ok: true, username, resource, actions: uniqueActions },
      { headers: NO_STORE }
    );
  } catch (error) {
    console.error('PUT admin permissions error:', error);
    return Response.json(
      { error: 'Không lưu được phân quyền' },
      { status: 500, headers: NO_STORE }
    );
  }
}
