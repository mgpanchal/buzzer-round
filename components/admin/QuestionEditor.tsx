'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Icon } from '@/components/icons';
import { PictureLayer } from '@/components/screen/ClipLayer';
import GameScene from '@/components/screen/GameScene';
import type { GameView, MediaView, ScreenView, TeamView } from '@/lib/protocol';
import { checkQuestion, emptyQuestion, KIND_LABEL, KIND_MEDIA, KIND_NOUN, KINDS, playMs, TEXT_MAX, type MediaInfo, type MediaOpts, type QuestionInput } from '@/lib/questions';
import type { Rules } from '@/lib/rules';
import type { ChangeRow, QuestionView, TeamRow } from '@/lib/store';
import { ago, api, auto, Card, mediaUrl, useLeaveGuard, useToast } from './kit';
import MediaPanel from './MediaPanel';

/** Write or change one question: the type, its file, the question and the answer, with a live projector picture. */

const toInput = (q: QuestionView): QuestionInput => ({
  round: q.round, kind: q.kind, text: q.text, answer: q.answer, sub: q.sub, also: q.also, clue: q.clue, fact: q.fact, note: q.note, buzzSec: q.buzzSec, mediaId: q.mediaId, opts: q.opts,
});

/** What the projector would show, drawn by the projector's own code. */
function Preview({ q, media, rules, teams, no, total, answer }: { q: QuestionInput; media: MediaInfo | null; rules: Rules; teams: TeamRow[]; no: number; total: number; answer: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(310);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setW(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const secs = q.buzzSec ?? rules.rounds[Math.max(0, q.round - 1)].buzzSec;
  const ms = playMs(q.kind, q.opts, media);
  const m: MediaView | null = media && q.kind !== 'text' ? {
    id: media.id, kind: media.kind, url: mediaUrl(media.id), ms, startMs: q.opts.startMs ?? 0, gainDb: 0, fade: false, hideBottom: q.opts.hideBottom, reveal: q.opts.reveal, focusX: q.opts.focusX, focusY: q.opts.focusY,
    at: null, pos: ms * 0.4, muted: true, plays: 1, replaysLeft: 1,
  } : null;
  const tv: TeamView[] = teams.map((t) => ({ id: t.id, name: t.name, color: t.color, ink: t.ink, sound: 1, score: 0, solved: 0, wrong: 0, place: 1, streak: 0, best: null, online: true, locked: false, pressed: false, ready: true, away: false }));
  const g: GameView = {
    phase: answer ? 'revealed' : 'live', paused: false, armAt: 0, endsAt: secs * 800 + 1, remaining: 0, buzzMs: secs * 1000, closing: false, othersMs: 10_000, pressed: [], heldBy: [], starting: false, answerEndsAt: null, answerMs: 5000, clue: null,
    kind: q.kind, text: q.text || 'Your question comes here', answer: answer ? { text: q.answer || 'Your answer comes here', sub: q.sub, fact: q.fact } : null, media: m, listening: false, winner: null, photo: [], outcome: answer ? 'correct' : null, solvedBy: answer ? (tv[0]?.id ?? null) : null, wrongBy: [],
    roundNo: Math.max(1, q.round), roundName: '', no, noInRound: 1, roundTotal: 10, tiebreak: q.round === 0,
  };
  const view = { teams: tv, total, game: g, points: { correct: rules.correct, wrong: rules.wrong, rebound: rules.rebound } } as unknown as ScreenView;
  const visual = q.kind === 'video' || q.kind === 'picture';
  const at = answer ? 64 : 130;
  const k = w / 1280;
  return (
    <div ref={box} aria-hidden="true" style={{ position: 'relative', width: '100%', aspectRatio: '16 / 9', overflow: 'hidden', borderRadius: 9, background: 'var(--ink)' }}>
      <div className="stage" style={{ transform: `scale(${k})`, transformOrigin: '0 0' }}>
        <div style={{ position: 'absolute', inset: 0 }}><GameScene v={view} now={1} /></div>
        {visual && !m && <div className="frame" style={{ position: 'absolute', zIndex: 3, left: at, top: 104, width: 620, height: 349, display: 'grid', placeItems: 'center', fontSize: 34, color: '#bdb2e0' }}>The {KIND_NOUN[q.kind]} comes here</div>}
        {visual && m && (m.kind === 'image'
          ? <PictureLayer key={m.id} m={m} p={answer || ms === 0 ? 1 : 0.4} box={{ x: at, y: 104, w: 620, h: 349 }} onState={() => undefined} />
          : <div className="frame" style={{ position: 'absolute', zIndex: 3, left: at, top: 104, width: 620, height: 349 }}><video key={`${m.id}-${m.startMs}`} src={`${m.url}#t=${((m.startMs + 200) / 1000).toFixed(2)}`} muted preload="metadata" style={{ width: '100%', height: '100%', objectFit: 'contain', background: '#0a0718' }} />{m.hideBottom && !answer && <div style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: '17%', background: '#0a0718' }} />}</div>)}
      </div>
    </div>
  );
}

function Also({ value, onChange }: { value: string[]; onChange: (v: string[]) => void }) {
  const [draft, setDraft] = useState('');
  const add = () => {
    const xs = draft.split(/[;,]/).map((s) => s.trim()).filter(Boolean);
    if (xs.length) onChange([...new Set([...value, ...xs])].slice(0, 12));
    setDraft('');
  };
  return (
    <div>
      <p className="lbl" style={{ marginBottom: 6 }}>Also count as right</p>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
        {value.map((x) => (
          <span key={x} className="pill gold" style={{ minHeight: 34, fontSize: 15 }}>{x}
            <button type="button" aria-label={`Remove ${x}`} onClick={() => onChange(value.filter((y) => y !== x))} style={{ border: 0, background: 'none', padding: '4px 2px 6px', display: 'grid', cursor: 'pointer', color: 'inherit' }}><Icon n="x" s={14} w={3} /></button>
          </span>
        ))}
        <input className="inp" value={draft} onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } }} onBlur={add} placeholder="Another right answer" aria-label="Another right answer" style={{ width: 210 }} />
      </div>
    </div>
  );
}

export default function QuestionEditor({ initial, initialChanges, siblings, rules, teams, round, kind }: { initial: QuestionView | null; initialChanges: ChangeRow[]; siblings: { id: number; round: number }[]; rules: Rules; teams: TeamRow[]; round: number; kind: QuestionInput['kind'] }) {
  const router = useRouter();
  const [saved, setSaved] = useState(initial);
  const [q, setQ] = useState<QuestionInput>(() => (initial ? toInput(initial) : emptyQuestion(round, kind)));
  const [media, setMedia] = useState<MediaInfo | null>(initial?.media ?? null);
  const [changes, setChanges] = useState(initialChanges);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [showAnswer, setShowAnswer] = useState(false);
  const [conflict, setConflict] = useState<QuestionView | null>(null);
  const [toast, say] = useToast();
  useLeaveGuard(dirty);

  const patch = (p: Partial<QuestionInput>) => {
    setQ((x) => ({ ...x, ...p }));
    setDirty(true);
  };
  const patchOpts = (p: Partial<MediaOpts>) => {
    setQ((x) => ({ ...x, opts: { ...x.opts, ...p } }));
    setDirty(true);
  };
  const check = useMemo(() => checkQuestion(q, media), [q, media]);

  // Where this question stands in the show, and its neighbours.
  const inShow = siblings.filter((s) => s.round >= 1);
  const pos = saved ? siblings.findIndex((s) => s.id === saved.id) : -1;
  const before = saved ? siblings[pos - 1] : siblings.filter((s) => s.round === q.round).at(-1);
  const after = saved ? siblings[pos + 1] : undefined;
  const no = saved && saved.round >= 1 ? inShow.findIndex((s) => s.id === saved.id) + 1 : inShow.filter((s) => s.round <= q.round).length + 1;
  const title = q.round === 0 ? (saved ? 'Spare question' : 'New spare question') : saved ? `Question ${no}` : 'New question';

  const go = (href: string) => {
    if (!dirty || confirm('You have changes that are not saved. Leave without saving?')) router.push(href);
  };
  const accept_ = (r: QuestionView, ch?: ChangeRow[]) => {
    setSaved(r);
    setQ(toInput(r));
    setMedia(r.media);
    setDirty(false);
    if (ch) setChanges(ch);
  };
  const save = async (then: 'stay' | 'list' | 'new') => {
    if (busy) return;
    setBusy(true);
    const r = saved
      ? await api<{ question: QuestionView; changes: ChangeRow[]; conflict?: boolean; current?: QuestionView }>(`questions/${saved.id}/`, 'PUT', { question: q, version: saved.version })
      : await api<{ question: QuestionView; changes?: ChangeRow[]; conflict?: boolean; current?: QuestionView }>('questions/', 'POST', q);
    setBusy(false);
    if (!r.ok) return r.conflict && r.current ? setConflict(r.current) : say(r.message ?? 'Not saved. Try again.', true);
    accept_(r.question, r.changes);
    const left = r.question.check.problems[0];
    say(left ? `Saved. Still to do: ${left}.` : 'Saved. Ready to play.');
    if (then === 'list') return router.push(`/host/settings/questions/?round=${r.question.round}`);
    if (then === 'new') {
      setSaved(null);
      setMedia(null);
      setChanges([]);
      setQ(emptyQuestion(r.question.round, r.question.kind));
      router.replace(`/host/settings/questions/edit/?round=${r.question.round}&kind=${r.question.kind}`);
      window.scrollTo({ top: 0 });
      return;
    }
    if (!saved) router.replace(`/host/settings/questions/edit/?id=${r.question.id}`);
  };
  const saveRef = useRef(save);
  useEffect(() => {
    saveRef.current = save;
  });
  useEffect(() => {
    const f = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        void saveRef.current('stay');
      }
    };
    window.addEventListener('keydown', f);
    return () => window.removeEventListener('keydown', f);
  }, []);

  const remove = async () => {
    if (!saved || !confirm('Delete this question? You can bring it back from the list of changes.')) return;
    const r = await api(`questions/${saved.id}/`, 'DELETE');
    if (!r.ok) return say(r.message ?? 'Not deleted. Try again.', true);
    setDirty(false);
    router.push(`/host/settings/questions/?round=${saved.round}`);
  };
  const undo = async (id: number) => {
    if (dirty && !confirm('Your changes that are not saved will be lost. Go on?')) return;
    const r = await api<{ question: QuestionView; changes: ChangeRow[] }>(`changes/${id}/`, 'POST');
    if (!r.ok) return say(r.message ?? 'That did not work.', true);
    accept_(r.question, r.changes);
    say('Change taken back.');
  };

  return (
    <>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 12 }}>
        <div style={{ flex: '1 1 320px' }}>
          <p style={{ fontSize: 15, color: 'var(--mute)' }}><Link href={`/host/settings/questions/?round=${q.round}`} onClick={(e) => { if (dirty && !confirm('You have changes that are not saved. Leave without saving?')) e.preventDefault(); }}>Questions</Link> / {q.round === 0 ? 'Spares' : `Round ${q.round}`}</p>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <h1 style={{ fontSize: 30, fontWeight: 700, lineHeight: 1.2 }}>{title}</h1>
            <span className={`pill ${check.status === 'ready' ? 'ok' : 'warn'}`}>{check.status === 'ready' ? 'Ready to play' : check.status === 'empty' ? 'Empty' : 'Not ready'}</span>
          </div>
        </div>
        {before && <button type="button" className="btn" onClick={() => go(`/host/settings/questions/edit/?id=${before.id}`)}>Previous</button>}
        {after && <button type="button" className="btn" onClick={() => go(`/host/settings/questions/edit/?id=${after.id}`)}>Next</button>}
      </div>

      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-start', gap: 18 }}>
        <div style={{ flex: '999 1 520px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 14 }}>
          <Card title="Question type">
            <div role="radiogroup" aria-label="Question type" style={auto(110, 9)}>
              {KINDS.map((k) => {
                const on = q.kind === k;
                return (
                  <button key={k} type="button" role="radio" aria-checked={on}
                    onClick={() => {
                      if (on) return;
                      const keep = !!media && KIND_MEDIA[k].includes(media.kind);
                      if (!keep) setMedia(null);
                      patch({ kind: k, mediaId: keep ? q.mediaId : null, opts: { ...q.opts, reveal: k === 'picture' ? 'tiles' : 'all' } });
                    }}
                    style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 3, minHeight: 68, borderRadius: 12, border: 0, cursor: 'pointer', fontWeight: 700, fontSize: 16, background: on ? 'rgba(255,201,64,.18)' : 'var(--ink2)', boxShadow: `inset 0 0 0 ${on ? '2px #ffc940' : '1px rgba(255,255,255,.18)'}`, color: on ? 'var(--goldt)' : 'var(--text)' }}>
                    <Icon n={k} s={23} />{KIND_LABEL[k]}
                  </button>
                );
              })}
            </div>
          </Card>

          {q.kind !== 'text' && <MediaPanel kind={q.kind} media={media} opts={q.opts} onMedia={(m) => { setMedia(m); patch({ mediaId: m?.id ?? null }); }} onOpts={patchOpts} say={say} />}

          <Card title="Question and answer">
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div style={auto(200)}>
                <label className="field">Round
                  <select className="inp" value={q.round} onChange={(e) => patch({ round: Number(e.target.value) })}>
                    {rules.rounds.map((r, i) => <option key={i} value={i + 1}>Round {i + 1}: {r.name}</option>)}
                    <option value={0}>Spare, for a tie or a replacement</option>
                  </select>
                </label>
                <label className="field">Time to buzz
                  <select className="inp" value={q.buzzSec ?? 0} onChange={(e) => patch({ buzzSec: Number(e.target.value) || null })}>
                    <option value={0}>As the round ({rules.rounds[Math.max(0, q.round - 1)].buzzSec} seconds)</option>
                    {[10, 15, 20, 30, 45, 60, 90, 120, 180].map((s) => <option key={s} value={s}>{s} seconds</option>)}
                  </select>
                </label>
              </div>
              <label className="field">
                <span className="num" style={{ color: q.text.length > TEXT_MAX ? 'var(--warn)' : undefined }}>Question on the projector, {q.text.length} of {TEXT_MAX} characters</span>
                <input className="inp cream" value={q.text} maxLength={200} onChange={(e) => patch({ text: e.target.value })} placeholder={{ text: 'Which planet spins the slowest?', dialogue: 'Yeh dialogue kis film ka hai?', song: 'Name this song', video: 'What happens next?', picture: 'Which monument is this?' }[q.kind]} />
              </label>
              <div style={{ padding: 14, borderRadius: 12, background: 'rgba(255,201,64,.1)', boxShadow: 'inset 0 0 0 2px rgba(255,201,64,.65)', display: 'flex', flexDirection: 'column', gap: 12 }}>
                <div style={auto(260)}>
                  <label className="field">Correct answer, only the host sees it<input className="inp cream" value={q.answer} maxLength={100} autoComplete="off" onChange={(e) => patch({ answer: e.target.value })} /></label>
                  <label className="field" style={{ justifyContent: 'flex-end' }}>Small line under the answer<input className="inp" value={q.sub} maxLength={100} onChange={(e) => patch({ sub: e.target.value })} placeholder={q.kind === 'song' ? 'Film and year' : ''} /></label>
                </div>
                <Also value={q.also} onChange={(also) => patch({ also })} />
              </div>
              <div style={auto(260)}>
                <label className="field">Clue, if nobody knows it<textarea className="inp" rows={2} value={q.clue} maxLength={80} onChange={(e) => patch({ clue: e.target.value.replace(/\n/g, ' ') })} /></label>
                <label className="field">Fun fact to read after the answer<textarea className="inp" rows={2} value={q.fact} maxLength={300} onChange={(e) => patch({ fact: e.target.value.replace(/\n/g, ' ') })} /></label>
              </div>
              <label className="field">Note for the host only<input className="inp" value={q.note} maxLength={300} onChange={(e) => patch({ note: e.target.value })} placeholder="The film name alone is not enough" /></label>
            </div>
          </Card>
        </div>

        <aside style={{ flex: '1 1 340px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 14 }}>
          <Card style={{ padding: '13px 14px' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}><h2 className="h2">On the projector</h2><button type="button" className="btn sm" onClick={() => setShowAnswer(!showAnswer)}>{showAnswer ? 'Show the question' : 'Show the answer'}</button></div>
            <Preview q={q} media={media} rules={rules} teams={teams} no={no} total={Math.max(inShow.length, no)} answer={showAnswer} />
          </Card>
          <Card title="Checks">
            <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 8, fontSize: 16, lineHeight: 1.35 }}>
              {check.problems.map((p) => <li key={p} style={{ display: 'flex', gap: 9 }}><Icon n="x" c="#ff8a96" w={3} />{p}</li>)}
              {check.warnings.map((p) => <li key={p} style={{ display: 'flex', gap: 9, color: 'var(--warn)' }}><b style={{ width: 20, textAlign: 'center', flex: 'none' }}>!</b>{p}</li>)}
              {check.status === 'ready' && <li style={{ display: 'flex', gap: 9 }}><Icon n="check" c="#3ddc84" w={3} />Question and answer are filled in</li>}
              {check.status === 'ready' && media && <li style={{ display: 'flex', gap: 9 }}><Icon n="check" c="#3ddc84" w={3} />The file plays in this browser</li>}
              {check.status === 'ready' && media && <li style={{ display: 'flex', gap: 9 }}><Icon n="check" c="#3ddc84" w={3} />Its name never shows during the show</li>}
            </ul>
          </Card>
          {changes.length > 0 && (
            <Card title="Changes">
              {changes.map((c) => <div key={c.id} className="row" style={{ padding: '9px 0', fontSize: 15 }}><span style={{ flex: 1 }}>{c.summary}<small>{ago(c.at)}</small></span>{c.canUndo && <button type="button" className="btn sm" onClick={() => void undo(c.id)}>Undo</button>}</div>)}
            </Card>
          )}
        </aside>
      </div>

      <div style={{ position: 'sticky', bottom: 0, zIndex: 5, display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 11, padding: '14px 0', background: 'var(--page)', borderTop: '1px solid rgba(255,255,255,.12)' }}>
        {saved && <button type="button" className="btn danger" onClick={() => void remove()}>Delete question</button>}
        <span role="status" style={{ marginLeft: 'auto', fontSize: 15, color: dirty ? 'var(--warn)' : 'var(--mute)' }}>{dirty ? 'Not saved yet (Ctrl S saves)' : saved ? `Saved ${ago(saved.updatedAt)}` : ''}</span>
        <button type="button" className="btn" disabled={busy} onClick={() => void save('list')}>Save and back to the list</button>
        {saved ? <button type="button" className="btn gold" disabled={busy || !dirty} onClick={() => void save('stay')}>{busy ? 'Saving' : 'Save'}</button> : <button type="button" className="btn gold" disabled={busy} onClick={() => void save('new')}>{busy ? 'Saving' : 'Save and write another'}</button>}
      </div>

      {conflict && (
        <div className="dialogBack">
          <div className="dialog" role="alertdialog" aria-modal="true" aria-labelledby="cf">
            <h2 id="cf" className="h2">Someone else changed this question</h2>
            <p style={{ fontSize: 16 }}>While you were editing, it was saved from another window. Their version: <b>{conflict.text}</b> ({conflict.answer})</p>
            <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
              <button type="button" className="btn" onClick={() => { accept_(conflict); setConflict(null); }}>Use their version</button>
              <button type="button" className="btn gold" onClick={() => { setSaved(conflict); setConflict(null); say('Press Save again to keep your version.'); }}>Keep mine</button>
            </div>
          </div>
        </div>
      )}
      {toast}
    </>
  );
}
