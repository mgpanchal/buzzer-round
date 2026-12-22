import fs from 'node:fs';
import path from 'node:path';
import { BACKUP_DIR } from '@/lib/config';
import { json } from '@/lib/http';
import { guard } from '@/lib/session';
import { BACKUP_NAME } from '@/lib/store';

export async function GET(req: Request, ctx: { params: Promise<{ file: string }> }) {
  const g = await guard(req, false);
  if (g) return g;
  const { file } = await ctx.params;
  if (!BACKUP_NAME.test(file)) return json({ ok: false, message: 'Not found.' }, 404);
  const p = path.join(BACKUP_DIR, file);
  if (!fs.existsSync(p)) return json({ ok: false, message: 'Not found.' }, 404);
  return new Response(new Uint8Array(fs.readFileSync(p)), { headers: { 'Content-Type': 'application/octet-stream', 'Content-Disposition': `attachment; filename="${file}"`, 'Cache-Control': 'no-store' } });
}
