'use client';

import { useState } from 'react';
import { Icon } from '@/components/icons';
import type { Command, HostView } from '@/lib/protocol';
import { logo, pts, s2 } from './LiveTab';
import PairStepper from './PairStepper';

type Run = (c: Command) => void;

function Volume({ label, value, onSet }: { label: string; value: number; onSet: (n: number) => void }) {
  const [draft, setDraft] = useState<number | null>(null);
  const send = () => {
    if (draft !== null) onSet(draft);
    setDraft(null);
  };
  return (
    <label className="field" style={{ flex: '1 1 220px' }}>
      {label}, {draft ?? value}%
      <input type="range" min={0} max={100} value={draft ?? value} onChange={(e) => setDraft(Number(e.target.value))} onPointerUp={send} onKeyUp={send} onBlur={send} style={{ width: '100%', accentColor: '#ffc940', minHeight: 28 }} />
    </label>
  );
}

export function SetupTab({ v, run, openProj }: { v: HostView; run: Run; openProj: () => void }) {
  const online = v.devices.filter((d) => d.online).length;
  const tested = v.devices.filter((d) => v.ready.teams.find((t) => t.team === d.team)?.tested).length;
  const stored = v.files.total === 0 || v.files.stored >= v.files.total;
  const checks: { ok: boolean; a: string; b: string; href?: string }[] = [
    { ok: v.total > 0 && v.unfinished === 0, a: `${v.total} question${v.total === 1 ? '' : 's'} in the show`, b: v.unfinished ? `${v.unfinished} more are not ready, so they are left out` : `${v.spares} spare${v.spares === 1 ? '' : 's'} for a tie or a replacement`, href: v.unfinished ? '/buzzer/host/settings/questions/' : undefined },
    { ok: v.screens > 0, a: v.screens ? 'Projector window open' : 'Projector window not open yet', b: v.screens > 1 ? `${v.screens} windows are open. Close the extra ones` : v.muted ? 'Sound is off' : 'Click Start in it once, for sound' },
    { ok: stored && v.screens > 0, a: 'Songs, videos and pictures on this laptop', b: v.files.total === 0 ? 'This show has no files' : `${v.files.stored} of ${v.files.total} files stored` },
    { ok: online === v.devices.length, a: `${online} of ${v.devices.length} buzzers connected`, b: v.devices.filter((d) => !d.online).map((d) => v.teams.find((t) => t.id === d.team)?.name).join(' and ') || 'All teams are here' },
    { ok: tested === v.devices.length, a: `${tested} of ${v.devices.length} buzzers passed the press test`, b: 'The test comes after the last team is paired' },
  ];
  return (
    <div style={{ flex: 1, overflow: 'auto', padding: '24px 28px', display: 'flex', gap: 20, alignItems: 'flex-start', flexWrap: 'wrap' }}>
      <section style={{ flex: '999 1 640px', display: 'flex', flexDirection: 'column', gap: 18, minWidth: 0 }}>
        <div style={{ display: 'flex', alignItems: 'flex-end', gap: 12, flexWrap: 'wrap' }}>
          <div style={{ flex: '1 1 300px' }}>
            <h1 style={{ fontSize: 30, fontWeight: 700, lineHeight: 1.1 }}>Teams and buzzers</h1>
            <p style={{ fontSize: 16, color: 'var(--mute)', marginTop: 4 }}>One phone per team. Press Pair buzzers, then Next after each team.</p>
          </div>
        </div>
        <PairStepper v={v} run={run} />
        <div style={{ overflowX: 'auto' }}>
          <table className="tbl" style={{ minWidth: 760 }}>
            <thead><tr><th scope="col" style={{ width: '25%' }}>Team</th><th scope="col" style={{ width: '12%' }}>Code</th><th scope="col" style={{ width: '22%' }}>Phone</th><th scope="col" style={{ width: '11%' }}>Delay</th><th scope="col" style={{ width: '13%' }}>Press test</th><th scope="col" style={{ width: '17%' }}>Action</th></tr></thead>
            <tbody>
              {v.devices.map((d) => {
                const t = v.teams.find((x) => x.id === d.team)!;
                const kind = /iPhone|iPad/.test(d.info) ? 'iPhone' : /Android/.test(d.info) ? 'Android' : 'Phone';
                const ok = v.ready.teams.find((x) => x.team === d.team)?.tested;
                return (
                  <tr key={d.team}>
                    <th scope="row"><span style={{ display: 'flex', alignItems: 'center', gap: 11, fontSize: 17, fontWeight: 700 }}><img src={logo(d.team)} alt="" style={{ width: 36, height: 42, objectFit: 'contain' }} />{t.name}</span></th>
                    <td className="num">{d.code}</td>
                    <td><span className={`pill ${d.online ? 'ok' : 'warn'}`}>{d.online ? `${kind} connected` : d.paired ? 'Offline' : 'Waiting'}</span></td>
                    <td className="num">{d.online ? `${d.rtt ?? '…'} ms` : ''}</td>
                    <td className="num" style={{ color: ok ? 'var(--ok)' : undefined }}>{d.test !== null ? `Passed, ${s2(d.test)}` : ok ? 'Passed' : v.test.active ? 'Waiting' : 'Not yet'}</td>
                    <td><button type="button" className="btn sm" onClick={() => { if (!d.paired || confirm(`Free ${t.name}’s place? Their phone stops working as a buzzer until a phone scans the code again.`)) run({ k: 'replacePhone', team: d.team }); }}>{d.paired ? 'Replace phone' : 'Free the place'}</button></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 16, flexWrap: 'wrap' }}>
          <p style={{ flex: '1 1 320px', fontSize: 15, color: 'var(--mute)' }}>A phone that drops out never stops the show. A team without a phone can still play: press Shift and 1 to 4 when they shout, and the buzz counts for them.</p>
          <button type="button" className="btn danger" disabled={!v.devices.some((d) => d.paired)} onClick={() => { if (confirm('Reset all phones? Every team scans its QR code again. Scores and questions stay as they are.')) run({ k: 'resetPhones' }); }}>Reset all phones</button>
        </div>
        <div className="card" style={{ padding: '18px 20px' }}>
          <h2 className="h2" style={{ marginBottom: 12 }}>Sound on the projector</h2>
          <div style={{ display: 'flex', gap: '18px 30px', flexWrap: 'wrap', alignItems: 'center' }}>
            <Volume label="Music and effects" value={v.volume} onSet={(n) => run({ k: 'volume', value: n, clips: v.clipVolume, muted: v.muted })} />
            <Volume label="Songs, dialogues and videos" value={v.clipVolume} onSet={(n) => run({ k: 'volume', value: v.volume, clips: n, muted: v.muted })} />
            <label style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 16, fontWeight: 600 }}><button type="button" className="tg" role="switch" aria-checked={!v.muted} aria-label="All sound on" onClick={() => run({ k: 'volume', value: v.volume, clips: v.clipVolume, muted: !v.muted })} />All sound {v.muted ? 'off' : 'on'}</label>
          </div>
        </div>
      </section>
      <aside style={{ flex: '1 1 380px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
        <div className="card" style={{ padding: '18px 20px' }}>
          <h2 className="h2" style={{ marginBottom: 4 }}>Show-day checklist</h2>
          {checks.map((x) => (
            <div key={x.a} className="row">
              <Icon n={x.ok ? 'check' : 'x'} s={24} c={x.ok ? '#3ddc84' : '#ffc940'} w={2.8} />
              <span><b style={{ fontWeight: 600 }} className="num">{x.a}</b><small className="num" style={{ color: x.ok ? undefined : 'var(--warn)' }}>{x.href ? <a href={x.href}>{x.b}</a> : x.b}</small></span>
            </div>
          ))}
        </div>
        <button type="button" className="btn gold" style={{ minHeight: 56, fontSize: 18 }} onClick={openProj}><Icon n="screen" />{v.screens ? 'Bring the projector to the front' : 'Open the projector'}</button>
        <div className="card" style={{ padding: '18px 20px', display: 'flex', flexDirection: 'column', gap: 12 }}>
          <h2 className="h2">{v.show.name}</h2>
          <p className="num" style={{ fontSize: 16, color: '#d9d0f5' }}>{v.played} of {v.total} questions played. Right +{v.rules.correct}, wrong −{v.rules.wrong}.</p>
          {v.tie.length > 1 && v.rules.suddenDeath && v.played > 0 && !v.ended && <button type="button" className="btn line" disabled={v.spares === 0} onClick={() => run({ k: 'tiebreak' })}>Sudden-death question ({v.spares} spare{v.spares === 1 ? '' : 's'})</button>}
          {v.ended
            ? <button type="button" className="btn" onClick={() => run({ k: 'reopen' })}>Open the show again</button>
            : <button type="button" className="btn danger" onClick={() => { if (confirm('End the show and crown the champions now?')) run({ k: 'end' }); }}>End the show, crown the champions</button>}
        </div>
      </aside>
    </div>
  );
}

export function LogTab({ v, run, priv }: { v: HostView; run: Run; priv: boolean }) {
  return (
    <div style={{ flex: 1, overflow: 'auto', padding: '24px 28px', display: 'flex', gap: 20, alignItems: 'flex-start', flexWrap: 'wrap' }}>
      <section style={{ flex: '999 1 640px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
        <div style={{ display: 'flex', alignItems: 'flex-end', gap: 12, flexWrap: 'wrap' }}>
          <div style={{ flex: '1 1 300px' }}>
            <h1 style={{ fontSize: 30, fontWeight: 700, lineHeight: 1.1 }}>Log and undo</h1>
            <p style={{ fontSize: 16, color: 'var(--mute)', marginTop: 4 }}>Every press is saved. Go back to any moment and the scores follow.</p>
          </div>
          <a className="btn" href="/buzzer/api/admin/export/results/" style={{ color: 'var(--text)' }}><Icon n="down" s={18} />Excel results</a>
        </div>
        <div style={{ overflowX: 'auto' }}>
          <table className="tbl" style={{ minWidth: 640 }}>
            <thead><tr><th scope="col" style={{ width: '14%' }}>Time</th><th scope="col" style={{ width: '62%' }}>What happened</th><th scope="col" style={{ width: '24%' }}>Action</th></tr></thead>
            <tbody>
              {v.log.map((e) => (
                <tr key={e.seq} style={{ opacity: e.undone ? 0.55 : 1 }}>
                  <td className="num">{new Date(e.at).toLocaleTimeString('en-GB')}</td>
                  <th scope="row" style={{ textDecoration: e.undone ? 'line-through' : undefined }}>{priv ? e.text : (e.secret ?? e.text)}</th>
                  <td>{e.undone ? 'Taken back' : e.undoable ? <button type="button" className="btn sm" onClick={() => { if (confirm('Go back to this moment? Everything after it is taken back.')) run({ k: 'undoTo', seq: e.seq }); }}>Go back to here</button> : ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <aside style={{ flex: '1 1 360px', minWidth: 0 }}>
        <div className="card" style={{ padding: '18px 20px' }}>
          <h2 className="h2">Scores</h2>
          <p style={{ fontSize: 15, color: 'var(--mute)', margin: '2px 0 6px' }}>Fix a score here. It goes in the log too, so you can undo it.</p>
          {v.teams.slice().sort((a, b) => a.place - b.place).map((t) => (
            <div key={t.id} className="row" style={{ gap: 11 }}>
              <img src={logo(t.id)} alt="" style={{ width: 32, height: 38, objectFit: 'contain' }} />
              <span style={{ flex: 1, minWidth: 0 }}><b>{t.name}</b><small className="num">{t.solved} right, {t.wrong} wrong{t.best !== null ? `, best ${s2(t.best)}` : ''}</small></span>
              <span className="num disp" style={{ fontSize: 28 }}>{pts(t.score)}</span>
              <button type="button" className="btn sm" style={{ width: 44, minHeight: 44, padding: 0, fontSize: 22 }} aria-label={`Take one point from ${t.name}`} onClick={() => run({ k: 'adjust', team: t.id, delta: -1 })}>−</button>
              <button type="button" className="btn sm" style={{ width: 44, minHeight: 44, padding: 0, fontSize: 22 }} aria-label={`Give one point to ${t.name}`} onClick={() => run({ k: 'adjust', team: t.id, delta: 1 })}>+</button>
            </div>
          ))}
        </div>
      </aside>
    </div>
  );
}
