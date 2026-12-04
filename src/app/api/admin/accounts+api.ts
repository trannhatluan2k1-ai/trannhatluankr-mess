import { db, initDatabase } from '@/lib/db';
import { DEPARTMENTS, isDepartmentId } from '@/lib/departments';
import { authorizeAdminRequest } from '@/lib/server-auth';
import bcrypt from 'bcryptjs';

const NO_STORE = { 'Cache-Control': 'no-store' };
const USERNAME_PATTERN = /^[a-zA-Z0-9._@+-]{3,120}$/;

function parseDepartments(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.length === 0) return null;
  const departments = [...new Set(value.map((item) => String(item)))];
  return departments.every(isDepartmentId) ? departments : null;
}

function validPassword(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length >= 8 &&
    new TextEncoder().encode(value).length <= 72
  );
}

export async function GET(request: Request) {
  try {
    const authorization = await authorizeAdminRequest(request);
    if (!authorization.ok) return authorization.response;
    await initDatabase();

    const result = await db.execute({
      sql: `
        SELECT
          u.id,
          u.username,
          u.display_name,
          u.role,
          u.is_locked,
          u.created_at,
          GROUP_CONCAT(ud.department, ',') AS departments
        FROM users u
        LEFT JOIN user_departments ud ON ud.user_id = u.id
        GROUP BY u.id
        ORDER BY CASE WHEN u.role = 'admin' THEN 0 ELSE 1 END, LOWER(u.username)
      `,
      args: [],
    });
    return Response.json(
      {
        users: result.rows.map((row) => ({
          id: Number(row.id),
          username: String(row.username),
          displayName: String(row.display_name || row.username),
          isAdmin: String(row.role || 'user') === 'admin',
          isLocked: Number(row.is_locked) === 1,
          departments: String(row.departments || '')
            .split(',')
            .filter(isDepartmentId),
          createdAt: String(row.created_at || ''),
        })),
        departments: DEPARTMENTS,
      },
      { headers: NO_STORE }
    );
  } catch (error) {
    console.error('GET admin accounts error:', error);
    return Response.json(
      { error: 'Không tải được danh sách tài khoản' },
      { status: 500, headers: NO_STORE }
    );
  }
}

export async function POST(request: Request) {
  try {
    const authorization = await authorizeAdminRequest(request);
    if (!authorization.ok) return authorization.response;
    await initDatabase();

    const body = await request.json();
    const username = String(body?.username || '').trim().toLowerCase();
    const password = body?.password;
    const departments = parseDepartments(body?.departments);
    if (!USERNAME_PATTERN.test(username) || !validPassword(password) || !departments) {
      return Response.json(
        { error: 'Tên đăng nhập, mật khẩu (ít nhất 8 ký tự) hoặc bộ phận không hợp lệ' },
        { status: 400 }
      );
    }

    const passwordHash = await bcrypt.hash(password, 12);
    const statements = [
      {
        sql: `
          INSERT INTO users (username, display_name, password, department, role)
          VALUES (?, ?, ?, ?, 'user')
        `,
        args: [username, username, passwordHash, departments[0]],
      },
      ...departments.map((department) => ({
        sql: `
          INSERT INTO user_departments (user_id, department)
          SELECT id, ? FROM users WHERE username = ?
        `,
        args: [department, username],
      })),
    ];
    await db.executeBatch(statements);
    return Response.json(
      { ok: true, username, departments },
      { status: 201, headers: NO_STORE }
    );
  } catch (error) {
    if (String(error instanceof Error ? error.message : error).includes('UNIQUE constraint failed')) {
      return Response.json({ error: 'Tên đăng nhập đã tồn tại' }, { status: 409 });
    }
    console.error('POST admin accounts error:', error);
    return Response.json(
      { error: 'Không thể tạo tài khoản' },
      { status: 500, headers: NO_STORE }
    );
  }
}

export async function PUT(request: Request) {
  try {
    const authorization = await authorizeAdminRequest(request);
    if (!authorization.ok) return authorization.response;
    await initDatabase();

    const body = await request.json();
    const id = Number(body?.id);
    const username = String(body?.username || '').trim().toLowerCase();
    const displayName = String(body?.displayName || '').trim();
    const password = body?.newPassword;
    if (
      !Number.isSafeInteger(id) ||
      id < 1 ||
      !USERNAME_PATTERN.test(username) ||
      !displayName ||
      displayName.length > 120 ||
      (password !== undefined && password !== '' && !validPassword(password))
    ) {
      return Response.json({ error: 'Thông tin tài khoản không hợp lệ' }, { status: 400 });
    }

    const targetResult = await db.execute({
      sql: 'SELECT id, username, role FROM users WHERE id = ? LIMIT 1',
      args: [id],
    });
    const target = targetResult.rows[0];
    if (!target) {
      return Response.json({ error: 'Không tìm thấy tài khoản' }, { status: 404 });
    }
    const isAdmin = String(target.role || 'user') === 'admin';
    const departments = isAdmin ? [] : parseDepartments(body?.departments);
    if (!isAdmin && !departments) {
      return Response.json({ error: 'Cần cấp ít nhất một bộ phận hợp lệ' }, { status: 400 });
    }
    const passwordHash =
      typeof password === 'string' && password !== '' ? await bcrypt.hash(password, 12) : null;
    const oldUsername = String(target.username);
    const statements: { sql: string; args: (string | number)[] }[] = [
      {
        sql: `
          UPDATE users
          SET username = ?, display_name = ?${isAdmin ? '' : ', department = ?'}
          ${passwordHash ? ', password = ?, auth_version = auth_version + 1' : ''}
          WHERE id = ?
        `,
        args: [
          username,
          displayName,
          ...(!isAdmin ? [departments![0]] : []),
          ...(passwordHash ? [passwordHash] : []),
          id,
        ],
      },
    ];
    if (!isAdmin) {
      statements.push(
        { sql: 'DELETE FROM user_departments WHERE user_id = ?', args: [id] },
        ...departments!.map((department) => ({
          sql: 'INSERT INTO user_departments (user_id, department) VALUES (?, ?)',
          args: [id, department],
        })),
        {
          sql: 'INSERT OR IGNORE INTO user_permissions (username, resource, action) SELECT ?, resource, action FROM user_permissions WHERE username = ?',
          args: [username, oldUsername],
        },
        { sql: 'DELETE FROM user_permissions WHERE username = ?', args: [oldUsername] }
      );
    }
    await db.executeBatch(statements);
    return Response.json(
      {
        ok: true,
        id,
        username,
        departments,
        requiresRelogin:
          authorization.actor.id === id &&
          (oldUsername.toLowerCase() !== username || Boolean(passwordHash)),
      },
      { headers: NO_STORE }
    );
  } catch (error) {
    if (String(error instanceof Error ? error.message : error).includes('UNIQUE constraint failed')) {
      return Response.json({ error: 'Tên đăng nhập đã tồn tại' }, { status: 409 });
    }
    console.error('PUT admin accounts error:', error);
    return Response.json(
      { error: 'Không thể cập nhật tài khoản' },
      { status: 500, headers: NO_STORE }
    );
  }
}

export async function PATCH(request: Request) {
  try {
    const authorization = await authorizeAdminRequest(request);
    if (!authorization.ok) return authorization.response;
    await initDatabase();

    const body = await request.json();
    const id = Number(body?.id);
    if (!Number.isSafeInteger(id) || id < 1 || typeof body?.isLocked !== 'boolean') {
      return Response.json({ error: 'Thông tin khóa tài khoản không hợp lệ' }, { status: 400 });
    }
    const target = await db.execute({
      sql: 'SELECT role FROM users WHERE id = ? LIMIT 1',
      args: [id],
    });
    if (target.rows.length === 0) {
      return Response.json({ error: 'Không tìm thấy tài khoản' }, { status: 404 });
    }
    if (String(target.rows[0].role || 'user') === 'admin') {
      return Response.json({ error: 'Không thể khóa hoặc mở khóa tài khoản Admin duy nhất' }, { status: 403 });
    }
    await db.execute({
      sql: 'UPDATE users SET is_locked = ?, auth_version = auth_version + 1 WHERE id = ?',
      args: [body.isLocked ? 1 : 0, id],
    });
    return Response.json({ ok: true, id, isLocked: body.isLocked }, { headers: NO_STORE });
  } catch (error) {
    console.error('PATCH admin accounts error:', error);
    return Response.json(
      { error: 'Không thể cập nhật trạng thái tài khoản' },
      { status: 500, headers: NO_STORE }
    );
  }
}

export async function DELETE(request: Request) {
  try {
    const authorization = await authorizeAdminRequest(request);
    if (!authorization.ok) return authorization.response;
    await initDatabase();

    const id = Number(new URL(request.url).searchParams.get('id'));
    if (!Number.isSafeInteger(id) || id < 1) {
      return Response.json({ error: 'Mã tài khoản không hợp lệ' }, { status: 400 });
    }
    const target = await db.execute({
      sql: 'SELECT username, role FROM users WHERE id = ? LIMIT 1',
      args: [id],
    });
    if (target.rows.length === 0) {
      return Response.json({ error: 'Không tìm thấy tài khoản' }, { status: 404 });
    }
    if (String(target.rows[0].role || 'user') === 'admin') {
      return Response.json({ error: 'Không thể xóa tài khoản Admin duy nhất' }, { status: 403 });
    }

    const username = String(target.rows[0].username);
    await db.executeBatch([
      { sql: 'DELETE FROM user_permissions WHERE username = ?', args: [username] },
      { sql: 'DELETE FROM user_departments WHERE user_id = ?', args: [id] },
      { sql: 'DELETE FROM users WHERE id = ?', args: [id] },
    ]);
    return Response.json({ ok: true, id }, { headers: NO_STORE });
  } catch (error) {
    console.error('DELETE admin accounts error:', error);
    return Response.json(
      { error: 'Không thể xóa tài khoản' },
      { status: 500, headers: NO_STORE }
    );
  }
}
