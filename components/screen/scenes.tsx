'use client';

import QRCode from 'qrcode';
import { useEffect, useState, type ReactNode } from 'react';
import { Icon } from '@/components/icons';
import type { ScreenView } from '@/lib/protocol';
import { clock, Confetti, Frame, logo, pts, s2, TileWords, Word } from './parts';

/** Everything on the projector except the question itself. Laid out like Name Scramble's scenes. */

const ROT = [-7, 4, -3, 8, 5, -6, 3, -5, 6, -4, 7];

export function Title({ v }: { v: ScreenView }) {
  const rounds = v.rounds.filter((r) => r.count > 0).length;
  return (
    <Frame pad="40px 48px 30px" style={{ alignItems: 'center' }}>
      <div className="kicker" style={{ color: '#22e1ff' }}>{(v.roundRobin || v.rounds.length === 8) && 'Game 3 · '}{v.teams.length} teams · 1 buzzer each · fastest finger speaks</div>
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 24 }}>
        <h1 aria-label="Buzzer Round" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 24 }}>
          {['BUZZER', 'ROUND'].map((w, wi) => (
            <span key={w} className="word" aria-hidden="true" style={{ gap: 14 }}>
              {[...w].map((ch, i) => {
                const k = wi * 6 + i;
                const o = ch === 'O';
                return (
                  <span key={i} style={{ transform: `rotate(${o ? 0 : ROT[k]}deg)`, display: 'grid', placeItems: 'center', margin: o ? '0 8px' : undefined }}>
                    <span style={{ display: 'block', animation: `rise .6s ${k * 0.06}s both` }}>
                      {o
                        ? <span className="buzzO" style={{ display: 'block', width: 102, height: 102, animation: 'pulse 1.4s ease-in-out infinite' }} />
                        : <span className="tile" style={{ display: 'block', width: 100, height: 116, fontSize: 78, lineHeight: '116px', animation: 'bob 3.2s ease-in-out infinite', animationDelay: `${-i * 0.4}s` }}>{ch}</span>}
                    </span>
                  </span>
                );
              })}
            </span>
          ))}
        </h1>
        <div style={{ fontWeight: 700, fontSize: 36, lineHeight: 1.1, marginTop: 10 }}>Guess it. <span style={{ color: '#ff3d9a' }}>Buzz it.</span> <span style={{ color: '#ffc940' }}>Say it.</span></div>
        <span className="chip num">{v.total} questions{!v.roundRobin && rounds > 1 ? ` · ${rounds} rounds` : ''} · {v.roundRobin ? '8 categories' : '1 champion'}</span>
      </div>
      <div style={{ display: 'flex', gap: 72, alignItems: 'flex-end' }}>
        {v.teams.map((t) => (
          <div key={t.id} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 9 }}>
            <img src={logo(t.id)} alt="" style={{ width: 84, height: 100, objectFit: 'contain', filter: `drop-shadow(0 0 18px ${t.color}b3)` }} />
            <div style={{ fontWeight: 700, fontSize: 16, lineHeight: 1, letterSpacing: '.06em', textTransform: 'uppercase' }}>{t.name}</div>
          </div>
        ))}
      </div>
    </Frame>
  );
}

function Qr({ url, size }: { url: string; size: number }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    void QRCode.toDataURL(url, { margin: 2, width: 800, errorCorrectionLevel: 'M', color: { dark: '#111111', light: '#FFFFFF' } }).then((d) => live && setSrc(d));
    return () => {
      live = false;
    };
  }, [url]);
  return (
    <div style={{ width: size, height: size, borderRadius: 30, background: '#fff', overflow: 'hidden', flex: 'none' }}>
      {src && <img src={src} alt="QR code for this team's buzzer" style={{ width: '100%', height: '100%', display: 'block' }} />}
    </div>
  );
}

function Tick({ size, children }: { size: number; children?: ReactNode }) {
  return (
    <div style={{ width: size, height: size, borderRadius: '50%', display: 'grid', placeItems: 'center', flex: 'none', background: 'rgba(61,220,132,.14)', border: `${Math.max(3, size / 60)}px solid #3ddc84`, boxShadow: size > 200 ? '0 0 80px rgba(61,220,132,.35)' : undefined, color: '#3ddc84', animation: 'slam .5s both' }}>
      {children ?? <Icon n="check" s={size * 0.5} w={2.6} />}
    </div>
  );
}

/** Connect buzzers, one team at a time: a single QR code on the whole screen, so no phone can scan another team's. */
export function PairStep({ v, team }: { v: ScreenView; team: string }) {
  const t = v.teams.find((x) => x.id === team)!;
  const p = v.pairing.find((x) => x.team === team)!;
  const no = v.pairing.findIndex((x) => x.team === team) + 1;
  const online = p.paired && t.online;
  return (
    <Frame fx="calm" pad="34px 56px 30px" bg={`radial-gradient(900px 620px at 24% 46%, ${t.color}5c 0%, ${t.color}1f 45%, transparent 100%)`}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <div className="kicker" style={{ color: '#22e1ff' }}>Connect your buzzer</div>
        <span className="chip num">Team {no} of {v.pairing.length}</span>
      </div>
      <div key={team} style={{ display: 'flex', alignItems: 'center', gap: 64, animation: 'rise .4s both' }}>
        <div style={{ width: 400, height: 400, display: 'grid', placeItems: 'center', flex: 'none' }}>
          {online ? (
            <Tick size={360} />
          ) : p.code ? (
            <Qr url={`${v.joinBase}${p.code}/`} size={400} />
          ) : (
            <div style={{ width: 400, height: 400, borderRadius: 32, border: '3px dashed rgba(255,255,255,.3)', display: 'grid', placeItems: 'center', textAlign: 'center', padding: 36, fontSize: 28, fontWeight: 700, color: '#ffc940' }}>Phone connected before, now offline</div>
          )}
        </div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <img src={logo(team)} alt="" style={{ width: 112, height: 132, objectFit: 'contain', display: 'block' }} />
          <h1 style={{ fontWeight: 800, fontSize: t.name.length > 12 ? 68 : 84, lineHeight: 0.98, textTransform: 'uppercase', marginTop: 14 }}>{t.name}</h1>
          <p style={{ fontSize: 30, fontWeight: 700, lineHeight: 1.3, color: online ? '#3ddc84' : '#ffc940', marginTop: 18 }}>{online ? 'Buzzer ready' : p.code ? 'Only this team scans now' : 'Open the buzzer page on that phone again'}</p>
          <p style={{ fontSize: 23, fontWeight: 500, color: '#d9d0f5', marginTop: 8 }}>{online ? 'Keep this phone’s screen on and the page open.' : p.code ? 'Scan with one phone, then open the link.' : 'If the team has a new phone, the host presses Replace phone.'}</p>
          {!online && p.code && <p style={{ fontSize: 19, color: '#bdb2e0', marginTop: 14 }}>No camera? Open <span className="mono" style={{ color: '#fff' }}>{v.joinBase.replace(/^https?:\/\//, '').replace(/\/$/, '')}</span><br />and type <b className="mono" style={{ color: '#fff', fontSize: 23 }}>{p.code}</b></p>}
        </div>
      </div>
      <div className="teams" style={{ gap: 14, gridTemplateColumns: `repeat(${v.pairing.length}, minmax(0, 1fr))` }}>
        {v.pairing.map((x) => {
          const tm = v.teams.find((y) => y.id === x.team)!;
          const on = x.team === team;
          const ok = x.paired && tm.online;
          return (
            <div key={x.team} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '10px 14px', borderRadius: 14, background: on ? `${tm.color}40` : 'rgba(20,14,46,.8)', border: `2px solid ${on ? tm.color : 'rgba(255,255,255,.12)'}` }}>
              <img src={logo(x.team)} alt="" style={{ width: 32, height: 38, objectFit: 'contain' }} />
              <b style={{ fontSize: 16.5, fontWeight: 700, lineHeight: 1.1 }}>{tm.name}</b>
              <span style={{ marginLeft: 'auto', fontSize: 16, fontWeight: 700, whiteSpace: 'nowrap', color: ok ? '#3ddc84' : on ? '#ffc940' : '#bdb2e0' }}>{ok ? '✓ Ready' : on ? 'Now' : x.paired ? 'Offline' : 'Waiting'}</span>
            </div>
          );
        })}
      </div>
    </Frame>
  );
}

/** All teams together, without QR codes: the summary after the last team, and the buzzer test. */
export function Pairing({ v }: { v: ScreenView }) {
  const ready = v.pairing.filter((p) => p.paired && v.teams.find((t) => t.id === p.team)?.online).length;
  return (
    <Frame fx="calm" pad="34px 48px 34px" style={{ gap: 26, justifyContent: 'flex-start' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end' }}>
        <div>
          <div className="kicker" style={{ color: '#22e1ff' }}>{v.testActive ? 'Buzzer test' : 'Before we start'}</div>
          <h1 style={{ fontWeight: 800, fontSize: 56, lineHeight: 1.05, marginTop: 10 }}>{v.testActive ? 'Press your buzzer now' : ready === v.pairing.length ? 'All buzzers are ready' : 'Your buzzers'}</h1>
          <p style={{ fontSize: 22, fontWeight: 500, marginTop: 6, color: '#bdb2e0' }}>{v.testActive ? 'Each team presses TEST once. We check every button.' : 'One phone per team. Keep its screen on and the buzzer page open.'}</p>
        </div>
        <div style={{ textAlign: 'right' }}>
          <div className="num" style={{ fontWeight: 800, fontSize: 68, lineHeight: 1, color: '#3ddc84' }}>{ready}<span style={{ fontSize: 38, color: '#bdb2e0' }}> / {v.pairing.length}</span></div>
          <div className="kicker" style={{ marginTop: 8 }}>buzzers ready</div>
        </div>
      </div>
      <div className="teams" style={{ gap: 20, flex: 1, gridTemplateColumns: `repeat(${v.pairing.length}, minmax(0, 1fr))` }}>
        {v.pairing.map((p) => {
          const t = v.teams.find((x) => x.id === p.team)!;
          const on = p.paired && t.online;
          const passed = v.testActive && p.test !== null;
          return (
            <div key={p.team} className="glass" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 18, padding: '20px 16px', borderRadius: 20, borderTop: `5px solid ${t.color}` }}>
              <img src={logo(p.team)} alt="" style={{ width: 92, height: 108, objectFit: 'contain' }} />
              <b style={{ fontSize: 24, fontWeight: 800, lineHeight: 1, whiteSpace: 'nowrap' }}>{t.name}</b>
              {passed ? <Tick size={150}><span className="mono" style={{ fontSize: 34, fontWeight: 700 }}>{s2(p.test!)}</span></Tick>
                : on && !v.testActive ? <Tick size={150} />
                : <div style={{ width: 150, height: 150, borderRadius: '50%', display: 'grid', placeItems: 'center', border: '3px dashed rgba(255,201,64,.6)', color: '#ffc940', fontSize: on ? 28 : 64, fontWeight: 800, lineHeight: 1 }}>{on ? 'PRESS' : p.paired ? '!' : '–'}</div>}
              <span style={{ fontSize: 19, fontWeight: 700, lineHeight: 1.1, color: passed || (on && !v.testActive) ? '#3ddc84' : '#ffc940' }}>{!on ? (p.paired ? 'Phone offline' : 'No phone yet') : v.testActive ? (passed ? 'Test passed' : 'Waiting for the press…') : 'Buzzer ready'}</span>
            </div>
          );
        })}
      </div>
    </Frame>
  );
}

export function TeamsIntro({ v }: { v: ScreenView }) {
  return (
    <Frame pad="48px" style={{ alignItems: 'center', justifyContent: 'center', gap: 44 }}>
      <div style={{ textAlign: 'center' }}>
        <div className="kicker" style={{ color: '#ff8fc4' }}>Tonight’s teams</div>
        <h1 style={{ fontWeight: 800, fontSize: 64, lineHeight: 1.05, marginTop: 12 }}>Meet the players</h1>
      </div>
      <div style={{ display: 'flex', gap: 48 }}>
        {v.teams.map((t, i) => (
          <div key={t.id} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 18, width: 250, animation: `rise .7s ${0.25 + i * 0.35}s both` }}>
            <img src={logo(t.id)} alt="" style={{ width: 210, height: 248, objectFit: 'contain', filter: `drop-shadow(0 0 30px ${t.color})` }} />
            <b style={{ fontSize: 27, fontWeight: 800, lineHeight: 1.1, whiteSpace: 'nowrap' }}>{t.name}</b>
            <span className="chip" style={{ borderColor: t.color }}>{t.online ? 'Buzzer ready' : 'No phone yet'}</span>
          </div>
        ))}
      </div>
    </Frame>
  );
}

/** What happens in a round, in one line. */
const HOW = {
  text: 'The question comes up. Press as soon as you know it, then say the answer out loud.',
  dialogue: 'A film dialogue plays. It stops the moment a team presses. Say the answer out loud.',
  song: 'A short clip plays. It stops the moment a team presses. Say the answer out loud.',
  video: 'A short video plays. It stops the moment a team presses. Say the answer out loud.',
  picture: 'A picture comes up, sometimes bit by bit. Press as soon as you know it, then say it.',
  mixed: 'Questions, dialogues, songs, videos and pictures. Press as soon as you know it, then say it.',
} as const;

export function RoundIntro({ v }: { v: ScreenView }) {
  const r = v.round;
  if (!r) return <Title v={v} />;
  if (r.no > v.rounds.length) return <Sudden v={v} />;
  const upcoming = v.roundRobin && v.game?.phase === 'ready' && v.game.roundNo === r.no ? v.game : null;
  const facts: [string, string, string][] = [
    [String(r.count), r.count === 1 ? 'question in this round' : 'questions in this round', '#fff'],
    [`${r.buzzSec} s`, 'to buzz on each question', '#fff'],
    [v.roundRobin ? '+10' : v.rounds.length === 8 ? (r.no === 4 ? '+30 / 20 / 10' : '+10') : `+${v.points.correct}`, v.roundRobin || v.rounds.length === 8 ? 'for a right answer within 10 seconds' : 'for a right answer', '#3ddc84'],
    [`−${v.points.wrong}`, v.roundRobin || v.rounds.length === 8 ? 'for a miss. Other teams can buzz again.' : v.points.rebound ? 'for a wrong one, then the next team answers' : 'for a wrong answer', '#ff8a96'],
  ];
  return (
    <Frame pad="40px 48px 32px">
      <div style={{ display: 'flex', gap: 48, alignItems: 'center', flex: 1 }}>
        <div style={{ width: 660, flex: 'none', display: 'flex', flexDirection: 'column', gap: 22 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 18 }}>
            <span style={{ animation: 'slam .5s both' }}><span className="buzzO" style={{ width: 62, height: 62, display: 'grid', placeItems: 'center', margin: 7 }}><Icon n={r.kind} s={32} c="#fff" w={2.2} /></span></span>
            <span className="kicker num" style={{ color: '#ff8fc4', fontSize: 22 }}>Round {r.no} of {v.rounds.length}{upcoming && ` · Question ${upcoming.no}`}</span>
          </div>
          <TileWords text={upcoming?.roundName ?? r.name} width={650} max={84} />
          <p style={{ fontSize: 27, fontWeight: 600, lineHeight: 1.35, marginTop: 10 }}>{upcoming?.instruction || r.hint || HOW[r.kind]}</p>
        </div>
        <div style={{ flex: 1, display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 16 }}>
          {facts.map(([b, s, c]) => (
            <div key={s} className="glass" style={{ padding: '22px 22px' }}>
              <b className="num" style={{ display: 'block', fontWeight: 800, fontSize: b.length > 8 ? 32 : 46, lineHeight: 1, color: c }}>{b}</b>
              <span style={{ display: 'block', marginTop: 10, fontSize: 19, fontWeight: 500, color: '#d9d0f5' }}>{s}</span>
            </div>
          ))}
        </div>
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div className="kicker">Tonight’s rounds</div>
        <div style={{ display: 'flex', gap: 12 }}>
          {v.rounds.map((x) => {
            const on = x.no === r.no;
            return (
              <div key={x.no} style={{ flex: 1, minWidth: 0, padding: v.rounds.length === 8 ? '10px' : '13px 16px', borderRadius: 12, border: `1px solid ${on ? '#ff3d9a' : 'rgba(255,255,255,.14)'}`, background: on ? '#c81a6c' : 'rgba(255,255,255,.04)', color: on ? '#fff' : '#bdb2e0', fontWeight: 700, fontSize: 18, lineHeight: 1.2 }}>
                <span className="mono" style={{ display: 'block', fontWeight: 500, fontSize: 14, marginBottom: 5 }}>R{x.no} · {x.count}</span>
                {x.name}
              </div>
            );
          })}
        </div>
      </div>
    </Frame>
  );
}

export function Scoreboard({ v }: { v: ScreenView }) {
  const rows = v.teams.slice().sort((a, b) => a.place - b.place || b.solved - a.solved);
  const top = Math.max(1, ...rows.map((r) => r.score));
  return (
    <Frame fx="calm" pad="32px 48px 30px" style={{ gap: 14 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end' }}>
        <div>
          <div className="kicker num" style={{ color: '#22e1ff' }}>{v.played} of {v.total} questions played</div>
          <h1 style={{ fontWeight: 800, fontSize: 54, lineHeight: 1.05, marginTop: 8 }}>{v.ended ? 'Final scores' : 'Scoreboard'}</h1>
        </div>
        {!v.ended && v.played < v.total && v.round && <span className="chip">{v.round.no > v.rounds.length ? 'Sudden death' : v.roundRobin ? v.round.name : `Round ${v.round.no} · ${v.round.name}`}</span>}
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        {rows.map((t, i) => (
          <div key={t.id} style={{ display: 'grid', gridTemplateColumns: '56px 70px 290px 1fr 110px', alignItems: 'center', gap: 16, height: 98, padding: '0 22px', borderRadius: 18, background: 'rgba(20,14,46,.84)', border: `1px solid ${t.place === 1 ? t.color : 'rgba(255,255,255,.14)'}`, boxShadow: t.place === 1 ? `0 0 34px ${t.color}66` : undefined, animation: `rise .5s ${i * 0.12}s both` }}>
            <span className="num" style={{ fontWeight: 800, fontSize: 44, lineHeight: 1, color: t.place === 1 ? '#ffc940' : '#bdb2e0' }}>{t.place}</span>
            <img src={logo(t.id)} alt="" style={{ width: 60, height: 72, objectFit: 'contain' }} />
            <div>
              <b style={{ fontSize: 27, fontWeight: 800, lineHeight: 1.1, display: 'block', whiteSpace: 'nowrap' }}>{t.name}</b>
              <span className="num" style={{ display: 'flex', gap: 14, fontSize: 17, fontWeight: 600, color: '#bdb2e0', marginTop: 4 }}><span>{t.solved} right</span><span>{t.wrong} wrong</span>{t.streak >= 2 && <span style={{ color: '#ffab5c' }}>🔥 {t.streak} in a row</span>}</span>
            </div>
            <div style={{ height: 26, borderRadius: 13, background: 'rgba(255,255,255,.07)', overflow: 'hidden' }}><div style={{ width: `${(Math.max(0, t.score) / top) * 100}%`, height: '100%', borderRadius: 13, background: `linear-gradient(90deg, ${t.color}66, ${t.color})`, transition: 'width 1s cubic-bezier(.2,.8,.2,1)' }} /></div>
            <span className="num" style={{ fontWeight: 800, fontSize: 52, lineHeight: 1, textAlign: 'right' }}>{pts(t.score)}</span>
          </div>
        ))}
      </div>
      <div className="num" style={{ display: 'flex', gap: 12, minHeight: 36 }}>
        {v.stats.fastest && <span className="chip">Fastest buzz · <span style={{ color: '#ffc940' }}>{(v.stats.fastest.ms / 1000).toFixed(2)} s</span> · {v.teams.find((t) => t.id === v.stats.fastest!.team)?.name}</span>}
        {v.played > 0 && <><span className="chip">Right · {v.stats.solved}</span><span className="chip">Nobody · {v.stats.unsolved}</span></>}
      </div>
    </Frame>
  );
}

export function Sudden({ v }: { v: ScreenView }) {
  const tied = v.teams.filter((t) => v.tie.includes(t.id));
  const show = tied.length ? tied : v.teams.filter((t) => t.place === 1);
  const rest = v.teams.filter((t) => !show.includes(t));
  return (
    <Frame style={{ alignItems: 'center', justifyContent: 'center', gap: 32 }}>
      <div style={{ textAlign: 'center' }}>
        <div className="kicker" style={{ color: '#ff8fc4' }}>{show.length > 1 ? 'It’s a tie' : 'One last question'}</div>
        <h1 style={{ fontWeight: 800, fontSize: 92, lineHeight: 1, marginTop: 14 }}>Sudden <span style={{ color: '#ffc940', textShadow: '0 0 30px rgba(255,201,64,.6)' }}>death!</span></h1>
      </div>
      <div style={{ display: 'flex', gap: 56 }}>
        {show.map((t) => (
          <div key={t.id} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 14, animation: 'rise .5s both' }}>
            <img src={logo(t.id)} alt="" style={{ width: 190, height: 224, objectFit: 'contain', filter: `drop-shadow(0 0 30px ${t.color})` }} />
            <b style={{ fontSize: 28, fontWeight: 800, lineHeight: 1.1, whiteSpace: 'nowrap' }}>{t.name}</b>
            <span className="num" style={{ fontWeight: 800, fontSize: 50, lineHeight: 1 }}>{pts(t.score)}</span>
          </div>
        ))}
      </div>
      <div style={{ textAlign: 'center' }}>
        <p style={{ fontSize: 28, fontWeight: 600 }}>One question decides it. The first right answer wins the show.</p>
        {rest.length > 0 && <p style={{ fontSize: 21, color: '#bdb2e0', marginTop: 6 }}>{rest.map((t) => t.name).join(', ').replace(/, ([^,]*)$/, ' and $1')}: buzzers off for this one</p>}
      </div>
    </Frame>
  );
}

export function Champions({ v }: { v: ScreenView }) {
  const win = v.teams.filter((t) => t.place === 1);
  const rest = v.teams.filter((t) => t.place !== 1).sort((a, b) => a.place - b.place);
  const w = win[0];
  if (!w) return <Title v={v} />;
  const one = win.length === 1;
  const size = one ? 250 : win.length === 2 ? 150 : 116;
  const long = Math.max(...win.map((t) => t.name.length));
  return (
    <Frame fx="gold" pad="30px 48px 28px" pre={<Confetti />} bg={`radial-gradient(800px 600px at 28% 50%, ${w.color}88 0%, #2a1530 50%, #0a0718 100%)`}>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr auto 1fr', alignItems: 'center' }}><span><span className="chip">Final result</span></span><Word size={26} /><span style={{ textAlign: 'right' }}><span className="chip num">{v.played} questions played</span></span></div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 44 }}>
        <div style={{ width: one ? 290 : 310, height: 400, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 14, flex: 'none' }}>
          <svg width="120" height="78" viewBox="0 0 120 78" style={{ flex: 'none', animation: 'bob 2.4s ease-in-out infinite', filter: 'drop-shadow(0 0 18px rgba(255,201,64,.8))' }} aria-hidden="true">
            <path d="M8 70 L4 18 L34 42 L60 6 L86 42 L116 18 L112 70 Z" fill="#FFC940" stroke="#A8701A" strokeWidth="3" strokeLinejoin="round" />
            <circle cx="4" cy="18" r="5" fill="#FFE7A3" /><circle cx="60" cy="6" r="5" fill="#FFE7A3" /><circle cx="116" cy="18" r="5" fill="#FFE7A3" />
          </svg>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'center', alignItems: 'center' }}>
            {win.map((t) => <img key={t.id} src={logo(t.id)} alt="" style={{ width: size, height: size * 1.16, objectFit: 'contain', filter: `drop-shadow(0 0 40px ${t.color})`, animation: 'slam .7s both' }} />)}
          </div>
        </div>
        <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div className="kicker" style={{ color: '#ffc940' }}>Buzzer Round champions</div>
          <h1 style={{ fontWeight: 800, fontSize: one ? (long > 12 ? 66 : 92) : 46, lineHeight: 0.98, color: '#ffc940', textShadow: '0 0 40px rgba(255,201,64,.55)', textTransform: 'uppercase' }}>{win.map((t) => t.name).join(' & ')}</h1>
          <div className="num" style={{ display: 'flex', alignItems: 'baseline', gap: 12 }}>
            <span style={{ fontWeight: 800, fontSize: 56, lineHeight: 1 }}>{pts(w.score)}</span>
            <span style={{ fontSize: 23, fontWeight: 600, color: '#d9d0f5' }}>{Math.abs(w.score) === 1 ? 'point' : 'points'}{!one ? ' each' : rest[0] ? ` · won by ${w.score - rest[0].score}` : ''}</span>
          </div>
        </div>
        {rest.length > 0 && (
          <div style={{ width: 340, display: 'flex', flexDirection: 'column', gap: 10, flex: 'none' }}>
            {rest.map((t) => (
              <div key={t.id} className="glass" style={{ display: 'grid', gridTemplateColumns: '28px 44px 1fr auto', gap: 12, alignItems: 'center', padding: '11px 16px', borderRadius: 14 }}>
                <b className="num" style={{ fontWeight: 800, fontSize: 25, color: '#bdb2e0' }}>{t.place}</b>
                <img src={logo(t.id)} alt="" style={{ width: 42, height: 50, objectFit: 'contain' }} />
                <span style={{ fontSize: 20, fontWeight: 700, lineHeight: 1.1 }}>{t.name}</span>
                <b className="num" style={{ fontWeight: 800, fontSize: 29 }}>{pts(t.score)}</b>
              </div>
            ))}
          </div>
        )}
      </div>
      <div className="num" style={{ display: 'flex', gap: 12, justifyContent: 'center', minHeight: 36 }}>
        {one && <span className="chip">Right answers · {w.solved}</span>}
        {v.stats.fastest && <span className="chip">Fastest buzz · <span style={{ color: '#ffc940' }}>{(v.stats.fastest.ms / 1000).toFixed(2)} s</span></span>}
        {v.stats.bestStreak && v.stats.bestStreak.n > 1 && <span className="chip">Longest streak · {v.stats.bestStreak.n}</span>}
      </div>
    </Frame>
  );
}

export function Break({ v, now }: { v: ScreenView; now: number }) {
  const left = Math.max(0, (v.breakEndsAt ?? now) - now);
  return (
    <Frame fx="calm" bg="radial-gradient(900px 520px at 50% 50%, #0E5A3A 0%, #0A0718 70%)" style={{ alignItems: 'center', justifyContent: 'center', gap: 28 }}>
      <div className="kicker" style={{ color: '#22e1ff' }}>Short break</div>
      <h1 style={{ fontWeight: 800, fontSize: 64, lineHeight: 1 }}>{left > 0 ? 'We’ll be right back' : 'Back in a moment'}</h1>
      {left > 0 && <div className="mono" style={{ fontWeight: 700, fontSize: 150, lineHeight: 1, color: '#ffc940', textShadow: '0 0 40px rgba(255,201,64,.5)' }}>{clock(left + 999)}</div>}
      <p style={{ fontSize: 24, fontWeight: 600, color: '#d9d0f5' }}>Keep your buzzer phone charged and the page open</p>
      <div className="num" style={{ display: 'flex', gap: 34, marginTop: 8 }}>
        {v.teams.slice().sort((a, b) => a.place - b.place).map((t) => (
          <div key={t.id} style={{ display: 'flex', alignItems: 'center', gap: 12, fontWeight: 800, fontSize: 28, lineHeight: 1 }}><img src={logo(t.id)} alt={t.name} style={{ width: 46, height: 54, objectFit: 'contain' }} />{pts(t.score)}</div>
        ))}
      </div>
    </Frame>
  );
}

export function Thanks({ v }: { v: ScreenView }) {
  return (
    <Frame style={{ alignItems: 'center', justifyContent: 'center', gap: 34 }}>
      <h1 aria-label="Thank you" className="word" style={{ gap: 11 }}>
        {[...'THANK YOU'].map((ch, i) => (ch === ' ' ? <span key={i} style={{ width: 30 }} /> : <span key={i} aria-hidden="true" className="tile" style={{ width: 92, height: 108, fontSize: 70, lineHeight: '108px', animation: `rise .5s ${i * 0.07}s both` }}>{ch}</span>))}
      </h1>
      <div style={{ fontWeight: 700, fontSize: 36, lineHeight: 1.2 }}>for playing <span style={{ color: '#ffc940' }}>Buzzer Round</span></div>
      <div style={{ display: 'flex', gap: 44, marginTop: 16 }}>
        {v.teams.map((t) => <img key={t.id} src={logo(t.id)} alt={t.name} style={{ width: 98, height: 116, objectFit: 'contain' }} />)}
      </div>
    </Frame>
  );
}

export function Pause() {
  return (
    <Frame fx="calm" style={{ alignItems: 'center', justifyContent: 'center', gap: 26 }}>
      <div style={{ width: 96, height: 96, borderRadius: '50%', border: '8px solid rgba(255,255,255,.12)', borderTopColor: '#22e1ff', animation: 'spin 1.2s linear infinite' }} />
      <h1 style={{ fontWeight: 800, fontSize: 64, lineHeight: 1 }}>One moment</h1>
      <p style={{ fontSize: 26, color: '#bdb2e0' }}>Back soon. Scores are safe.</p>
    </Frame>
  );
}
