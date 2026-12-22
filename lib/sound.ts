'use client';

import { localUrl } from './mediaCache';
import type { MomentId, SoundMap } from './sounds';

/**
 * Original synthesized sounds (Web Audio, no audio files): a different buzz tone per team, the "go" sweep,
 * the correct sting, the wrong buzzer, time's up, the reveal shimmer and a soft click for scene changes.
 */
let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let level = 0.8;

export function unlockSound() {
  if (!ctx) {
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = level;
    master.connect(ctx.destination);
  }
  if (ctx.state === 'suspended') void ctx.resume();
}

export function soundReady() {
  return !!ctx && ctx.state === 'running';
}

export function setVolume(volume: number, muted: boolean) {
  level = muted ? 0 : Math.max(0, Math.min(1, volume / 100));
  if (ctx && master) master.gain.setTargetAtTime(level, ctx.currentTime, 0.05);
}

function tone(freq: number, start: number, dur: number, type: OscillatorType = 'sine', vol = 0.3, slideTo?: number) {
  if (!ctx || !master) return;
  const t = ctx.currentTime + start;
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + 0.012);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(master);
  o.start(t);
  o.stop(t + dur + 0.05);
}

function noise(start: number, dur: number, vol = 0.15, from = 800, to = 6000) {
  if (!ctx || !master) return;
  const t = ctx.currentTime + start;
  const len = Math.floor(ctx.sampleRate * dur);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
  const src = ctx.createBufferSource();
  src.buffer = buf;
  const f = ctx.createBiquadFilter();
  f.type = 'bandpass';
  f.frequency.setValueAtTime(from, t);
  f.frequency.exponentialRampToValueAtTime(to, t + dur);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + 0.05);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  src.connect(f).connect(g).connect(master);
  src.start(t);
}

/** Each team's buzz: 1 low horn, 2 bright bell, 3 rising chime, 4 double beep. */
export function buzz(sound: number) {
  switch (sound) {
    case 1:
      tone(130.8, 0, 0.55, 'sawtooth', 0.22);
      tone(196, 0, 0.55, 'square', 0.08);
      break;
    case 2:
      tone(1318.5, 0, 0.9, 'sine', 0.3);
      tone(1975.5, 0, 0.6, 'sine', 0.12);
      tone(659.3, 0, 0.5, 'triangle', 0.15);
      break;
    case 3:
      [523.3, 659.3, 784, 1046.5].forEach((f, i) => tone(f, i * 0.07, 0.45, 'triangle', 0.22));
      break;
    default:
      tone(880, 0, 0.16, 'square', 0.16);
      tone(880, 0.2, 0.2, 'square', 0.16);
  }
}

export function go() {
  tone(392, 0, 0.35, 'triangle', 0.18, 784);
  noise(0, 0.35, 0.05, 600, 5000);
}
export function correct() {
  [523.3, 659.3, 784, 1046.5, 1318.5].forEach((f, i) => tone(f, i * 0.08, 0.6, 'triangle', 0.24));
  noise(0.3, 0.8, 0.06, 2000, 9000);
}
export function wrong() {
  tone(155.6, 0, 0.45, 'sawtooth', 0.25, 110);
  tone(164.8, 0, 0.45, 'square', 0.1, 116);
}
export function timeUp() {
  [784, 659.3, 523.3, 392].forEach((f, i) => tone(f, i * 0.14, 0.3, 'triangle', 0.2));
}
export function reveal() {
  noise(0, 0.6, 0.08, 400, 8000);
  tone(1046.5, 0.15, 0.7, 'sine', 0.12);
}
export function take() {
  noise(0, 0.25, 0.05, 3000, 600);
}
export function tick() {
  tone(1500, 0, 0.05, 'square', 0.05);
}
export function fanfare() {
  const notes = [523.3, 659.3, 784, 1046.5, 784, 1046.5, 1318.5];
  notes.forEach((f, i) => tone(f, i * 0.13, 0.5, 'triangle', 0.22));
  noise(0.8, 1.4, 0.07, 1500, 9000);
}

/* ------------------------------------------------------------------ the show's moments: built-in, own file or silent */

export const audioContext = () => ctx;

let map: SoundMap = {};
const buffers = new Map<string, Promise<AudioBuffer | null>>();
export function setSounds(m: SoundMap) {
  map = m;
  for (const s of Object.values(m)) if (s?.mode === 'file' && s.mediaId) void buffer(s.mediaId);
}
function buffer(id: string): Promise<AudioBuffer | null> {
  let b = buffers.get(id);
  if (!b) {
    b = (async () => {
      if (!ctx) return null;
      const url = await localUrl(`/buzzer/api/media/${id}/`);
      return ctx.decodeAudioData(await (await fetch(url)).arrayBuffer());
    })().catch(() => null);
    buffers.set(id, b);
    // Not decoded (sound still locked, or no network): try again the next time it is needed.
    void b.then((x) => !x && buffers.delete(id));
  }
  return b;
}

const BUILT_IN: Record<MomentId, () => void> = {
  title: () => [261.6, 392, 523.3, 659.3, 523.3, 392, 329.6, 392].forEach((f, i) => tone(f, i * 0.5, 1.1, 'triangle', 0.07)),
  test: () => tone(1046.5, 0, 0.4, 'sine', 0.25),
  go,
  clock: () => {
    tone(1100, 0, 0.05, 'sine', 0.07);
    tone(760, 0.5, 0.05, 'sine', 0.06);
  },
  ticks: tick,
  timeup: timeUp,
  list: () => [392, 523.3, 784].forEach((f, i) => tone(f, i * 0.1, 0.35, 'triangle', 0.2)),
  wrong,
  correct,
  reveal,
  scores: () => [523.3, 784, 1046.5].forEach((f, i) => tone(f, i * 0.12, 0.5, 'triangle', 0.16)),
  champions: fanfare,
};

/** Plays a moment once. */
export function moment(id: MomentId) {
  const s = map[id];
  if (s?.mode === 'silent') return;
  if (s?.mode !== 'file' || !s.mediaId) return BUILT_IN[id]();
  void buffer(s.mediaId).then((b) => {
    if (!b || !ctx || !master) return BUILT_IN[id]();
    const src = ctx.createBufferSource();
    src.buffer = b;
    src.connect(master);
    src.start();
  });
}

/** Keeps a moment going until the returned function is called (it fades out). */
export function loop(id: MomentId): () => void {
  const s = map[id];
  if (s?.mode === 'silent') return () => undefined;
  let stopped = false;
  let stop = () => {
    stopped = true;
  };
  const builtIn = () => {
    const every = id === 'title' ? 4000 : 1000;
    BUILT_IN[id]();
    const t = setInterval(() => BUILT_IN[id](), every);
    stop = () => clearInterval(t);
  };
  if (s?.mode !== 'file' || !s.mediaId) builtIn();
  else
    void buffer(s.mediaId).then((b) => {
      if (stopped) return;
      if (!b || !ctx || !master) return builtIn();
      const src = ctx.createBufferSource();
      const g = ctx.createGain();
      src.buffer = b;
      src.loop = true;
      g.gain.value = 1;
      src.connect(g).connect(master);
      src.start();
      const c = ctx;
      stop = () => {
        g.gain.setTargetAtTime(0.0001, c.currentTime, 0.12);
        src.stop(c.currentTime + 0.6);
      };
    });
  return () => stop();
}
