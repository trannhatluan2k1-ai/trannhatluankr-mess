import { db, initDatabase } from '@/lib/db';

export async function GET() {
  try {
    await initDatabase();
    const res = await db.execute(
      'SELECT id, code, product_name, quantity, status, created_by, created_at FROM production_logs ORDER BY id DESC'
    );
    return Response.json({ items: res.rows });
  } catch (error) {
    console.error(error);
    return Response.json({ error: 'Không tải được dữ liệu sản xuất' }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    await initDatabase();
    const { code, product_name, quantity, status, created_by } = await request.json();

    if (!code || !product_name) {
      return Response.json({ error: 'Thiếu mã lệnh hoặc tên sản phẩm' }, { status: 400 });
    }

    await db.execute({
      sql: `
        INSERT INTO production_logs (code, product_name, quantity, status, created_by)
        VALUES (?, ?, ?, ?, ?)
      `,
      args: [
        String(code).trim(),
        String(product_name).trim(),
        Number(quantity) || 0,
        String(status || 'Đang làm'),
        String(created_by || 'admin'),
      ],
    });

    return Response.json({ ok: true }, { status: 201 });
  } catch (error) {
    console.error(error);
    return Response.json({ error: 'Không lưu được dữ liệu sản xuất' }, { status: 500 });
  }
}