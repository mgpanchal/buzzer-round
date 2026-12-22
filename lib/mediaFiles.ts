import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { MEDIA_DIR } from './config';
import type { MediaKind } from './questions';

/** Uploaded files on disk: which types are accepted, how an upload is received, and where it is kept. */

export const TYPES: Record<string, { kind: MediaKind; mime: string }> = {
  mp3: { kind: 'audio', mime: 'audio/mpeg' }, m4a: { kind: 'audio', mime: 'audio/mp4' }, aac: { kind: 'audio', mime: 'audio/aac' },
  wav: { kind: 'audio', mime: 'audio/wav' }, ogg: { kind: 'audio', mime: 'audio/ogg' }, opus: { kind: 'audio', mime: 'audio/ogg' },
  mp4: { kind: 'video', mime: 'video/mp4' }, m4v: { kind: 'video', mime: 'video/mp4' }, webm: { kind: 'video', mime: 'video/webm' }, mov: { kind: 'video', mime: 'video/quicktime' },
  jpg: { kind: 'image', mime: 'image/jpeg' }, jpeg: { kind: 'image', mime: 'image/jpeg' }, png: { kind: 'image', mime: 'image/png' }, webp: { kind: 'image', mime: 'image/webp' }, gif: { kind: 'image', mime: 'image/gif' },
};
export const MAX_BYTES: Record<MediaKind, number> = { audio: 40 * 1024 * 1024, video: 250 * 1024 * 1024, image: 20 * 1024 * 1024 };

export function typeFor(name: string): { ext: string; kind: MediaKind; mime: string } | null {
  const ext = path.extname(name).slice(1).toLowerCase();
  const t = TYPES[ext];
  return t ? { ext: ext === 'jpeg' ? 'jpg' : ext, ...t } : null;
}

/** Checks the first bytes, so a renamed file of another type is refused. */
export function looksRight(kind: MediaKind, ext: string, head: Buffer): boolean {
  const s = (a: number, b: number) => head.subarray(a, b).toString('latin1');
  if (kind === 'image') {
    if (ext === 'jpg') return head[0] === 0xff && head[1] === 0xd8;
    if (ext === 'png') return s(1, 4) === 'PNG';
    if (ext === 'webp') return s(0, 4) === 'RIFF' && s(8, 12) === 'WEBP';
    return ext === 'gif' && s(0, 3) === 'GIF';
  }
  if (ext === 'mp3') return s(0, 3) === 'ID3' || (head[0] === 0xff && (head[1] & 0xe0) === 0xe0);
  if (ext === 'wav') return s(0, 4) === 'RIFF' && s(8, 12) === 'WAVE';
  if (ext === 'ogg' || ext === 'opus') return s(0, 4) === 'OggS';
  if (ext === 'webm') return head[0] === 0x1a && head[1] === 0x45 && head[2] === 0xdf && head[3] === 0xa3;
  if (ext === 'aac') return head[0] === 0xff && (head[1] & 0xf0) === 0xf0;
  // mp4, m4a, m4v, mov: an ISO media box ("ftyp", or "moov"/"wide"/"free" first in older files)
  return ['ftyp', 'moov', 'wide', 'free', 'mdat'].includes(s(4, 8));
}

/** Streams an upload to a temporary file while hashing it, refusing anything over the limit. */
export async function receive(body: ReadableStream<Uint8Array>, limit: number): Promise<{ tmp: string; size: number; sha256: string; head: Buffer }> {
  fs.mkdirSync(MEDIA_DIR, { recursive: true });
  const tmp = path.join(MEDIA_DIR, `.upload-${crypto.randomBytes(8).toString('hex')}`);
  const fd = await fs.promises.open(tmp, 'w');
  const hash = crypto.createHash('sha256');
  let size = 0;
  let head = Buffer.alloc(0);
  const reader = body.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) throw new Error(`The file is larger than ${Math.round(limit / 1024 / 1024)} MB.`);
      if (head.length < 32) head = Buffer.concat([head, Buffer.from(value.subarray(0, 32 - head.length))]);
      hash.update(value);
      await fd.writeFile(value);
    }
    await fd.close();
    return { tmp, size, sha256: hash.digest('hex'), head };
  } catch (e) {
    await fd.close().catch(() => undefined);
    fs.rmSync(tmp, { force: true });
    await reader.cancel().catch(() => undefined);
    throw e;
  }
}

export function storeFile(tmp: string, id: string, ext: string): string {
  const name = `${id}.${ext}`;
  fs.renameSync(tmp, path.join(MEDIA_DIR, name));
  return name;
}

/** Half-finished uploads (the laptop closed mid-upload) are cleared at start-up. */
export function clearTemp() {
  try {
    for (const f of fs.readdirSync(MEDIA_DIR)) if (f.startsWith('.upload-')) fs.rmSync(path.join(MEDIA_DIR, f), { force: true });
  } catch {
    /* no media yet */
  }
}

/** A "Range: bytes=a-b" header for a file of `size` bytes. null = send it all, 'bad' = cannot be satisfied. */
export function parseRange(header: string | null, size: number): { start: number; end: number } | null | 'bad' {
  if (!header) return null;
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!m || (!m[1] && !m[2])) return null;
  let start: number;
  let end: number;
  if (!m[1]) {
    start = Math.max(0, size - Number(m[2]));
    end = size - 1;
  } else {
    start = Number(m[1]);
    end = m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
  }
  return start >= size || start > end ? 'bad' : { start, end };
}
