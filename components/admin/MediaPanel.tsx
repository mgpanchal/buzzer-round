'use client';

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Icon } from '@/components/icons';
import { fmtTime, isClip, KIND_MEDIA, KIND_NOUN, playMs, CLIP_LONG_MS, type Kind, type MediaInfo, type MediaOpts } from '@/lib/questions';
import { accept, auto, Card, mediaUrl, size, upload } from './kit';

/** The file of a question: upload, choose the part that plays, and how it behaves on the projector. */

type Set = (p: Partial<MediaOpts>) => void;

/** "0:42.5" or "42.5" to ms; null when it cannot be read. */
function readTime(s: string): number | null {
  const m = /^(?:(\d+):)?(\d{1,4}(?:[.,]\d+)?)$/.exec(s.trim());
  return m ? Math.round((Number(m[1] ?? 0) * 60 + Number(m[2].replace(',', '.'))) * 1000) : null;
}

function TimeInput({ label, value, onSet, max }: { label: string; value: number; onSet: (ms: number) => void; max: number }) {
  const [draft, setDraft] = useState<string | null>(null);
  const bad = draft !== null && (readTime(draft) === null || readTime(draft)! > max + 100);
  const commit = () => {
    const t = draft === null ? null : readTime(draft);
    if (t !== null && t <= max + 100) onSet(Math.min(t, max));
    setDraft(null);
  };
  return (
    <label className="field" style={{ width: 104 }}>
      {label}
      <input className="inp num" inputMode="decimal" value={draft ?? fmtTime(value, true)} aria-invalid={bad} onChange={(e) => setDraft(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === 'Enter' && commit()} />
    </label>
  );
}

const peakCache = new Map<string, Float32Array>();
async function loadPeaks(m: MediaInfo, buckets = 1200): Promise<Float32Array | null> {
  const hit = peakCache.get(m.id);
  if (hit) return hit;
  if (m.size > 80 * 1024 * 1024) return null;
  const buf = await (await fetch(mediaUrl(m.id))).arrayBuffer();
  const audio = await new OfflineAudioContext(1, 1, 22050).decodeAudioData(buf);
  const ch = audio.getChannelData(0);
  const per = Math.max(1, Math.floor(ch.length / buckets));
  const out = new Float32Array(buckets);
  let max = 0.0001;
  for (let i = 0; i < buckets; i++) {
    let p = 0;
    for (let j = i * per; j < (i + 1) * per && j < ch.length; j += 4) p = Math.max(p, Math.abs(ch[j]));
    out[i] = p;
    max = Math.max(max, p);
  }
  for (let i = 0; i < buckets; i++) out[i] /= max;
  peakCache.set(m.id, out);
  return out;
}

/** Plays the chosen part the way the projector will: same start, end, loudness, fade and mute. */
function usePart(m: MediaInfo, o: MediaOpts, silent: boolean) {
  const el = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState(false);
  const [at, setAt] = useState(o.startMs ?? 0);
  const graph = useRef<{ ctx: AudioContext; gain: GainNode } | null>(null);
  const raf = useRef(0);
  const stop = useCallback(() => {
    el.current?.pause();
    cancelAnimationFrame(raf.current);
    setPlaying(false);
  }, []);
  useEffect(() => () => {
    cancelAnimationFrame(raf.current);
    void graph.current?.ctx.close().catch(() => undefined);
    graph.current = null;
  }, [m.id]);
  useEffect(() => {
    if (el.current) el.current.muted = silent;
  }, [silent]);
  const play = useCallback(() => {
    const v = el.current;
    if (!v) return;
    if (!graph.current) {
      const ctx = new AudioContext();
      const gain = ctx.createGain();
      ctx.createMediaElementSource(v).connect(gain).connect(ctx.destination);
      graph.current = { ctx, gain };
    }
    const { ctx, gain } = graph.current;
    void ctx.resume();
    const start = (o.startMs ?? 0) / 1000;
    const end = (o.endMs ?? m.durationMs) / 1000;
    const level = 10 ** (o.gainDb / 20);
    gain.gain.cancelScheduledValues(ctx.currentTime);
    gain.gain.setValueAtTime(o.fade ? 0.0001 : level, ctx.currentTime);
    if (o.fade) gain.gain.exponentialRampToValueAtTime(level, ctx.currentTime + 0.25);
    v.muted = silent;
    v.currentTime = start;
    const tick = () => {
      setAt(v.currentTime * 1000);
      if (v.currentTime >= end || v.ended) return stop();
      raf.current = requestAnimationFrame(tick);
    };
    void v.play().then(() => {
      setPlaying(true);
      raf.current = requestAnimationFrame(tick);
    }).catch(() => setPlaying(false));
  }, [m.durationMs, o.endMs, o.fade, o.gainDb, o.startMs, silent, stop]);
  const seek = (ms: number) => {
    if (el.current) el.current.currentTime = ms / 1000;
    setAt(ms);
  };
  return { el, playing, at, play, stop, seek };
}

function Trim({ m, o, set, at, playing, onPlay }: { m: MediaInfo; o: MediaOpts; set: Set; at: number; playing: boolean; onPlay: () => void }) {
  const start = o.startMs ?? 0;
  const end = o.endMs ?? m.durationMs;
  const len = end - start;
  const setStart = (ms: number) => ms < end - 400 && set({ startMs: ms > 30 ? Math.round(ms) : null });
  const setEnd = (ms: number) => ms > start + 400 && set({ endMs: ms < m.durationMs - 30 ? Math.round(ms) : null });
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-end', gap: 10, marginTop: 12 }}>
      <TimeInput label="Starts at" value={start} max={m.durationMs} onSet={setStart} />
      <button type="button" className="btn sm" style={{ minHeight: 44 }} onClick={() => setStart(at)} title="Start where the white line is">Start here</button>
      <TimeInput label="Ends at" value={end} max={m.durationMs} onSet={setEnd} />
      <button type="button" className="btn sm" style={{ minHeight: 44 }} onClick={() => setEnd(at)} title="End where the white line is">End here</button>
      <button type="button" className="btn line" onClick={onPlay}><Icon n={playing ? 'stop' : 'play'} s={16} />{playing ? 'Stop' : 'Play the part'}</button>
      <span className={`pill num ${len > CLIP_LONG_MS ? 'warn' : 'ok'}`} style={{ marginBottom: 9 }}>{(len / 1000).toFixed(1)} s{len > CLIP_LONG_MS ? ', 5 to 20 s works best' : ''}</span>
    </div>
  );
}

/** The waveform (or, for a video, a plain bar) with a start and an end to drag, and the white line. */
function TrimBar({ m, o, set, at, seek, wave }: { m: MediaInfo; o: MediaOpts; set: Set; at: number; seek: (ms: number) => void; wave: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const drag = useRef<'start' | 'end' | null>(null);
  const [peaks, setPeaks] = useState<{ id: string; p: Float32Array | null } | null>(null);
  const dur = Math.max(1, m.durationMs);
  const start = o.startMs ?? 0;
  const end = o.endMs ?? dur;
  useEffect(() => {
    if (!wave) return;
    let alive = true;
    loadPeaks(m).then((p) => alive && setPeaks({ id: m.id, p })).catch(() => alive && setPeaks({ id: m.id, p: null }));
    return () => {
      alive = false;
    };
  }, [m, wave]);
  const p = peaks?.id === m.id ? peaks.p : null;
  useEffect(() => {
    const c = canvas.current;
    if (!c || !wave) return;
    const k = devicePixelRatio;
    c.width = c.clientWidth * k;
    c.height = c.clientHeight * k;
    const g = c.getContext('2d')!;
    const bars = Math.floor(c.clientWidth / 4);
    for (let i = 0; i < bars; i++) {
      const t = ((i + 0.5) / bars) * dur;
      const h = Math.max(3, (p ? p[Math.min(p.length - 1, Math.floor((t / dur) * p.length))] : 0.2) * c.clientHeight * 0.9) * k;
      g.fillStyle = t >= start && t <= end ? '#ffc940' : 'rgba(255,255,255,.34)';
      g.fillRect(i * 4 * k, (c.height - h) / 2, 2.6 * k, h);
    }
  }, [p, start, end, dur, wave]);
  const timeAt = (x: number) => {
    const r = box.current!.getBoundingClientRect();
    return Math.round(Math.min(1, Math.max(0, (x - r.left) / r.width)) * dur);
  };
  const move = (which: 'start' | 'end', t: number) => {
    if (which === 'start' && t < end - 400) set({ startMs: t > 30 ? t : null });
    if (which === 'end' && t > start + 400) set({ endMs: t < dur - 30 ? t : null });
  };
  const handle = (which: 'start' | 'end', t: number) => (
    <button
      type="button"
      aria-label={`${which === 'start' ? 'Start' : 'End'}, ${fmtTime(t, true)}. Drag, or use the arrow keys.`}
      onPointerDown={(e) => { e.stopPropagation(); e.currentTarget.setPointerCapture(e.pointerId); drag.current = which; }}
      onPointerMove={(e) => drag.current === which && move(which, timeAt(e.clientX))}
      onPointerUp={() => (drag.current = null)}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => { const d = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0; if (d) { e.preventDefault(); move(which, Math.max(0, Math.min(dur, t + d * (e.shiftKey ? 1000 : 100)))); } }}
      style={{ position: 'absolute', top: 0, bottom: 0, left: `calc(${(t / dur) * 100}% - 8px)`, width: 16, border: 0, borderRadius: 6, background: '#ffc940', cursor: 'ew-resize', padding: 0, touchAction: 'none', zIndex: 2 }}
    />
  );
  return (
    <div ref={box} onClick={(e) => seek(timeAt(e.clientX))} style={{ position: 'relative', height: wave ? 106 : 40, borderRadius: 10, background: 'var(--ink)', cursor: 'pointer' }}>
      {wave ? <canvas ref={canvas} style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }} /> : <div style={{ position: 'absolute', top: 0, bottom: 0, left: `${(start / dur) * 100}%`, width: `${((end - start) / dur) * 100}%`, background: 'rgba(255,201,64,.35)' }} />}
      <span aria-hidden="true" style={{ position: 'absolute', top: 0, bottom: 0, left: `${(Math.min(at, dur) / dur) * 100}%`, width: 3, background: '#f6f1ff', pointerEvents: 'none', zIndex: 1 }} />
      {handle('start', start)}
      {handle('end', end)}
    </div>
  );
}

export function Radio({ name, on, onPick, title, sub }: { name: string; on: boolean; onPick: () => void; title: string; sub?: string }) {
  return (
    <label className={`opt${on ? ' on' : ''}`} style={{ cursor: 'pointer' }}>
      <input type="radio" name={name} checked={on} onChange={onPick} />
      <span>{title}{sub && <small style={{ display: 'block', fontSize: 14, color: 'var(--mute)' }}>{sub}</small>}</span>
    </label>
  );
}
function Check({ on, set, children }: { on: boolean; set: (on: boolean) => void; children: ReactNode }) {
  return <label style={{ display: 'flex', alignItems: 'center', gap: 9, fontSize: 15, minHeight: 44, cursor: 'pointer' }}><input type="checkbox" checked={on} onChange={(e) => set(e.target.checked)} style={{ width: 20, height: 20, flex: 'none', accentColor: '#ffc940' }} />{children}</label>;
}

/** Sound on or off, in two clear buttons. */
function VideoSound({ muted, set }: { muted: boolean; set: Set }) {
  const b = (on: boolean, label: string, icon: 'sound' | 'mute', pick: () => void) => (
    <button type="button" className="btn" aria-pressed={on} onClick={pick} style={{ minHeight: 52, ...(on ? { background: 'rgba(255,201,64,.18)', border: '2px solid var(--gold)', color: 'var(--goldt)', fontWeight: 700 } : {}) }}><Icon n={icon} s={19} />{label}</button>
  );
  return (
    <fieldset style={{ border: 0, margin: 0, padding: 0 }}>
      <legend className="lbl" style={{ padding: 0, marginBottom: 7 }}>Video sound</legend>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 8 }}>
        {b(!muted, 'Sound on', 'sound', () => set({ muted: false }))}
        {b(muted, 'Muted', 'mute', () => set({ muted: true }))}
      </div>
      <p style={{ fontSize: 14, color: 'var(--mute)', marginTop: 6 }}>{muted ? 'The teams only see the video.' : 'The teams hear the video too.'} You can change it live with the M key.</p>
    </fieldset>
  );
}

function ClipEditor({ kind, m, o, set }: { kind: Kind; m: MediaInfo; o: MediaOpts; set: Set }) {
  const video = kind === 'video';
  const { el, ...part } = usePart(m, o, video && o.muted);
  const toggle = () => (part.playing ? part.stop() : part.play());
  const options = (
    <>
      <label className="field" style={{ width: 170 }}>Loudness
        <select className="inp" value={o.gainDb} onChange={(e) => set({ gainDb: Number(e.target.value) })} disabled={video && o.muted}>
          <option value={-4}>Softer</option><option value={0}>Normal</option><option value={4}>A bit louder</option><option value={8}>Louder</option>
        </select>
      </label>
      <label className="field" style={{ width: 170 }}>Replays
        <select className="inp" value={o.replays ?? 'rules'} onChange={(e) => set({ replays: e.target.value === 'rules' ? null : Number(e.target.value) })}>
          <option value="rules">As in Rules</option><option value={0}>No replay</option><option value={1}>1 replay</option><option value={2}>2 replays</option><option value={3}>3 replays</option>
        </select>
      </label>
    </>
  );
  return (
    <>
      {video ? (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 18 }}>
          <div style={{ flex: '1 1 360px', minWidth: 0 }}>
            <div style={{ position: 'relative', aspectRatio: '16 / 9', borderRadius: 10, overflow: 'hidden', background: 'var(--ink)' }}>
              <video ref={el} src={mediaUrl(m.id)} preload="auto" playsInline onLoadedMetadata={(e) => (e.currentTarget.currentTime = (o.startMs ?? 0) / 1000 + 0.01)} style={{ width: '100%', height: '100%', objectFit: 'contain' }} />
              {o.hideBottom && <div style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: '17%', background: 'var(--ink)', display: 'grid', placeItems: 'center', fontSize: 14, color: 'var(--mute)' }}>Covered until the answer</div>}
            </div>
            <div style={{ marginTop: 12 }}><TrimBar m={m} o={o} set={set} at={part.at} seek={part.seek} wave={false} /></div>
          </div>
          <div style={{ flex: '1 1 270px', display: 'flex', flexDirection: 'column', gap: 12 }}>
            <VideoSound muted={o.muted} set={set} />
            <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>{options}</div>
            <div>
              <Check on={o.hideBottom} set={(on) => set({ hideBottom: on })}>Cover the bottom strip (captions can give it away)</Check>
              <Check on={o.playRest} set={(on) => set({ playRest: on })}>Play the rest with the answer</Check>
            </div>
          </div>
        </div>
      ) : (
        <>
          <video ref={el} src={mediaUrl(m.id)} preload="auto" playsInline style={{ display: 'none' }} />
          <TrimBar m={m} o={o} set={set} at={part.at} seek={part.seek} wave />
        </>
      )}
      <Trim m={m} o={o} set={set} at={part.at} playing={part.playing} onPlay={toggle} />
      <fieldset style={{ border: 0, margin: '14px 0 0', padding: 0 }}>
        <legend className="lbl" style={{ padding: 0, marginBottom: 7 }}>When can teams buzz?</legend>
        <div style={auto(260, 9)}>
          <Radio name="from" on={o.buzzFrom === 'start'} onPick={() => set({ buzzFrom: 'start' })} title="From the first second" sub={`A press stops the ${KIND_NOUN[kind]}`} />
          <Radio name="from" on={o.buzzFrom === 'end'} onPick={() => set({ buzzFrom: 'end' })} title={`Only after the ${KIND_NOUN[kind]} ends`} sub={video ? 'Everyone sees all of it' : 'Everyone hears all of it'} />
        </div>
      </fieldset>
      {!video && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px 20px', alignItems: 'flex-end', marginTop: 14 }}>
          {options}
          <Check on={o.fade} set={(on) => set({ fade: on })}>Soft start</Check>
          <Check on={o.playRest} set={(on) => set({ playRest: on })}>Play the rest with the answer</Check>
        </div>
      )}
    </>
  );
}

const TILE_ORDER = [5, 9, 2, 8, 3, 0, 11, 6, 1, 10, 4, 7];
function PictureEditor({ m, o, set }: { m: MediaInfo; o: MediaOpts; set: Set }) {
  const [p, setP] = useState(1);
  const raf = useRef(0);
  useEffect(() => () => cancelAnimationFrame(raf.current), []);
  const demo = () => {
    cancelAnimationFrame(raf.current);
    const t0 = performance.now();
    const step = (t: number) => {
      const x = Math.min(1, (t - t0) / o.revealMs);
      setP(x);
      if (x < 1) raf.current = requestAnimationFrame(step);
    };
    raf.current = requestAnimationFrame(step);
  };
  const open = Math.floor(p * 12) + 1;
  const pick = (reveal: MediaOpts['reveal']) => {
    cancelAnimationFrame(raf.current);
    setP(1);
    set({ reveal });
  };
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 18 }}>
      <div style={{ flex: '1 1 360px', minWidth: 0 }}>
        <div
          onClick={(e) => { if (o.reveal !== 'zoom') return; const r = e.currentTarget.getBoundingClientRect(); set({ focusX: +((e.clientX - r.left) / r.width).toFixed(2), focusY: +((e.clientY - r.top) / r.height).toFixed(2) }); }}
          style={{ position: 'relative', aspectRatio: '16 / 9', borderRadius: 10, overflow: 'hidden', background: 'var(--ink)', cursor: o.reveal === 'zoom' ? 'crosshair' : undefined }}
        >
          <img src={mediaUrl(m.id)} alt="The question's picture" style={{ width: '100%', height: '100%', objectFit: 'contain', display: 'block', transformOrigin: `${o.focusX * 100}% ${o.focusY * 100}%`, transform: o.reveal === 'zoom' ? `scale(${1 + 4 * (1 - p) ** 2})` : undefined, filter: o.reveal === 'blur' && p < 1 ? `blur(${18 * (1 - p) ** 1.5}px)` : undefined }} />
          {o.reveal === 'tiles' && p < 1 && <div aria-hidden="true" style={{ position: 'absolute', inset: 0, display: 'grid', gridTemplateColumns: 'repeat(4,1fr)', gridTemplateRows: 'repeat(3,1fr)' }}>{TILE_ORDER.map((_, i) => <span key={i} style={{ background: '#3a2a78', boxShadow: 'inset 0 0 0 1px rgba(255,201,64,.4)', opacity: TILE_ORDER.indexOf(i) < open ? 0 : 1 }} />)}</div>}
          {o.reveal === 'zoom' && p === 1 && <span aria-hidden="true" style={{ position: 'absolute', left: `calc(${o.focusX * 100}% - 16px)`, top: `calc(${o.focusY * 100}% - 16px)`, width: 32, height: 32, borderRadius: '50%', border: '4px solid #ffc940', boxShadow: '0 0 0 2px #0a0718' }} />}
        </div>
        {o.reveal !== 'all' && <button type="button" className="btn line" style={{ marginTop: 12 }} onClick={demo}><Icon n="play" s={16} />Play it as the teams see it</button>}
        {m.width > 0 && m.width < 900 && <p style={{ fontSize: 15, color: 'var(--warn)', marginTop: 10 }}>This picture is small ({m.width} pixels wide) and may look soft on the projector.</p>}
      </div>
      <fieldset style={{ flex: '1 1 280px', border: 0, margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
        <legend className="lbl" style={{ padding: 0, marginBottom: 7 }}>How does it appear?</legend>
        <Radio name="reveal" on={o.reveal === 'all'} onPick={() => pick('all')} title="All at once" sub="Fastest buzz wins" />
        <Radio name="reveal" on={o.reveal === 'tiles'} onPick={() => pick('tiles')} title="Tile by tile" sub={`12 tiles, one more every ${(o.revealMs / 12_000).toFixed(1)} seconds`} />
        <Radio name="reveal" on={o.reveal === 'zoom'} onPick={() => pick('zoom')} title="Close up, then zoom out" sub="Click the picture to choose where it starts" />
        <Radio name="reveal" on={o.reveal === 'blur'} onPick={() => pick('blur')} title="Blurred, then sharper" />
        {o.reveal !== 'all' && <label className="field">Fully open after<select className="inp" value={o.revealMs} onChange={(e) => set({ revealMs: Number(e.target.value) })}>{[10, 15, 20, 24, 30, 45, 60].map((s) => <option key={s} value={s * 1000}>{s} seconds</option>)}</select></label>}
        <p style={{ fontSize: 15, color: 'var(--mute)' }}>The first press stops it where it is. The answer always shows the whole picture.</p>
      </fieldset>
    </div>
  );
}

export default function MediaPanel({ kind, media, opts, onMedia, onOpts, say }: { kind: Kind; media: MediaInfo | null; opts: MediaOpts; onMedia: (m: MediaInfo | null) => void; onOpts: Set; say: (t: string, bad?: boolean) => void }) {
  const [progress, setProgress] = useState<number | null>(null);
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const noun = KIND_NOUN[kind];
  const take = async (f: File | undefined) => {
    if (!f || progress !== null) return;
    setProgress(0);
    try {
      const m = await upload(f, setProgress);
      if (!KIND_MEDIA[kind].includes(m.kind)) return say(kind === 'picture' ? 'Choose a picture (JPG, PNG or WebP).' : kind === 'video' ? 'Choose a video (MP4 or WebM).' : 'Choose a sound file (MP3, M4A or WAV), or a video for its sound.', true);
      onMedia(m);
      onOpts({ startMs: null, endMs: null });
      say(`“${m.name}” uploaded.`);
    } catch (e) {
      say((e as Error).message, true);
    } finally {
      setProgress(null);
      if (input.current) input.current.value = '';
    }
  };
  return (
    <Card title={`The ${noun}`}>
      <input ref={input} type="file" accept={accept(KIND_MEDIA[kind])} className="sr" tabIndex={-1} aria-label={`Choose the ${noun} file`} onChange={(e) => void take(e.target.files?.[0])} />
      {progress !== null ? (
        <div role="status" style={{ padding: '26px 18px', borderRadius: 12, background: 'var(--ink)', display: 'flex', flexDirection: 'column', gap: 12 }}>
          <span className="num" style={{ fontSize: 17, fontWeight: 600 }}>{progress === 0 ? 'Checking the file' : progress >= 1 ? 'Saving' : `Uploading, ${Math.round(progress * 100)}%`}</span>
          <div style={{ height: 10, borderRadius: 5, background: 'rgba(255,255,255,.14)' }}><div style={{ width: `${progress * 100}%`, height: '100%', borderRadius: 5, background: 'var(--gold)' }} /></div>
        </div>
      ) : !media ? (
        <button
          type="button"
          onClick={() => input.current?.click()}
          onDragOver={(e) => { e.preventDefault(); setOver(true); }}
          onDragLeave={() => setOver(false)}
          onDrop={(e) => { e.preventDefault(); setOver(false); void take(e.dataTransfer.files[0]); }}
          style={{ width: '100%', minHeight: 130, borderRadius: 12, border: `2px dashed ${over ? 'var(--gold)' : 'rgba(255,201,64,.5)'}`, background: over ? 'rgba(255,201,64,.12)' : 'var(--ink2)', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 6, cursor: 'pointer', color: 'var(--text)' }}
        >
          <Icon n="up" s={30} c="#ffc940" />
          <b style={{ fontSize: 18 }}>Choose the {noun}, or drop it here</b>
          <span style={{ fontSize: 15, color: 'var(--mute)' }}>{kind === 'picture' ? 'JPG, PNG or WebP, up to 20 MB' : kind === 'video' ? 'MP4 or WebM, up to 250 MB' : 'MP3, M4A or WAV, or a video for its sound'}</span>
        </button>
      ) : (
        <>
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10, marginBottom: 12 }}>
            <b style={{ fontSize: 16, overflowWrap: 'anywhere' }}>{media.name}</b>
            <span className="num" style={{ fontSize: 15, color: 'var(--mute)' }}>{[media.kind === 'image' ? `${media.width} × ${media.height}` : fmtTime(media.durationMs), size(media.size)].join(', ')}</span>
            <button type="button" className="btn sm" style={{ marginLeft: 'auto' }} onClick={() => input.current?.click()}><Icon n="up" s={16} />Change file</button>
            <button type="button" className="btn sm" aria-label="Remove the file" onClick={() => onMedia(null)}><Icon n="trash" s={17} /></button>
          </div>
          {isClip(kind) ? <ClipEditor key={media.id} kind={kind} m={media} o={opts} set={onOpts} /> : <PictureEditor key={media.id} m={media} o={opts} set={onOpts} />}
          {isClip(kind) && playMs(kind, opts, media) < 1000 && <p className="err" style={{ marginTop: 8 }}>The part is shorter than 1 second.</p>}
        </>
      )}
    </Card>
  );
}
