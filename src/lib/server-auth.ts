import { db, initDatabase } from '@/lib/db';
import { isDepartmentId } from '@/lib/departments';
import { jwtVerify } from 'jose';

const jwtSecret = process.env.JWT_SECRET;
if (!jwtSecret) throw new Error('JWT_SECRET is required');
const secret = new TextEncoder().encode(jwtSecret);

export type ProductionAction =
  | 'add'
  | 'edit'
  | 'delete'
  | 'delete_old'
  | 'scan_layout'
  | 'delete_layout_history'
  | 'scan_hq'
  | 'scan_hq_complete'
  | 'delete_hq'
  | 'move_unplanned_in'
  | 'move_unplanned_out'
  | 'move_defective_in'
  | 'move_defective_out'
  | 'delete_unplanned'
  | 'delete_defective'
  | 'edit_orders'
  | 'delete_orders'
  | 'xoan_scan_in'
  | 'xoan_scan_out'
  | 'xoan_delete_history'
  | 'xoan_edit_groups';
const RESOURCE_DEPARTMENTS: Record<string, string> = {
  'lenh-san-xuat': 'san-xuat-cat-ep',
  'layout-tong-btp': 'san-xuat-cat-ep',
  'layout-xoan-day': 'san-xuat-cat-ep',
};

type Actor = {
  id: number;
  username: string;
  department: string;
  isAdmin: boolean;
  displayName: string;
};

type AuthorizationResult =
  | { ok: true; actor: Actor }
  | { ok: false; response: Response };

export async function hasActionPermission(
  username: string,
  isAdmin: boolean,
  resource: string,
  action: ProductionAction
): Promise<boolean> {
  if (isAdmin) return true;
  const permission = await db.execute({
    sql: `
      SELECT 1 FROM user_permissions
      WHERE username = ? AND resource = ? AND action = ?
      LIMIT 1
    `,
    args: [username, resource, action],
  });
  return permission.rows.length > 0;
}

export async function authorizeRequest(
  request: Request,
  resource?: string,
  action?: ProductionAction
): Promise<AuthorizationResult> {
  if (action && !resource) {
    throw new Error('A resource is required when checking an action permission');
  }

  const authorization = request.headers.get('authorization') || '';
  const token = authorization.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!token) {
    return {
      ok: false,
      response: Response.json({ error: 'Vui lòng đăng nhập để tiếp tục' }, { status: 401 }),
    };
  }

  let payload: Awaited<ReturnType<typeof jwtVerify>>['payload'];
  try {
    ({ payload } = await jwtVerify(token, secret));
  } catch {
    return {
      ok: false,
      response: Response.json({ error: 'Phiên đăng nhập không hợp lệ hoặc đã hết hạn' }, { status: 401 }),
    };
  }

  const id = Number(payload.userId);
  const username = String(payload.username || '').trim().toLowerCase();
  const department = String(payload.department || '');
  if (!Number.isSafeInteger(id) || id < 1 || !username) {
    return {
      ok: false,
      response: Response.json({ error: 'Phiên đăng nhập không hợp lệ hoặc đã hết hạn' }, { status: 401 }),
    };
  }

  await initDatabase();
  if (!isDepartmentId(department)) {
    return {
      ok: false,
      response: Response.json({ error: 'Bộ phận đăng nhập không hợp lệ' }, { status: 403 }),
    };
  }
  const result = await db.execute({
    sql: `
      SELECT username, department, role, display_name, is_locked, auth_version
      FROM users WHERE id = ? LIMIT 1
    `,
    args: [id],
  });
  const user = result.rows[0];
  if (
    !user ||
    String(user.username).trim().toLowerCase() !== username
  ) {
    return {
      ok: false,
      response: Response.json({ error: 'Phiên đăng nhập không còn hợp lệ' }, { status: 401 }),
    };
  }
  if (Number(user.is_locked) === 1) {
    return {
      ok: false,
      response: Response.json({ error: 'Tài khoản đang bị khóa. Vui lòng liên hệ Admin.' }, { status: 403 }),
    };
  }
  const tokenAuthVersion = payload.authVersion === undefined ? 0 : Number(payload.authVersion);
  if (tokenAuthVersion !== Number(user.auth_version || 0)) {
    return {
      ok: false,
      response: Response.json({ error: 'Mật khẩu hoặc thông tin tài khoản đã thay đổi. Vui lòng đăng nhập lại.' }, { status: 401 }),
    };
  }
  const isAdmin = String(user.role || 'user') === 'admin';
  if (!isAdmin) {
    const membership = await db.execute({
      sql: 'SELECT 1 FROM user_departments WHERE user_id = ? AND department = ? LIMIT 1',
      args: [id, department],
    });
    if (membership.rows.length === 0) {
      return {
        ok: false,
        response: Response.json({ error: 'Tài khoản chưa được cấp quyền vào bộ phận này' }, { status: 403 }),
      };
    }
  }
  if (resource && RESOURCE_DEPARTMENTS[resource] !== department) {
    return {
      ok: false,
      response: Response.json({ error: 'Tài khoản không được cấp quyền cho chức năng thuộc bộ phận này' }, { status: 403 }),
    };
  }

  const actor: Actor = {
    id,
    username,
    department,
    isAdmin,
    displayName: String(user.display_name || user.username),
  };
  if (resource && action && !actor.isAdmin) {
    if (!(await hasActionPermission(username, actor.isAdmin, resource, action))) {
      return {
        ok: false,
        response: Response.json({ error: 'Bạn chưa được cấp quyền thực hiện thao tác này' }, { status: 403 }),
      };
    }
  }

  return { ok: true, actor };
}

export async function authorizeProductionRequest(
  request: Request,
  action?: ProductionAction
): Promise<AuthorizationResult> {
  const authorization = await authorizeRequest(request, 'lenh-san-xuat', action);
  if (!authorization.ok) return authorization;
  if (authorization.actor.department !== 'san-xuat-cat-ep') {
    return {
      ok: false,
      response: Response.json({ error: 'Tài khoản không thuộc bộ phận sản xuất cắt ép' }, { status: 403 }),
    };
  }
  return authorization;
}

export async function authorizeAdminRequest(request: Request): Promise<AuthorizationResult> {
  const authorization = await authorizeRequest(request);
  if (!authorization.ok) return authorization;
  if (!authorization.actor.isAdmin) {
    return {
      ok: false,
      response: Response.json({ error: 'Chỉ Admin mới được thực hiện thao tác quản trị' }, { status: 403 }),
    };
  }
  return authorization;
}
