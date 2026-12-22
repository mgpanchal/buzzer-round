import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { MEDIA_DIR } from '@/lib/config';
import { db } from '@/lib/db';
import { json } from '@/lib/http';
import { parseRange } from '@/lib/mediaFiles';
import { guard } from '@/lib/session';
import { getMedia } from '@/lib/store';

/**
 * GET /buzzer/api/media/<id>/: a clip or picture, only for the signed-in host laptop (its projector window
 * included), so nobody can listen to a question before it is asked. Byte ranges let videos seek. A file never
 * changes under its id, so the browser may keep it.
 */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const g = await guard(req, false);
  if (g) return g;
  const m = getMedia(db(), (await ctx.params).id);
  if (!m) return json({ ok: false, message: 'No such file.' }, 404);
  const file = path.join(MEDIA_DIR, path.basename(m.file));
  let size: number;
  try {
    size = fs.statSync(file).size;
  } catch {
    return json({ ok: false, message: 'The file is missing on the server. Upload it again.' }, 404);
  }
  const headers: Record<string, string> = { 'Content-Type': m.mime, 'Accept-Ranges': 'bytes', 'Cache-Control': 'private, max-age=31536000, immutable', 'X-Content-Type-Options': 'nosniff' };
  const r = parseRange(req.headers.get('range'), size);
  if (r === 'bad') return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
  const { start, end } = r ?? { start: 0, end: size - 1 };
  const stream = fs.createReadStream(file, { start, end });
  req.signal.addEventListener('abort', () => stream.destroy());
  headers['Content-Length'] = String(end - start + 1);
  if (r) headers['Content-Range'] = `bytes ${start}-${end}/${size}`;
  return new Response(Readable.toWeb(stream) as ReadableStream, { status: r ? 206 : 200, headers });
}
