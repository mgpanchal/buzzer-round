'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ClientMsg, PhoneView, ServerMsg } from '@/lib/protocol';
import { eventTime, localNow, useLive, useTick } from '@/lib/useLive';
import { useReady } from '@/lib/useReady';
import { useWakeLock } from '@/lib/useWakeLock';

/**
 * The team buzzer. Pairs once with the team's code (QR on the projector), then keeps a signed token on the
 * phone so it reconnects by itself. The button fires the moment a finger touches it (pointerdown), with the
 * press time taken from the synced clock.
 */

const logo = (id: string) => `/buzzer/logos/${id}.webp`;
const TOKEN = 'bzr_token';
const DEVICE = 'bzr_device';

function deviceId(): string {
  let d = localStorage.getItem(DEVICE);
  if (!d || !/^[\w-]{8,64}$/.test(d)) {
    d = Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('');
    localStorage.setItem(DEVICE, d);
  }
  return d;
}

let audio: AudioContext | null = null;
function beep(freq = 880) {
  try {
    if (!audio) audio = new AudioContext();
    if (audio.state === 'suspended') void audio.resume();
    const o = audio.createOscillator();
    const g = audio.createGain();
    o.frequency.value = freq;
    g.gain.setValueAtTime(0.0001, audio.currentTime);
    g.gain.exponentialRampToValueAtTime(0.25, audio.currentTime + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, audio.currentTime + 0.18);
    o.connect(g).connect(audio.destination);
    o.start();
    o.stop(audio.currentTime + 0.2);
  } catch {
    /* no sound on this phone */
  }
}
const vibrate = (p: number | number[]) => {
  try {
    navigator.vibrate?.(p);
  } catch {
    /* iPhone has no vibration API */
  }
};

function pair(code: string): Promise<{ team: string; token: string }> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/buzzer/ws?role=join`);
    const t = setTimeout(() => {
      ws.close();
      reject(new Error('No answer from the game. Check your internet and try again.'));
    }, 10_000);
    ws.onopen = () => ws.send(JSON.stringify({ t: 'pair', code, device: deviceId(), info: navigator.userAgent.slice(0, 180) } satisfies ClientMsg));
    ws.onmessage = (e) => {
      const m = JSON.parse(e.data as string) as ServerMsg;
      if (m.t === 'paired') {
        clearTimeout(t);
        ws.close();
        resolve({ team: m.team, token: m.token });
      } else if (m.t === 'pairError') {
        clearTimeout(t);
        ws.close();
        reject(new Error(m.message));
      }
    };
    ws.onerror = () => {
      clearTimeout(t);
      reject(new Error('Could not reach the game. Check your internet and try again.'));
    };
  });
}

function CodeForm({ initial, error, busy, onSubmit }: { initial: string; error: string; busy: boolean; onSubmit: (c: string) => void }) {
  const [code, setCode] = useState(initial);
  const [local, setLocal] = useState('');
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const c = code.trim().toUpperCase().replace(/\s+/g, '');
        if (!/^[A-Z]{2,3}-?\d{4}$/.test(c)) {
          setLocal('Type the code under your team’s QR code, for example GR-4821.');
          return;
        }
        setLocal('');
        onSubmit(c.includes('-') ? c : `${c.slice(0, -4)}-${c.slice(-4)}`);
      }}
      style={{ display: 'flex', flexDirection: 'column', gap: 16, width: '100%' }}
      noValidate
    >
      <label className="field" style={{ fontSize: 15 }}>
        Team code
        <input className="inp" value={code} onChange={(e) => setCode(e.target.value)} placeholder="GR-4821" autoCapitalize="characters" autoComplete="off" inputMode="text" aria-invalid={!!(local || error)} aria-describedby="code-err" style={{ height: 56, fontSize: 22, textAlign: 'center', letterSpacing: '.1em' }} />
      </label>
      {(local || error) && <div id="code-err" className="err" role="alert" style={{ fontSize: 15 }}>{local || error}</div>}
      <button type="submit" className="btn gold" disabled={busy} style={{ minHeight: 56, fontSize: 18 }}>{busy ? 'Connecting…' : 'Make this our buzzer'}</button>
      <div className="note" style={{ fontSize: 14, textAlign: 'center' }}>The code is under your team&apos;s QR code on the projector.</div>
    </form>
  );
}

export default function Buzzer({ code }: { code?: string }) {
  const [token, setToken] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [lostTeam, setLostTeam] = useState<string | null>(null);
  // This phone is already one team's buzzer and scanned another team's code: ask before moving it.
  const [switchFrom, setSwitchFrom] = useState<string | null>(null);

  const doPair = useCallback(async (c: string, fallback?: string | null) => {
    setBusy(true);
    setError('');
    try {
      const r = await pair(c);
      localStorage.setItem(TOKEN, r.token);
      setLostTeam(null);
      setToken(r.token);
      history.replaceState(null, '', '/buzzer/join/');
    } catch (e) {
      // The same team's phone scanned an old code: its saved pairing may still be good.
      if (fallback) setToken(fallback);
      else setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }, []);

  // Reads the saved token after mount (localStorage only exists in the browser).
  useEffect(() => {
    const saved = localStorage.getItem(TOKEN);
    const savedTeam = saved?.split('.')[0] ?? null;
    if (!code) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- one-time read of browser storage on mount
      if (saved) setToken(saved);
    } else if (savedTeam && savedTeam !== code.split('-')[0].toUpperCase()) {
      setSwitchFrom(savedTeam);
    } else {
      // A scan always pairs afresh, so one scan is enough even if the host reset this team's slot meanwhile.
      void doPair(code.toUpperCase(), saved);
    }
    setReady(true);
  }, [code, doPair]);

  const onLost = useCallback(() => {
    // Another tab of this phone may have paired again since: only forget the pairing this tab was using.
    if (localStorage.getItem(TOKEN) === token) localStorage.removeItem(TOKEN);
    setLostTeam(token?.split('.')[0] ?? null);
    setToken(null);
  }, [token]);

  if (!ready) return <main className="app" style={{ background: 'radial-gradient(700px 520px at 50% 0%, #2a1660 0%, #0e0a22 70%)', minHeight: '100dvh' }} />;
  if (switchFrom && code && !token) {
    const to = code.split('-')[0].toUpperCase();
    return (
      <main className="app" style={{ background: 'radial-gradient(700px 520px at 50% 0%, #2a1660 0%, #0e0a22 70%)', minHeight: '100dvh', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 24, padding: '28px 22px', textAlign: 'center' }}>
        <h1 style={{ fontWeight: 800, fontSize: 28, lineHeight: 1.2, margin: 0 }}>Wrong team’s code?</h1>
        <div style={{ display: 'flex', alignItems: 'center', gap: 20 }}>
          <img src={logo(switchFrom)} alt={`Team ${switchFrom}`} style={{ width: 110, height: 130, objectFit: 'contain' }} />
          <svg width="34" height="22" viewBox="0 0 34 22" fill="none" stroke="#bdb2e0" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M2 11h28M21 2l9 9-9 9" /></svg>
          <img src={logo(to)} alt={`Team ${to}`} style={{ width: 110, height: 130, objectFit: 'contain' }} />
        </div>
        <p style={{ fontWeight: 500, fontSize: 17, lineHeight: 1.5, color: 'var(--mute)', margin: 0, maxWidth: 330 }}>This phone is already the first team’s buzzer. The code you scanned is for the second team.</p>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12, width: 'min(340px, 100%)' }}>
          <button
            type="button"
            className="btn gold"
            style={{ minHeight: 60, fontSize: 18, fontWeight: 800 }}
            onClick={() => {
              setSwitchFrom(null);
              setToken(localStorage.getItem(TOKEN));
              history.replaceState(null, '', '/buzzer/join/');
            }}
          >
            Stay with my team
          </button>
          <button type="button" className="btn" disabled={busy} style={{ minHeight: 56, fontSize: 17 }} onClick={() => { setSwitchFrom(null); void doPair(code.toUpperCase()); }}>Move this phone to the other team</button>
        </div>
      </main>
    );
  }
  if (!token) {
    return (
      <main className="app" style={{ background: 'radial-gradient(700px 520px at 50% 0%, #2a1660 0%, #0e0a22 70%)', minHeight: '100dvh', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 22, padding: '28px 22px' }}>
        <div style={{ fontWeight: 800, fontSize: 30, lineHeight: 1, letterSpacing: '.04em' }}>BUZZER <span style={{ color: 'var(--gold)' }}>ROUND</span></div>
        <h1 style={{ fontWeight: 800, fontSize: 30, lineHeight: 1.15, margin: 0, textAlign: 'center' }}>{lostTeam ? 'This phone is no longer the buzzer' : 'Join your team’s buzzer'}</h1>
        <p style={{ fontWeight: 500, fontSize: 16, lineHeight: 1.5, color: 'var(--mute)', margin: 0, textAlign: 'center', maxWidth: 340 }}>
          {lostTeam ? 'Another phone took over, or the host freed the slot. Scan your team’s QR code again, or type the code.' : 'One phone per team. Scan your team’s QR code on the projector, or type the code.'}
        </p>
        <div style={{ width: 'min(360px, 100%)' }}>
          <CodeForm initial={code ?? ''} error={error} busy={busy} onSubmit={(c) => void doPair(c)} />
        </div>
      </main>
    );
  }
  return <Live token={token} onLost={onLost} />;
}

function Live({ token, onLost }: { token: string; onLost: () => void }) {
  const [pressedKey, setPressedKey] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ text: string; at: number } | null>(null);
  const pendingBuzz = useRef<{ id: string; key: string; timer: ReturnType<typeof setTimeout> } | null>(null);
  // The server's "the buttons light at this time". It comes before the letters go out, and the letters wait for
  // our answer; from then on this phone lights by itself at that instant, whatever the network does.
  const [offer, setOffer] = useState<{ armAt: number; ms: number } | null>(null);
  const offerTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const answer = useRef<(m: ClientMsg) => boolean>(() => false);
  // The server answers every buzz.
  const onMessage = useCallback((m: ServerMsg) => {
    if (m.t === 'arm') {
      // Confirm from a drawn frame: a hidden or frozen page must not say it is ready.
      requestAnimationFrame(() => {
        if (document.visibilityState !== 'visible') return;
        setOffer({ armAt: m.armAt, ms: m.ms });
        answer.current({ t: 'armed', id: m.id });
        // The start itself follows within a moment; without it this offer means nothing any more.
        if (offerTimer.current) clearTimeout(offerTimer.current);
        offerTimer.current = setTimeout(() => setOffer(null), 8000);
      });
      return;
    }
    if (m.t === 'disarm' || (m.t === 'view' && m.v.kind === 'phone' && m.v.mode !== 'waiting' && m.v.mode !== 'paused' && m.v.mode !== 'closed')) setOffer(null);
    if (m.t !== 'buzzAck' || pendingBuzz.current?.id !== m.id) return;
    clearTimeout(pendingBuzz.current.timer);
    const key = pendingBuzz.current.key;
    pendingBuzz.current = null;
    if (!m.ok) {
      setPressedKey((k) => (k === key ? null : k));
      setNotice({ text: m.reason ? `Not counted: ${m.reason}.` : 'Not counted.', at: localNow() });
    }
  }, []);
  const { view: told, status, rtt, send, toServer, clockError, offset } = useLive<PhoneView>({ role: 'phone', token, onMessage });
  useEffect(() => {
    answer.current = send;
  }, [send]);
  const view = useMemo<PhoneView | null>(
    () => (told && offer && (told.mode === 'waiting' || told.mode === 'paused' || told.mode === 'closed') ? { ...told, mode: 'live', armAt: offer.armAt, endsAt: offer.armAt + offer.ms, closing: false } : told),
    [told, offer],
  );
  useReady({ load: told?.load, open: status === 'open', clock: clockError, send });
  const [early, setEarly] = useState(0);
  const [testSentFor, setTestSentFor] = useState<number | null>(null);
  const [cooldownUntil, setCooldownUntil] = useState(0);
  // Keeping the phone on is the player's job, so the page does all it can, and says so when it cannot.
  const awake = useWakeLock(true);
  const [touched, setTouched] = useState(false);
  // Re-render exactly when the lights come on and when the clock runs out (local times), not at the next tick.
  const tick = useTick(50, [view?.armAt != null ? view.armAt - offset : null, view?.endsAt != null ? view.endsAt - offset : null, view?.testAt != null ? view.testAt - offset : null]);

  useEffect(() => {
    if (status === 'replaced') onLost();
  }, [status, onLost]);

  const now = tick + offset;
  const v = view;
  const testSent = v?.testAt != null && testSentFor === v.testAt;
  const key = v ? `${v.no}:${v.armAt}` : '';
  const lit = !!v && v.mode === 'live' && v.armAt !== null && now >= v.armAt && (v.endsAt === null || now < v.endsAt) && pressedKey !== key && tick >= cooldownUntil;
  const testLit = !!v && v.mode === 'test' && v.testAt !== null && now >= v.testAt && v.testMs === null && !testSent;

  const press = (e: React.PointerEvent) => {
    e.preventDefault();
    if (!v) return;
    // The touch's own timestamp, on the synced clock: a busy phone is not penalised for handling it late.
    const local = localNow();
    const t = toServer(eventTime(e));
    if (v.mode === 'test') {
      if (v.testAt !== null && t >= v.testAt && v.testMs === null && !testSent) {
        send({ t: 'test', at: t });
        setTestSentFor(v.testAt);
        vibrate(60);
        beep(1046);
      }
      return;
    }
    if (v.mode !== 'live' && v.mode !== 'waiting') return;
    if (v.mode === 'waiting' || v.armAt === null || t < v.armAt) {
      // Pressed before the light: short cool-down, so tapping early and often never pays.
      setCooldownUntil(local + v.cooldownMs);
      setEarly(local);
      vibrate([30, 40, 30]);
      return;
    }
    // Checked against this moment, not the last render (which can be a frame old).
    // A press just past our own idea of the deadline still goes: the server's clock is the official one.
    if ((v.endsAt !== null && t >= v.endsAt + 250) || pressedKey === key || local < cooldownUntil) return;
    const id = `${key}:${Math.random().toString(36).slice(2, 7)}`;
    if (!send({ t: 'buzz', at: t, id, arm: v.armAt })) {
      setNotice({ text: 'No connection right now. Tap again.', at: local });
      vibrate([40, 60, 40]);
      return;
    }
    if (pendingBuzz.current) clearTimeout(pendingBuzz.current.timer);
    pendingBuzz.current = {
      id,
      key,
      // No answer from the server within 2 s: the buzz probably never arrived, so let the team press again.
      timer: setTimeout(() => {
        pendingBuzz.current = null;
        setPressedKey((k) => (k === key ? null : k));
        setNotice({ text: 'That buzz did not arrive. Tap again!', at: localNow() });
      }, 2000),
    };
    setPressedKey(key);
    vibrate(80);
    beep();
  };

  if (!v) {
    return (
      <main className="app" style={{ background: 'radial-gradient(700px 520px at 50% 0%, #2a1660 0%, #0e0a22 70%)', minHeight: '100dvh', display: 'grid', placeItems: 'center' }}>
        <div className="lbl">{status === 'denied' ? 'This buzzer was opened in another tab.' : 'Connecting to the game…'}</div>
      </main>
    );
  }

  const t = v.team;
  const first = v.mode === 'first';
  const fg = first ? '#1c0f3a' : '#f6f1ff';
  const bg = first
    ? 'radial-gradient(500px 500px at 50% 40%, #ffe7a3 0%, #ffc940 60%, #f0a800 100%)'
    : `radial-gradient(520px 420px at 50% 42%, ${t.color}55 0%, #140e2e 55%, #0a0718 100%)`;
  const showEarly = tick - early < 900;
  const answerLeft = v.answerEndsAt ? Math.max(0, Math.ceil((v.answerEndsAt - now) / 1000)) : 0;
  const ready = v.team.ready;
  const buzzLeft = v.endsAt ? Math.max(0, Math.ceil((v.endsAt - now) / 1000)) : null;

  // The same button as in Name Scramble: the team's own colour, so a glance says whose buzzer it is.
  const bigButton = (label: string, on: boolean) => (
    <div style={{ position: 'relative', width: 'min(300px, 80vw)', aspectRatio: '1', display: 'grid', placeItems: 'center' }}>
      {on && [0, 0.55].map((d) => <div key={d} aria-hidden="true" style={{ position: 'absolute', inset: 0, borderRadius: '50%', border: `5px solid ${t.color}`, animation: `ring 1.1s ease-out ${d}s infinite`, pointerEvents: 'none' }} />)}
      <button
        type="button"
        onPointerDown={press}
        onContextMenu={(e) => e.preventDefault()}
        aria-label={on ? 'Buzz' : label}
        style={{
          position: 'relative', zIndex: 1, width: '93%', aspectRatio: '1', borderRadius: '50%', border: 0, touchAction: 'manipulation', userSelect: 'none', WebkitUserSelect: 'none', WebkitTapHighlightColor: 'transparent', cursor: 'pointer',
          background: on ? `radial-gradient(circle at 50% 35%, rgba(255,255,255,.55), ${t.color} 55%)` : '#1b1440',
          boxShadow: on ? `0 12px 0 rgba(0,0,0,.35), 0 0 60px ${t.color}` : '0 0 0 8px rgba(255,255,255,.06), inset 0 -10px 0 rgba(0,0,0,.35)',
          color: on ? t.ink : '#a79ccb', fontWeight: 800, fontSize: on ? 62 : 25, lineHeight: 1.1, letterSpacing: on ? '.04em' : '.14em', textTransform: 'uppercase',
          animation: showEarly ? 'shake .4s' : undefined,
        }}
      >
        {label}
      </button>
    </div>
  );

  let body: React.ReactNode;
  switch (v.mode) {
    case 'test':
      body = (
        <>
          <div style={{ fontWeight: 800, fontSize: 22, lineHeight: 1.3 }}>Buzzer test</div>
          {bigButton(testLit ? 'TEST' : v.testMs !== null || testSent ? 'Done' : 'Wait', testLit)}
          <div style={{ fontWeight: 500, fontSize: 16, lineHeight: 1.45, color: '#bdb2e0' }}>{v.testMs !== null ? `Your button works (${(v.testMs / 1000).toFixed(2)} s)` : testLit ? 'Press TEST now.' : testSent ? 'Sent…' : 'Get ready…'}</div>
        </>
      );
      break;
    case 'live':
      body = (
        <>
          <div style={{ fontWeight: 800, fontSize: 22, lineHeight: 1.3, letterSpacing: '.1em', textTransform: 'uppercase', color: lit ? `color-mix(in srgb, ${t.color} 70%, #fff)` : '#bdb2e0' }}>
            {showEarly ? 'Too early! Wait for the light' : notice && tick - notice.at < 2500 ? notice.text : pressedKey === key ? 'Buzz sent…' : lit ? (v.closing ? `Last chance, ${buzzLeft} s` : 'Press now!') : 'Get ready…'}
          </div>
          {bigButton(pressedKey === key ? 'Sent' : lit ? 'BUZZ!' : 'Wait', lit)}
          <div style={{ fontWeight: 500, fontSize: 16, lineHeight: 1.45, color: '#bdb2e0' }}>{v.closing ? 'Another team has pressed. You can still press.' : `Press as soon as you know it${buzzLeft !== null ? ` (${buzzLeft} s left)` : ''}.`}<br />Your press time is measured on this phone.</div>
        </>
      );
      break;
    case 'pressed':
      body = (
        <>
          <div style={{ fontWeight: 800, fontSize: 30, lineHeight: 1.15, color: '#3ddc84' }}>Buzz locked in</div>
          <div style={{ width: 270, height: 270, borderRadius: '50%', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 8, background: 'rgba(61,220,132,.14)', border: '6px solid #3ddc84', boxSizing: 'border-box' }}>
            <svg width="84" height="84" viewBox="0 0 24 24" fill="none" stroke="#3ddc84" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
            {v.myPressMs !== null && <div className="mono" style={{ fontWeight: 800, fontSize: 34, lineHeight: 1 }}>{(v.myPressMs / 1000).toFixed(2)} s</div>}
          </div>
          <div style={{ fontWeight: 500, fontSize: 16, lineHeight: 1.45, color: '#bdb2e0', maxWidth: 300 }}>The other teams can still press. Then the list comes up on the big screen.</div>
        </>
      );
      break;
    case 'first':
      body = (
        <>
          <div style={{ fontWeight: 800, fontSize: 50, lineHeight: 1 }}>{v.queued ? <>YOUR<br />TURN!</> : <>YOU’RE<br />FIRST!</>}</div>
          <div style={{ width: 200, height: 200, borderRadius: '50%', display: 'grid', placeItems: 'center', background: `conic-gradient(#1c0f3a ${v.answerEndsAt ? Math.max(0, ((v.answerEndsAt - now) / v.answerMs) * 100) : 0}%, rgba(28,15,58,.18) 0)`, position: 'relative' }}>
            <div style={{ position: 'absolute', inset: 14, borderRadius: '50%', background: '#ffc940' }} />
            <div style={{ position: 'relative', fontWeight: 800, fontSize: 92, lineHeight: 1 }}>{answerLeft}</div>
          </div>
          <div style={{ fontWeight: 800, fontSize: 26, lineHeight: 1.2 }}>Say the answer<br />out loud</div>
          {v.myPressMs !== null && <div className="mono" style={{ fontWeight: 700, fontSize: 16, lineHeight: 1 }}>your press {(v.myPressMs / 1000).toFixed(2)} s</div>}
        </>
      );
      break;
    case 'late':
      body = (
        <>
          <div style={{ fontWeight: 800, fontSize: 30, lineHeight: 1.2 }}>{v.queuePos === 1 ? 'You’re next' : v.queuePos !== null ? 'Wait for your turn' : 'You didn’t buzz'}</div>
          {v.place !== null ? (
            <div style={{ width: 250, height: 250, borderRadius: '50%', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 6, background: `${t.color}33`, border: `5px solid ${t.color}`, boxSizing: 'border-box' }}>
              <div style={{ fontWeight: 800, fontSize: 110, lineHeight: 1 }}>{v.place}</div>
              {v.myPressMs !== null && <div className="mono" style={{ fontWeight: 800, fontSize: 22, lineHeight: 1 }}>{(v.myPressMs / 1000).toFixed(2)} s</div>}
            </div>
          ) : (
            bigButton('Closed', false)
          )}
          <div style={{ fontWeight: 600, fontSize: 17, lineHeight: 1.4, color: '#d9d0f5' }}>{v.winner?.name} {v.winner ? 'is answering now' : ''}</div>
          <div style={{ fontWeight: 500, fontSize: 15, lineHeight: 1.45, color: '#bdb2e0', maxWidth: 300 }}>{v.queuePos !== null ? 'If the teams before you are wrong, you answer. No need to buzz again.' : 'No points lost. You’re back on the next question.'}</div>
        </>
      );
      break;
    case 'locked':
      body = (
        <>
          <div style={{ fontWeight: 800, fontSize: 28, lineHeight: 1.2 }}>Not this time</div>
          <div style={{ width: 250, height: 250, borderRadius: '50%', display: 'grid', placeItems: 'center', background: '#1b1440', boxShadow: '0 0 0 8px rgba(255,77,94,.25), inset 0 -10px 0 rgba(0,0,0,.35)' }}>
            <svg width="90" height="90" viewBox="0 0 24 24" fill="none" stroke="#ff4d5e" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2" /><path d="M8 11V7a4 4 0 0 1 8 0v4" /></svg>
          </div>
          <div style={{ fontWeight: 500, fontSize: 16, lineHeight: 1.45, color: '#bdb2e0', maxWidth: 290 }}>Your team answered and it wasn&apos;t right (−{v.wrongPoints}). Your buzzer opens again on the next question.</div>
        </>
      );
      break;
    case 'paused':
      body = (
        <>
          <div style={{ fontWeight: 800, fontSize: 28, lineHeight: 1.2 }}>Clock paused</div>
          {bigButton('Paused', false)}
          <div style={{ fontWeight: 500, fontSize: 16, lineHeight: 1.45, color: '#bdb2e0' }}>The question is covered for everyone. Your button lights again when it carries on.</div>
        </>
      );
      break;
    case 'judged': {
      const mine = v.winner?.id === t.id;
      body = (
        <>
          <div style={{ fontWeight: 800, fontSize: 30, lineHeight: 1.2 }}>{mine ? 'Answer locked in!' : `${v.winner?.name ?? 'A team'} answered`}</div>
          {v.winner && <img src={logo(v.winner.id)} alt="" style={{ width: 120, height: 140, objectFit: 'contain' }} />}
          <div style={{ fontWeight: 500, fontSize: 16, lineHeight: 1.45, color: '#bdb2e0', maxWidth: 300 }}>Watch the big screen. The host shows the answer now.</div>
        </>
      );
      break;
    }
    case 'closed':
      body = (
        <>
          <div style={{ fontWeight: 800, fontSize: 30, lineHeight: 1.2 }}>Buzzers closed</div>
          {bigButton('Closed', false)}
          <div style={{ fontWeight: 500, fontSize: 16, lineHeight: 1.45, color: '#bdb2e0' }}>Watch the big screen.</div>
        </>
      );
      break;
    case 'revealed': {
      const mine = v.winner?.id === t.id;
      body = (
        <>
          <div style={{ fontWeight: 800, fontSize: 30, lineHeight: 1.2, color: mine ? '#3ddc84' : '#f6f1ff' }}>{v.outcome === 'correct' ? (mine ? `+${v.correctPoints} for ${t.name}!` : `${v.winner?.name} got it`) : 'No one got it'}</div>
          {v.answer && (
            <div style={{ width: '100%', padding: '18px 18px 14px', borderRadius: 18, background: 'rgba(20,14,46,.72)' }}>
              <p style={{ fontSize: 17, color: '#d9d0f5' }}>The answer was</p>
              <p style={{ fontSize: v.answer.length > 24 ? 22 : 28, fontWeight: 700, lineHeight: 1.2, marginTop: 2, overflowWrap: 'anywhere' }}>{v.answer}</p>
            </div>
          )}
          <div style={{ fontWeight: 500, fontSize: 16, lineHeight: 1.45, color: '#bdb2e0' }}>Keep this page open. The next question comes soon.</div>
        </>
      );
      break;
    }
    case 'result':
      body = (
        <>
          <div className="lbl">{v.ended ? 'Show over' : 'Results'}</div>
          <img src={logo(t.id)} alt="" style={{ width: 130, height: 152, objectFit: 'contain', filter: `drop-shadow(0 0 26px ${t.color})` }} />
          <div style={{ fontWeight: 800, fontSize: 46, lineHeight: 1 }}>{['', '1st', '2nd', '3rd', '4th', '5th', '6th'][t.place] ?? `${t.place}th`} place</div>
          <div style={{ fontWeight: 800, fontSize: 26, lineHeight: 1, color: t.color }}>{t.score} {Math.abs(t.score) === 1 ? 'point' : 'points'}</div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 10, width: '100%' }}>
            {[[String(t.solved), 'right', '#3ddc84'], [String(t.wrong), 'wrong', '#ff4d5e'], [t.best !== null ? (t.best / 1000).toFixed(2) : '—', 'best buzz (s)', '#ffc940']].map(([n, l, c]) => (
              <div key={l} style={{ padding: '14px 6px', borderRadius: 14, background: 'rgba(255,255,255,.06)', border: '1px solid rgba(255,255,255,.12)' }}>
                <div style={{ fontWeight: 800, fontSize: 26, lineHeight: 1, color: c }}>{n}</div>
                <div style={{ fontWeight: 500, fontSize: 15, lineHeight: 1.2, color: '#bdb2e0', marginTop: 6 }}>{l}</div>
              </div>
            ))}
          </div>
          <div style={{ fontWeight: 500, fontSize: 15, lineHeight: 1.4, color: '#bdb2e0' }}>Thanks for playing.</div>
        </>
      );
      break;
    default:
      body = (
        <>
          <div style={{ fontWeight: 800, fontSize: 22, lineHeight: 1.3, color: ready && v.no ? '#3ddc84' : undefined }}>{!v.no ? 'Waiting for the show to start…' : ready ? 'Buzzer loaded' : 'Loading your buzzer…'}</div>
          {bigButton('Wait', false)}
          <div style={{ fontWeight: 500, fontSize: 16, lineHeight: 1.45, color: awake ? '#bdb2e0' : '#ffc940' }}>{awake ? 'Your buzzer lights up at the same moment as everyone else’s.' : touched ? 'Keep this screen on. If it locks, your team cannot buzz.' : 'Tap anywhere once, so this screen stays on.'}</div>
        </>
      );
  }

  return (
    <main onPointerUp={() => setTouched(true)} style={{ minHeight: '100dvh', display: 'flex', flexDirection: 'column', padding: '14px 20px 22px', color: fg, background: bg, fontFamily: 'var(--d)', userSelect: 'none', WebkitUserSelect: 'none', overflow: 'hidden' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, height: 48 }}>
        <img src={logo(t.id)} alt="" style={{ width: 34, height: 40, objectFit: 'contain' }} />
        <div style={{ fontWeight: 800, fontSize: 17, lineHeight: 1.1, letterSpacing: '.04em', textTransform: 'uppercase' }}>{t.name}</div>
        <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 6, padding: '6px 10px', borderRadius: 999, fontFamily: 'var(--m)', fontWeight: 700, fontSize: 14, lineHeight: 1, background: first ? 'rgba(28,15,58,.14)' : 'rgba(255,255,255,.08)' }}>
          <span style={{ width: 8, height: 8, borderRadius: '50%', background: status === 'open' ? '#3ddc84' : '#ff4d5e' }} />
          {status === 'open' ? (rtt !== null ? `${rtt} ms` : 'online') : 'offline'}
        </div>
      </div>
      {v.myRtt !== null && v.myRtt > 1000 && (v.mode === 'waiting' || v.mode === 'live' || v.mode === 'test') && (
        <div role="alert" style={{ marginTop: 6, padding: '10px 14px', borderRadius: 12, background: 'rgba(255,178,36,.16)', border: '1px solid rgba(255,178,36,.6)', fontWeight: 600, fontSize: 15, lineHeight: 1.4, color: '#FFD27A', textAlign: 'center' }}>
          Slow connection ({(v.myRtt / 1000).toFixed(1)} s). Your button lights late. Keep this screen on and stay close to the Wi-Fi.
        </div>
      )}
      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 26, textAlign: 'center' }}>{body}</div>
      <div style={{ textAlign: 'center', fontWeight: 600, fontSize: 15, lineHeight: 1.35, color: first ? '#1c0f3a' : '#bdb2e0' }}>
        {v.roundName ? `${v.roundName} · question ${v.no} of ${v.total}` : 'Buzzer Round'} · {t.score} {Math.abs(t.score) === 1 ? 'point' : 'points'}
      </div>
      {status !== 'open' && (
        <div role="status" style={{ position: 'fixed', inset: 0, background: 'rgba(20,14,46,.88)', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 22, color: '#f6f1ff', padding: 24, textAlign: 'center' }}>
          <div style={{ width: 90, height: 90, borderRadius: '50%', border: '8px solid rgba(255,255,255,.12)', borderTopColor: t.color, animation: 'spin 1s linear infinite' }} />
          <div style={{ fontWeight: 800, fontSize: 26, lineHeight: 1.2 }}>Reconnecting…</div>
          <div style={{ fontWeight: 500, fontSize: 16, lineHeight: 1.45, color: '#bdb2e0', maxWidth: 300 }}>Stay on this page. Your team is still joined, and the host can buzz for you until you’re back.</div>
        </div>
      )}
    </main>
  );
}
