'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { Icon, type IconName } from '@/components/icons';
import { openProjector } from '@/lib/openProjector';
import type { MediaInfo } from '@/lib/questions';

/** Shared pieces of the settings pages. */

const NAV: { href: string; label: string; icon: IconName }[] = [
  { href: '/host/settings/questions/', label: 'Questions', icon: 'text' },
  { href: '/host/settings/teams/', label: 'Teams', icon: 'teams' },
  { href: '/host/settings/rules/', label: 'Rules and timers', icon: 'rules' },
  { href: '/host/settings/sounds/', label: 'Sounds', icon: 'sound' },
  { href: '/host/settings/shows/', label: 'Shows and backups', icon: 'shows' },
];

export function Shell({ children, badge }: { children: ReactNode; badge: string }) {
  const path = usePathname();
  return (
    <div className="app" style={{ display: 'flex', flexWrap: 'wrap', minHeight: '100vh' }}>
      <nav className="nav" aria-label="Settings" style={{ flex: '1 1 244px', maxWidth: 256, display: 'flex', flexDirection: 'column', gap: 5, padding: '22px 14px', background: 'var(--ink)', borderRight: '1px solid rgba(255,255,255,.12)' }}>
        <div style={{ padding: '2px 14px 18px' }}>
          <div style={{ fontWeight: 800, fontSize: 20, lineHeight: 1, letterSpacing: '.04em' }}>BUZZER <span style={{ color: 'var(--gold)' }}>ROUND</span></div>
          <p style={{ fontSize: 13, fontWeight: 600, letterSpacing: '.1em', textTransform: 'uppercase', color: '#ff8fc4', marginTop: 8 }}>Settings</p>
        </div>
        {NAV.map((n) => {
          const on = path.startsWith(n.href.replace(/\/$/, ''));
          return <Link key={n.href} href={n.href} className={on ? 'on' : undefined} aria-current={on ? 'page' : undefined}><Icon n={n.icon} />{n.label}{n.icon === 'text' && <span className="pill num" style={{ marginLeft: 'auto' }}>{badge}</span>}</Link>;
        })}
        <a href="/buzzer/host/" className="btn gold" style={{ marginTop: 22, minHeight: 50, justifyContent: 'center', color: '#1c0f3a' }}>Open the live show</a>
        <button type="button" className="btn" style={{ marginTop: 6 }} onClick={async () => { if (!(await openProjector())) alert('Your browser blocked the projector window. Allow pop-ups for this site, then try again.'); }}><Icon n="screen" s={18} />Open the projector</button>
      </nav>
      <main style={{ flex: '999 1 560px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16, padding: '24px 28px 30px' }}>{children}</main>
    </div>
  );
}

export function Head({ title, sub, children }: { title: ReactNode; sub?: ReactNode; children?: ReactNode }) {
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-end', gap: 12 }}>
      <div style={{ flex: '1 1 320px' }}>
        <h1 style={{ fontSize: 30, fontWeight: 800, lineHeight: 1.1 }}>{title}</h1>
        {sub && <p style={{ fontSize: 16, color: 'var(--mute)', marginTop: 4 }}>{sub}</p>}
      </div>
      {children}
    </div>
  );
}

export function Card({ title, children, style }: { title?: ReactNode; children: ReactNode; style?: CSSProperties }) {
  return (
    <section className="card" style={{ padding: '16px 18px', ...style }}>
      {title && <h2 className="h2" style={{ marginBottom: 11 }}>{title}</h2>}
      {children}
    </section>
  );
}

export const auto = (min: number, gap = 11): CSSProperties => ({ display: 'grid', gridTemplateColumns: `repeat(auto-fit, minmax(min(${min}px, 100%), 1fr))`, gap });

export function Toggle({ on, label, onChange }: { on: boolean; label: string; onChange: (on: boolean) => void }) {
  return <button type="button" className="tg" role="switch" aria-checked={on} aria-label={label} onClick={() => onChange(!on)} />;
}

/** A short message at the bottom of the page. */
export function useToast(): [ReactNode, (text: string, bad?: boolean) => void] {
  const [t, setT] = useState<{ text: string; bad: boolean } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const say = useCallback((text: string, bad = false) => {
    setT({ text, bad });
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setT(null), bad ? 6000 : 2800);
  }, []);
  return [t && <div className={`toast${t.bad ? ' bad' : ''}`} role={t.bad ? 'alert' : 'status'}>{t.text}</div>, say];
}

/** Asks before the page is left with unsaved changes. */
export function useLeaveGuard(dirty: boolean) {
  useEffect(() => {
    if (!dirty) return;
    const f = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', f);
    return () => window.removeEventListener('beforeunload', f);
  }, [dirty]);
}

type Reply<T> = T & { ok: boolean; message?: string };
export async function api<T = Record<string, unknown>>(url: string, method = 'GET', body?: unknown): Promise<Reply<T>> {
  try {
    const raw = body instanceof Blob;
    const r = await fetch(`/buzzer/api/admin/${url}`, { method, headers: body !== undefined && !raw ? { 'content-type': 'application/json' } : undefined, body: body === undefined ? undefined : raw ? body : JSON.stringify(body) });
    if (r.status === 401) location.href = '/buzzer/host/login/';
    return (await r.json().catch(() => ({ ok: false, message: `The server had a problem (${r.status}). Try again.` }))) as Reply<T>;
  } catch {
    return { ok: false, message: 'No connection to the server. Try again.' } as Reply<T>;
  }
}

export const mediaUrl = (id: string) => `/buzzer/api/media/${id}/`;
export const size = (n: number) => (n > 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
export function ago(iso: string) {
  const d = new Date(iso);
  const m = Math.round((Date.now() - d.getTime()) / 60_000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} minute${m === 1 ? '' : 's'} ago`;
  return d.toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false });
}

const EXT = { audio: ['mp3', 'm4a', 'aac', 'wav', 'ogg', 'opus'], video: ['mp4', 'm4v', 'webm', 'mov'], image: ['jpg', 'jpeg', 'png', 'webp', 'gif'] };
export const accept = (kinds: (keyof typeof EXT)[]) => kinds.flatMap((k) => EXT[k].map((e) => `.${e}`)).join(',');

/** Opens the file in this browser first: the projector uses the same browser, so what plays here plays there. */
async function measure(file: File): Promise<{ ms: number; w: number; h: number }> {
  const ext = file.name.split('.').at(-1)?.toLowerCase() ?? '';
  const url = URL.createObjectURL(file);
  try {
    if (EXT.image.includes(ext)) {
      const img = new Image();
      img.src = url;
      await img.decode().catch(() => Promise.reject(new Error(`This browser cannot open “${file.name}”. Save it as JPG or PNG and try again.`)));
      return { ms: 0, w: img.naturalWidth, h: img.naturalHeight };
    }
    const isVideo = EXT.video.includes(ext);
    if (!isVideo && !EXT.audio.includes(ext)) throw new Error(`“${file.name}” is not a song, video or picture this game can use. Use MP3, M4A, WAV, MP4, WebM, JPG or PNG.`);
    const v = document.createElement('video');
    v.preload = 'auto';
    v.muted = true;
    const help = isVideo ? `This browser cannot play “${file.name}”. Save it as an MP4 (H.264) and try again. Videos from an iPhone often need this.` : `This browser cannot play “${file.name}”. Save it as an MP3 and try again.`;
    await new Promise<void>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error(help)), 20_000);
      v.onloadeddata = () => (clearTimeout(t), resolve());
      v.onerror = () => (clearTimeout(t), reject(new Error(help)));
      v.src = url;
    });
    if (!Number.isFinite(v.duration)) {
      // Some recordings do not say how long they are until they are read to the end.
      await new Promise<void>((resolve) => {
        v.ondurationchange = () => Number.isFinite(v.duration) && resolve();
        v.currentTime = 1e7;
        setTimeout(resolve, 4000);
      });
    }
    if (!Number.isFinite(v.duration) || v.duration <= 0) throw new Error(help);
    return { ms: Math.round(v.duration * 1000), w: v.videoWidth, h: v.videoHeight };
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Checks and uploads one file, with progress (0-1). */
export async function upload(file: File, onProgress?: (p: number) => void): Promise<MediaInfo> {
  const m = await measure(file);
  const q = new URLSearchParams({ name: file.name, ms: String(m.ms), w: String(m.w), h: String(m.h) });
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open('POST', `/buzzer/api/admin/media/?${q}`);
    x.upload.onprogress = (e) => e.lengthComputable && onProgress?.(e.loaded / e.total);
    x.onload = () => {
      if (x.status === 401) location.href = '/buzzer/host/login/';
      try {
        const r = JSON.parse(x.responseText) as Reply<{ media: MediaInfo }>;
        if (r.ok) resolve(r.media);
        else reject(new Error(r.message || 'The upload did not work. Try again.'));
      } catch {
        reject(new Error(`The server refused the file (${x.status}).`));
      }
    };
    x.onerror = () => reject(new Error('The connection broke during the upload. Try again.'));
    x.send(file);
  });
}
