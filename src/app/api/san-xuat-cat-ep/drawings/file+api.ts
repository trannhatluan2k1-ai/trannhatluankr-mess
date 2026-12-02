import { createRequire } from 'node:module';

const nodeRequire =
  typeof import.meta !== 'undefined' && import.meta.url
    ? createRequire(import.meta.url)
    : undefined;

const MIME_MAP: Record<string, string> = {
  '.pdf': 'application/pdf',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.tif': 'image/tiff',
  '.tiff': 'image/tiff',
};

export async function GET(request: Request) {
  try {
    if (!nodeRequire) {
      return new Response('Unsupported runtime', { status: 500 });
    }

    const fs = nodeRequire('node:fs');
    const path = nodeRequire('node:path');

    const url = new URL(request.url);
    const rawName = url.searchParams.get('name') || '';
    const safeName = path.basename(rawName);

    if (!safeName || safeName !== rawName) {
      return new Response('Tên file không hợp lệ', { status: 400 });
    }

    const rawDir = process.env.DRAWINGS_DIR || './data/drawings';
    const baseDir = path.resolve(process.cwd(), rawDir);
    const fullPath = path.resolve(baseDir, safeName);

    if (!fullPath.startsWith(baseDir + path.sep) && fullPath !== baseDir) {
      return new Response('Truy cập bị từ chối', { status: 403 });
    }

    if (!fs.existsSync(fullPath)) {
      return new Response('Không tìm thấy bản vẽ', { status: 404 });
    }

    const ext = path.extname(safeName).toLowerCase();
    const contentType = MIME_MAP[ext] || 'application/octet-stream';
    const buffer: Buffer = fs.readFileSync(fullPath);

    return new Response(new Uint8Array(buffer), {
      status: 200,
      headers: {
        'Content-Type': contentType,
        'Content-Disposition': `inline; filename="${encodeURIComponent(safeName)}"`,
        'Cache-Control': 'no-store',
      },
    });
  } catch (error) {
    console.error('Serve drawing file error:', error);
    return new Response('Lỗi khi mở bản vẽ', { status: 500 });
  }
}