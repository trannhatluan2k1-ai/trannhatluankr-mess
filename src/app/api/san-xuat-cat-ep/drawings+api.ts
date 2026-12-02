import { createRequire } from 'node:module';

const nodeRequire =
  typeof import.meta !== 'undefined' && import.meta.url
    ? createRequire(import.meta.url)
    : undefined;

const ALLOWED_EXTS = ['.pdf', '.png', '.jpg', '.jpeg', '.webp', '.tif', '.tiff'];

function getDrawingsDir(): string {
  if (!nodeRequire) return '';
  const fs = nodeRequire('node:fs');
  const path = nodeRequire('node:path');

  const rawDir = process.env.DRAWINGS_DIR || './data/drawings';
  const resolved = path.resolve(process.cwd(), rawDir);
  if (!fs.existsSync(resolved)) {
    fs.mkdirSync(resolved, { recursive: true });
  }
  return resolved;
}

export async function GET() {
  try {
    if (!nodeRequire) {
      return Response.json({ files: [] });
    }
    const fs = nodeRequire('node:fs');
    const path = nodeRequire('node:path');

    const dir = getDrawingsDir();
    const entries = fs.readdirSync(dir, { withFileTypes: true });

    const files = entries
      .filter((entry: any) => entry.isFile())
      .map((entry: any) => entry.name)
      .filter((name: string) =>
        ALLOWED_EXTS.includes(path.extname(name).toLowerCase())
      )
      .sort((a: string, b: string) => a.localeCompare(b, 'vi'));

    return Response.json({ files });
  } catch (error) {
    console.error('Load drawings error:', error);
    return Response.json(
      { error: 'Không thể đọc danh sách bản vẽ' },
      { status: 500 }
    );
  }
}