'use client';

import { useEffect, useRef, useState } from 'react';
import type { Scene } from '@/lib/game/engine';
import type { Command, HostView } from '@/lib/protocol';
import { pairStart } from './PairStepper';

/** A live mini projector: the real projector page in a scaled frame, without sound. */
export function Monitor({ label }: { label: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(328);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setW(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return (
    <div ref={box} style={{ width: '100%', aspectRatio: '16 / 9', overflow: 'hidden', borderRadius: 9, position: 'relative', background: 'var(--ink)' }}>
      <iframe src="/buzzer/screen/?preview=1" title={label} tabIndex={-1} style={{ width: 1280, height: 720, border: 0, transform: `scale(${w / 1280})`, transformOrigin: '0 0', pointerEvents: 'none' }} />
    </div>
  );
}

export const SCENE_LIST: { scene: Scene; label: string; key: string }[] = [
  { scene: 'title', label: 'Title', key: 't' },
  { scene: 'pairing', label: 'Pair buzzers', key: 'q' },
  { scene: 'teams', label: 'Teams', key: 'i' },
  { scene: 'round', label: 'Round intro', key: 'o' },
  { scene: 'game', label: 'Question', key: 'g' },
  { scene: 'scoreboard', label: 'Scores', key: 's' },
  { scene: 'sudden', label: 'Sudden death', key: 'f' },
  { scene: 'break', label: 'Break', key: 'k' },
  { scene: 'pause', label: 'One moment', key: 'p' },
  { scene: 'champions', label: 'Champions', key: 'y' },
  { scene: 'thanks', label: 'Thank you', key: 'z' },
  { scene: 'black', label: 'Black', key: 'b' },
];
export const sceneName = (s: Scene | null) => SCENE_LIST.find((x) => x.scene === s)?.label ?? '';

/** Choose a screen (Next), then put it on air. */
export default function ShowControl({ v, run }: { v: HostView; run: (c: Command) => void }) {
  const [breakMin, setBreakMin] = useState(10);
  // Pairing and the break start at once; the other screens wait for Put on air.
  const cue = (scene: Scene) => (scene === 'break' ? run({ k: 'break', minutes: breakMin }) : scene === 'pairing' ? run(pairStart(v)) : run({ k: 'cue', scene: v.preview === scene ? null : scene }));
  return (
    <div className="card" style={{ padding: 11, display: 'flex', flexDirection: 'column', gap: 9 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 9, minHeight: 36 }}>
        <span className="tag" style={{ background: v.preview ? '#15a05a' : '#4a4466' }}>Next</span>
        <b style={{ fontSize: 15 }}>{v.preview ? sceneName(v.preview) : 'Choose a screen'}</b>
        <button type="button" className={`btn sm${v.preview ? ' no' : ''}`} style={{ marginLeft: 'auto' }} disabled={!v.preview} onClick={() => run({ k: 'take' })}>Put on air <span className="kbd">T</span></button>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 6 }}>
        {SCENE_LIST.filter(x => !v.roundRobin || x.scene !== 'round').map((x) => {
          const air = v.program === x.scene;
          const next = v.preview === x.scene;
          return (
            <button key={x.scene} type="button" aria-pressed={next} onClick={() => cue(x.scene)} title={x.scene === 'pairing' ? 'Goes on air at once, team by team (Shift + Q)' : x.scene === 'break' ? `Goes on air at once, for ${breakMin} minutes` : `Shift + ${x.key.toUpperCase()}`}
              style={{ minHeight: 42, padding: '4px 3px', borderRadius: 9, fontSize: 14, fontWeight: 600, lineHeight: 1.15, cursor: 'pointer', background: air ? 'rgba(215,38,61,.3)' : next ? 'rgba(21,160,90,.28)' : 'var(--ink2)', border: air ? '2px solid #ff4d5e' : next ? '2px solid #3ddc84' : '1px solid rgba(255,255,255,.18)' }}>
              {x.label}
            </button>
          );
        })}
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 14, color: 'var(--mute)', fontWeight: 600 }}>
        <label style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
          Break
          <select className="inp" value={breakMin} onChange={(e) => setBreakMin(Number(e.target.value))} style={{ width: 92, minHeight: 36, fontSize: 14 }}>
            {[2, 5, 10, 15, 20, 30].map((m) => <option key={m} value={m}>{m} min</option>)}
          </select>
        </label>
        <label style={{ display: 'flex', alignItems: 'center', gap: 7, marginLeft: 'auto' }} title="Automatically switch projector scenes">
          Change by itself
          <button type="button" className="tg" role="switch" aria-checked={v.autopilot} aria-label="Projector changes by itself" onClick={() => run({ k: 'autopilot', on: !v.autopilot })} />
        </label>
      </div>
    </div>
  );
}
