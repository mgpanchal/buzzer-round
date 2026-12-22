'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Icon } from '@/components/icons';
import { openProjector } from '@/lib/openProjector';
import { holding, type Command, type HostView } from '@/lib/protocol';
import { useLive, useTick } from '@/lib/useLive';
import { useWakeLock } from '@/lib/useWakeLock';
import LiveTab from './LiveTab';
import { pairNeighbour, pairStart } from './PairStepper';
import { LogTab, SetupTab } from './SetupTab';
import { SCENE_LIST } from './ShowControl';

/** The control room: one screen for the live show, plus setup and the log. */

type Tab = 'live' | 'setup' | 'log';
const TABS: [Tab, string][] = [['live', 'Live show'], ['setup', 'Setup and buzzers'], ['log', 'Log and undo']];
const STEPS = ['Ready', 'Live', 'Buzz', 'Judged', 'Shown'];
const STEP: Record<string, number> = { ready: 0, live: 1, buzzed: 2, judged: 3, closed: 3, revealed: 4 };

const isTyping = (t: EventTarget | null) => {
  const el = t as HTMLElement | null;
  if (!el?.tagName) return false;
  if (el.tagName === 'INPUT') return !['checkbox', 'radio', 'button', 'submit', 'range'].includes((el as HTMLInputElement).type);
  return el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable;
};
const K = ({ children }: { children: React.ReactNode }) => <span className="kbd">{children}</span>;

export default function HostConsole() {
  const { view: v, status, command, offset } = useLive<HostView>({ role: 'host', reloadOnNewBuild: false });
  const [tab, setTab] = useState<Tab>('live');
  const [toast, setToast] = useState<{ text: string; bad: boolean } | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useWakeLock(true);
  // Also wake exactly when the lights come on, so this screen goes live at the same instant as the phones.
  const tick = useTick(200, [v?.cur?.game.armAt != null ? v.cur.game.armAt - offset : null]);
  const now = tick + offset;

  // Private mode (on by default, remembered on this laptop): answers stay hidden unless the host holds H.
  const [priv, setPriv] = useState(() => {
    try {
      return localStorage.getItem('bzr_private') !== '0';
    } catch {
      return true;
    }
  });
  const [peek, setPeek] = useState(false);
  const setPrivate = (on: boolean) => {
    if (!on && !confirm('Turn private mode off? Answers show in big letters, and anyone behind you can read them.')) return;
    setPriv(on);
    setPeek(false);
    try {
      localStorage.setItem('bzr_private', on ? '1' : '0');
    } catch {
      /* private browsing: the choice lasts until the page reloads */
    }
  };
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() === 'h' && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && !isTyping(e.target)) setPeek(true);
    };
    const up = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() === 'h') setPeek(false);
    };
    const hide = () => setPeek(false);
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', hide);
    document.addEventListener('visibilitychange', hide);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('blur', hide);
      document.removeEventListener('visibilitychange', hide);
    };
  }, []);

  const say = useCallback((text: string, bad = false) => {
    setToast({ text, bad });
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), bad ? 5000 : 2500);
  }, []);

  // The same action twice within 0.6 s is a double press, not a decision. Points and added time may repeat.
  const last = useRef({ k: '', at: 0 });
  const run = useCallback(
    async (c: Command) => {
      const t = Date.now();
      if (last.current.k === c.k && t - last.current.at < 600 && !['adjust', 'addTime', 'cue', 'volume', 'manualBuzz'].includes(c.k)) return;
      last.current = { k: c.k, at: t };
      const r = await command(c);
      if (!r.ok) say(r.message || 'That did not work.', true);
    },
    [command, say],
  );

  const cur = v?.cur ?? null;
  const g = cur?.game ?? null;
  const name = (id: string | null | undefined) => v?.teams.find((t) => t.id === id)?.name ?? id ?? '';

  /** The one big button: what the host most likely wants next. */
  const primary: { label: string; key: string; cmd: Command | null; tone: string } = (() => {
    const wait = (label: string) => ({ label, key: '', cmd: null, tone: 'gold' });
    if (!v) return wait('Connecting');
    if (v.ended) return wait('Show ended');
    if (!cur || g?.phase === 'revealed') {
      if (v.next !== null) return { label: `Next question (${v.next + 1})`, key: 'N', cmd: { k: 'next' }, tone: 'gold' };
      if (v.tie.length > 1 && v.rules.suddenDeath && v.spares > 0 && v.played > 0) return { label: 'Sudden-death question', key: 'N', cmd: { k: 'tiebreak' }, tone: 'gold' };
      return v.total ? { label: 'Crown the champions', key: '', cmd: { k: 'end' }, tone: 'gold' } : wait('No questions yet');
    }
    switch (g?.phase) {
      case 'ready': return g.listening ? wait('Playing first') : v.starting ? wait('Starting') : !holding(v.ready, 'go').length && !v.ready.needsTest ? { label: v.roundRobin ? 'Open buzzers' : 'Go', key: 'Space', cmd: { k: 'go' }, tone: 'gold' } : wait(holding(v.ready, 'go').length ? 'Getting ready' : 'Test the buzzers first');
      case 'live': return g.paused ? (v.ready.screen.ok && !v.starting ? { label: 'Carry on', key: 'P', cmd: { k: 'resume' }, tone: 'gold' } : wait(v.starting ? 'Starting' : 'Waiting for the projector')) : g.closing ? { label: 'Show the list', key: '', cmd: { k: 'closeBuzz' }, tone: 'gold' } : wait('Waiting for a buzz');
      case 'buzzed': return { label: 'Correct', key: 'C', cmd: { k: 'correct' }, tone: 'yes' };
      default: return { label: 'Show the answer', key: 'Space', cmd: { k: 'reveal' }, tone: 'gold' };
    }
  })();

  const stopAndShow = useCallback(() => {
    if (confirm('Stop this question and show the answer now? Nobody scores.')) void run({ k: 'reveal' });
  }, [run]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTyping(e.target) || !v || e.repeat) return; // a held key fires once
      const k = e.key.toLowerCase();
      if (e.ctrlKey || e.metaKey) {
        if (k === 'z' || k === 'y') {
          e.preventDefault();
          void run({ k: k === 'y' || e.shiftKey ? 'redo' : 'undo' });
        }
        return;
      }
      if (e.altKey) return;
      if (e.shiftKey) {
        const n = Number(e.code.replace('Digit', ''));
        if (n >= 1 && n <= v.teams.length) return void run({ k: 'manualBuzz', team: v.teams[n - 1].id });
        const sc = SCENE_LIST.find((x) => x.key === k && !(v.roundRobin && x.scene === 'round'));
        if (sc?.scene === 'pairing') void run(pairStart(v));
        else if (sc && sc.scene !== 'break') void run({ k: 'cue', scene: sc.scene });
        return;
      }
      const m = g?.media;
      if (k === ' ') {
        // Space on a focused button would press it as well: the show action wins.
        e.preventDefault();
        if (g?.phase === 'ready' && !g.listening) void run({ k: 'go' });
        else if (g?.phase === 'judged' || g?.phase === 'closed') void run({ k: 'reveal' });
      } else if (k === 'c' && g?.phase === 'buzzed') void run({ k: 'correct' });
      else if (k === 'w' && g?.phase === 'buzzed') void run({ k: 'wrong' });
      else if (k === 'p' && g?.phase === 'live') void run({ k: g.paused ? 'resume' : 'pause' });
      else if (k === 'n') void run({ k: v.next === null && v.tie.length > 1 && v.played > 0 ? 'tiebreak' : 'next' });
      else if (k === 'l' && (g?.phase === 'live' || g?.phase === 'closed') && !g.clue) void run({ k: 'clue' });
      else if (k === 'o' && g?.phase === 'closed') void run({ k: 'again' });
      else if (k === 'm' && m && cur?.kind === 'video') void run({ k: 'mute', on: !m.muted });
      else if (k === 's' && m && m.kind !== 'image' && m.plays > 0) void run({ k: 'clip', do: m.at !== null && m.pos + (now - m.at) < m.ms ? 'stop' : 'play' });
      else if (k === 'r' && m && m.kind !== 'image' && m.plays > 0) void run({ k: 'clip', do: 'replay' });
      else if (k === '+' || k === '=') void run({ k: 'addTime', sec: 5 });
      else if (k === 't') void run({ k: 'take' });
      else if (k === 'escape') void run({ k: 'cue', scene: null });
      else if (v.program === 'pairing' && !v.test.active && (k === 'arrowright' || k === 'arrowleft')) {
        e.preventDefault();
        if (k === 'arrowright' ? v.pairTeam !== null : v.pairTeam !== v.devices[0]?.team) void run({ k: 'pairStep', team: pairNeighbour(v, k === 'arrowright' ? 1 : -1) });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [v, g, cur?.kind, run, now]);

  if (!v) {
    return (
      <main className="app" style={{ display: 'grid', placeItems: 'center', textAlign: 'center' }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16, alignItems: 'center', fontSize: 18 }}>
          {status === 'denied' ? 'Your sign-in has ended.' : 'Connecting to the show…'}
          {status === 'denied' && <a className="btn gold" href="/buzzer/host/login/">Sign in again</a>}
        </div>
      </main>
    );
  }

  const online = v.devices.filter((d) => d.online).length;
  const showProjector = async () => {
    if (!(await openProjector())) say('Your browser blocked the projector window. Allow pop-ups for this site, then click again.', true);
  };
  const dotted = STEP[g?.phase ?? ''] ?? -1;

  return (
    <main className="app" style={{ height: '100vh', display: 'flex', flexDirection: 'column', overflow: 'hidden', minWidth: 1180 }}>
      <header style={{ flex: 'none', display: 'flex', alignItems: 'center', gap: 14, minHeight: 60, padding: '8px 20px', background: 'var(--ink)', borderBottom: '1px solid rgba(255,255,255,.12)', whiteSpace: 'nowrap' }}>
        <div style={{ fontWeight: 800, fontSize: 18, lineHeight: 1, letterSpacing: '.04em' }}>BUZZER <span style={{ color: 'var(--gold)' }}>ROUND</span></div>
        <span className="tag" style={{ background: status !== 'open' || v.ended || !cur ? '#4a4466' : undefined }}>{status !== 'open' ? 'Reconnecting' : v.ended ? 'Ended' : cur ? 'Live' : 'Not started'}</span>
        <b className="num" style={{ fontSize: 16, flex: cur ? 'none' : undefined, overflow: 'hidden', textOverflow: 'ellipsis', minWidth: 0 }}>{cur ? (cur.game.tiebreak ? 'Sudden death' : `Q${cur.idx + 1} of ${v.total}`) : v.show.name}</b>
        <nav aria-label="Control room" style={{ display: 'flex', gap: 4 }}>
          {TABS.map(([id, label]) => <button key={id} type="button" className="tab" aria-pressed={tab === id} onClick={() => setTab(id)}>{label}</button>)}
        </nav>
        <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 10 }}>
          <span className="num" style={{ display: 'flex', alignItems: 'center', gap: 7, fontSize: 15, fontWeight: 600 }}><span className={`dot${online < v.devices.length ? ' wait' : ''}`} />{online} of {v.devices.length} buzzers</span>
          <button type="button" className={`btn sm${v.screens ? '' : ' gold'}`} onClick={() => void showProjector()}><Icon n="screen" s={17} />{v.screens ? 'Projector on' : 'Open projector'}</button>
          <button type="button" className="btn sm" aria-pressed={priv} onClick={(e) => { setPrivate(!priv); e.currentTarget.blur(); }} style={{ borderColor: priv ? 'rgba(61,220,132,.6)' : 'rgba(255,77,94,.6)', color: priv ? 'var(--ok)' : 'var(--bad)' }}><Icon n={priv ? 'lock' : 'eye'} s={16} />Private mode {priv ? 'on' : 'off'}</button>
          <a href="/buzzer/host/settings/" className="btn sm" style={{ color: 'var(--text)' }}>Settings</a>
          <button type="button" className="tab" onClick={async () => { await fetch('/buzzer/api/logout/', { method: 'POST' }); location.href = '/buzzer/host/login/'; }}>Sign out</button>
        </div>
      </header>

      {tab === 'live' && <LiveTab v={v} run={run} now={now} name={name} priv={priv} peek={peek} setPeek={setPeek} />}
      {tab === 'setup' && <SetupTab v={v} run={run} openProj={() => void showProjector()} />}
      {tab === 'log' && <LogTab v={v} run={run} priv={priv} />}

      <footer style={{ flex: 'none', display: 'flex', alignItems: 'center', gap: 12, minHeight: 74, padding: '10px 20px', background: 'var(--ink)', borderTop: '1px solid rgba(255,255,255,.12)' }}>
        <button type="button" className="btn" disabled={!v.canUndo} onClick={() => void run({ k: 'undo' })}><Icon n="undo" s={18} />Undo <K>Ctrl Z</K></button>
        <button type="button" className="btn" disabled={!v.canRedo} onClick={() => void run({ k: 'redo' })}>Redo</button>
        <div style={{ display: 'flex', gap: 18, margin: '0 auto' }} aria-label="Where we are">
          {STEPS.map((s, i) => (
            <span key={s} style={{ display: 'flex', alignItems: 'center', gap: 7, fontSize: 15, fontWeight: i === dotted ? 700 : 500, color: i === dotted ? 'var(--gold)' : 'var(--mute)' }}>
              <span style={{ width: 11, height: 11, borderRadius: '50%', background: i === dotted ? 'var(--gold)' : i < dotted ? '#3ddc84' : '#4a4466' }} />{s}
            </span>
          ))}
        </div>
        {g && (g.phase === 'live' || g.phase === 'buzzed') && <button type="button" className="btn" onClick={() => void run({ k: 'addTime', sec: 5 })}>+5 s <K>+</K></button>}
        {g?.phase === 'live' && <button type="button" className="btn" onClick={stopAndShow}>Stop and show the answer</button>}
        {g?.phase === 'live' && !g.paused && <button type="button" className="btn" onClick={() => void run({ k: 'pause' })}>Pause <K>P</K></button>}
        {g?.phase === 'ready' && !v.starting && v.next !== null && <button type="button" className="btn" onClick={() => void run({ k: 'load', idx: v.next! })}>Skip this question</button>}
        {g?.phase === 'buzzed' && <button type="button" className="btn no" style={{ minHeight: 52, fontSize: 17 }} onClick={(e) => { if (e.detail <= 1) void run({ k: 'wrong' }); }}>Wrong <K>W</K></button>}
        <button type="button" className={`btn ${primary.tone}`} disabled={!primary.cmd} onClick={(e) => { if (e.detail <= 1 && primary.cmd) void run(primary.cmd); }} style={{ minHeight: 52, padding: '0 24px', fontSize: 18 }}>{primary.label} {primary.key && <K>{primary.key}</K>}</button>
      </footer>
      {toast && <div className={`toast${toast.bad ? ' bad' : ''}`} role={toast.bad ? 'alert' : 'status'}>{toast.text}</div>}
    </main>
  );
}
