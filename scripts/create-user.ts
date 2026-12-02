import bcrypt from 'bcryptjs';
import { db, initDatabase } from '../src/lib/db';

try {
  process.loadEnvFile('.env');
} catch {
  // Bỏ qua nếu không có file .env
}

async function upsertUser(username: string, plainPassword: string, department: string) {
  await initDatabase();
  const hash = await bcrypt.hash(plainPassword, 10);
  const cleanUser = username.trim().toLowerCase();

  await db.execute({
    sql: `
      INSERT INTO users (username, password, department)
      VALUES (?, ?, ?)
      ON CONFLICT(username) DO UPDATE SET
        password = excluded.password,
        department = excluded.department
    `,
    args: [cleanUser, hash, department],
  });

  console.log(`Đã cấp tài khoản: [${cleanUser}] | Bộ phận: [${department}]`);
}

const username = process.env.BOOTSTRAP_USERNAME;
const password = process.env.BOOTSTRAP_PASSWORD;
const department = process.env.BOOTSTRAP_DEPARTMENT;
if (!username || !password || !department) {
  throw new Error('BOOTSTRAP_USERNAME, BOOTSTRAP_PASSWORD, and BOOTSTRAP_DEPARTMENT are required');
}

upsertUser(username, password, department)
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });