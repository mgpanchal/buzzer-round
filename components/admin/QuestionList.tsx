'use client';

import Link from 'next/link';
import { useRef, useState } from 'react';
import { Icon } from '@/components/icons';
import { fmtTime, KIND_LABEL, playMs, type Kind } from '@/lib/questions';
import type { Rules } from '@/lib/rules';
import type { ChangeRow, QuestionView } from '@/lib/store';
import { ago, api, auto, Card, Head, upload, useToast } from './kit';

/** Every question, round by round: what is ready, what is missing, and the order (drag, or the arrow buttons). */

type Filter = 'all' | 'work';

export function QuestionList({ initial, rules, startRound, changes }: { initial: QuestionView[]; rules: Rules; startRound: number; changes: ChangeRow[] }) {
  const [qs, setQs] = useState(initial);
  const [round, setRound] = useState(startRound);
  const [show, setShow] = useState(false);
  const [filter, setFilter] = useState<Filter>('all');
  const [find, setFind] = useState('');
  const [drag, setDrag] = useState<number | null>(null);
  const [toast, say] = useToast();

  const of = (r: number) => qs.filter((q) => q.round === r);
  const ready = qs.filter((q) => q.round >= 1 && q.check.status === 'ready').length;
  const total = qs.filter((q) => q.round >= 1).length;
  const word = find.trim().toLowerCase();
  const searching = word.length > 0 || filter === 'work';
  const list = (searching ? qs : of(round)).filter((q) => (filter === 'all' || q.check.status !== 'ready') && (!word || `${q.text} ${show ? `${q.answer} ${q.also.join(' ')}` : ''}`.toLowerCase().includes(word)));
  const numbers = new Map(qs.filter((q) => q.round >= 1).map((q, i) => [q.id, i + 1]));

  const order = async (ids: number[]) => {
    const before = qs;
    const pos = new Map(ids.map((id, i) => [id, i]));
    const sorted = of(round).slice().sort((a, b) => pos.get(a.id)! - pos.get(b.id)!);
    setQs([...qs.filter((q) => q.round !== round && q.round >= 1), ...sorted, ...(round === 0 ? [] : of(0))].sort((a, b) => (a.round || 9) - (b.round || 9)));
    const r = await api<{ questions: QuestionView[] }>('questions/order/', 'POST', { round, ids });
    if (r.ok) setQs(r.questions);
    else {
      setQs(before);
      say(r.message ?? 'The order was not saved.', true);
    }
  };
  const moveTo = (id: number, to: number) => {
    const ids = of(round).map((q) => q.id).filter((x) => x !== id);
    ids.splice(Math.max(0, Math.min(ids.length, to)), 0, id);
    void order(ids);
  };
  const mix = () => {
    const ids = of(round).map((q) => q.id);
    for (let i = ids.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [ids[i], ids[j]] = [ids[j], ids[i]];
    }
    void order(ids);
    say('Order mixed up.');
  };
  const newHref = `/host/settings/questions/edit/?round=${round}&kind=${round >= 1 && rules.rounds[round - 1].kind !== 'mixed' ? rules.rounds[round - 1].kind : 'text'}`;
  const opens = (q: QuestionView) => (q.kind === 'text' || q.kind === 'picture' ? 'With the question' : q.opts.buzzFrom === 'end' ? `After the ${q.kind}` : 'From the first second');

  return (
    <>
      <Head title="Questions" sub={total === 0 ? 'Write your first question, or add many from Excel.' : ready === total ? `All ${total} questions are ready.` : `${ready} of ${total} ready. Only ready questions come into the show.`}>
        <button type="button" className="btn" aria-pressed={show} onClick={() => setShow(!show)}><Icon n="eye" s={18} />{show ? 'Hide answers' : 'Show answers'}</button>
        <Link className="btn" href="/host/settings/questions/import/" style={{ color: 'var(--text)' }}><Icon n="up" s={18} />Excel</Link>
        <Link className="btn gold" href={newHref} style={{ color: '#1c0f3a' }}><Icon n="plus" s={17} w={2.8} />New question</Link>
      </Head>
      <div style={auto(160)}>
        {[1, 2, 3, 4, 5, 0].map((r) => {
          const all = of(r);
          const ok = all.filter((q) => q.check.status === 'ready').length;
          const kind: Kind | 'mixed' = r >= 1 ? rules.rounds[r - 1].kind : 'mixed';
          const on = r === round && !searching;
          return (
            <button key={r} type="button" aria-pressed={on} onClick={() => { setRound(r); setFind(''); setFilter('all'); }} className="card" style={{ padding: '13px 15px', textAlign: 'left', cursor: 'pointer', color: 'var(--text)', ...(on ? { boxShadow: 'inset 0 0 0 2px #ffc940', background: 'rgba(255,201,64,.12)' } : {}) }}>
              <span style={{ display: 'flex', alignItems: 'center', gap: 9 }}><Icon n={kind} s={22} c="#ffc940" /><b style={{ fontSize: 16 }}>{r ? `Round ${r}` : 'Spares'}</b><span className="num" style={{ marginLeft: 'auto', fontSize: 15, fontWeight: 700, color: ok === all.length ? 'var(--ok)' : 'var(--warn)' }}>{ok === all.length ? all.length : `${ok} of ${all.length}`}</span></span>
              <span style={{ display: 'block', fontSize: 16, marginTop: 3, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{r ? rules.rounds[r - 1].name : 'For a tie'}</span>
              <span style={{ display: 'block', height: 7, borderRadius: 4, background: 'rgba(255,255,255,.12)', marginTop: 7 }}><span style={{ display: 'block', width: `${all.length ? (ok / all.length) * 100 : 0}%`, height: '100%', borderRadius: 4, background: ok === all.length ? '#3ddc84' : '#f0a800' }} /></span>
            </button>
          );
        })}
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
        <h2 className="h2">{searching ? `${list.length} found` : round ? `Round ${round}, ${rules.rounds[round - 1].name}` : 'Spares'}</h2>
        <input className="inp" type="search" aria-label="Search all questions" placeholder="Search all questions" value={find} onChange={(e) => setFind(e.target.value)} style={{ flex: '1 1 220px', maxWidth: 320, marginLeft: 'auto' }} />
        <select className="inp" aria-label="Filter" value={filter} onChange={(e) => setFilter(e.target.value as Filter)} style={{ width: 190 }}><option value="all">All questions</option><option value="work">Not ready yet</option></select>
        {!searching && of(round).length > 2 && <button type="button" className="btn" onClick={mix}>Mix up the order</button>}
      </div>
      {list.length === 0 ? (
        <Card style={{ padding: '34px 20px', textAlign: 'center' }}>
          <p style={{ fontSize: 18, marginBottom: 14 }}>{searching ? 'Nothing found.' : 'No questions here yet.'}</p>
          {!searching && <Link className="btn gold" href={newHref} style={{ color: '#1c0f3a' }}>Write the first one</Link>}
        </Card>
      ) : (
        <div style={{ overflowX: 'auto' }}>
          <table className="tbl" style={{ minWidth: 960 }}>
            <thead><tr><th scope="col" style={{ width: '12%' }}>No.</th><th scope="col" style={{ width: '10%' }}>Type</th><th scope="col" style={{ width: '29%' }}>Question on the projector</th><th scope="col" style={{ width: '16%' }}>Answer</th><th scope="col" style={{ width: '15%' }}>Buzzers open</th><th scope="col" style={{ width: '11%' }}>Status</th><th scope="col" style={{ width: '7%' }}>Edit</th></tr></thead>
            <tbody>
              {list.map((q, i) => {
                const ms = playMs(q.kind, q.opts, q.media);
                return (
                  <tr key={q.id} draggable={!searching} onDragStart={() => setDrag(q.id)} onDragEnd={() => setDrag(null)} onDragOver={(e) => { if (drag !== null) e.preventDefault(); }} onDrop={(e) => { e.preventDefault(); if (drag !== null && drag !== q.id) moveTo(drag, i); setDrag(null); }} style={{ opacity: drag === q.id ? 0.4 : 1 }}>
                    <td className="num">
                      <span style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 700 }}>
                        {!searching && <span style={{ cursor: 'grab', display: 'grid' }} title="Drag to change the order"><Icon n="grip" s={18} c="#bdb2e0" /></span>}
                        {numbers.get(q.id) ?? 'Spare'}
                        {!searching && <span style={{ display: 'flex', gap: 2, marginLeft: 'auto' }}>
                          <button type="button" className="btn sm" style={{ minHeight: 30, width: 28, padding: 0 }} disabled={i === 0} aria-label="Move up" onClick={() => moveTo(q.id, i - 1)}>↑</button>
                          <button type="button" className="btn sm" style={{ minHeight: 30, width: 28, padding: 0 }} disabled={i === list.length - 1} aria-label="Move down" onClick={() => moveTo(q.id, i + 1)}>↓</button>
                        </span>}
                      </span>
                    </td>
                    <td><span style={{ display: 'flex', alignItems: 'center', gap: 8 }}><Icon n={q.kind} s={18} c="#ffc940" />{KIND_LABEL[q.kind]}</span></td>
                    <th scope="row" style={{ fontWeight: 600 }}>{q.text || <span style={{ color: 'var(--mute)' }}>No question yet</span>}</th>
                    <td>{!q.answer ? <span style={{ color: 'var(--mute)' }}>None yet</span> : show ? q.answer : <span style={{ display: 'flex', gap: 3 }} role="img" aria-label="Answer hidden">{Array.from({ length: 7 }, (_, k) => <span key={k} style={{ width: 11, height: 16, borderRadius: 3, background: '#3a3260' }} />)}</span>}</td>
                    <td>{opens(q)}{ms > 0 && q.kind !== 'picture' && <small className="num" style={{ display: 'block', fontSize: 14, color: 'var(--mute)' }}>{fmtTime(ms)} long{q.opts.muted && q.kind === 'video' ? ', muted' : ''}</small>}</td>
                    <td title={[...q.check.problems, ...q.check.warnings].join('\n')}><span className={`pill ${q.check.status !== 'ready' ? 'bad' : q.check.warnings.length ? 'warn' : 'ok'}`}>{q.check.status !== 'ready' ? 'Not ready' : q.check.warnings.length ? 'Have a look' : 'Ready'}</span>{q.check.status !== 'ready' && <small style={{ display: 'block', fontSize: 14, color: 'var(--mute)', marginTop: 3 }}>{q.check.problems[0]}</small>}</td>
                    <td><Link className="btn sm" href={`/host/settings/questions/edit/?id=${q.id}`} style={{ color: 'var(--text)' }}>Edit</Link></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {changes.length > 0 && (
        <Card title="Last changes">
          {changes.map((c) => (
            <div key={c.id} className="row" style={{ padding: '9px 0', fontSize: 15 }}>
              <span style={{ flex: 1 }}>{c.title || 'A question'}: {c.summary}<small>{ago(c.at)}</small></span>
              {c.canUndo && <button type="button" className="btn sm" onClick={async () => { const r = await api(`changes/${c.id}/`, 'POST'); if (r.ok) location.reload(); else say(r.message ?? 'That did not work.', true); }}>Undo</button>}
            </div>
          ))}
        </Card>
      )}
      {toast}
    </>
  );
}

interface Row {
  row: number;
  kind: Kind | null;
  text: string;
  result: 'ready' | 'file' | 'work' | 'same' | 'error';
  todo: string;
}
const RESULT: Record<Row['result'], [string, string]> = { ready: ['Ready', 'ok'], file: ['Needs a file', 'warn'], work: ['Not ready', 'bad'], same: ['Skipped', 'mute'], error: ['Cannot read', 'bad'] };

/** Many questions at once: the Excel sheet together with its songs, videos and pictures. */
export function ImportPage() {
  const [sheet, setSheet] = useState<File | null>(null);
  const [rows, setRows] = useState<Row[] | null>(null);
  const [busy, setBusy] = useState('');
  const [bad, setBad] = useState<string[]>([]);
  const input = useRef<HTMLInputElement>(null);
  const [toast, say] = useToast();

  const take = async (files: File[]) => {
    const xlsx = files.find((f) => /\.xlsx$/i.test(f.name)) ?? sheet;
    const others = files.filter((f) => !/\.xlsx$/i.test(f.name));
    if (!xlsx) return say('Choose the filled Excel sheet (.xlsx) too.', true);
    const errors: string[] = [];
    for (const [i, f] of others.entries()) {
      setBusy(`Uploading ${i + 1} of ${others.length}: ${f.name}`);
      try {
        await upload(f, (p) => setBusy(`Uploading ${i + 1} of ${others.length}: ${f.name}, ${Math.round(p * 100)}%`));
      } catch (e) {
        errors.push((e as Error).message);
      }
    }
    setBusy('Reading the sheet');
    const r = await api<{ rows: Row[] }>('questions/import/', 'POST', new Blob([await xlsx.arrayBuffer()]));
    setBusy('');
    setBad(errors);
    if (!r.ok) return say(r.message ?? 'The sheet could not be read.', true);
    setSheet(xlsx);
    setRows(r.rows);
    if (input.current) input.current.value = '';
  };
  const add = async () => {
    if (!sheet) return;
    setBusy('Adding the questions');
    const r = await api<{ added: number }>('questions/import/?add=1', 'POST', new Blob([await sheet.arrayBuffer()]));
    if (!r.ok) {
      setBusy('');
      return say(r.message ?? 'Not added. Try again.', true);
    }
    location.href = '/buzzer/host/settings/questions/';
  };
  const n = (x: Row['result'][]) => rows?.filter((r) => x.includes(r.result)).length ?? 0;
  const willAdd = n(['ready', 'file', 'work']);
  return (
    <>
      <Head title="Add questions from Excel" sub="For many questions at once. You can still change each one after.">
        <a className="btn" href="/buzzer/api/admin/questions/template/?all=1" style={{ color: 'var(--text)' }}><Icon n="down" s={18} />All questions in Excel</a>
      </Head>
      <ol style={{ listStyle: 'none', margin: 0, padding: 0, ...auto(260, 14) }}>
        <li className="card" style={{ padding: '16px 18px', display: 'flex', flexDirection: 'column', gap: 8 }}><b style={{ fontSize: 18 }}>1. Download the sheet</b><span style={{ fontSize: 16, color: '#d9d0f5', flex: 1 }}>One row for each question: type, question, answer, clue and file name.</span><a className="btn" href="/buzzer/api/admin/questions/template/" style={{ color: 'var(--text)' }}><Icon n="down" s={18} />Excel template</a></li>
        <li className="card" style={{ padding: '16px 18px', display: 'flex', flexDirection: 'column', gap: 8 }}><b style={{ fontSize: 18 }}>2. Fill it</b><span style={{ fontSize: 16, color: '#d9d0f5', flex: 1 }}>Write the file name of each song, video or picture, for example song-1.mp3.</span></li>
        <li className="card" style={{ padding: '16px 18px', display: 'flex', flexDirection: 'column', gap: 8 }} onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); void take([...e.dataTransfer.files]); }}>
          <b style={{ fontSize: 18 }}>3. Add the sheet and the files</b><span style={{ fontSize: 16, color: '#d9d0f5', flex: 1 }}>Choose them all together. The files are matched by name.</span>
          <input ref={input} type="file" multiple className="sr" tabIndex={-1} aria-label="Choose the sheet and the files" onChange={(e) => void take([...(e.target.files ?? [])])} />
          <button type="button" className="btn gold" disabled={!!busy} onClick={() => input.current?.click()}><Icon n="up" s={18} />Choose sheet and files</button>
        </li>
      </ol>
      {busy && <Card><p role="status" className="num" style={{ fontSize: 17, fontWeight: 600 }}>{busy}</p></Card>}
      {bad.length > 0 && <Card title="These files were not uploaded"><ul style={{ margin: 0, paddingLeft: 20, fontSize: 16, color: 'var(--bad)' }}>{bad.map((b) => <li key={b}>{b}</li>)}</ul></Card>}
      {rows && (
        <>
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}><h2 className="h2">Check before adding</h2><span className="pill ok num">{n(['ready'])} ready</span>{n(['file']) > 0 && <span className="pill warn num">{n(['file'])} need a file</span>}{n(['work', 'error']) > 0 && <span className="pill bad num">{n(['work', 'error'])} need work</span>}{n(['same']) > 0 && <span className="pill num">{n(['same'])} already in the game</span>}</div>
          <div style={{ overflowX: 'auto' }}>
            <table className="tbl" style={{ minWidth: 800 }}>
              <thead><tr><th scope="col" style={{ width: '8%' }}>Row</th><th scope="col" style={{ width: '13%' }}>Type</th><th scope="col" style={{ width: '37%' }}>Question</th><th scope="col" style={{ width: '16%' }}>Result</th><th scope="col" style={{ width: '26%' }}>What to do</th></tr></thead>
              <tbody>{rows.map((r) => <tr key={r.row}><td className="num">{r.row}</td><td>{r.kind ? KIND_LABEL[r.kind] : ''}</td><th scope="row" style={{ fontWeight: 600 }}>{r.text}</th><td><span className={`pill ${RESULT[r.result][1]}`}>{RESULT[r.result][0]}</span></td><td>{r.todo}</td></tr>)}</tbody>
            </table>
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'flex-end', gap: 11 }}>
            <button type="button" className="btn" onClick={() => { setRows(null); setSheet(null); }}>Cancel</button>
            <button type="button" className="btn gold" disabled={!!busy || willAdd === 0} onClick={() => void add()}>{willAdd === 0 ? 'Nothing new to add' : `Add ${willAdd} question${willAdd === 1 ? '' : 's'}${n(['file', 'work']) ? `, finish ${n(['file', 'work'])} later` : ''}`}</button>
          </div>
        </>
      )}
      {toast}
    </>
  );
}
