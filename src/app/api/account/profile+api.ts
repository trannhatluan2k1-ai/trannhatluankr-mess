import { db, initDatabase } from '@/lib/db';
import { authorizeRequest } from '@/lib/server-auth';
import bcrypt from 'bcryptjs';

const NO_STORE = { 'Cache-Control': 'no-store' };
const USERNAME_PATTERN = /^[a-zA-Z0-9._@+-]{3,120}$/;

export async function GET(request: Request) {
  try {
    const authorization = await authorizeRequest(request);
    if (!authorization.ok) return authorization.response;
    await initDatabase();

    const result = await db.execute({
      sql: `
        SELECT id, username, display_name, role
        FROM users WHERE id = ? LIMIT 1
      `,
      args: [authorization.actor.id],
    });
    const user = result.rows[0];
    if (!user) return Response.json({ error: 'Không tìm thấy tài khoản' }, { status: 404 });

    return Response.json(
      {
        profile: {
          id: Number(user.id),
          username: String(user.username),
          displayName: String(user.display_name || user.username),
          isAdmin: String(user.role || 'user') === 'admin',
        },
      },
      { headers: NO_STORE }
    );
  } catch (error) {
    console.error('GET account profile error:', error);
    return Response.json(
      { error: 'Không tải được thông tin cá nhân' },
      { status: 500, headers: NO_STORE }
    );
  }
}

export async function PUT(request: Request) {
  try {
    const authorization = await authorizeRequest(request);
    if (!authorization.ok) return authorization.response;
    await initDatabase();

    const body = await request.json();
    const username = String(body?.username || '').trim().toLowerCase();
    const displayName = String(body?.displayName || '').trim();
    const newPassword = body?.newPassword;
    const currentPassword = body?.currentPassword;
    if (!USERNAME_PATTERN.test(username) || !displayName || displayName.length > 120) {
      return Response.json({ error: 'Tên đăng nhập hoặc tên người dùng không hợp lệ' }, { status: 400 });
    }
    if (
      newPassword !== undefined &&
      newPassword !== '' &&
      (typeof newPassword !== 'string' ||
        newPassword.length < 8 ||
        new TextEncoder().encode(newPassword).length > 72)
    ) {
      return Response.json({ error: 'Mật khẩu mới cần từ 8 đến 72 ký tự' }, { status: 400 });
    }

    const userResult = await db.execute({
      sql: 'SELECT username, password FROM users WHERE id = ? LIMIT 1',
      args: [authorization.actor.id],
    });
    const user = userResult.rows[0];
    if (!user) return Response.json({ error: 'Không tìm thấy tài khoản' }, { status: 404 });

    const changingPassword = typeof newPassword === 'string' && newPassword.length > 0;
    if (changingPassword) {
      if (typeof currentPassword !== 'string' || !currentPassword) {
        return Response.json({ error: 'Nhập mật khẩu hiện tại để xác nhận đổi mật khẩu' }, { status: 400 });
      }
      const currentPasswordMatches = await bcrypt.compare(
        currentPassword,
        String(user.password)
      );
      if (!currentPasswordMatches) {
        return Response.json({ error: 'Mật khẩu hiện tại không chính xác' }, { status: 403 });
      }
    }

    const oldUsername = String(user.username);
    const usernameChanged = oldUsername.toLowerCase() !== username;
    const passwordHash = changingPassword ? await bcrypt.hash(newPassword, 12) : null;
    await db.executeBatch([
      {
        sql: `
          UPDATE users
          SET username = ?, display_name = ?
          ${passwordHash ? ', password = ?, auth_version = auth_version + 1' : ''}
          WHERE id = ?
        `,
        args: [
          username,
          displayName,
          ...(passwordHash ? [passwordHash] : []),
          authorization.actor.id,
        ],
      },
      ...(usernameChanged
        ? [
            {
              sql: `
                INSERT OR IGNORE INTO user_permissions (username, resource, action)
                SELECT ?, resource, action FROM user_permissions WHERE username = ?
              `,
              args: [username, oldUsername],
            },
            { sql: 'DELETE FROM user_permissions WHERE username = ?', args: [oldUsername] },
          ]
        : []),
    ]);

    return Response.json(
      { ok: true, username, requiresRelogin: usernameChanged || changingPassword },
      { headers: NO_STORE }
    );
  } catch (error) {
    if (String(error instanceof Error ? error.message : error).includes('UNIQUE constraint failed')) {
      return Response.json({ error: 'Tên đăng nhập đã tồn tại' }, { status: 409 });
    }
    console.error('PUT account profile error:', error);
    return Response.json(
      { error: 'Không cập nhật được thông tin cá nhân' },
      { status: 500, headers: NO_STORE }
    );
  }
}
