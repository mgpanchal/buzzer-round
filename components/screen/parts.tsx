'use client';

import type { CSSProperties, ReactNode } from 'react';
import { Icon, type IconName } from '@/components/icons';
import type { GameView, ScreenView, TeamView } from '@/lib/protocol';
import { KIND_LABEL } from '@/lib/questions';

/** Building blocks of the projector's 1280×720 stage, in the Midnight Marquee look of Name Scramble. */

export const logo = (id: string) => `/buzzer/logos/${id}.webp`;
export const secs = (ms: number) => Math.max(0, Math.ceil(ms / 1000));
export const pts = (n: number) => String(n).replace('-', '−');
export const s2 = (ms: number) => `${(ms / 1000).toFixed(2)} s`;
export const clock = (ms: number) => `${Math.floor(Math.max(0, ms) / 60000)}:${String(Math.floor((Math.max(0, ms) % 60000) / 1000)).padStart(2, '0')}`;

/** Long questions get smaller letters so they always fit. */
export const fit = (text: string, big: number) =>
  Math.round(text.length <= 34 ? big : text.length <= 60 ? big * 0.86 : text.length <= 90 ? big * 0.72 : text.length <= 130 ? big * 0.6 : big * 0.5);

export function Fx({ variant = 'pink' }: { variant?: 'pink' | 'gold' | 'calm' }) {
  const g = variant === 'gold' ? ' g' : '';
  return (
    <div className="fx" aria-hidden="true">
      <div className={`beam${g}`} style={{ left: '6%' }} />
      <div className="beam c" style={{ left: '44%' }} />
      <div className={`beam${g}`} style={{ left: '78%', animationDelay: '-3s' }} />
      {variant !== 'calm' && <div className="floor" />}
      <div className="scan" />
    </div>
  );
}

export function Confetti() {
  const colors = ['#ffc940', '#ff3d9a', '#22e1ff', '#3e8ef7', '#3ddc84'];
  return (
    <div className="fx" aria-hidden="true" style={{ zIndex: 1 }}>
      {Array.from({ length: 18 }, (_, i) => (
        <div key={i} className="conf" style={{ left: `${3 + i * 5.4}%`, background: colors[i % colors.length], animationDelay: `${-((i * 0.37) % 3.4)}s` }} />
      ))}
    </div>
  );
}

export function Word({ size = 22 }: { size?: number }) {
  return <div style={{ fontWeight: 800, fontSize: size, lineHeight: 1, letterSpacing: '.04em', whiteSpace: 'nowrap' }}>BUZZER <span style={{ color: '#ffc940' }}>ROUND</span></div>;
}

/** One scene: the moving background, an own backdrop if it has one, and its content on top. */
export function Frame({ children, fx = 'pink', bg, cut, pre, pad = '28px 40px 26px', style }: { children: ReactNode; fx?: 'pink' | 'gold' | 'calm'; bg?: string; cut?: boolean; pre?: ReactNode; pad?: string; style?: CSSProperties }) {
  return (
    <>
      {bg && <div style={{ position: 'absolute', inset: 0, background: bg }} />}
      <Fx variant={fx} />
      {pre}
      <div className={`scene${cut ? ' cut' : ''}`} style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between', padding: pad, ...style }}>{children}</div>
    </>
  );
}

export function Head({ v, g, note }: { v: ScreenView; g: GameView; note?: ReactNode }) {
  return (
    <div style={{ display: 'grid', gridTemplateColumns: '1fr auto 1fr', alignItems: 'center', gap: 16 }}>
      <div style={{ display: 'flex', gap: 10 }}>
        <span className="chip pink"><Icon n={g.kind} s={18} />{g.tiebreak ? 'Sudden death' : v.roundRobin ? g.roundName : `Round ${g.roundNo} · ${g.format ? g.roundName : KIND_LABEL[g.kind]}`}</span>
        {!g.tiebreak && <span className="chip num">Question {g.no} / {v.total}</span>}
      </div>
      <Word />
      <div style={{ display: 'flex', justifyContent: 'flex-end' }}>{note ?? <span className="chip gold num">+{v.points.correct} right · −{v.points.wrong} wrong</span>}</div>
    </div>
  );
}

/** Letters on cream-gold tiles, sized to fit `width`. Names the tiles cannot show (Hindi joins its letters) are written out. */
export function TileWords({ text, width, max, gap = 10 }: { text: string; width: number; max: number; gap?: number }) {
  const words = text.toUpperCase().split(/\s+/).filter(Boolean);
  if (!/^[A-Z0-9 &!?'’.,+-]+$/.test(words.join(' '))) return <h1 className="disp" style={{ fontSize: max * 0.95, lineHeight: 1.1, color: '#ffc940' }}>{text}</h1>;
  const long = Math.max(...words.map((w) => w.length));
  const w = Math.min(max, Math.floor((width - gap * (long - 1)) / long));
  const h = Math.round(w * 1.16);
  let n = 0;
  return (
    <h1 aria-label={text} style={{ display: 'flex', flexDirection: 'column', gap: gap + 6, fontSize: 'inherit' }}>
      {words.map((word, i) => (
        <span key={i} className="word" aria-hidden="true" style={{ gap }}>
          {[...word].map((ch, k) => <span key={k} className="tile" style={{ width: w, height: h, fontSize: Math.round(w * 0.76), lineHeight: `${h}px`, borderRadius: Math.max(8, w * 0.17), animation: `rise .5s ${n++ * 0.05}s both` }}>{ch}</span>)}
        </span>
      ))}
    </h1>
  );
}

/** The question (or the answer) on its big tile. */
export function Slab({ text, size, sub, win, turn, style, min }: { text: string; size: number; sub?: string; win?: boolean; turn?: boolean; style?: CSSProperties; min: number }) {
  return (
    <div className={`slab${win ? ' win' : ''}${turn ? ' turn' : ''}`} style={{ minHeight: min, ...style }}>
      <div style={{ fontSize: fit(text, size), fontWeight: 800, lineHeight: 1.16, textWrap: 'balance', overflowWrap: 'anywhere' }}>{text}</div>
      {sub && <div style={{ fontSize: 23, fontWeight: 600, lineHeight: 1.25, marginTop: 6 }}>{sub}</div>}
    </div>
  );
}

/** The same tile face down: nobody can read ahead. */
export function SlabDown({ kind, min, style }: { kind: IconName; min: number; style?: CSSProperties }) {
  return (
    <div className="slab down" style={{ minHeight: min, ...style }} role="img" aria-label="The question is covered">
      {kind === 'text' ? <span style={{ fontSize: 120, fontWeight: 800, lineHeight: 1, color: 'rgba(255,255,255,.5)' }}>?</span> : <Icon n={kind} s={100} w={1.7} c="rgba(255,255,255,.55)" />}
    </div>
  );
}

export function Ring({ left, total, size = 112, color, label }: { left: number; total: number; size?: number; color?: string; label?: string }) {
  const p = total > 0 ? Math.max(0, Math.min(1, left / total)) : 0;
  const urgent = !color && left <= 5000;
  return (
    <div className="timer num" role="timer" aria-label={`${secs(left)} seconds left`} style={{ width: size, height: size, background: `conic-gradient(${color ?? (urgent ? '#ff4d5e' : '#ffc940')} ${p * 100}%, rgba(255,255,255,.14) 0)` }}>
      <b style={{ fontSize: size * 0.4, color: urgent ? '#ff8a96' : undefined }}>{label ?? secs(left)}</b>
    </div>
  );
}

export function Live({ text, dim, calm }: { text: string; dim?: boolean; calm?: boolean }) {
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 11, minHeight: 48, padding: '0 22px', borderRadius: 999, background: dim ? '#3a3260' : '#e0207e', fontSize: 20, fontWeight: 800, lineHeight: 1, letterSpacing: '.12em', textTransform: 'uppercase', whiteSpace: 'nowrap', animation: dim ? undefined : `pulse ${calm ? 2 : 1.4}s ease-in-out infinite` }}>
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2.4" aria-hidden="true"><circle cx="12" cy="12" r="9" /><circle cx="12" cy="12" r="3.4" fill="#fff" /></svg>
      {text}
    </span>
  );
}

function stateOf(t: TeamView, g: GameView | null | undefined, armed: boolean): [string, boolean] {
  if (!g) return [t.away ? 'Phone off' : 'Ready', false];
  if (g.wrongBy.includes(t.id)) return ['Wrong', false];
  if (g.phase === 'revealed' && g.solvedBy === t.id) return ['✓ Got it', true];
  if (t.locked) return ['Out', false];
  if (g.phase === 'live' && g.pressed.includes(t.id)) return ['✓ Pressed', true];
  if (g.phase === 'ready' || g.paused) return t.ready ? ['✓ Loaded', true] : [t.away ? 'Phone off' : 'Loading…', false];
  if (t.away) return ['Phone off', false];
  return [g.phase === 'live' && armed ? 'Press now' : 'Ready', false];
}

export function Strip({ teams, g, armed = false }: { teams: TeamView[]; g?: GameView | null; armed?: boolean }) {
  return (
    <div className="teams" style={{ gridTemplateColumns: `repeat(${teams.length}, minmax(0, 1fr))` }}>
      {teams.map((t) => {
        const got = g?.phase === 'revealed' && g.solvedBy === t.id;
        const out = t.locked && !got;
        const [text, good] = stateOf(t, g, armed);
        // A phone that is off: an amber warning on its own team card, and the show goes on.
        const warn = !out && t.away && !t.pressed && (g?.phase === 'ready' || g?.phase === 'live');
        const lit = !warn && !!g && !out && (good || (g.phase === 'live' && armed && !g.paused));
        return (
          <div key={t.id} className="team" style={{ ['--tc' as string]: out ? '#4a4466' : t.color, opacity: out ? 0.6 : 1, outline: warn ? '4px solid #ffc940' : undefined }}>
            <img src={logo(t.id)} alt="" style={{ filter: out ? 'grayscale(1)' : undefined }} />
            <div style={{ minWidth: 0 }}>
              <b>{t.name}</b>
              <small role="status" style={{ color: warn ? '#ffc940' : good ? '#3ddc84' : undefined }}>
                {warn ? (t.online ? '⚠ Check phone' : '⚠ Phone offline') : <><span className={`lamp${lit ? '' : ' off'}`} />{text}</>}
              </small>
            </div>
            <div className="sc num">{pts(t.score)}</div>
          </div>
        );
      })}
    </div>
  );
}

const BARS = Array.from({ length: 82 }, (_, i) =>
  Math.max(0.1, Math.min(1, 0.22 + 0.5 * Math.abs(Math.sin(i * 0.37 + 4)) * (0.55 + 0.45 * Math.sin(i * 0.09 + 1)) + 0.34 * (((i * 7919) % 97) / 97))));

export function Wave({ p, moving }: { p: number; moving: boolean }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 4, height: 130 }} aria-hidden="true">
      {BARS.map((h, i) => {
        const x = i / BARS.length;
        // Played bars run from pink to gold.
        const c = `rgb(255, ${Math.round(61 + 140 * x)}, ${Math.round(154 - 90 * x)})`;
        return <span key={i} style={{ flex: 1, height: `${h * (moving && Math.abs(x - p) < 0.05 ? 110 : 92)}%`, borderRadius: 3, background: x < p ? c : 'rgba(255,255,255,.24)', transition: 'height .15s' }} />;
      })}
    </div>
  );
}
