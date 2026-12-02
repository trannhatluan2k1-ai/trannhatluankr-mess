import { db, initDatabase } from '@/lib/db';

export const STANDARD_FIELDS = [
  'terminal',
  'tietdien',
  'daydien',
  'ma',
  'ch_min',
  'ch',
  'ch_max',
  'cw_min',
  'cw',
  'cw_max',
  'ih_min',
  'ih',
  'ih_max',
  'iw_min',
  'iw',
  'iw_max',
  'n',
] as const;

export async function GET(request: Request) {
  try {
    await initDatabase();
    const url = new URL(request.url);
    const q = (url.searchParams.get('q') || '').trim();

    if (q) {
      const res = await db.execute({
        sql: `
          SELECT id, ${STANDARD_FIELDS.join(', ')}
          FROM tieu_chuan_ep
          WHERE LOWER(ma) LIKE LOWER(?) OR LOWER(terminal) LIKE LOWER(?)
          ORDER BY id ASC
        `,
        args: [`%${q}%`, `%${q}%`],
      });
      return Response.json({ rows: res.rows });
    }

    const res = await db.execute(`
      SELECT id, ${STANDARD_FIELDS.join(', ')}
      FROM tieu_chuan_ep
      ORDER BY id ASC
    `);
    return Response.json({ rows: res.rows });
  } catch (error) {
    console.error('GET tieu-chuan-ep error:', error);
    return Response.json({ error: 'Không tải được dữ liệu Tiêu chuẩn ép' }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    await initDatabase();
    const body = await request.json();
    const items: Record<string, any>[] = Array.isArray(body?.items)
      ? body.items
      : body?.item
      ? [body.item]
      : [body];

    if (items.length === 0) {
      return Response.json({ error: 'Không có dữ liệu để thêm' }, { status: 400 });
    }

    const placeholders = STANDARD_FIELDS.map(() => '?').join(', ');
    const sql = `INSERT INTO tieu_chuan_ep (${STANDARD_FIELDS.join(', ')}) VALUES (${placeholders})`;
    const isLocalFile = (process.env.DB_URL || 'file:./data/dev.db').startsWith('file:');

    if (isLocalFile) {
      await db.execute('BEGIN TRANSACTION');
      try {
        for (const row of items) {
          const args = STANDARD_FIELDS.map((field) => String(row?.[field] ?? '').trim());
          await db.execute({ sql, args });
        }
        await db.execute('COMMIT');
      } catch (err) {
        await db.execute('ROLLBACK');
        throw err;
      }
    } else {
      for (const row of items) {
        const args = STANDARD_FIELDS.map((field) => String(row?.[field] ?? '').trim());
        await db.execute({ sql, args });
      }
    }

    return Response.json({ ok: true, count: items.length }, { status: 201 });
  } catch (error) {
    console.error('POST tieu-chuan-ep error:', error);
    return Response.json({ error: 'Không thêm được dữ liệu Tiêu chuẩn ép' }, { status: 500 });
  }
}

export async function PUT(request: Request) {
  try {
    await initDatabase();
    const body = await request.json();
    const rows: Record<string, any>[] = Array.isArray(body?.rows) ? body.rows : [];

    if (rows.length === 0) {
      return Response.json({ error: 'Không có dòng nào để cập nhật' }, { status: 400 });
    }

    const setClause = STANDARD_FIELDS.map((f) => `${f} = ?`).join(', ');
    const sql = `UPDATE tieu_chuan_ep SET ${setClause} WHERE id = ?`;
    const isLocalFile = (process.env.DB_URL || 'file:./data/dev.db').startsWith('file:');

    let updated = 0;
    if (isLocalFile) {
      await db.execute('BEGIN TRANSACTION');
      try {
        for (const r of rows) {
          if (!r?.id) continue;
          const args = [
            ...STANDARD_FIELDS.map((field) => String(r?.[field] ?? '').trim()),
            Number(r.id),
          ];
          await db.execute({ sql, args });
          updated += 1;
        }
        await db.execute('COMMIT');
      } catch (err) {
        await db.execute('ROLLBACK');
        throw err;
      }
    } else {
      for (const r of rows) {
        if (!r?.id) continue;
        const args = [
          ...STANDARD_FIELDS.map((field) => String(r?.[field] ?? '').trim()),
          Number(r.id),
        ];
        await db.execute({ sql, args });
        updated += 1;
      }
    }

    return Response.json({ ok: true, updated });
  } catch (error) {
    console.error('PUT tieu-chuan-ep error:', error);
    return Response.json({ error: 'Không cập nhật được Tiêu chuẩn ép' }, { status: 500 });
  }
}

export async function DELETE(request: Request) {
  try {
    await initDatabase();
    const url = new URL(request.url);
    const all = url.searchParams.get('all');

    if (all !== 'true') {
      return Response.json(
        { error: 'Thiếu xác nhận xóa toàn bộ (?all=true)' },
        { status: 400 }
      );
    }

    await db.execute('DELETE FROM tieu_chuan_ep');
    return Response.json({ ok: true, message: 'Đã xóa toàn bộ dữ liệu Tiêu chuẩn ép' });
  } catch (error) {
    console.error('DELETE tieu-chuan-ep error:', error);
    return Response.json({ error: 'Không xóa được Tiêu chuẩn ép' }, { status: 500 });
  }
}