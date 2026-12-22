'use client';

import type { Command, HostView, ReadyWhy } from '@/lib/protocol';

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

type Kind = 'go' | 'resume' | 'clue' | 'again';

/**
 * Buzzers first, the question last: every team's phone must report this question loaded, and the projector its
 * clip or picture, before the start button unlocks. The same check comes back whenever the buzzers open again.
 */
export default function LoadCheck({ v, run, kind, label, hotkey }: { v: HostView; run: (c: Command) => void; kind: Kind; label: string; hotkey: string }) {
  const r = v.ready;
  const name = (id: string) => v.teams.find((t) => t.id === id)?.name ?? id;
  const starting = v.starting?.kind === kind ? v.starting : null;
  const failed = v.startFailed?.kind === kind ? v.startFailed : null;
  const ok = r.teams.filter((t) => t.ok).length;
  const missing = [...r.teams.filter((t) => !t.ok).map((t) => name(t.team)), ...(r.screen.ok ? [] : ['the projector'])];
  const needsTest = kind === 'go' && r.needsTest;
  const locked = !r.all || needsTest || !!starting;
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
      </p>
      <div style={{ display: 'grid', gridTemplateColumns: `repeat(${rows.length}, minmax(0, 1fr))`, gap: 8 }}>
        {rows.map((x) => (
          <div key={x.id} style={{ padding: '10px 11px', borderRadius: 10, background: 'var(--ink)', borderBottom: `4px solid ${x.color}` }}>
            <b style={{ display: 'block', fontSize: 15, lineHeight: 1.2 }}>{x.label}</b>
            <span style={{ fontSize: 14, lineHeight: 1.25, fontWeight: 600, display: 'block', color: x.ok ? 'var(--ok)' : 'var(--warn)' }}>{x.note}</span>
          </div>
        ))}
      </div>
      {failed && !starting && (
        <div role="alert" style={{ padding: '10px 14px', borderRadius: 10, background: 'rgba(215,38,61,.25)', border: '1px solid rgba(255,77,94,.55)', fontSize: 15, fontWeight: 600 }}>
          Not started: {failed.teams.map(name).join(', ') || 'a phone'} did not confirm in time. The question was never shown. Try again, or start without {failed.teams.length === 1 ? 'that team' : 'them'}.
        </div>
      )}
      {needsTest && r.all ? (
        <button type="button" className="btn gold" style={{ minHeight: 70, fontSize: 22, borderRadius: 14 }} disabled={v.test.active} onClick={(e) => { if (e.detail <= 1) { run({ k: 'scene', scene: 'pairing' }); run({ k: 'testStart' }); } }}>
          {v.test.active ? 'Testing: every team presses once' : 'Test all buzzers first'}
        </button>
      ) : (
        <button type="button" className="btn gold" disabled={locked} style={{ minHeight: 70, fontSize: 22, borderRadius: 14, whiteSpace: 'normal' }} onClick={(e) => { if (e.detail <= 1) run({ k: kind }); }}>
          {starting ? 'Starting…' : r.all ? label : `Waiting for ${missing.join(', ')}`} {r.all && !starting && <span className="kbd">{hotkey}</span>}
        </button>
      )}
      <div style={{ display: 'flex', gap: 10, justifyContent: 'center', flexWrap: 'wrap', minHeight: 36 }}>
        {!starting && (missing.length > 0 || needsTest || failed) && (
          <button type="button" className="btn sm" onClick={(e) => { if (e.detail <= 1) run({ k: kind, force: true }); }}>
            {missing.length ? `Start without ${missing.join(' and ')}` : needsTest ? 'Skip the press test and start' : 'Start with the phones that answer'}
          </button>
        )}
        {(kind === 'resume' || (kind === 'go' && r.screen.why === 'media-error')) && !starting && v.spares > 0 && !v.cur?.game.wrongBy.length && (
          <button type="button" className="btn sm" onClick={(e) => { if (e.detail <= 1) run({ k: 'swap' }); }}>Use a spare question instead</button>
        )}
      </div>
    </div>
  );
}
