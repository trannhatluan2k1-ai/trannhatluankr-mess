import { db, initDatabase } from '@/lib/db';

export const SUBLIST_FIELDS = [
  'masp',
  'maday',
  'tensanpham',
  'daydien',
  'mauday',
  'tuota',
  'tuotb',
  'chieudai',
  'gctera',
  'gcseala',
  'gcterb',
  'gcsealb',
  'tera',
  'seala',
  'terb',
  'sealb',
  'tg',
  'gc',
] as const;

export async function GET(request: Request) {
  try {
    await initDatabase();
    const url = new URL(request.url);
    const maday = (url.searchParams.get('maday') || '').trim();

    if (maday) {
      const res = await db.execute({
        sql: `
          SELECT id, ${SUBLIST_FIELDS.join(', ')}
          FROM sublist
          WHERE LOWER(maday) LIKE LOWER(?)
          ORDER BY id ASC
        `,
        args: [`%${maday}%`],
      });
      return Response.json({ rows: res.rows });
    }

    const res = await db.execute(`
      SELECT id, ${SUBLIST_FIELDS.join(', ')}
      FROM sublist
      ORDER BY id ASC
    `);
    return Response.json({ rows: res.rows });
  } catch (error) {
    console.error('GET sublist error:', error);
    return Response.json({ error: 'Không tải được dữ liệu Sublist' }, { status: 500 });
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

    const placeholders = SUBLIST_FIELDS.map(() => '?').join(', ');
    const sql = `INSERT INTO sublist (${SUBLIST_FIELDS.join(', ')}) VALUES (${placeholders})`;
    const isLocalFile = (process.env.DB_URL || 'file:./data/dev.db').startsWith('file:');

    if (isLocalFile) {
      await db.execute('BEGIN TRANSACTION');
      try {
        for (const row of items) {
          const args = SUBLIST_FIELDS.map((field) => String(row?.[field] ?? '').trim());
          await db.execute({ sql, args });
        }
        await db.execute('COMMIT');
      } catch (err) {
        await db.execute('ROLLBACK');
        throw err;
      }
    } else {
      for (const row of items) {
        const args = SUBLIST_FIELDS.map((field) => String(row?.[field] ?? '').trim());
        await db.execute({ sql, args });
      }
    }

    return Response.json({ ok: true, count: items.length }, { status: 201 });
  } catch (error) {
    console.error('POST sublist error:', error);
    return Response.json({ error: 'Không thêm được dữ liệu Sublist' }, { status: 500 });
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

    const setClause = SUBLIST_FIELDS.map((f) => `${f} = ?`).join(', ');
    const sql = `UPDATE sublist SET ${setClause} WHERE id = ?`;
    const isLocalFile = (process.env.DB_URL || 'file:./data/dev.db').startsWith('file:');

    let updated = 0;
    if (isLocalFile) {
      await db.execute('BEGIN TRANSACTION');
      try {
        for (const r of rows) {
          if (!r?.id) continue;
          const args = [
            ...SUBLIST_FIELDS.map((field) => String(r?.[field] ?? '').trim()),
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
          ...SUBLIST_FIELDS.map((field) => String(r?.[field] ?? '').trim()),
          Number(r.id),
        ];
        await db.execute({ sql, args });
        updated += 1;
      }
    }

    return Response.json({ ok: true, updated });
  } catch (error) {
    console.error('PUT sublist error:', error);
    return Response.json({ error: 'Không cập nhật được Sublist' }, { status: 500 });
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

    await db.execute('DELETE FROM sublist');
    return Response.json({ ok: true, message: 'Đã xóa toàn bộ dữ liệu Sublist' });
  } catch (error) {
    console.error('DELETE sublist error:', error);
    return Response.json({ error: 'Không xóa được Sublist' }, { status: 500 });
  }
}