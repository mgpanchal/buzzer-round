'use client';

import { useState, type ReactNode } from 'react';
import { Icon } from '@/components/icons';
import { KIND_LABEL, KINDS } from '@/lib/questions';
import { DEFAULT_RULES, type Rules } from '@/lib/rules';
import { api, auto, Card, Head, Toggle, useLeaveGuard, useToast } from './kit';

/** A whole number with its unit. It may be empty while typing; saving checks it. */
function Num({ label, value, unit, onSet, min, max }: { label: string; value: number; unit?: string; onSet: (n: number) => void; min: number; max: number }) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    const n = Math.round(Number(draft));
    if (draft !== null && draft.trim() !== '' && Number.isFinite(n)) onSet(Math.min(max, Math.max(min, n)));
    setDraft(null);
  };
  return (
    <span style={{ display: 'flex', alignItems: 'center', gap: 8, flex: 'none' }}>
      <input className="inp num" inputMode="numeric" aria-label={label} value={draft ?? value} onChange={(e) => setDraft(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === 'Enter' && commit()} style={{ width: 76, textAlign: 'center', fontWeight: 700 }} />
      {unit && <span style={{ width: 24, fontSize: 15, color: 'var(--mute)' }}>{unit}</span>}
    </span>
  );
}
function Row({ t, s, children }: { t: string; s?: string; children: ReactNode }) {
  return <div className="row"><span style={{ flex: 1 }}>{t}{s && <small>{s}</small>}</span>{children}</div>;
}

export default function RulesPage({ initial, counts }: { initial: Rules; counts: number[] }) {
  const [r, setR] = useState(initial);
  const [saved, setSaved] = useState(JSON.stringify(initial));
  const [busy, setBusy] = useState(false);
  const [toast, say] = useToast();
  const dirty = JSON.stringify(r) !== saved;
  useLeaveGuard(dirty);
  const set = (p: Partial<Rules>) => setR((x) => ({ ...x, ...p }));
  const setRound = (i: number, p: Partial<Rules['rounds'][number]>) => set({ rounds: r.rounds.map((x, j) => (j === i ? { ...x, ...p } : x)) });
  const save = async () => {
    setBusy(true);
    const x = await api<{ rules: Rules }>('rules/', 'PUT', r);
    setBusy(false);
    if (!x.ok) return say(x.message ?? 'Not saved. Try again.', true);
    setR(x.rules);
    setSaved(JSON.stringify(x.rules));
    say('Rules saved. The running show uses them from now on.');
  };
  return (
    <>
      <Head title="Rules and timers" sub="Saved rules count at once, also in a show that is running. Points already given do not change.">
        <button type="button" className="btn" onClick={() => confirm('Put every rule back to the standard one? Nothing is saved until you press Save rules.') && setR(DEFAULT_RULES)}>Standard rules</button>
        <button type="button" className="btn gold" disabled={!dirty || busy} onClick={() => void save()}>{busy ? 'Saving' : dirty ? 'Save rules' : 'Saved'}</button>
      </Head>
      <div style={{ ...auto(420, 16), alignItems: 'start' }}>
        <Card title="Points">
          <Row t="Right answer" s="Goes on the board when you show the answer"><Num label="Points for a right answer" value={r.correct} onSet={(n) => set({ correct: n })} min={0} max={100} unit="+" /></Row>
          <Row t="Wrong answer" s="Taken off at once"><Num label="Points off for a wrong answer" value={r.wrong} onSet={(n) => set({ wrong: n })} min={0} max={100} unit="−" /></Row>
          <Row t="Scores can go below zero"><Toggle on={r.allowNegative} label="Scores can go below zero" onChange={(on) => set({ allowNegative: on })} /></Row>
          <Row t="Ask the teams in the order they pressed" s="1, 2, 3, 4. Off: only the first team may answer"><Toggle on={r.rebound} label="Ask in order" onChange={(on) => set({ rebound: on })} /></Row>
          <Row t="Tie at the end: sudden death" s="One spare question, only for the tied teams"><Toggle on={r.suddenDeath} label="Sudden death" onChange={(on) => set({ suddenDeath: on })} /></Row>
        </Card>
        <Card title="Clocks">
          <Row t="After the first press, the others get" s="Then the list 1 to 4 comes up"><Num label="Seconds for the other teams" value={r.othersSec} onSet={(n) => set({ othersSec: n })} min={1} max={120} unit="s" /></Row>
          <Row t="Time to answer" s="You still decide when it is over"><Num label="Seconds to answer" value={r.answerSec} onSet={(n) => set({ answerSec: n })} min={2} max={120} unit="s" /></Row>
          <Row t="When the buzzers open again" s="After a clue, or when everyone on the list was wrong"><Num label="Seconds when the buzzers open again" value={r.againSec} onSet={(n) => set({ againSec: n })} min={5} max={300} unit="s" /></Row>
          <Row t="Pressing too early" s="The buzzer sleeps for this long"><Num label="Milliseconds of sleep after an early press" value={r.cooldownMs} onSet={(n) => set({ cooldownMs: n })} min={0} max={5000} unit="ms" /></Row>
          <Row t="Stop the clock if a phone or the projector drops out" s="In round-robin games only a projector dropout stops the clock. Phone warnings appear on team cards."><Toggle on={r.autoPause} label="Stop the clock by itself" onChange={(on) => set({ autoPause: on })} /></Row>
        </Card>
        <Card title="Songs, videos and the projector">
          <Row t="Replays for each clip" s="Each question can have its own number"><Num label="Replays" value={r.replays} onSet={(n) => set({ replays: n })} min={0} max={5} /></Row>
          <Row t="Calm lights" s="Slower light beams, better for sensitive eyes"><Toggle on={r.calmFlashes} label="Calm lights" onChange={(on) => set({ calmFlashes: on })} /></Row>
        </Card>
        <Card title="Rounds" style={{ gridColumn: '1 / -1' }}>
          <div role="radiogroup" aria-label="Order of the questions" style={{ display: 'flex', flexWrap: 'wrap', gap: 9, marginBottom: 12 }}>
            {([['rounds', 'Round by round'], ['mixed', 'All types mixed']] as const).map(([id, label]) => <label key={id} className={`opt${r.order === id ? ' on' : ''}`} style={{ cursor: 'pointer' }}><input type="radio" name="order" checked={r.order === id} onChange={() => set({ order: id })} />{label}</label>)}
          </div>
          {r.order === 'mixed' && <p style={{ fontSize: 15, color: 'var(--mute)', marginBottom: 12 }}>The show takes one question from each round in turn. Round names are not shown.</p>}
          <div style={{ overflowX: 'auto' }}>
            <table className="tbl" style={{ minWidth: 520 }}>
              <thead><tr><th scope="col" style={{ width: '10%' }}>No.</th><th scope="col" style={{ width: '34%' }}>Name</th><th scope="col" style={{ width: '24%' }}>Type</th><th scope="col" style={{ width: '20%' }}>Time to buzz</th><th scope="col" style={{ width: '12%' }}>Ready</th></tr></thead>
              <tbody>
                {r.rounds.map((x, i) => (
                  <tr key={i}>
                    <td className="num" style={{ fontWeight: 700 }}>{i + 1}</td>
                    <td><input className="inp" aria-label={`Name of round ${i + 1}`} value={x.name} maxLength={30} onChange={(e) => setRound(i, { name: e.target.value })} /></td>
                    <td><span style={{ display: 'flex', alignItems: 'center', gap: 8 }}><Icon n={x.kind} s={20} c="#ffc940" /><select className="inp" aria-label={`Type of round ${i + 1}`} value={x.kind} onChange={(e) => setRound(i, { kind: e.target.value as Rules['rounds'][number]['kind'] })}>{KINDS.map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}<option value="mixed">Any type</option></select></span></td>
                    <td><Num label={`Seconds to buzz in round ${i + 1}`} value={x.buzzSec} onSet={(n) => setRound(i, { buzzSec: n })} min={5} max={300} unit="s" /></td>
                    <td className="num">{counts[i]}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      </div>
      {toast}
    </>
  );
}
