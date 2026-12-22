'use client';

import { useEffect, useRef, useState } from 'react';
import { localUrl } from '@/lib/mediaCache';
import type { MediaView } from '@/lib/protocol';
import { audioContext } from '@/lib/sound';
import { localNow } from '@/lib/useLive';

export type MediaState = 'none' | 'loading' | 'ready' | 'error';
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * Plays the question's song, dialogue or video. One player stays on the stage from the moment a question is
 * loaded until the next one, so the picture never blinks when the layout around it changes. Where it is in the
 * clip follows the server's clock (`at` and `pos`), so it starts together with the buzzers and stops dead at a press.
 */
export function ClipPlayer({ m, offset, level, preview, box, onState }: { m: MediaView; offset: number; level: number; preview: boolean; box: Box | null; onState: (id: string, s: MediaState) => void }) {
  const el = useRef<HTMLVideoElement>(null);
  const gain = useRef<{ node: GainNode; ctx: AudioContext } | null>(null);
  const [ready, setReady] = useState(false);
  const report = useRef(onState);
  useEffect(() => {
    report.current = onState;
  });

  // Load the file from this laptop's copy and stand ready at the first frame of the chosen part.
  useEffect(() => {
    const v = el.current;
    if (!v) return;
    let alive = true;
    const done = (s: MediaState) => {
      if (!alive) return;
      setReady(s === 'ready');
      report.current(m.id, s);
    };
    done('loading');
    const onError = () => done('error');
    const onSeeked = () => done('ready');
    const onMeta = () => {
      // Sound but no picture: this browser cannot show this video (an iPhone .mov, for example).
      if (m.kind === 'video' && box && v.videoWidth === 0) return done('error');
      v.currentTime = (m.startMs + m.pos) / 1000 + 0.001;
    };
    v.addEventListener('error', onError);
    v.addEventListener('loadeddata', onMeta, { once: true });
    v.addEventListener('seeked', onSeeked, { once: true });
    localUrl(m.url)
      .then((u) => {
        if (!alive) return;
        v.src = u;
        v.load();
      })
      .catch(() => done('error'));
    return () => {
      alive = false;
      v.pause();
      v.removeEventListener('error', onError);
      v.removeEventListener('loadeddata', onMeta);
      v.removeEventListener('seeked', onSeeked);
    };
    // Loaded once per question; where to play from is handled below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [m.id, m.url, m.kind, m.startMs]);

  const target = preview || m.muted ? 0 : (level / 100) * 10 ** (m.gainDb / 20);
  const targetRef = useRef(target);
  // Loudness and mute: at once, without touching the playback.
  useEffect(() => {
    targetRef.current = target;
    const g = gain.current;
    if (g) g.node.gain.setTargetAtTime(Math.max(0.0001, target), g.ctx.currentTime, 0.03);
    if (el.current) el.current.muted = preview || target === 0;
  }, [target, preview]);

  // Play, stop and jump as the server says.
  useEffect(() => {
    const v = el.current;
    if (!v || !ready) return;
    if (m.at === null) {
      v.pause();
      const t = (m.startMs + m.pos) / 1000;
      if (Math.abs(v.currentTime - t) > 0.12) v.currentTime = t;
      return;
    }
    let end: ReturnType<typeof setTimeout> | null = null;
    const begin = () => {
      const pos = m.pos + Math.max(0, localNow() + offset - m.at!);
      if (pos >= m.ms) return v.pause();
      const t = (m.startMs + pos) / 1000;
      if (Math.abs(v.currentTime - t) > 0.08) v.currentTime = t;
      const ctx = audioContext();
      if (!preview && ctx && !gain.current) {
        const node = ctx.createGain();
        ctx.createMediaElementSource(v).connect(node).connect(ctx.destination);
        gain.current = { node, ctx };
      }
      const g = gain.current;
      if (g) {
        const now = g.ctx.currentTime;
        const on = Math.max(0.0001, targetRef.current);
        g.node.gain.cancelScheduledValues(now);
        g.node.gain.setValueAtTime(m.fade && pos < 50 ? 0.0001 : on, now);
        if (m.fade && pos < 50) g.node.gain.exponentialRampToValueAtTime(on, now + 0.25);
      }
      v.muted = preview || targetRef.current === 0;
      void v.play().catch(() => undefined);
      end = setTimeout(() => {
        v.pause();
      }, m.ms - pos);
    };
    const wait = m.at - (localNow() + offset);
    const start = wait > 4 ? setTimeout(begin, wait) : null;
    if (!start) begin();
    return () => {
      if (start) clearTimeout(start);
      if (end) clearTimeout(end);
    };
    // `offset` only moves by a few ms while playing: the clip must not restart for that.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, m.at, m.pos, m.id, m.ms, m.startMs, m.fade, preview]);

  return (
    <div
      aria-hidden={!box}
      className={box ? 'frame' : undefined}
      style={box
        ? { position: 'absolute', zIndex: 3, left: box.x, top: box.y, width: box.w, height: box.h }
        : { position: 'absolute', width: 2, height: 2, left: 0, top: 0, opacity: 0, overflow: 'hidden', pointerEvents: 'none' }}
    >
      <video ref={el} playsInline preload="auto" disablePictureInPicture style={{ display: 'block', width: '100%', height: '100%', objectFit: 'contain', background: '#0a0718' }} />
      {box && m.hideBottom && <div aria-hidden="true" style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: '17%', background: '#0a0718' }} />}
    </div>
  );
}

const TILE_ORDER = [5, 9, 2, 8, 3, 0, 11, 6, 1, 10, 4, 7];

/** The question's picture: at once, tile by tile, zooming out or getting sharper. `p` = how much of it has appeared (0-1). */
export function PictureLayer({ m, p, box, onState }: { m: MediaView; p: number; box: Box | null; onState: (id: string, s: MediaState) => void }) {
  const [src, setSrc] = useState<string | null>(null);
  const report = useRef(onState);
  useEffect(() => {
    report.current = onState;
  });
  useEffect(() => {
    let alive = true;
    report.current(m.id, 'loading');
    localUrl(m.url)
      .then(async (u) => {
        const img = new Image();
        img.src = u;
        await img.decode();
        if (!alive) return;
        setSrc(u);
        report.current(m.id, 'ready');
      })
      .catch(() => alive && report.current(m.id, 'error'));
    return () => {
      alive = false;
    };
  }, [m.id, m.url]);
  if (!box || !src) return null;
  const open = Math.min(12, Math.floor(p * 12) + 1);
  const zoom = m.reveal === 'zoom' ? 1 + 4 * (1 - p) ** 2 : 1;
  const blur = m.reveal === 'blur' ? 34 * (1 - p) ** 1.5 : 0;
  return (
    <div className="frame" style={{ position: 'absolute', zIndex: 3, left: box.x, top: box.y, width: box.w, height: box.h }}>
      <img src={src} alt="" style={{ display: 'block', width: '100%', height: '100%', objectFit: 'contain', transformOrigin: `${m.focusX * 100}% ${m.focusY * 100}%`, transform: `scale(${zoom})`, filter: blur > 0.3 ? `blur(${blur}px)` : undefined, transition: 'transform .12s linear, filter .12s linear' }} />
      {m.reveal === 'tiles' && p < 1 && (
        <div aria-hidden="true" style={{ position: 'absolute', inset: 0, display: 'grid', gridTemplateColumns: 'repeat(4,1fr)', gridTemplateRows: 'repeat(3,1fr)' }}>
          {TILE_ORDER.map((_, i) => {
            const off = TILE_ORDER.indexOf(i) < open;
            return <span key={i} style={{ background: 'linear-gradient(160deg,#3a2a78,#140e2e)', boxShadow: 'inset 0 0 0 1px rgba(255,201,64,.4)', opacity: off ? 0 : 1, transform: off ? 'scale(.7)' : 'none', transition: 'opacity .35s, transform .35s' }} />;
          })}
        </div>
      )}
    </div>
  );
}
