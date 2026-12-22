'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useShowFiles } from '@/lib/mediaCache';
import type { ScreenView, ServerMsg } from '@/lib/protocol';
import * as sfx from '@/lib/sound';
import { useLive, useTick } from '@/lib/useLive';
import { useReady } from '@/lib/useReady';
import { useWakeLock } from '@/lib/useWakeLock';
import { ClipPlayer, PictureLayer, type MediaState } from './ClipLayer';
import GameScene, { mediaBox, posOf } from './GameScene';
import { Frame, secs, Word } from './parts';
import { Break, Champions, Pairing, PairStep, Pause, RoundIntro, Scoreboard, Sudden, TeamsIntro, Thanks, Title } from './scenes';

/** The projector: a 1280×720 stage scaled to fit any screen. Every scene is drawn from the server's view. */

const soundOf = (v: ScreenView, id?: string) => v.teams.find((t) => t.id === id)?.sound ?? 1;

export default function Screen() {
  const preview = typeof window !== 'undefined' && new URLSearchParams(location.search).has('preview');
  const lastCue = useRef<number | null>(null);
  // After a reconnect (or a server restart) the sound counter may differ: take the next view as the new baseline.
  const onMessage = useCallback((m: ServerMsg) => {
    if (m.t === 'hello') lastCue.current = null;
  }, []);
  const { view, status, offset, send } = useLive<ScreenView>({ role: 'screen', preview, onMessage });
  const [started, setStarted] = useState(false);
  const [scale, setScale] = useState(1);
  const lastScene = useRef<string | null>(null);
  useWakeLock(!preview);

  const g = view?.game ?? null;
  const m = g?.media ?? null;
  // The file of the question on air: Go waits for it.
  const [loaded, setLoaded] = useState<{ id: string; s: MediaState } | null>(null);
  const onState = useCallback((id: string, s: MediaState) => setLoaded({ id, s }), []);
  const media: MediaState = !m ? 'none' : loaded?.id === m.id ? loaded.s : 'loading';
  const stored = useShowFiles(view?.files, !preview && status !== 'denied');
  useReady({ load: preview ? null : view?.load, open: status === 'open', clock: () => 0, started, media, stored, send });

  // Redraw exactly when the lights come on: every team sees the question at the same instant.
  const tick = useTick(g?.phase === 'live' || m?.at != null ? 80 : 200, [g?.armAt != null ? g.armAt - offset : null, g?.endsAt != null ? g.endsAt - offset : null]);
  const now = tick + offset;

  useEffect(() => {
    const resize = () => setScale(Math.min(window.innerWidth / 1280, window.innerHeight / 720));
    resize();
    window.addEventListener('resize', resize);
    return () => window.removeEventListener('resize', resize);
  }, []);

  useEffect(() => {
    if (view) sfx.setVolume(view.volume, view.muted || preview);
  }, [view, preview]);
  const soundKey = JSON.stringify(view?.sounds ?? {});
  useEffect(() => {
    if (started) sfx.setSounds(JSON.parse(soundKey));
  }, [soundKey, started]);

  // Sounds: play each new cue once (not the one already showing when the page opens).
  useEffect(() => {
    if (!view || preview) return;
    const c = view.cue;
    const before = lastCue.current;
    lastCue.current = c.n;
    if (before === null || c.n === before) return;
    const clip = !!view.game?.media && view.game.kind !== 'picture';
    switch (c.kind) {
      case 'buzz': return sfx.buzz(soundOf(view, c.team));
      case 'go': return clip ? undefined : sfx.moment('go');
      case 'take': return sfx.take();
      case 'test':
        sfx.moment('test');
        return sfx.buzz(soundOf(view, c.team));
      default: return sfx.moment(c.kind);
    }
  }, [view, preview]);
  useEffect(() => {
    if (!view || preview) return;
    const was = lastScene.current;
    lastScene.current = view.program;
    if (!was || was === view.program) return;
    if (view.program === 'champions') sfx.moment('champions');
    if (view.program === 'scoreboard') sfx.moment('scores');
  }, [view, preview]);

  const pos = m ? posOf(m, now) : 0;
  const clipSounds = !!m && m.kind !== 'image' && m.at !== null && pos < m.ms;
  const armed = !!g && g.phase === 'live' && !g.paused && g.armAt !== null && now >= g.armAt;
  const audible = started && !preview;
  const titleMusic = audible && view?.program === 'title';
  const clockMusic = audible && view?.program === 'game' && armed && !clipSounds;
  useEffect(() => (titleMusic ? sfx.loop('title') : undefined), [titleMusic]);
  useEffect(() => (clockMusic ? sfx.loop('clock') : undefined), [clockMusic]);
  const lastSec = armed && g.endsAt !== null ? secs(g.endsAt - now) : null;
  useEffect(() => {
    if (audible && !clipSounds && lastSec !== null && lastSec >= 1 && lastSec <= 5) sfx.moment('ticks');
    // Once for each second.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lastSec]);

  const start = async () => {
    sfx.unlockSound();
    setStarted(true);
    try {
      if (!document.fullscreenElement) await document.documentElement.requestFullscreen();
    } catch {
      /* full screen refused; the stage still fits the window */
    }
  };

  const scene = useMemo(() => {
    if (!view) return null;
    switch (view.program) {
      case 'title': return <Title v={view} />;
      case 'pairing': return view.pairTeam && !view.testActive ? <PairStep v={view} team={view.pairTeam} /> : <Pairing v={view} />;
      case 'teams': return <TeamsIntro v={view} />;
      case 'round': return <RoundIntro v={view} />;
      case 'game': return <GameScene v={view} now={now} />;
      case 'scoreboard': return <Scoreboard v={view} />;
      case 'sudden': return <Sudden v={view} />;
      case 'break': return <Break v={view} now={now} />;
      case 'champions': return <Champions v={view} />;
      case 'thanks': return <Thanks v={view} />;
      case 'pause': return <Pause />;
      case 'black': return <div style={{ position: 'absolute', inset: 0, background: '#000', zIndex: 9 }} />;
    }
  }, [view, now]);

  if (status === 'denied') {
    return (
      <main className="app" style={{ display: 'grid', placeItems: 'center', padding: 24, textAlign: 'center' }}>
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 18 }}>
          <h1><Word size={40} /></h1>
          <p style={{ fontSize: 20 }}>Open the projector from the control room on this laptop.</p>
          <a className="btn gold" href="/buzzer/host/">Go to the control room</a>
        </div>
      </main>
    );
  }
  const box = g && view?.program === 'game' ? mediaBox(g, armed) : null;
  return (
    <div className="stageWrap" onDoubleClick={() => !preview && void start()}>
      <div className={`stage${view?.calm ? ' calm' : ''}`} style={{ position: 'absolute', left: '50%', top: '50%', transform: `translate(-50%, -50%) scale(${scale})` }}>
        <div key={view?.program === 'game' ? `game-${g?.no}` : (view?.program ?? 'none')} style={{ position: 'absolute', inset: 0 }}>
          {scene ?? <Frame fx="calm" style={{ alignItems: 'center', justifyContent: 'center' }}><div className="kicker">Connecting to the show…</div></Frame>}
        </div>
        {m && view && g && (m.kind === 'image' ? (
          <PictureLayer key={`${view.load}-${m.id}`} m={m} p={g.phase === 'revealed' || m.ms === 0 ? 1 : pos / m.ms} box={box} onState={onState} />
        ) : (
          <ClipPlayer key={`${view.load}-${m.id}`} m={m} offset={offset} level={view.muted ? 0 : view.clipVolume} preview={preview || !started} box={box} onState={onState} />
        ))}
      </div>
      {!preview && status !== 'open' && view && <div className="netBadge" role="status">Reconnecting…</div>}
      {!preview && !started && (
        <div className="startOverlay">
          <button type="button" className="btn gold" style={{ minHeight: 72, padding: '0 38px', fontSize: 24, borderRadius: 14 }} onClick={() => void start()}>Start projector · sound and full screen</button>
        </div>
      )}
    </div>
  );
}
