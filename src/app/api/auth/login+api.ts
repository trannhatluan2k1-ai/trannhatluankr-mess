import { db, initDatabase } from '@/lib/db';
import { isDepartmentId } from '@/lib/departments';
import bcrypt from 'bcryptjs';
import { SignJWT } from 'jose';

const jwtSecret = process.env.JWT_SECRET;
if (!jwtSecret) throw new Error('JWT_SECRET is required');
const secret = new TextEncoder().encode(jwtSecret);

export async function POST(request: Request) {
  try {
    await initDatabase();
    const body = await request.json();
    const { username, password, department } = body || {};

    if (!username || !password || !department || !isDepartmentId(String(department))) {
      return Response.json(
        { error: 'Vui lòng nhập đầy đủ tài khoản, mật khẩu và chọn bộ phận' },
        { status: 400 }
      );
    }

    const cleanUsername = String(username).trim().toLowerCase();
    const selectedDept = String(department).trim();

    const result = await db.execute({
      sql: `
        SELECT id, username, password, department, role, is_locked, auth_version
        FROM users WHERE username = ?
      `,
      args: [cleanUsername],
    });

    const user = result.rows[0];
    if (!user) {
      return Response.json(
        { error: 'Tên tài khoản hoặc mật khẩu không đúng' },
        { status: 401 }
      );
    }

    const isValid = await bcrypt.compare(String(password), String(user.password));
    if (!isValid) {
      return Response.json(
        { error: 'Tên tài khoản hoặc mật khẩu không đúng' },
        { status: 401 }
      );
    }

    if (Number(user.is_locked) === 1) {
      return Response.json({ error: 'Tài khoản đang bị khóa. Vui lòng liên hệ Admin.' }, { status: 403 });
    }

    const isAdmin = String(user.role || 'user') === 'admin';
    const accessResult = isAdmin
      ? { rows: [{ department: selectedDept }] }
      : await db.execute({
          sql: 'SELECT department FROM user_departments WHERE user_id = ? AND department = ? LIMIT 1',
          args: [Number(user.id), selectedDept],
        });
    if (accessResult.rows.length === 0) {
      return Response.json(
        { error: 'Tài khoản chưa được cấp quyền vào bộ phận bạn đã chọn' },
        { status: 403 }
      );
    }

    const token = await new SignJWT({
      userId: user.id,
      username: user.username,
      department: selectedDept,
      role: user.role || 'user',
      authVersion: Number(user.auth_version) || 0,
    })
      .setProtectedHeader({ alg: 'HS256' })
      .setExpirationTime('7d')
      .sign(secret);

    return Response.json({
      token,
      user: {
        id: user.id,
        username: user.username,
        department: selectedDept,
        role: user.role || 'user',
      },
    });
  } catch (error) {
    console.error('Login error:', error);
    return Response.json({ error: 'Lỗi hệ thống khi đăng nhập' }, { status: 500 });
  }
}