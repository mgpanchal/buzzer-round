import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { MEDIA_DIR } from '@/lib/config';
import { db } from '@/lib/db';
import { json } from '@/lib/http';
import { looksRight, MAX_BYTES, receive, storeFile, typeFor } from '@/lib/mediaFiles';
import { guard } from '@/lib/session';
import { addMedia, audit, mediaBySha, newMediaId, publicMedia } from '@/lib/store';

const Q = z.object({ name: z.string().min(1).max(200), ms: z.coerce.number().min(0).max(6 * 3600_000), w: z.coerce.number().int().min(0).max(20_000), h: z.coerce.number().int().min(0).max(20_000) });

/** POST the file itself as the body, with its name and what the browser measured (?name=&ms=&w=&h=). */
export async function POST(req: Request) {
  const g = await guard(req);
  if (g) return g;
  const p = Q.safeParse(Object.fromEntries(new URL(req.url).searchParams));
  if (!p.success || !req.body) return json({ ok: false, message: 'Choose a file to upload.' }, 400);
  const { name, ms, w, h } = p.data;
  const t = typeFor(name);
  if (!t) return json({ ok: false, message: 'This kind of file does not work. Use MP3, M4A or WAV, MP4 or WebM, JPG, PNG or WebP.' }, 415);
  let got;
  try {
    got = await receive(req.body, MAX_BYTES[t.kind]);
  } catch (e) {
    return json({ ok: false, message: (e as Error).message || 'The upload stopped. Try again.' }, 413);
  }
  if (!got.size || !looksRight(t.kind, t.ext, got.head)) {
    fs.rmSync(got.tmp, { force: true });
    return json({ ok: false, message: `“${name}” is not a real ${t.ext.toUpperCase()} file.` }, 415);
  }
  const d = db();
  const same = mediaBySha(d, got.sha256, t.kind);
  if (same && same.name === name) {
    // The same file again: keep the one on disk, or put it back if it went missing there.
    const there = path.join(MEDIA_DIR, path.basename(same.file));
    if (fs.existsSync(there)) fs.rmSync(got.tmp, { force: true });
    else fs.renameSync(got.tmp, there);
    return json({ ok: true, media: publicMedia(same) });
  }
  const id = newMediaId();
  const m = addMedia(d, { id, kind: t.kind, name, file: storeFile(got.tmp, id, t.ext), mime: t.mime, size: got.size, sha256: got.sha256, durationMs: Math.round(ms), width: w, height: h });
  audit(d, 'host', `Uploaded ${t.kind} (${Math.round(got.size / 1024)} KB)`);
  return json({ ok: true, media: publicMedia(m) });
}
