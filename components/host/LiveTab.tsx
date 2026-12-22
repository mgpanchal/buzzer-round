'use client';

import { useEffect, useRef, type CSSProperties, type ReactNode } from 'react';
import { Icon } from '@/components/icons';
import type { Command, HostCurrent, HostView, ReadyWhy, TeamView } from '@/lib/protocol';
import { fmtTime, KIND_LABEL, KIND_NOUN } from '@/lib/questions';
import LoadCheck, { WHY_SHORT } from './LoadCheck';
import PairStepper from './PairStepper';
import ShowControl, { Monitor, sceneName } from './ShowControl';

export const logo = (id: string) => `/buzzer/logos/${id}.webp`;
export const s2 = (ms: number) => `${(ms / 1000).toFixed(2)} s`;
export const nth = (n: number) => ['', '1st', '2nd', '3rd', '4th', '5th', '6th'][n] ?? `${n}th`;
export const pts = (n: number) => String(n).replace('-', '−');
/** Slower than this (round trip) and a team should move closer to the Wi-Fi. */
export const SLOW_MS = 1000;
type Run = (c: Command) => void;
const K = ({ children }: { children: ReactNode }) => <span className="kbd">{children}</span>;
/** A double click is one decision, not two. */
const once = (f: () => void) => (e: React.MouseEvent) => {
  if (e.detail <= 1) f();
};

function TeamCard({ t, n, run, v, why }: { t: TeamView; n: number; run: Run; v: HostView; why: ReadyWhy | null }) {
  const g = v.cur?.game;
  const rtt = v.devices.find((d) => d.team === t.id)?.rtt ?? null;
  const slow = t.online && rtt !== null && rtt > SLOW_MS;
  const place = g && g.phase !== 'live' ? g.photo.findIndex((p) => p.team === t.id) + 1 : 0;
  const answering = g?.phase === 'buzzed' && g.winner?.team === t.id;
  const [text, color] = t.locked ? [g?.wrongBy.includes(t.id) ? 'Wrong, locked' : 'Not in this one', 'var(--bad)']
    : answering ? ['Answering now', 'var(--gold)']
    : g?.phase === 'judged' && g.solvedBy === t.id ? ['Correct', 'var(--ok)']
    : g?.phase === 'buzzed' ? [place ? `${place} on the list` : 'Did not buzz', 'var(--mute)']
    : !t.online ? ['No phone', 'var(--bad)']
    : slow ? [`Slow phone, ${(rtt! / 1000).toFixed(1)} s`, 'var(--warn)']
    : g?.phase === 'live' && t.pressed ? [`${nth(v.cur!.buzzes.findIndex((b) => b.team === t.id) + 1)} so far`, 'var(--gold)']
    : why ? [WHY_SHORT[why], 'var(--warn)']
    : [g?.phase === 'live' ? `${rtt ?? '…'} ms` : `Ready · ${rtt ?? '…'} ms`, 'var(--ok)'];
  const small: CSSProperties = { minHeight: 28, width: 30, padding: 0, fontSize: 17 };
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 10, minHeight: 64, padding: '6px 10px', borderRadius: 12, background: 'var(--panel)', border: '1px solid rgba(255,255,255,.14)', borderBottom: `4px solid ${t.color}`, opacity: t.locked ? 0.7 : 1 }}>
      <img src={logo(t.id)} alt="" style={{ width: 34, height: 40, objectFit: 'contain', flex: 'none' }} />
      <div style={{ minWidth: 0, flex: 1 }}>
        <b style={{ display: 'block', fontSize: 16, lineHeight: 1.2, whiteSpace: 'nowrap' }}>{t.name}</b>
        <span className="num" style={{ fontSize: 14, fontWeight: 600, color }}>{text}</span>
        {g?.phase === 'live' && !g.paused && !t.locked && !t.pressed && (
          <button type="button" className="btn sm" style={{ minHeight: 26, padding: '0 8px', marginLeft: 8, fontSize: 13 }} title={`Buzz for ${t.name} (Shift + ${n})`} onClick={() => run({ k: 'manualBuzz', team: t.id })}>Buzz</button>
        )}
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
        <button type="button" className="btn sm" style={small} aria-label={`Give 1 point to ${t.name}`} onClick={() => run({ k: 'adjust', team: t.id, delta: 1 })}>+</button>
        <button type="button" className="btn sm" style={small} aria-label={`Take 1 point from ${t.name}`} onClick={() => run({ k: 'adjust', team: t.id, delta: -1 })}>−</button>
      </div>
      <span className="disp num" style={{ fontSize: 30, lineHeight: 1, minWidth: 30, textAlign: 'right' }}>{pts(t.score)}</span>
    </div>
  );
}

function QuestionList({ v, run, hidden }: { v: HostView; run: Run; hidden: boolean }) {
  const cur = v.cur;
  const round = cur?.round ?? v.questions[v.next ?? 0]?.round ?? 1;
  const list = v.questions.filter((q) => q.round === round);
  const canLoad = !cur || cur.game.phase === 'ready' || cur.game.phase === 'revealed';
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    box.current?.querySelector('[data-current]')?.scrollIntoView({ block: 'center' });
  }, [cur?.id]);
  return (
    <div className="card" style={{ flex: 1, padding: '11px 8px 8px', display: 'flex', flexDirection: 'column', minHeight: 140 }}>
      <h2 className="lbl" style={{ margin: '0 8px 6px' }}>{cur?.game.tiebreak ? 'Sudden death' : v.roundRobin ? list[0]?.section : `Round ${round}`}{hidden ? ', answers hidden' : ''}</h2>
      {v.roundRobin && <a className="btn sm" style={{marginBottom:8}} href="/buzzer/host/preview/" target="_blank" rel="noopener">Preview categories ↗</a>}
      {v.questions[0]?.section && (
        <select className="btn" aria-label={v.roundRobin ? 'Jump to questions' : 'Jump to round'} disabled={!canLoad || v.ended} value="" style={{ width: '100%', marginBottom: 8 }}
          onChange={e => { if (e.target.value) run({k:'load', idx:Number(e.target.value)}); }}>
          <option value="">{v.roundRobin ? 'Jump to questions…' : 'Jump to round…'}</option>
          {v.questions.filter((q,i,qs) => q.section && q.round !== qs[i-1]?.round).map(q => {
            const next = v.questions.find(x => x.round === q.round && !x.outcome);
            return <option key={q.round} value={next?.idx ?? ''} disabled={!next}>{v.roundRobin ? q.section : `${q.round}. ${q.section}`}</option>;
          })}
        </select>
      )}
      <div ref={box} style={{ overflow: 'auto', display: 'flex', flexDirection: 'column', gap: 1, minHeight: 0 }}>
        {list.map((q) => {
          const on = cur?.idx === q.idx;
          const team = v.teams.find((t) => t.id === q.team);
          return (
            <button key={q.id} type="button" data-current={on ? '1' : undefined} disabled={!canLoad || on} onClick={() => run({ k: 'load', idx: q.idx })} title={hidden ? q.text : `${q.text} (${q.answer})`}
              style={{ display: 'flex', alignItems: 'center', gap: 8, minHeight: 34, padding: '4px 8px', border: 0, borderRadius: 8, textAlign: 'left', cursor: canLoad && !on ? 'pointer' : 'default', background: on ? 'rgba(255,201,64,.15)' : 'transparent', color: 'inherit' }}>
              <span className="num" style={{ width: 22, fontSize: 15, fontWeight: 700, flex: 'none' }}>{q.idx + 1}</span>
              <Icon n={q.kind} s={16} c="#ffc940" />
              <span style={{ flex: 1, minWidth: 0, fontSize: 15, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{hidden && (!q.outcome || (on && cur.game.phase !== 'revealed')) ? q.text : q.outcome ? q.answer : `${q.text} (${q.answer})`}</span>
              {on ? <b style={{ fontSize: 14, color: 'var(--gold)', whiteSpace: 'nowrap' }}>On now</b>
                : team ? <span title={team.name} style={{ width: 11, height: 11, borderRadius: '50%', background: team.color, flex: 'none' }} />
                : q.outcome ? <span style={{ fontSize: 14, color: 'var(--mute)', whiteSpace: 'nowrap' }}>Nobody</span> : null}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function AnswerCard({ c, priv, peek, setPeek }: { c: HostCurrent; priv: boolean; peek: boolean; setPeek: (on: boolean) => void }) {
  const shown = c.game.phase === 'revealed';
  const guide = c.game.instruction;
  const prompt = c.text.split('\n').join(' · ');
  const secret = priv && !shown;
  const hold = secret ? { onPointerDown: () => setPeek(true), onPointerUp: () => setPeek(false), onPointerLeave: () => setPeek(false), onPointerCancel: () => setPeek(false), onContextMenu: (e: React.MouseEvent) => e.preventDefault() } : {};
  return (
    <>
    {guide && !shown && (
      <section className="card" style={{ padding: '14px 18px', borderLeft: '4px solid var(--gold)' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <span className="pill gold">{c.game.tiebreak ? 'Tie-breaker' : `Question ${c.idx + 1}`}</span>
          <h2 style={{ fontSize: 21, fontWeight: 800 }}>{c.roundName}</h2>
        </div>
        <p style={{ margin: '9px 0', fontSize: 17, lineHeight: 1.35 }}>
          <b style={{ color: 'var(--gold)', marginRight: 10 }}>Say</b>{guide}
        </p>
        <div style={{ background: 'var(--ink)', padding: '9px 13px', borderRadius: 9, fontSize: c.game.format === 'emoji' ? 32 : 20, fontWeight: 700 }}>
          {c.game.category && <span style={{ color: 'var(--mute)', marginRight: 12 }}>{c.game.category}</span>}
          {prompt}
        </div>
      </section>
    )}
    <div className="card" {...hold} style={{ padding: '13px 18px', borderColor: secret ? 'rgba(61,220,132,.5)' : undefined, userSelect: secret ? 'none' : undefined, cursor: secret ? 'pointer' : undefined }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, marginBottom: 8 }}>
        <h2 className="lbl" style={{ color: secret ? 'var(--ok)' : undefined }}>{shown ? 'Answer, now on the projector' : !secret ? 'Answer, only you see it' : peek ? 'Answer, shown while you hold' : 'Answer, hidden'}</h2>
        <span className="lbl" style={{ textAlign: 'right' }}>{c.clue ? `Clue: ${c.clue}` : guide ? null : 'No clue'}</span>
      </div>
      {!secret ? (
        <div style={{ display: 'flex', alignItems: 'baseline', gap: 16, flexWrap: 'wrap' }}>
          <span className="disp" style={{ fontSize: c.answer.length > 26 ? 30 : 40, lineHeight: 1.05, color: 'var(--gold)' }}>{c.answer}</span>
          {(c.sub || c.also.length > 0) && <span style={{ fontSize: 15, color: '#d9d0f5' }}>{[c.sub, c.also.length && !shown ? `Also right: ${c.also.join(', ')}` : ''].filter(Boolean).join('. ')}</span>}
        </div>
      ) : peek ? (
        <div style={{ minHeight: 44 }}>
          <p style={{ fontSize: 20, color: '#d9d0f5' }}>{c.answer}</p>
          {c.also.length > 0 && <p style={{ fontSize: 15, color: 'var(--mute)' }}>Also right: {c.also.join(', ')}</p>}
        </div>
      ) : (
        <div style={{ display: 'flex', alignItems: 'center', gap: 20, minHeight: 44 }}>
          <div role="img" aria-label="Answer hidden" style={{ display: 'flex', gap: 4 }}>{Array.from({ length: 10 }, (_, i) => <span key={i} style={{ width: 17, height: 26, borderRadius: 5, background: '#2a1f55' }} />)}</div>
          <span style={{ marginLeft: 'auto', fontSize: 15, fontWeight: 600 }}>Hold <K>H</K> to see it</span>
        </div>
      )}
      {!guide && (c.game.phase === 'ready' || c.game.phase === 'live') && <p style={{ marginTop: 10, padding: '9px 13px', borderRadius: 9, background: 'var(--ink)', fontSize: 17 }}><b style={{ color: 'var(--mute)', fontSize: 14, marginRight: 8 }}>Say</b>Question {c.idx + 1}. {c.game.category && `(${c.game.category}) `}{prompt}</p>}
      {c.note && !shown && <p style={{ marginTop: 8, fontSize: 15, color: 'var(--warn)' }}><b>Note:</b> {c.note}</p>}
      {shown && c.fact && <p style={{ marginTop: 10, padding: '9px 13px', borderRadius: 9, background: 'var(--ink)', fontSize: 17 }}><b style={{ color: 'var(--mute)', fontSize: 14, marginRight: 8 }}>Read out</b>{c.fact}</p>}
    </div>
    </>
  );
}

/** The song, dialogue, video or picture of this question: what it is doing, and the buttons for it. */
function ClipCard({ v, c, run, now }: { v: HostView; c: HostCurrent; run: Run; now: number }) {
  const m = c.game.media;
  const phase = c.game.phase;
  // While a team answers, the list needs the room and the clip has no buttons.
  if (!m || phase === 'buzzed' || phase === 'judged') return null;
  const pos = Math.min(m.ms, m.pos + (m.at === null ? 0 : Math.max(0, now - m.at)));
  const playing = m.at !== null && pos < m.ms;
  const picture = m.kind === 'image';
  const busy = (phase === 'live' && (c.game.paused || c.game.closing));
  const can = !busy && m.plays > 0 && m.ms > 0;
  const video = c.kind === 'video';
  const ready = v.ready.screen;
  const state = playing ? (picture ? 'Opening' : 'Playing') : m.plays === 0 ? (ready.ok ? 'Loaded on the projector' : ready.why === 'media-error' ? 'The projector cannot play this file' : 'Loading on the projector') : pos >= m.ms ? (picture ? 'Fully open' : 'Finished') : 'Stopped';
  return (
    <div className="card" style={{ padding: '12px 18px', display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 11, flexWrap: 'wrap' }}>
        <Icon n={c.kind} c="#ffc940" />
        <b style={{ fontSize: 16 }}>{KIND_LABEL[c.kind]}</b>
        <span className={`pill ${playing ? 'gold' : ready.why === 'media-error' && m.plays === 0 ? 'bad' : ready.ok || m.plays ? 'ok' : 'warn'}`}>{state}</span>
        {video && m.muted && <span className="pill warn"><Icon n="mute" s={15} />Muted</span>}
        {m.ms > 0 && <span className="num" style={{ marginLeft: 'auto', fontSize: 15, fontWeight: 600 }}>{fmtTime(pos)} of {fmtTime(m.ms)}</span>}
      </div>
      {m.ms > 0 && <div style={{ height: 10, borderRadius: 5, background: 'rgba(255,255,255,.14)' }}><div style={{ width: `${(pos / m.ms) * 100}%`, height: '100%', borderRadius: 5, background: 'var(--gold)' }} /></div>}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        {video && (
          <button type="button" className="btn" aria-pressed={m.muted} onClick={() => run({ k: 'mute', on: !m.muted })} style={m.muted ? { background: 'rgba(255,201,64,.18)', borderColor: 'var(--gold)', color: 'var(--goldt)', fontWeight: 700 } : undefined}>
            <Icon n={m.muted ? 'mute' : 'sound'} s={19} />{m.muted ? 'Video muted' : 'Mute the video'} <K>M</K>
          </button>
        )}
        {!picture && playing && <button type="button" className="btn" onClick={() => run({ k: 'clip', do: 'stop' })}><Icon n="stop" s={16} />Stop <K>S</K></button>}
        {!picture && !playing && can && pos < m.ms && <button type="button" className="btn" onClick={() => run({ k: 'clip', do: 'play' })}><Icon n="play" s={16} />Play on <K>S</K></button>}
        {!picture && can && <button type="button" className="btn" disabled={m.replaysLeft <= 0} onClick={() => run({ k: 'clip', do: 'replay' })}><Icon n="again" s={17} />Play again <K>R</K></button>}
        <span className="lbl" style={{ flex: '1 1 160px' }}>
          {m.plays === 0 ? (c.buzzFrom === 'end' ? `Plays when you press Go. The buzzers open after the ${KIND_NOUN[c.kind]}.` : picture ? 'Opens when you press Go, together with the buzzers.' : 'Plays when you press Go, together with the buzzers.')
            : phase === 'revealed' || picture ? '' : `${m.replaysLeft} replay${m.replaysLeft === 1 ? '' : 's'} left`}
        </span>
      </div>
    </div>
  );
}

const big = (kind: string): { className: string; style: CSSProperties } => ({ className: `btn ${kind}`, style: { minHeight: 74, fontSize: 23, borderRadius: 14, flexDirection: 'column', gap: 0, width: '100%', whiteSpace: 'normal' } });
const Sub = ({ children }: { children: ReactNode }) => <span style={{ fontSize: 15, fontWeight: 500 }}>{children}</span>;
const Top = ({ children }: { children: ReactNode }) => <span style={{ display: 'flex', alignItems: 'center', gap: 12 }}>{children}</span>;

function Stage({ v, c, run, now, name }: { v: HostView; c: HostCurrent; run: Run; now: number; name: (id: string | null | undefined) => string }) {
  const g = c.game;
  const noun = KIND_NOUN[c.kind];
  const clip = g.media && g.media.kind !== 'image';
  const left = g.endsAt !== null ? g.endsAt - now : g.remaining;
  const armed = g.armAt !== null && now >= g.armAt;
  const teamsLeft = v.teams.filter((t) => !c.lockedTeams.includes(t.id));

  if (g.phase === 'ready') {
    if (g.listening) {
      return (
        <div style={{ margin: 'auto', textAlign: 'center', display: 'flex', flexDirection: 'column', gap: 12, alignItems: 'center' }}>
          <h2 className="disp" style={{ fontSize: 40, lineHeight: 1.05 }}>{c.kind === 'video' ? 'Watching first' : 'Listening first'}</h2>
          <p style={{ fontSize: 17, color: '#d9d0f5' }}>The buzzers open by themselves when the {noun} ends.</p>
          <button type="button" className="btn line" onClick={once(() => run({ k: 'go' }))}>Open the buzzers now</button>
        </div>
      );
    }
    const played = !!g.media?.plays;
    return <LoadCheck v={v} run={run} kind="go" hotkey="Space" label={played || v.roundRobin ? 'Open the buzzers' : clip ? (c.buzzFrom === 'end' ? `Go: play the ${noun} first` : `Go: play the ${noun}, open the buzzers`) : 'Go: show it, open the buzzers'} />;
  }
  if (g.phase === 'live' && g.paused) {
    return (
      <>
        <div>
          <p style={{ fontSize: 16, fontWeight: 700, color: 'var(--warn)' }}>{g.heldBy.length ? `Stopped by itself: ${g.heldBy.map((h) => (h === 'screen' ? 'the projector' : name(h))).join(' and ')} dropped out` : 'You stopped the clock'}</p>
          <h2 className="disp" style={{ fontSize: 38, lineHeight: 1.05 }}>The question is covered</h2>
        </div>
        <LoadCheck v={v} run={run} kind="resume" hotkey="P" label="Carry on" />
      </>
    );
  }
  if (g.phase === 'live') {
    return (
      <>
        <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 10, height: 50, padding: '0 22px', borderRadius: 999, background: armed ? '#e0207e' : '#4a4466', fontSize: 21, fontWeight: 700, whiteSpace: 'nowrap' }}>{!armed ? 'Get ready' : g.closing ? 'Last seconds to buzz' : 'Buzzers are live'}</span>
          <span style={{ fontSize: 17, color: '#d9d0f5' }}>{!armed ? 'Phones and projector light up together' : g.closing ? `${g.pressed.length} of ${teamsLeft.length} pressed. Order so far` : 'Waiting for the first buzz'}</span>
          <span className="disp num" style={{ marginLeft: 'auto', fontSize: 54, lineHeight: 1, color: left <= 5000 ? 'var(--bad)' : undefined }}>{Math.max(0, Math.ceil(left / 1000))}</span>
        </div>
        <div style={{ height: 12, borderRadius: 6, background: 'rgba(255,255,255,.12)' }}><div style={{ width: `${Math.max(0, Math.min(100, (left / (g.closing ? Math.max(1, g.othersMs) : g.buzzMs)) * 100))}%`, height: '100%', borderRadius: 6, background: left <= 5000 ? '#ff4d5e' : 'var(--gold)' }} /></div>
        <div style={{ display: 'grid', gridTemplateColumns: `repeat(${v.teams.length}, minmax(0, 1fr))`, gap: 9 }}>
          {v.teams.map((t) => {
            // Sorted by press time, so a slow phone's earlier press moves up when it arrives.
            const at = c.buzzes.findIndex((b) => b.team === t.id);
            const b = c.buzzes[at];
            return (
            <div key={t.id} style={{ padding: '10px 12px', borderRadius: 10, background: t.pressed ? `${t.color}40` : 'var(--ink)', borderBottom: `4px solid ${t.color}`, opacity: t.locked ? 0.55 : 1 }}>
              <b style={{ display: 'block', fontSize: 15, lineHeight: 1.2 }}>{t.name}</b>
              {b && !t.locked ? (
                <span className="num" style={{ display: 'flex', alignItems: 'baseline', flexWrap: 'wrap', columnGap: 8, marginTop: 2, whiteSpace: 'nowrap' }}>
                  <b style={{ fontSize: 24, fontWeight: 800, lineHeight: 1.1, color: at === 0 ? 'var(--gold)' : undefined }}>{nth(at + 1)}</b>
                  <span style={{ fontSize: 15, fontWeight: 600 }}>{at === 0 ? s2(b.pressMs) : `+${s2(b.gapMs)}`}</span>
                </span>
              ) : (
                <span style={{ fontSize: 14, fontWeight: 600, color: t.locked || !t.online ? 'var(--bad)' : 'var(--ok)' }}>{t.locked ? 'Out' : t.online ? 'Buzzer lit' : 'No phone'}</span>
              )}
            </div>
            );
          })}
        </div>
        {g.clue && <p style={{ textAlign: 'center' }}><span className="pill gold" style={{ fontSize: 16, minHeight: 34 }}>Clue on the projector: {g.clue}</span></p>}
        <div style={{ marginTop: 'auto', display: 'flex', gap: 10 }}>
          {g.closing ? <button type="button" className="btn gold" style={{ flex: 1, minHeight: 60, fontSize: 18 }} onClick={once(() => run({ k: 'closeBuzz' }))}>Show the list now</button>
            : c.clue && !g.clue ? <button type="button" className="btn line" style={{ flex: 1, minHeight: 60, fontSize: 17 }} onClick={once(() => run({ k: 'clue' }))}>{g.format === 'clue' ? `Next clue · +${v.rules.correct - 10}` : 'Nobody knows it? Show the clue'} <K>L</K></button> : null}
        </div>
      </>
    );
  }
  if (g.phase === 'buzzed' && g.winner) {
    const w = g.winner.team;
    const ans = g.answerEndsAt ? Math.max(0, Math.ceil((g.answerEndsAt - now) / 1000)) : 0;
    const place = c.buzzes.findIndex((b) => b.team === w) + 1;
    return (
      <>
        <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
          <img src={logo(w)} alt="" style={{ width: 62, height: 72, objectFit: 'contain' }} />
          <div style={{ minWidth: 0 }}>
            <p style={{ fontSize: 15, fontWeight: 600, color: 'var(--goldt)' }}>{g.winner.manual ? 'Buzzed by you' : `Number ${place} on the list`}. Say: “{name(w)}, your answer?”</p>
            <h2 className="disp" style={{ fontSize: 40, lineHeight: 1.05 }}>{name(w)}</h2>
          </div>
          <div style={{ marginLeft: 'auto', textAlign: 'center' }}><span className="disp num" style={{ fontSize: 52, lineHeight: 1, color: ans === 0 ? 'var(--bad)' : undefined }}>{ans}</span><p className="lbl">{ans ? 'seconds' : 'You decide'}</p></div>
        </div>
        <table className="tbl" style={{ background: 'var(--ink)' }}>
          <thead><tr><th scope="col" style={{ width: '22%' }}>Place</th><th scope="col" style={{ width: '30%' }}>Team</th><th scope="col" style={{ width: '17%' }}>Pressed at</th><th scope="col" style={{ width: '15%' }}>Gap</th><th scope="col" style={{ width: '16%' }}>Phone delay</th></tr></thead>
          <tbody>
            {c.buzzes.map((b, i) => {
              const wrong = c.lockedTeams.includes(b.team);
              return (
                <tr key={b.team}>
                  <td className="num" style={{ fontWeight: 700, color: wrong ? 'var(--bad)' : b.team === w ? 'var(--gold)' : undefined }}>{i + 1}. {wrong ? 'Wrong' : b.team === w ? 'Answering' : b.team === c.nextInLine ? 'Next' : 'Waiting'}</td>
                  <th scope="row" style={{ fontWeight: 700 }}>{name(b.team)}</th>
                  <td className="num">{b.manual ? 'By you' : s2(b.pressMs)}</td>
                  <td className="num">{i === 0 ? 'First' : `+${s2(b.gapMs)}`}</td>
                  <td className="num">{b.rtt === null ? '' : `${b.rtt} ms`}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {c.buzzes.filter((b) => b.review).map((b) => (
          <div key={b.team} role="alert" style={{ display: 'flex', alignItems: 'center', gap: 14, padding: '10px 14px', borderRadius: 12, background: 'rgba(255,201,64,.14)', border: '1px solid rgba(255,201,64,.55)', fontSize: 15 }}>
            <span style={{ flex: 1 }}><b>Very close.</b> {name(b.team)}’s press was held up by their network. Their phone says they pressed {s2(b.claimGapMs ?? 0)} before {name(w)}.</span>
            <button type="button" className="btn sm" onClick={once(() => run({ k: 'overrule', team: b.team }))}>Put {name(b.team)} first</button>
          </div>
        ))}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 12, marginTop: 'auto' }}>
          <button type="button" {...big('yes')} onClick={once(() => run({ k: 'correct' }))}><Top>Correct <K>C</K></Top><Sub>+{v.rules.correct}, the answer stays hidden</Sub></button>
          <button type="button" {...big('no')} onClick={once(() => run({ k: 'wrong' }))}><Top>Wrong <K>W</K></Top><Sub>−{v.rules.wrong}{c.nextInLine ? `, then ${name(c.nextInLine)} answer` : ', nobody else on the list'}</Sub></button>
        </div>
      </>
    );
  }
  if (g.phase === 'judged') {
    return (
      <>
        <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
          <img src={logo(g.solvedBy!)} alt="" style={{ width: 74, height: 86, objectFit: 'contain' }} />
          <div><p style={{ fontSize: 16, fontWeight: 700, color: 'var(--ok)' }}>Judged correct, not shown yet</p><h2 className="disp" style={{ fontSize: 42, lineHeight: 1.05 }}>{name(g.solvedBy)}</h2></div>
        </div>
        {g.wrongBy.length > 0 && <p style={{ fontSize: 16, color: '#d9d0f5' }}>Wrong before them (−{v.rules.wrong} each): {g.wrongBy.map(name).join(', ')}</p>}
        <div style={{ marginTop: 'auto' }}><button type="button" {...big('gold')} onClick={once(() => run({ k: 'reveal' }))}><Top>Show the answer <K>Space</K></Top><Sub>On the projector, with +{v.rules.correct} on the board</Sub></button></div>
        <p style={{ fontSize: 15, color: 'var(--mute)', textAlign: 'center' }}>Pressed Correct by mistake? Ctrl Z takes it back.</p>
      </>
    );
  }
  if (g.phase === 'closed') {
    const starting = v.starting?.kind === 'again' || v.starting?.kind === 'clue' || v.startFailed?.kind === 'again' || v.startFailed?.kind === 'clue';
    const kind = v.starting?.kind === 'clue' || v.startFailed?.kind === 'clue' ? 'clue' : 'again';
    return (
      <>
        <div>
          <p style={{ fontSize: 16, fontWeight: 700, color: 'var(--warn)' }}>{g.wrongBy.length ? `Wrong: ${g.wrongBy.map(name).join(', ')}` : 'Time is up'}</p>
          <h2 className="disp" style={{ fontSize: 38, lineHeight: 1.05 }}>{g.wrongBy.length >= v.teams.length ? 'All four were wrong' : 'Nobody has it yet'}</h2>
          <p style={{ fontSize: 16, color: '#d9d0f5', marginTop: 4 }}>The answer is still hidden.{teamsLeft.length && teamsLeft.length < v.teams.length ? ` ${teamsLeft.map((t) => t.name).join(' and ')} can still play.` : ''}</p>
        </div>
        {starting || (teamsLeft.length > 0 && !v.ready.all) ? <LoadCheck v={v} run={run} kind={kind} hotkey={kind === 'clue' ? 'L' : 'O'} label={kind === 'clue' ? 'Show the clue, open the buzzers' : 'Open the buzzers again'} /> : null}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 12, marginTop: starting ? 0 : 'auto' }}>
          {!starting && teamsLeft.length > 0 && v.ready.all && c.clue && !g.clue && <button type="button" {...big('line')} onClick={once(() => run({ k: 'clue' }))}><Top>Show the clue <K>L</K></Top><Sub>Opens the buzzers again</Sub></button>}
          {!starting && teamsLeft.length > 0 && v.ready.all && <button type="button" {...big('line')} onClick={once(() => run({ k: 'again' }))}><Top>Open again <K>O</K></Top><Sub>{clip ? `The ${noun} carries on` : 'For the teams that are left'}</Sub></button>}
          <button type="button" {...big('gold')} onClick={once(() => run({ k: 'reveal' }))}><Top>Show the answer <K>Space</K></Top><Sub>No points for anyone</Sub></button>
        </div>
      </>
    );
  }
  return (
    <div style={{ margin: 'auto', textAlign: 'center', display: 'flex', flexDirection: 'column', gap: 10, alignItems: 'center' }}>
      <span className={`pill ${g.outcome === 'correct' ? 'ok' : 'warn'}`} style={{ fontSize: 17, minHeight: 36, padding: '0 18px' }}>{g.outcome === 'correct' ? `+${v.rules.correct} ${name(g.solvedBy)}` : 'Nobody scored'}</span>
      {g.wrongBy.length > 0 && <p style={{ fontSize: 16, color: 'var(--mute)' }}>Wrong: {g.wrongBy.map(name).join(', ')}</p>}
      <p style={{ fontSize: 17, color: '#d9d0f5' }}>{v.next !== null ? 'The answer is on the projector. Press N for the next question.' : 'That was the last question.'}</p>
    </div>
  );
}

export default function LiveTab({ v, run, now, name, priv, peek, setPeek }: { v: HostView; run: Run; now: number; name: (id: string | null | undefined) => string; priv: boolean; peek: boolean; setPeek: (on: boolean) => void }) {
  const c = v.cur;
  const border = c?.game.phase === 'buzzed' ? v.teams.find((t) => t.id === c.game.winner?.team)?.color : undefined;
  return (
    <div style={{ flex: 1, display: 'flex', gap: 14, padding: '14px 20px', minHeight: 0 }}>
      <aside style={{ width: 292, flex: 'none', display: 'flex', flexDirection: 'column', gap: 8, minHeight: 0, overflow: 'auto' }}>
        {v.teams.map((t, i) => <TeamCard key={t.id} t={t} n={i + 1} run={run} v={v} why={v.ready.teams.find((x) => x.team === t.id)?.why ?? null} />)}
        <QuestionList v={v} run={run} hidden={priv} />
      </aside>
      <section style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 12, overflow: 'auto' }}>
        {!c ? (
          <div className="card" style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 14, padding: 30, textAlign: 'center' }}>
            <h1 className="disp" style={{ fontSize: 46, lineHeight: 1.05, color: 'var(--goldt)' }}>{v.ended ? 'The show has ended' : v.total ? 'Ready when you are' : 'No questions yet'}</h1>
            <p style={{ fontSize: 17, color: '#d9d0f5', maxWidth: 520 }}>{v.ended ? 'The champions are on the projector. You can open the show again in Setup.' : v.roundRobin ? 'Pair and test the buzzers first. Next question puts the question on screen immediately. Press Space to open the buzzers.' : v.total ? 'Press Pair buzzers on the right, then Next question. The round intro comes up by itself.' : 'Write your questions in Settings. Only questions that are ready come into the show.'}</p>
            {v.unfinished > 0 && <p style={{ fontSize: 16, color: 'var(--warn)' }}>{v.unfinished} question{v.unfinished === 1 ? ' is' : 's are'} not ready and will not be played. <a href="/buzzer/host/settings/questions/">Finish them</a></p>}
          </div>
        ) : (
          <>
            <AnswerCard c={c} priv={priv} peek={peek} setPeek={setPeek} />
            <ClipCard v={v} c={c} run={run} now={now} />
            <div className="card" style={{ flex: 1, padding: '16px 18px', display: 'flex', flexDirection: 'column', gap: 13, borderColor: border }}><Stage v={v} c={c} run={run} now={now} name={name} /></div>
          </>
        )}
      </section>
      <aside style={{ width: 350, flex: 'none', display: 'flex', flexDirection: 'column', gap: 10, minHeight: 0, overflow: 'auto' }}>
        <div className="card" style={{ padding: 10, flex: 'none' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}><h2 className="lbl">Projector: {sceneName(v.program)}</h2><span className="tag">On air</span></div>
          <Monitor label="On the projector now" />
        </div>
        {v.program === 'pairing' && <PairStepper v={v} run={run} compact />}
        <ShowControl v={v} run={run} />
        <div className="card" style={{ flex: '1 0 130px', padding: '11px 13px', overflow: 'auto' }}>
          <h2 className="lbl" style={{ marginBottom: 3 }}>What happened</h2>
          {v.log.slice(0, 10).map((e) => (
            <div key={e.seq} style={{ display: 'flex', gap: 10, padding: '6px 0 4px', borderBottom: '1px solid rgba(255,255,255,.09)', fontSize: 14, lineHeight: 1.3, opacity: e.undone ? 0.5 : 1, textDecoration: e.undone ? 'line-through' : undefined }}>
              <span className="num" style={{ color: 'var(--mute)', flex: 'none' }}>{new Date(e.at).toLocaleTimeString('en-GB')}</span>
              <span>{priv ? e.text : (e.secret ?? e.text)}</span>
            </div>
          ))}
        </div>
      </aside>
    </div>
  );
}
