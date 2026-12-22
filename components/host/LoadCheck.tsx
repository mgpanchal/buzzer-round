'use client';

import { holding, type Command, type HostView, type ReadyWhy, type StartKind } from '@/lib/protocol';

const WHY: Record<ReadyWhy, string> = {
  'no-phone': 'No phone connected yet',
  offline: 'Phone is offline',
  hidden: 'Buzzer page is not on screen',
  silent: 'Phone stopped answering',
  loading: 'Loading this question',
  clock: 'Setting its clock',
  slow: 'Connection is too slow',
  'not-started': 'Click Start on the projector',
  'media-loading': 'Loading the file',
  'media-error': 'Cannot play this file',
};
const WHY_SCREEN: Partial<Record<ReadyWhy, string>> = {
  offline: 'No projector window open',
  hidden: 'Window is covered or minimised',
  silent: 'Projector stopped answering',
};
/** Two words for the team cards. */
export const WHY_SHORT: Record<ReadyWhy, string> = {
  'no-phone': 'No phone', offline: 'Offline', hidden: 'Page hidden', silent: 'Not answering', loading: 'Loading', clock: 'Setting clock', slow: 'Too slow', 'not-started': 'Not started', 'media-loading': 'Loading', 'media-error': 'File error',
};

/**
 * Who is ready, and the start button. The button waits for the projector, for a phone that is loading this
 * question right now, and before the first question for a team that never connected a phone. It never waits for
 * a phone that dropped out: that team is named here, and can come back at any time.
 */
export default function LoadCheck({ v, run, kind, label, hotkey }: { v: HostView; run: (c: Command) => void; kind: StartKind; label: string; hotkey: string }) {
  const r = v.ready;
  const name = (id: string) => v.teams.find((t) => t.id === id)?.name ?? id;
  const starting = v.starting?.kind === kind ? v.starting : null;
  const ok = r.teams.filter((t) => t.ok).length;
  const missing = holding(r, kind).map((id) => (id === 'screen' ? 'the projector' : name(id)));
  const off = r.teams.filter((t) => !t.ok && !(kind === 'go' && t.hold)).map((t) => name(t.team));
  const needsTest = kind === 'go' && r.needsTest;
  const locked = missing.length > 0 || needsTest || !!starting;
  const rows = [
    ...r.teams.map((t) => ({
      id: t.team, label: name(t.team), ok: t.ok, color: v.teams.find((x) => x.id === t.team)?.color,
      note: starting?.confirmed.includes(t.team) ? 'Confirmed' : t.ok ? (needsTest && !t.tested ? 'Loaded, press test needed' : 'Loaded') : WHY[t.why!],
    })),
    { id: 'screen', label: 'Projector', ok: r.screen.ok, color: '#ffc940', note: r.screen.ok ? 'Loaded' : (WHY_SCREEN[r.screen.why!] ?? WHY[r.screen.why!]) },
  ];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 11, marginTop: 'auto' }}>
      <p role="status" className="num" style={{ fontSize: 17, fontWeight: 700, color: r.all ? 'var(--ok)' : 'var(--warn)' }}>
        {starting ? `Starting: ${starting.confirmed.length} of ${starting.confirmed.length + starting.waiting.length} phones confirmed` : `${ok} of ${r.teams.length} buzzers loaded`}
        {!starting && off.length > 0 && <span style={{ fontWeight: 500, color: '#d9d0f5' }}>. The show can go on: {off.join(' and ')} can come back at any time.</span>}
      </p>
      <div style={{ display: 'grid', gridTemplateColumns: `repeat(${rows.length}, minmax(0, 1fr))`, gap: 8 }}>
        {rows.map((x) => (
          <div key={x.id} style={{ padding: '10px 11px', borderRadius: 10, background: 'var(--ink)', borderBottom: `4px solid ${x.color}` }}>
            <b style={{ display: 'block', fontSize: 15, lineHeight: 1.2 }}>{x.label}</b>
            <span style={{ fontSize: 14, lineHeight: 1.25, fontWeight: 600, display: 'block', color: x.ok ? 'var(--ok)' : 'var(--warn)' }}>{x.note}</span>
          </div>
        ))}
      </div>
      {needsTest && !missing.length ? (
        <button type="button" className="btn gold" style={{ minHeight: 70, fontSize: 22, borderRadius: 14 }} disabled={v.test.active} onClick={(e) => { if (e.detail <= 1) { run({ k: 'scene', scene: 'pairing' }); run({ k: 'testStart' }); } }}>
          {v.test.active ? 'Testing: every team presses once' : 'Test all buzzers first'}
        </button>
      ) : (
        <button type="button" className="btn gold" disabled={locked} style={{ minHeight: 70, fontSize: 22, borderRadius: 14, whiteSpace: 'normal' }} onClick={(e) => { if (e.detail <= 1) run({ k: kind }); }}>
          {starting ? 'Starting…' : missing.length ? `Waiting for ${missing.join(', ')}` : label} {!missing.length && !starting && <span className="kbd">{hotkey}</span>}
        </button>
      )}
      <div style={{ display: 'flex', gap: 10, justifyContent: 'center', flexWrap: 'wrap', minHeight: 36 }}>
        {!starting && (missing.length > 0 || needsTest) && (
          <button type="button" className="btn sm" onClick={(e) => { if (e.detail <= 1) run({ k: kind, force: true }); }}>
            {missing.length ? `Start without ${missing.join(' and ')}` : 'Skip the press test and start'}
          </button>
        )}
        {(kind === 'resume' || (kind === 'go' && r.screen.why === 'media-error')) && !starting && v.spares > 0 && !v.cur?.game.wrongBy.length && (
          <button type="button" className="btn sm" onClick={(e) => { if (e.detail <= 1) run({ k: 'swap' }); }}>Use a spare question instead</button>
        )}
      </div>
    </div>
  );
}
