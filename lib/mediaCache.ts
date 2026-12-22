'use client';

import { useEffect, useRef, useState } from 'react';

/**
 * The show's files on the projector laptop. Every clip and picture is downloaded once into the browser's own
 * storage (Cache API) before it is needed, so a slow or broken internet connection on the night cannot delay a
 * question. A file never changes under its address, so a stored copy is always right.
 */
const CACHE = 'buzzer-media-v1';
const urls = new Map<string, Promise<string>>();

async function store(): Promise<Cache | null> {
  try {
    return await caches.open(CACHE);
  } catch {
    return null; // private window: play from the network instead
  }
}

async function fetchFile(url: string, c: Cache | null): Promise<Response> {
  const hit = await c?.match(url);
  if (hit) return hit;
  const r = await fetch(url, { cache: 'no-store' });
  if (!r.ok) throw new Error(`The file could not be downloaded (${r.status}).`);
  if (c) {
    try {
      await c.put(url, r.clone());
    } catch {
      /* storage full: the file still plays, from memory */
    }
  }
  return r;
}

/** A local address for a file, downloading it first if this laptop does not have it yet. */
export function localUrl(url: string): Promise<string> {
  const known = urls.get(url);
  if (known) return known;
  const p = (async () => URL.createObjectURL(await (await fetchFile(url, await store())).blob()))();
  urls.set(url, p);
  p.catch(() => urls.delete(url));
  return p;
}

/** Keeps the laptop's copies complete: downloads what is missing (next questions first) and drops old files. */
export function useShowFiles(files: string[] | undefined, enabled: boolean): number {
  const [stored, setStored] = useState(0);
  const key = files?.join('|') ?? '';
  const run = useRef(0);
  useEffect(() => {
    if (!enabled || !files) return;
    const id = ++run.current;
    const alive = () => run.current === id;
    let retry: ReturnType<typeof setTimeout> | null = null;
    const go = async () => {
      const c = await store();
      if (!c || !alive()) return;
      const want = new Set(files);
      const have = new Set((await c.keys()).map((r) => new URL(r.url).pathname));
      for (const h of have) if (!want.has(h)) void c.delete(h);
      if (alive()) setStored(files.filter((f) => have.has(f)).length);
      let failed = false;
      for (const f of files) {
        if (!alive()) return;
        if (have.has(f)) continue;
        try {
          await fetchFile(f, c);
          have.add(f);
          if (alive()) setStored(files.filter((x) => have.has(x)).length);
        } catch {
          failed = true;
        }
      }
      if (failed && alive()) retry = setTimeout(() => void go(), 5000);
    };
    void go();
    return () => {
      if (retry) clearTimeout(retry);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` is the list's content; a new array with the same files changes nothing
  }, [key, enabled]);
  return stored;
}
