'use client';

import { useEffect, useRef, useState } from 'react';
import { Icon } from '@/components/icons';
import type { ShowSummary } from '@/lib/adminData';
import * as sfx from '@/lib/sound';
import { MOMENTS, type MomentId, type SoundMap } from '@/lib/sounds';
import type { BackupFile, TeamRow } from '@/lib/store';
import { SOUND_LABEL } from '@/lib/teams';
import { accept, ago, api, auto, Card, Head, size, upload, useLeaveGuard, useToast } from './kit';

/** Teams, sounds, shows, backups and the PIN. */

export function TeamsPage({ initial }: { initial: TeamRow[] }) {
  const [teams, setTeams] = useState(initial);
  const [saved, setSaved] = useState(JSON.stringify(initial));
  const [toast, say] = useToast();
  const dirty = JSON.stringify(teams) !== saved;
  useLeaveGuard(dirty);
  const set = (id: string, p: Partial<TeamRow>) => setTeams(teams.map((t) => (t.id === id ? { ...t, ...p } : t)));
  const take = (t: TeamRow[]) => {
    setTeams(t);
    setSaved(JSON.stringify(t));
  };
  const save = async () => {
    const r = await api<{ teams: TeamRow[] }>('teams/', 'PUT', teams.map(({ id, name, color, sound, sort }) => ({ id, name, color, sound, sort })));
    if (!r.ok) return say(r.message ?? 'Not saved. Try again.', true);
    take(r.teams);
    say('Teams saved.');
  };
  return (
    <>
      <Head title="Teams" sub="The same four teams as Name Scramble and the auction."><button type="button" className="btn gold" disabled={!dirty} onClick={() => void save()}>{dirty ? 'Save teams' : 'Saved'}</button></Head>
      <div style={auto(440, 16)}>
        {teams.map((t) => (
          <section key={t.id} className="card" style={{ padding: '16px 18px', borderBottom: `5px solid ${t.color}` }}>
            <div style={{ display: 'flex', gap: 18, alignItems: 'center' }}>
              <img src={`/buzzer/logos/${t.id}.webp`} alt="" style={{ width: 92, height: 108, objectFit: 'contain' }} />
              <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 10 }}>
                <label className="field">Team name<input className="inp" value={t.name} maxLength={40} onChange={(e) => set(t.id, { name: e.target.value })} /></label>
                <div style={{ display: 'flex', gap: 10, alignItems: 'flex-end' }}>
                  <label className="field" style={{ width: 84 }}>Colour<input type="color" value={t.color} onChange={(e) => set(t.id, { color: e.target.value.toUpperCase() })} style={{ width: '100%', height: 44, padding: 3, borderRadius: 9, border: '1px solid rgba(255,255,255,.26)', background: 'var(--ink2)' }} /></label>
                  <label className="field" style={{ flex: 1 }}>Buzz sound<select className="inp" value={t.sound} onChange={(e) => set(t.id, { sound: Number(e.target.value) })}>{[1, 2, 3, 4].map((n) => <option key={n} value={n}>{SOUND_LABEL[n]}</option>)}</select></label>
                  <button type="button" className="btn" aria-label={`Play the buzz of ${t.name}`} onClick={() => { sfx.unlockSound(); sfx.buzz(t.sound); }}><Icon n="play" s={17} /></button>
                </div>
              </div>
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10, marginTop: 14, paddingTop: 12, borderTop: '1px solid rgba(255,255,255,.1)' }}>
              <span style={{ fontSize: 15, color: 'var(--mute)' }}>Code for the buzzer phone</span>
              <b className="num" style={{ fontSize: 20, letterSpacing: '.04em' }}>{t.buzzCode}</b>
              <button type="button" className="btn sm" style={{ marginLeft: 'auto' }} onClick={async () => {
                if (!confirm(`Make a new code for ${t.name}? Their phone must scan again.`)) return;
                const r = await api<{ teams: TeamRow[] }>(`teams/${t.id}/`, 'POST');
                if (!r.ok) return say(r.message ?? 'That did not work.', true);
                const code = r.teams.find((x) => x.id === t.id)!.buzzCode;
                setTeams((ts) => ts.map((x) => (x.id === t.id ? { ...x, buzzCode: code } : x)));
                setSaved((s) => JSON.stringify((JSON.parse(s) as TeamRow[]).map((x) => (x.id === t.id ? { ...x, buzzCode: code } : x))));
                say('New code made.');
              }}>New code</button>
            </div>
          </section>
        ))}
      </div>
      {toast}
    </>
  );
}

export function SoundsPage({ initial }: { initial: SoundMap }) {
  const [map, setMap] = useState(initial);
  const [busy, setBusy] = useState<MomentId | null>(null);
  const [playing, setPlaying] = useState<MomentId | null>(null);
  const stop = useRef<(() => void) | null>(null);
  const pick = useRef<MomentId | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const [toast, say] = useToast();
  useEffect(() => () => stop.current?.(), []);
  const put = async (id: MomentId, sound: NonNullable<SoundMap[MomentId]>) => {
    const r = await api<{ sounds: SoundMap }>('sounds/', 'PUT', { id, sound });
    if (!r.ok) return say(r.message ?? 'Not saved. Try again.', true);
    setMap(r.sounds);
    say('Sound saved. The projector uses it from now on.');
  };
  const file = async (f: File | undefined) => {
    const id = pick.current;
    if (!f || !id) return;
    setBusy(id);
    try {
      const m = await upload(f);
      if (m.kind !== 'audio') throw new Error('Choose a sound file (MP3, M4A or WAV).');
      await put(id, { mode: 'file', mediaId: m.id, name: m.name });
    } catch (e) {
      say((e as Error).message, true);
    } finally {
      setBusy(null);
      if (input.current) input.current.value = '';
    }
  };
  const play = (id: MomentId, loop: boolean) => {
    stop.current?.();
    stop.current = null;
    if (playing === id) return setPlaying(null);
    sfx.unlockSound();
    sfx.setSounds(map);
    if (!loop) return sfx.moment(id);
    stop.current = sfx.loop(id);
    setPlaying(id);
  };
  const groups = [...new Set(MOMENTS.map((m) => m.group))];
  return (
    <>
      <Head title="Sounds" sub="For each moment: the built-in sound, your own file, or silence. Each team’s buzz sound is under Teams." />
      <input ref={input} type="file" accept={accept(['audio'])} className="sr" tabIndex={-1} aria-label="Choose a sound file" onChange={(e) => void file(e.target.files?.[0])} />
      <div style={{ ...auto(440, 16), alignItems: 'start' }}>
        {groups.map((g) => (
          <Card key={g} title={g}>
            {MOMENTS.filter((m) => m.group === g).map((m) => {
              const s = map[m.id];
              const mode = s?.mode ?? 'builtin';
              return (
                <div key={m.id} className="row">
                  <button type="button" className="btn sm" aria-label={`${playing === m.id ? 'Stop' : 'Play'} ${m.name}`} disabled={mode === 'silent'} style={{ width: 44, minHeight: 44, padding: 0 }} onClick={() => play(m.id, m.loop)}><Icon n={playing === m.id ? 'stop' : 'play'} s={17} /></button>
                  <span style={{ flex: 1, minWidth: 0 }}><b style={{ fontWeight: 600 }}>{m.name}</b><small style={{ overflowWrap: 'anywhere' }}>{busy === m.id ? 'Uploading' : mode === 'file' ? s!.name : m.when}</small></span>
                  <select className="inp" aria-label={`Sound for ${m.name}`} value={mode} disabled={busy !== null} style={{ width: 132 }} onChange={(e) => {
                    const v = e.target.value;
                    if (v === 'file') {
                      if (s?.mediaId) return void put(m.id, { ...s, mode: 'file' });
                      pick.current = m.id;
                      return input.current?.click();
                    }
                    void put(m.id, { mode: v as 'builtin' | 'silent', mediaId: s?.mediaId ?? null, name: s?.name ?? '' });
                  }}><option value="builtin">Built in</option><option value="file">Own file</option><option value="silent">Silent</option></select>
                  {mode === 'file' && <button type="button" className="btn sm" onClick={() => { pick.current = m.id; input.current?.click(); }}>Change</button>}
                </div>
              );
            })}
          </Card>
        ))}
      </div>
      {toast}
    </>
  );
}

const when = (iso: string) => new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false });

export function ShowsPage({ initialShows, initialBackups }: { initialShows: ShowSummary[]; initialBackups: BackupFile[] }) {
  const [shows, setShows] = useState(initialShows);
  const [backups, setBackups] = useState(initialBackups);
  const [all, setAll] = useState(false);
  const [pin, setPin] = useState({ current: '', next: '', again: '' });
  const [toast, say] = useToast();
  const act = async (body: unknown, done: string) => {
    const r = await api<{ shows: ShowSummary[] }>('shows/', 'POST', body);
    if (!r.ok) return say(r.message ?? 'That did not work.', true);
    setShows(r.shows);
    say(done);
  };
  const fresh = (practice: boolean) => {
    const n = shows.filter((s) => /^Practice/.test(s.name)).length + 1;
    const name = prompt(practice ? 'Name of the practice run' : 'Name of the show', practice ? `Practice ${n}` : 'Christmas party');
    if (!name) return;
    const cur = shows.find((s) => s.current);
    if (cur && cur.played > 0 && !cur.endedAt && !confirm(`“${cur.name}” is still running (${cur.played} questions played). Start a new one? You can come back to it.`)) return;
    void act({ do: 'new', name }, `“${name}” is open. Scores start from zero.`);
  };
  const backup = async (body: unknown, done: string) => {
    const r = await api<{ backups: BackupFile[] }>('backups/', 'POST', body);
    if (!r.ok) return say(r.message ?? 'That did not work.', true);
    setBackups(r.backups);
    say(done);
  };
  const changePin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (pin.next !== pin.again) return say('The two new PINs are not the same.', true);
    const r = await api('access/', 'POST', { do: 'pin', current: pin.current, next: pin.next });
    if (!r.ok) return say(r.message ?? 'Not changed. Try again.', true);
    setPin({ current: '', next: '', again: '' });
    say('PIN changed. Other laptops are signed out.');
  };
  return (
    <>
      <Head title="Shows and backups" sub="Practise as often as you like. Every show starts from zero.">
        <button type="button" className="btn" onClick={() => fresh(true)}>New practice run</button>
        <button type="button" className="btn gold" onClick={() => fresh(false)}>New show</button>
      </Head>
      <section className="card" style={{ display: 'flex', gap: 24, flexWrap: 'wrap', alignItems: 'center', padding: 24, marginBottom: 24 }}>
        <div style={{ flex: '1 1 320px' }}>
          <span className="pill gold">GAME 3</span>
          <h2 className="disp" style={{ fontSize: 32, margin: '8px 0' }}>Buzzer Round</h2>
          <p>5 round-robin rounds · 8 categories · 40 questions · 3 tie-breakers</p>
          <p style={{ color: 'var(--mute)', marginTop: 6 }}>Use Game-3.json for a separate show with fixed questions and rules. Your teams and buzzers stay paired.</p>
        </div>
        <label className="btn gold" style={{ cursor: 'pointer' }}>Choose Game 3 file
          <input type="file" accept=".json" style={{ width: 1, opacity: 0 }} onChange={async e => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (!file) return;
            if (file.size > 100000) return say('Choose Game-3.json.', true);
            try {
              const deck = JSON.parse(await file.text());
              if (confirm('Open Game 3 with fresh scores? The current show will be saved.'))
                await act({do: 'new', name: 'Game 3 · Buzzer Round', deck}, 'Game 3 is ready. Open the live show.');
            } catch { say('Could not load Game-3.json.', true); }
          }} />
        </label>
      </section>
      <div style={{ overflowX: 'auto' }}>
        <table className="tbl" style={{ minWidth: 780 }}>
          <thead><tr><th scope="col" style={{ width: '28%' }}>Show</th><th scope="col" style={{ width: '17%' }}>Made</th><th scope="col" style={{ width: '16%' }}>Played</th><th scope="col" style={{ width: '17%' }}>Status</th><th scope="col" style={{ width: '22%' }}>Action</th></tr></thead>
          <tbody>
            {shows.map((s) => (
              <tr key={s.id} className={s.current ? 'sel' : undefined}>
                <th scope="row" style={{ fontWeight: 700 }}>{s.name}{s.winner && <small style={{ display: 'block', fontWeight: 500, fontSize: 14, color: 'var(--mute)' }}>Won by {s.winner}</small>}</th>
                <td className="num">{when(s.createdAt)}</td>
                <td className="num">{s.played} of {s.total}</td>
                <td><span className={`pill ${s.current ? 'ok' : ''}`}>{s.current ? (s.endedAt ? 'Open, ended' : 'Open now') : s.endedAt ? 'Ended' : 'Not finished'}</span></td>
                <td><span style={{ display: 'flex', gap: 8 }}>{!s.current && <button type="button" className="btn sm" onClick={() => void act({ do: 'switch', id: s.id }, `“${s.name}” is open again.`)}>Open</button>}{!s.current && <button type="button" className="btn sm danger" onClick={() => { if (confirm(`Delete “${s.name}” and its scores? A backup is made first.`)) void act({ do: 'delete', id: s.id, confirm: s.name }, 'Show deleted.'); }}>Delete</button>}{s.current && <a className="btn sm" href="/buzzer/api/admin/export/results/" style={{ color: 'var(--text)' }}>Excel results</a>}</span></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div style={{ ...auto(420, 16), alignItems: 'start' }}>
        <Card title="Backups">
          <p style={{ fontSize: 15, color: 'var(--mute)', marginBottom: 6 }}>A copy of the questions, rules, teams and shows is made every night, and before big changes. Songs, videos and pictures stay on the server.</p>
          {backups.length === 0 && <p style={{ fontSize: 16, padding: '10px 0' }}>No backups yet.</p>}
          {(all ? backups : backups.slice(0, 5)).map((b) => (
            <div key={b.file} className="row">
              <span style={{ flex: 1 }} className="num">{when(b.at)}<small>{b.label}, {size(b.size)}</small></span>
              <a className="btn sm" href={`/buzzer/api/admin/backups/${b.file}/`} style={{ color: 'var(--text)' }}><Icon n="down" s={16} />Download</a>
              <button type="button" className="btn sm" onClick={() => { if (confirm(`Bring back the questions, rules, teams and sounds from ${when(b.at)}? What you have now is backed up first. Scores stay as they are.`)) void backup({ do: 'restore', file: b.file }, 'Backup brought back.'); }}>Bring back</button>
            </div>
          ))}
          <div style={{ display: 'flex', gap: 10, marginTop: 12 }}>
            <button type="button" className="btn" onClick={() => void backup({ do: 'make' }, 'Backup made.')}>Make a backup now</button>
            {backups.length > 5 && <button type="button" className="btn" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${backups.length}`}</button>}
          </div>
        </Card>
        <Card title="PIN and sign-in">
          <form onSubmit={(e) => void changePin(e)} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            {([['current', 'PIN you use now', 'current-password'], ['next', 'New PIN, at least 4 characters', 'new-password'], ['again', 'New PIN again', 'new-password']] as const).map(([k, label, ac]) => (
              <label key={k} className="field">{label}<input className="inp" type="password" autoComplete={ac} value={pin[k]} onChange={(e) => setPin({ ...pin, [k]: e.target.value })} /></label>
            ))}
            <button type="submit" className="btn" disabled={!pin.current || pin.next.length < 4 || !pin.again}>Change the PIN</button>
          </form>
          <div className="row" style={{ marginTop: 8 }}><span style={{ flex: 1 }}>Sign out everywhere<small>If someone else knows the PIN, change it first</small></span><button type="button" className="btn" onClick={async () => { if (!confirm('Sign out every laptop, this one too? The projector stops until you sign in again.')) return; const r = await api('access/', 'POST', { do: 'signoutAll' }); if (r.ok) location.href = '/buzzer/host/login/'; else say(r.message ?? 'That did not work.', true); }}>Sign out all</button></div>
          <div className="row"><span style={{ flex: 1 }}>Forget all buzzer phones<small>Every team scans its QR code again</small></span><button type="button" className="btn" onClick={async () => { if (!confirm('Forget all phones? Every team must scan again.')) return; const r = await api('phones/', 'POST'); say(r.ok ? 'All phones forgotten.' : (r.message ?? 'That did not work.'), !r.ok); }}>Forget phones</button></div>
        </Card>
      </div>
      <p style={{ fontSize: 15, color: 'var(--mute)' }}>Last backup: {backups[0] ? ago(backups[0].at) : 'none yet'}.</p>
      {toast}
    </>
  );
}
