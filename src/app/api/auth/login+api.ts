import { db, initDatabase } from '@/lib/db';
import bcrypt from 'bcryptjs';
import { SignJWT } from 'jose';

const jwtSecret = process.env.JWT_SECRET;
if (!jwtSecret) throw new Error('JWT_SECRET is required');
const secret = new TextEncoder().encode(jwtSecret);

export async function POST(request: Request) {
  try {
    await initDatabase();
    const { username, password, department } = await request.json();

    if (!username || !password || !department) {
      return Response.json(
        { error: 'Vui lòng nhập đầy đủ tài khoản, mật khẩu và chọn bộ phận' },
        { status: 400 }
      );
    }

    const cleanUsername = String(username).trim().toLowerCase();
    const selectedDept = String(department).trim();

    const result = await db.execute({
      sql: 'SELECT id, username, password, department, role FROM users WHERE username = ?',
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

    const userDept = String(user.department || '');
    if (userDept && userDept !== selectedDept) {
      return Response.json(
        { error: 'Tài khoản này không thuộc bộ phận bạn đã chọn' },
        { status: 403 }
      );
    }

    const token = await new SignJWT({
      userId: user.id,
      username: user.username,
      department: selectedDept,
      role: user.role || 'user',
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