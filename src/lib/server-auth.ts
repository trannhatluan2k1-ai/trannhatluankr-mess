import { db, initDatabase } from '@/lib/db';
import { jwtVerify } from 'jose';

const jwtSecret = process.env.JWT_SECRET;
if (!jwtSecret) throw new Error('JWT_SECRET is required');
const secret = new TextEncoder().encode(jwtSecret);

export type ProductionAction = 'add' | 'edit' | 'delete' | 'delete_old';

type Actor = {
  id: number;
  username: string;
  department: string;
  isAdmin: boolean;
};

type AuthorizationResult =
  | { ok: true; actor: Actor }
  | { ok: false; response: Response };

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
  const result = await db.execute({
    sql: 'SELECT username, department, role FROM users WHERE id = ? LIMIT 1',
    args: [id],
  });
  const user = result.rows[0];
  if (
    !user ||
    String(user.username).trim().toLowerCase() !== username ||
    String(user.department || '') !== department
  ) {
    return {
      ok: false,
      response: Response.json({ error: 'Phiên đăng nhập không còn hợp lệ' }, { status: 401 }),
    };
  }
  if (department !== 'san-xuat-cat-ep') {
    return {
      ok: false,
      response: Response.json({ error: 'Tài khoản không thuộc bộ phận sản xuất cắt ép' }, { status: 403 }),
    };
  }

  const actor: Actor = {
    id,
    username,
    department,
    isAdmin: String(user.role || 'user') === 'admin',
  };
  if (resource && action && !actor.isAdmin) {
    const permission = await db.execute({
      sql: `
        SELECT 1 FROM user_permissions
        WHERE username = ? AND resource = ? AND action = ?
        LIMIT 1
      `,
      args: [username, resource, action],
    });
    if (permission.rows.length === 0) {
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
  const authorization = await authorizeProductionRequest(request);
  if (!authorization.ok) return authorization;
  if (!authorization.actor.isAdmin) {
    return {
      ok: false,
      response: Response.json({ error: 'Chỉ Admin mới được quản lý phân quyền' }, { status: 403 }),
    };
  }
  return authorization;
}
