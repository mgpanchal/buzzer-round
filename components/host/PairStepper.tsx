'use client';

import type { Command, HostView } from '@/lib/protocol';

/** The team after (dir 1) or before (dir -1) the one on screen. null = the summary, which follows the last team. */
export function pairNeighbour(v: HostView, dir: 1 | -1): string | null {
  const ids = v.devices.map((d) => d.team);
  if (v.pairTeam === null) return dir === 1 ? (ids[0] ?? null) : (ids.at(-1) ?? null);
  const i = ids.indexOf(v.pairTeam) + dir;
  return i < 0 ? ids[0] : (ids[i] ?? null);
}

/** The one way in: the first team without a phone comes up on the projector. */
export const pairStart = (v: HostView): Command => ({ k: 'pairStep', team: v.devices.find((d) => !d.online)?.team ?? null });

/**
 * Pair buzzers: one button to start, then Next from team to team. Only the team on the projector is shown here;
 * the projector itself (and its mini picture above) shows how far the others are.
 */
export default function PairStepper({ v, run, compact = false }: { v: HostView; run: (c: Command) => void; compact?: boolean }) {
  const total = v.devices.length;
  const ready = v.devices.filter((d) => d.online).length;
  const onAir = v.program === 'pairing';
  const go = (dir: 1 | -1) => run({ k: 'pairStep', team: pairNeighbour(v, dir) });
  const size = { minHeight: compact ? 48 : 58, fontSize: compact ? 16 : 19 };

  if (!onAir) {
    return (
      <div className="card" style={{ flex: 'none', padding: compact ? 11 : 16, display: 'flex', alignItems: 'center', gap: 16 }}>
        <button type="button" className={`btn ${ready < total ? 'gold' : ''}`} style={{ ...size, flex: 1 }} onClick={() => run(pairStart(v))}>Pair buzzers</button>
        <span className="num" style={{ fontWeight: 700, fontSize: 16, color: ready === total ? 'var(--ok)' : 'var(--mute)' }}>{ready} of {total} ready</span>
      </div>
    );
  }

  const cur = v.test.active ? undefined : v.devices.find((d) => d.team === v.pairTeam);
  const team = v.teams.find((t) => t.id === cur?.team);
  const no = v.devices.findIndex((d) => d.team === cur?.team) + 1;
  const passed = v.devices.filter((d) => d.test !== null).length;
  const tested = v.ready.teams.filter((t) => t.tested).length === total;
  const [title, note, good] = v.test.active
    ? ['Testing the buzzers', `${passed} of ${total} teams have pressed`, passed === total]
    : cur
      ? [team?.name ?? '', cur.online ? 'Connected. Press Next' : cur.paired ? 'Phone is offline. Open its buzzer page' : 'Scan the QR code now', cur.online]
      : [`${ready} of ${total} buzzers ready`, ready < total ? 'Press Back for a missing team' : tested ? 'All tested. Press Next question' : 'Now test them', ready === total];
  return (
    <div className="card" style={{ flex: 'none', padding: compact ? 11 : 16, display: 'flex', flexDirection: 'column', gap: compact ? 10 : 14, borderColor: team ? team.color : 'rgba(255,201,64,.5)' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
        {team && <img src={`/buzzer/logos/${team.id}.webp`} alt="" style={{ width: compact ? 36 : 48, height: compact ? 42 : 56, objectFit: 'contain', flex: 'none' }} />}
        <div role="status" style={{ minWidth: 0, flex: 1 }}>
          <b style={{ display: 'block', fontSize: compact ? 18 : 23, fontWeight: 800, lineHeight: 1.15 }}>{title}</b>
          <span className="num" style={{ fontSize: compact ? 14 : 16, fontWeight: 600, color: good ? 'var(--ok)' : 'var(--gold)' }}>{note}</span>
        </div>
        {cur && <span className="num" style={{ fontWeight: 700, fontSize: 14, color: 'var(--mute)', whiteSpace: 'nowrap' }}>{no} of {total}</span>}
      </div>
      <div style={{ display: 'flex', gap: 9 }}>
        {v.test.active ? (
          <button type="button" className={`btn ${passed === total ? 'gold' : ''}`} style={{ ...size, flex: 1 }} onClick={() => run({ k: 'testStop' })}>{passed === total ? 'Done' : 'Stop the test'}</button>
        ) : (
          <>
            {no !== 1 && <button type="button" className="btn" style={size} onClick={() => go(-1)}>Back</button>}
            {cur ? (
              <button type="button" className={`btn ${cur.online ? 'yes' : 'gold'}`} style={{ ...size, flex: 1 }} onClick={() => go(1)}>{no < total ? 'Next' : 'Finish'} <span className="kbd">→</span></button>
            ) : (
              <button type="button" className={`btn ${tested ? '' : 'gold'}`} style={{ ...size, flex: 1 }} onClick={() => run({ k: 'testStart' })}>{tested ? 'Test again' : 'Test all buzzers'}</button>
            )}
          </>
        )}
      </div>
    </div>
  );
}
