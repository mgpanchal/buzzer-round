'use client';

import { Icon } from '@/components/icons';
import type { GameView, MediaView, ScreenView } from '@/lib/protocol';
import { KIND_NOUN } from '@/lib/questions';
import type { Box } from './ClipLayer';
import { clock, Confetti, fit, Frame, Head, Live, logo, Ring, s2, Slab, SlabDown, Strip, Wave } from './parts';

/** The question on air, from "Get ready" to the answer. */

/** How much of the clip (or the picture) has played, at server time `now`. */
export function posOf(m: MediaView, now: number) {
  return Math.min(m.ms, m.pos + (m.at === null ? 0 : Math.max(0, now - m.at)));
}

/** Where the video or picture sits on the stage; null when there is nothing to see. */
export function mediaBox(g: GameView, armed: boolean): Box | null {
  if (!g.media || (g.kind !== 'video' && g.kind !== 'picture')) return null;
  if (g.phase === 'revealed') return { x: 64, y: 96, w: 620, h: 349 };
  const open = (g.phase === 'live' && armed && !g.paused) || g.phase === 'closed' || (g.phase === 'ready' && g.text !== null);
  return open ? { x: 110, y: 96, w: 620, h: 349 } : null;
}
/** Beside the video or picture, and the room under it for the question. Fixed, so nothing moves while the clip plays. */
const beside = (left: number) => ({ position: 'absolute', left, right: 40, top: 96, height: 349, display: 'flex', flexDirection: 'column', justifyContent: 'center', gap: 22 }) as const;
const under = { position: 'absolute', left: 90, right: 90, top: 466, height: 128, display: 'flex', flexDirection: 'column', justifyContent: 'center' } as const;

/** The 1-4 list: every team that pressed, in press order; one answers at a time. */
function Answering({ v, g, now }: { v: ScreenView; g: GameView; now: number }) {
  const team = (id: string) => v.teams.find((t) => t.id === id)!;
  const on = g.winner!.team;
  const t = team(on);
  const judged = g.phase === 'judged';
  const left = g.answerEndsAt ? g.answerEndsAt - now : 0;
  const next = g.photo.find((p) => p.team !== on && !g.wrongBy.includes(p.team))?.team;
  const rows = [...g.photo.map((p, i) => ({ id: p.team, place: i + 1 as number | null, p })), ...v.teams.filter((x) => !g.photo.some((p) => p.team === x.id) && (!x.locked || g.wrongBy.includes(x.id))).map((x) => ({ id: x.id, place: null, p: null }))];
  const m = g.media;
  const stopped = !!m && m.plays > 0 && g.kind !== 'picture';
  return (
    <Frame cut fx="calm" bg={`radial-gradient(1000px 560px at 50% 30%, ${t.color}59 0%, ${t.color}1f 48%, #0a0718 100%)`} pad="26px 44px 24px" style={{ gap: 18 }}>
      <Head v={v} g={g} note={stopped ? <span className="chip num"><Icon n="pause" s={16} />Stopped at {clock(posOf(m, now))}</span> : undefined} />
      <div className="slab" style={{ alignSelf: 'center', maxWidth: 1080, padding: '11px 34px', borderRadius: 18, boxShadow: '0 7px 0 #A8701A, 0 16px 30px rgba(0,0,0,.5), inset 0 2px 0 #fff' }}>
        <b style={{ fontSize: fit(g.text ?? '', 32), fontWeight: 800, lineHeight: 1.2, textWrap: 'balance' }}>{g.category && g.category + ' · '}{g.text?.split('\n').join(' · ')}</b>
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10, flex: 1, justifyContent: 'center' }}>
        {rows.map(({ id, place, p }, i) => {
          const tm = team(id);
          const act = id === on;
          const out = g.wrongBy.includes(id);
          return (
            <div
              key={id}
              style={{
                display: 'grid', gridTemplateColumns: `72px ${act ? 92 : 56}px minmax(0, 1fr) 190px 270px`, alignItems: 'center', gap: 18, height: act ? 136 : 78, padding: '0 26px', borderRadius: 20,
                background: act ? `linear-gradient(90deg, ${tm.color}cc, ${tm.color}40)` : 'rgba(20,14,46,.84)', border: act ? '3px solid #fff' : '1px solid rgba(255,255,255,.14)', boxShadow: act ? `0 0 46px ${tm.color}88` : undefined,
                opacity: !act && (out || !p) ? 0.66 : 1, animation: `rise .45s ${i * 0.09}s both`,
              }}
            >
              <div className="num" style={{ fontWeight: 800, fontSize: act ? 84 : 46, lineHeight: 1, color: act ? '#fff' : place === 1 ? '#ffc940' : '#d9d0f5', textAlign: 'center', textShadow: act ? '0 3px 18px rgba(0,0,0,.45)' : undefined }}>{place ?? '–'}</div>
              <img src={logo(id)} alt="" style={{ width: act ? 92 : 48, height: act ? 110 : 58, objectFit: 'contain' }} />
              <div style={{ fontWeight: 800, fontSize: act ? (tm.name.length > 14 ? 44 : 52) : 28, lineHeight: 1.02, textShadow: act ? '0 3px 18px rgba(0,0,0,.5)' : undefined }}>{tm.name}</div>
              <div className="mono" style={{ textAlign: 'right', lineHeight: 1.1 }}>
                <div style={{ fontSize: act ? 40 : 28, fontWeight: 700 }}>{p ? s2(p.pressMs) : '—'}</div>
                {p && place !== 1 && <div style={{ fontSize: 17, marginTop: 4, color: act ? '#fff' : '#bdb2e0' }}>+{(p.gapMs / 1000).toFixed(2)}</div>}
              </div>
              <div style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: 16, fontWeight: 800, fontSize: 24, lineHeight: 1.1, textAlign: 'right' }}>
                {act ? (
                  judged ? <span style={{ fontSize: 28, color: '#ffe7a3' }}>Is it right?</span> : (
                    <>
                      <span style={{ fontSize: 27, whiteSpace: 'nowrap', textShadow: '0 2px 12px rgba(0,0,0,.6)' }}>{left > 0 ? 'Say it now' : 'Time!'}</span>
                      <Ring left={left} total={g.answerMs} size={104} color="#ffffff" />
                    </>
                  )
                ) : out ? <span style={{ color: '#ff8a96' }}>✗ Wrong{v.points.wrong ? ` · −${v.points.wrong}` : ''}</span>
                  : !p ? <span style={{ color: '#bdb2e0' }}>No buzz</span>
                  : judged ? <span style={{ color: '#bdb2e0' }}>Not asked</span>
                  : id === next ? <span style={{ color: '#ffc940' }}>Next</span>
                  : <span style={{ color: '#bdb2e0' }}>Waiting</span>}
              </div>
            </div>
          );
        })}
      </div>
    </Frame>
  );
}

function Answer({ v, g }: { v: ScreenView; g: GameView }) {
  const a = g.answer!;
  const t = g.outcome === 'correct' ? v.teams.find((x) => x.id === g.solvedBy) : undefined;
  const visual = !!g.media && (g.kind === 'video' || g.kind === 'picture');
  const word = (
    <div style={{ fontWeight: 800, fontSize: visual ? 60 : 84, lineHeight: 1, letterSpacing: '.03em', color: t ? '#3ddc84' : '#ffc940', textShadow: `0 0 40px ${t ? 'rgba(61,220,132,.6)' : 'rgba(255,201,64,.5)'}`, animation: 'slam .5s both' }}>
      {t ? 'CORRECT!' : g.wrongBy.length ? 'NO ONE GOT IT' : 'THE ANSWER'}
    </div>
  );
  const badge = t ? (
    <div style={{ display: 'inline-flex', alignItems: 'center', gap: 14, padding: '10px 24px 10px 14px', borderRadius: 999, background: t.color, color: t.ink, boxShadow: `0 0 40px ${t.color}99`, animation: 'rise .5s .3s both' }}>
      <img src={logo(t.id)} alt="" style={{ width: 40, height: 46, objectFit: 'contain' }} />
      <span style={{ fontWeight: 800, fontSize: visual ? 25 : 30, lineHeight: 1, whiteSpace: 'nowrap' }}>+{v.points.correct} to {t.name}</span>
    </div>
  ) : <div className="kicker" style={{ color: '#fff' }}>No points this time</div>;
  const bg = t ? 'radial-gradient(900px 520px at 50% 45%, #0E5A3A 0%, #0B1F2A 50%, #0A0718 100%)' : undefined;
  return (
    <Frame cut fx="calm" bg={bg} pre={t ? <Confetti /> : undefined}>
      <Head v={v} g={g} />
      {visual ? (
        <>
          <div style={{ ...beside(728), alignItems: 'flex-start' }}>
            {word}
            {a.fact && <p style={{ fontSize: a.fact.length > 110 ? 21 : 25, fontWeight: 500, lineHeight: 1.35 }}>{a.fact}</p>}
            {badge}
          </div>
          <div style={under}><Slab text={a.text} size={56} sub={a.sub} win={!!t} min={96} style={{ padding: '10px 40px' }} /></div>
        </>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 34 }}>
          {word}
          <Slab text={a.text} size={88} sub={g.format ? a.fact || a.sub : a.sub} win={!!t} min={190} turn style={{ width: 1080 }} />
          {badge}
        </div>
      )}
      <Strip teams={v.teams} g={g} />
    </Frame>
  );
}

/** Before Go, and while the clock is stopped: the question lies face down. */
function Covered({ v, g }: { v: ScreenView; g: GameView }) {
  const playing = v.teams.filter((t) => !t.locked);
  const loaded = playing.filter((t) => t.ready).length;
  const all = loaded === playing.length;
  // The show does not wait for a phone that is off. The team reads here that it is theirs to wake up.
  const off = playing.filter((t) => t.away && !t.pressed).map((t) => t.name);
  const wake = off.length > 2 ? `${off.length} teams, wake your phones` : off.length ? `${off.join(' and ')}, wake your phone${off.length > 1 ? 's' : ''}` : '';
  const lit = g.starting || (g.phase === 'live' && !g.paused);
  return (
    <Frame cut>
      <Head v={v} g={g} />
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 34 }}>
        <div style={{ minHeight: 112, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 14 }}>
          <div style={{ fontWeight: 800, fontSize: 50, lineHeight: 1, letterSpacing: '.06em' }}>{lit ? 'STARTING…' : g.paused ? 'CLOCK STOPPED' : 'GET READY…'}</div>
          <div className="num" style={{ fontWeight: 700, fontSize: 26, lineHeight: 1.2, color: all ? '#3ddc84' : '#ffc940' }}>
            {g.paused && !lit ? `We carry on in a moment${wake && ` · ${wake}`}` : all ? `✓ All ${loaded} buzzers loaded` : `${loaded} of ${playing.length} buzzers loaded${wake && ` · ${wake}`}`}
          </div>
        </div>
        {g.instruction ? (
          <div className="glass" style={{ width: 1040, padding: '34px 48px', textAlign: 'center' }}>
            <h2 className="disp" style={{ color: '#ffc940', fontSize: 60, lineHeight: 1.1 }}>{g.roundName}</h2>
            <p style={{ fontSize: 32, fontWeight: 600, marginTop: 18, lineHeight: 1.3 }}>{g.instruction}</p>
          </div>
        ) : <SlabDown kind={g.kind} min={232} style={{ width: 1080 }} />}
      </div>
      <Strip teams={v.teams} g={g} />
    </Frame>
  );
}

export default function GameScene({ v, now }: { v: ScreenView; now: number }) {
  const g = v.game;
  if (!g) return <Frame><div /><div style={{ textAlign: 'center', fontWeight: 800, fontSize: 44 }}>The first question is coming</div><Strip teams={v.teams} /></Frame>;
  if ((g.phase === 'buzzed' || g.phase === 'judged') && g.winner) return <Answering v={v} g={g} now={now} />;
  if (g.phase === 'revealed' && g.answer) return <Answer v={v} g={g} />;
  const armed = g.phase === 'live' && g.armAt !== null && now >= g.armAt;
  const reading = v.roundRobin && g.text !== null && (g.phase === 'ready' || (g.phase === 'live' && !armed && !g.paused));
  if ((g.phase === 'ready' && g.text === null) || (g.phase === 'live' && !reading && (g.paused || !armed))) return <Covered v={v} g={g} />;

  const m = g.media;
  const visual = !!m && (g.kind === 'video' || g.kind === 'picture');
  const sounding = !!m && !visual;
  const pos = m ? posOf(m, now) : 0;
  const playing = !!m && m.at !== null && pos < m.ms;
  const closed = g.phase === 'closed';
  const first = g.phase === 'ready'; // the clip plays first, the buzzers open after it
  const left = g.endsAt !== null ? g.endsAt - now : g.remaining;
  const again = g.phase === 'live' && g.wrongBy.length > 0;
  const status = closed ? (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 14 }}>
      <div style={{ fontWeight: 800, fontSize: visual ? 46 : 64, lineHeight: 1, letterSpacing: '.03em', color: '#ff8a96', textShadow: '0 0 30px rgba(255,77,94,.5)', animation: 'slam .5s both' }}>{g.wrongBy.length ? 'NOBODY GOT IT' : 'TIME’S UP'}</div>
      <div className="kicker" style={{ color: '#fff' }}>The answer is coming…</div>
    </div>
  ) : reading ? <Live text={g.starting || g.phase === 'live' ? 'Buzzers opening…' : 'Wait for the buzzers'} dim />
    : first ? <Live text={playing ? `${g.kind === 'video' ? 'Watch' : 'Listen'} first, then buzz` : 'Buzzers open now'} dim />
    : <Live calm={v.calm} text={g.closing ? (visual ? 'Last chance' : `${g.pressed.length} pressed · last chance`) : again ? 'Open again' : 'Buzzers live'} />;
  const ring = !reading && !closed && !first && <Ring left={left} total={g.closing ? Math.max(1, g.othersMs) : g.buzzMs} size={visual ? 148 : 112} />;
  const clue = g.clue ? (
    <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'center', gap: 14, padding: '11px 28px', borderRadius: visual ? 22 : 999, background: '#ffc940', color: '#1c0f3a', boxShadow: '0 0 50px rgba(255,201,64,.45)', animation: 'slam .5s ease-out both', fontWeight: 800, fontSize: fit(g.clue, visual ? 26 : 30), lineHeight: 1.15 }}>
      <span style={{ fontSize: 17, letterSpacing: '.16em' }}>CLUE</span><span>{g.clue}</span>
    </div>
  ) : null;
  const text = g.text ?? `A ${KIND_NOUN[g.kind]}`;
  if (visual) {
    return (
      <Frame cut>
        <Head v={v} g={g} />
        <div style={{ ...beside(766), alignItems: 'center', textAlign: 'center' }}>{status}{ring}{clue}</div>
        <div style={under}><Slab text={text} size={42} min={92} turn style={{ padding: '10px 40px' }} /></div>
        <Strip teams={v.teams} g={g} armed={armed} />
      </Frame>
    );
  }
  return (
    <Frame cut>
      <Head v={v} g={g} />
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: g.instruction ? 16 : sounding ? 24 : 34 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 40, minHeight: 112 }}>{status}{ring}</div>
        {sounding && (
          <div style={{ width: 1120, display: 'flex', alignItems: 'center', gap: 34 }}>
            <div style={{ width: 154, height: 154, borderRadius: '50%', display: 'grid', placeItems: 'center', background: 'radial-gradient(circle,#ffc940 0 29%,#0a0718 30% 33%,#2a1f55 34% 48%,#1b1440 49% 60%,#2a1f55 61%)', boxShadow: '0 0 0 5px #ff3d9a, 0 0 44px rgba(255,61,154,.55)', flex: 'none' }}>
              <span style={{ color: '#1c0f3a', display: 'grid', animation: playing ? 'spin 4s linear infinite' : undefined }}><Icon n={g.kind} s={42} w={2.2} /></span>
            </div>
            <div style={{ flex: 1 }}>
              <Wave p={m!.ms ? pos / m!.ms : 0} moving={playing} />
              <div className="mono" style={{ display: 'flex', justifyContent: 'space-between', fontSize: 19, fontWeight: 700, color: '#d9d0f5', marginTop: 4 }}><span>{clock(pos)}</span><span>{clock(m!.ms)}</span></div>
            </div>
          </div>
        )}
        {g.instruction && <p style={{ fontSize: 29, fontWeight: 700, textAlign: 'center', maxWidth: 1120, lineHeight: 1.2, color: '#ffc940' }}>
          {g.format === 'clue' ? 'Identify the person, place or thing from the clues.' : g.instruction}
        </p>}
        {g.format === 'odd' ? (
          <div style={{ display: 'grid', width: 1020, gridTemplateColumns: '1fr 1fr', gap: 18 }}>
            {text.split('\n').map((option, i) => (
              <div key={i} className="glass" style={{ display: 'flex', alignItems: 'center', padding: '26px 30px', gap: 24, fontSize: 42, fontWeight: 800, animation: 'rise .35s both' }}>
                <span className="tile" style={{ width: 58, lineHeight: '68px', fontSize: 36, textAlign: 'center' }}>{'ABCD'[i]}</span>{option}
              </div>
            ))}
          </div>
        ) : g.format === 'clue' ? (
          <div style={{ width: 1020, display: 'grid', gap: 12 }}>
            {[30,20,10].map((value, i) => {
              const line = text.split('\n')[i];
              const active = value === v.points.correct;
              return <div className="glass" key={value} style={{ display: 'flex', alignItems: 'center', gap: 24, padding: '16px 24px', opacity: line ? 1 : .42, borderColor: active ? '#ffc940' : undefined }}>
                <b className="num" style={{ color: active ? '#ffc940' : '#fff', fontSize: 40 }}>+{value}</b>
                <span key={line} style={{ animation: 'rise .35s both', fontSize: 31, fontWeight: 700 }}>{line || 'Clue ' + (i+1)}</span>
              </div>;
            })}
          </div>
        ) : g.format === 'emoji' || g.format === 'seq' || g.format === 'vowel' ? (
          <div style={{ textAlign: 'center' }}>
            {g.category && <span className="chip gold">{g.category}</span>}
            <div style={{ marginTop: 18, fontSize: g.format === 'emoji' ? 122 : text.length > 19 ? 62 : 84, fontWeight: 800, letterSpacing: '.035em', animation: 'rise .4s both' }}>{text}</div>
          </div>
        ) : <Slab text={text} size={sounding ? 48 : text.length > 60 ? 76 : 64} min={sounding ? 112 : 232} turn style={{ width: sounding ? 1000 : 1080, padding: sounding ? '14px 48px' : undefined }} />}
        {clue}
      </div>
      <Strip teams={v.teams} g={g} armed={armed} />
    </Frame>
  );
}
