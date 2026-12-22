import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clipPlaying, clipPos } from './game/engine';
import { makeRng, type Link } from './game/netsim';
import type { HostView, ScreenView } from './protocol';
import type { MediaOpts } from './questions';
import * as store from './store';
import { fillBank } from './testkit/bank';
import { Venue, type Device } from './testkit/venue';

/** Songs, videos and pictures through the REAL hub, over a simulated network. */

const steady = (ms: number): Link => ({ up: ms, down: ms, jitter: 2, spikeP: 0, spike: [0, 0], lossP: 0 });
const run = (ms: number) => vi.advanceTimersByTime(ms);
function until(cond: () => boolean, maxMs: number) {
  const end = Date.now() + maxMs;
  while (!cond() && Date.now() < end) run(10);
  return cond();
}
const TEXT = 0, SONG = 20, VIDEO = 30, PICTURE = 40;

describe('clips on the real hub', () => {
  let errors: ReturnType<typeof vi.spyOn>;
  let v: Venue;
  beforeEach(() => {
    vi.stubEnv('BUZZER_SESSION_SECRET', 'venue-test-secret-0123456789abcdefghijklmnop');
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
    errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => {
    v.stop();
    expect(errors).not.toHaveBeenCalled();
    vi.useRealTimers();
    vi.unstubAllEnvs();
    errors.mockRestore();
  });

  const open = (opts: Partial<MediaOpts> = {}) => {
    v = new Venue(makeRng(5), { phoneLinks: [0, 1, 2, 3].map(() => steady(60)), bank: (d) => fillBank(d, 10, opts) });
    run(16_000);
    v.cmd({ k: 'testStart' });
    run(1500);
    for (const p of v.phones) p.up({ t: 'test', at: p.est() });
    run(1500);
  };
  const say = (c: Parameters<Venue['cmd']>[0], wait = 300) => {
    const id = v.cmd(c);
    run(wait);
    return v.host.acks.get(id)!;
  };
  const load = (idx: number) => {
    expect(say({ k: 'load', idx })).toMatchObject({ ok: true });
    expect(until(() => v.hostView().ready.all, 8000)).toBe(true);
  };
  const go = (idx: number) => {
    load(idx);
    expect(say({ k: 'go' }).ok).toBe(true);
    expect(until(() => v.state.cur!.phase === 'live' && Date.now() >= v.state.cur!.armAt!, 8000)).toBe(true);
  };
  const phone = (t: string): Device => v.phones.find((p) => p.team === t)!;
  const screen = () => v.screen.view as ScreenView;
  const host = () => v.host.view as HostView;
  const cur = () => v.state.cur!;

  it('the clip starts with the lights, the first press stops it on the projector, and it stays stopped', () => {
    open();
    go(SONG);
    expect(screen().game!.media).toMatchObject({ at: cur().armAt, pos: 0, kind: 'audio' });
    run(4000);
    phone('TT').press();
    run(300);
    expect(clipPlaying(cur(), Date.now())).toBe(false);
    expect(Math.abs(screen().game!.media!.pos - 4060)).toBeLessThan(60);
    phone('SC').press();
    run(300);
    expect(say({ k: 'clip', do: 'replay' })).toMatchObject({ ok: false, message: expect.stringContaining('has pressed') });
    until(() => cur().phase === 'buzzed', 12_000);
    expect(screen().game!.media!.at).toBeNull();
    expect(say({ k: 'clip', do: 'play' })).toMatchObject({ ok: false, message: expect.stringContaining('answering') });
  });

  it('everyone who pressed was wrong: open again for the teams that are left, and the clip carries on', () => {
    open();
    go(SONG);
    run(4000);
    phone('TT').press();
    until(() => cur().phase === 'buzzed', 12_000);
    say({ k: 'wrong' });
    expect(cur().phase).toBe('closed');
    const pos = cur().clip!.pos;
    phone('GR').hide();
    run(300);
    expect(say({ k: 'again' }).ok).toBe(true); // a hidden phone does not hold it
    phone('GR').show();
    until(() => cur().phase === 'live' && Date.now() >= cur().armAt!, 6000);
    run(2000);
    expect(Math.abs(clipPos(cur(), Date.now()) - pos - 2000)).toBeLessThan(40);
    expect(cur().endsAt! - cur().armAt!).toBe(30_000);
    expect(phone('TT').press()).toBeNull();
    phone('DD').press();
    run(300);
    expect(cur().buzzes.map((b) => b.team)).toEqual(['DD']);
  });

  it('Go waits for the file: still loading, or a file the laptop cannot play, is named', () => {
    open();
    v.screen.media = 'loading';
    say({ k: 'load', idx: VIDEO }, 2500);
    expect(host().ready.screen).toEqual({ ok: false, why: 'media-loading' });
    expect(say({ k: 'go' }).message).toContain('still loading');
    v.screen.media = 'error';
    run(1200);
    expect(say({ k: 'go' }).message).toContain('cannot play this file');
    v.screen.media = 'ready';
    run(1200);
    expect(say({ k: 'go' }).ok).toBe(true);
  });

  it('mute: the question’s own setting first, then the host’s button, at any time; nothing to mute in a song', () => {
    open({ muted: true });
    go(VIDEO);
    expect(screen().game!.media!.muted).toBe(true);
    const at = cur().clip!.at;
    expect(say({ k: 'mute', on: false }).ok).toBe(true);
    expect(screen().game!.media).toMatchObject({ muted: false, at }); // the picture never jumps
    say({ k: 'undo' }, 600);
    expect(screen().game!.media!.muted).toBe(true);
    expect(clipPlaying(cur(), Date.now())).toBe(true); // undoing a mute does not stop the show
    say({ k: 'reveal' });
    load(SONG);
    expect(say({ k: 'mute', on: true }).ok).toBe(false);
  });

  it('replays are counted, and free once the answer is shown', () => {
    open();
    go(SONG);
    run(13_000);
    expect(screen().game!.media!.replaysLeft).toBe(1);
    expect(say({ k: 'clip', do: 'replay' }).ok).toBe(true);
    run(1000);
    expect(say({ k: 'clip', do: 'replay' })).toMatchObject({ ok: false, message: expect.stringContaining('No replays') });
    say({ k: 'reveal' });
    expect(say({ k: 'clip', do: 'replay' }).ok).toBe(true);
    run(1000);
    expect(clipPlaying(cur(), Date.now())).toBe(true);
  });

  it('buzzers after the clip: no press counts while it plays, and all four light up when it is over', () => {
    open({ buzzFrom: 'end' });
    load(SONG);
    expect(screen().game!.text).toBeNull();
    expect(say({ k: 'go' }).ok).toBe(true);
    run(3000);
    expect(cur().phase).toBe('ready');
    expect(screen().game).toMatchObject({ listening: true, text: cur().q.text });
    for (const p of v.phones) expect(p.press()).toBeNull();
    phone('TT').up({ t: 'buzz', at: phone('TT').est(), id: 'sneak' });
    run(300);
    expect(phone('TT').buzzAcks.get('sneak')!.ok).toBe(false);
    expect(until(() => cur().phase === 'live', 14_000)).toBe(true);
    expect(cur().needs).toHaveLength(4);
    run(1500);
    expect(clipPlaying(cur(), Date.now())).toBe(false);
    expect(phone('TT').press()).not.toBeNull();
  });

  it('buzzers after the clip: they open by themselves, also when a phone dropped meanwhile', () => {
    open({ buzzFrom: 'end' });
    load(SONG);
    say({ k: 'go' });
    run(5000);
    phone('GR').disconnect();
    expect(until(() => cur().phase === 'live', 16_000)).toBe(true);
    expect(host().ready.teams.find((t) => t.team === 'GR')!.ok).toBe(false);
    expect(cur()).toMatchObject({ paused: false, needs: ['SC', 'TT', 'DD'] });
    phone('GR').connect();
    run(2500);
    expect(phone('GR').press()).not.toBeNull(); // back in time: it buzzes like the others
    run(500);
    expect(cur().buzzes.map((b) => b.team)).toEqual(['GR']);
  });

  it('a phone drops during a song: the song plays on. The projector drops: song and clock stop, Resume carries both on', () => {
    open();
    go(SONG);
    run(1000);
    phone('SC').disconnect();
    run(3000);
    expect(cur().paused).toBe(false);
    expect(clipPlaying(cur(), Date.now())).toBe(true);
    v.screen.hide();
    until(() => cur().paused, 6000);
    run(300);
    const pos = cur().clip!.pos;
    expect(screen().game).toMatchObject({ paused: true, text: null, media: { at: null } });
    run(20_000);
    expect(say({ k: 'resume' })).toMatchObject({ ok: false, message: expect.stringContaining('projector') });
    v.screen.show();
    run(1000);
    expect(say({ k: 'resume' }).ok).toBe(true);
    until(() => !cur().paused && Date.now() >= cur().armAt!, 6000);
    run(1000);
    expect(Math.abs(clipPos(cur(), Date.now()) - pos - 1000)).toBeLessThan(40);
  });

  it('a picture stops opening at the first press', () => {
    open({ reveal: 'tiles', revealMs: 24_000 });
    go(PICTURE);
    run(6000);
    phone('DD').press();
    run(5000);
    expect(Math.abs(screen().game!.media!.pos - 6060)).toBeLessThan(60);
  });

  it('a restart in the middle of a song: held where it was, nothing lost', () => {
    open();
    go(SONG);
    run(5000);
    const again = new Venue(makeRng(9), { phoneLinks: [0, 1, 2, 3].map(() => steady(60)), db: v.d });
    expect(again.state.cur).toMatchObject({ phase: 'live', paused: true, clip: { at: null, resume: true } });
    expect(Math.abs(again.state.cur!.clip!.pos - 5000)).toBeLessThan(60);
    again.stop();
  });

  it('file names never reach the projector or the phones, and the projector needs the host’s sign-in', () => {
    open();
    const bad: string[] = [];
    v.onSend = (to, data) => {
      if (to.role !== 'host' && /secret|\.bin/.test(data)) bad.push(to.role);
      if (to.role === 'phone' && /api\/media|Sample question/.test(data)) bad.push('phone got the question or its file');
    };
    go(SONG);
    run(2000);
    expect(bad).toEqual([]);
    store.bumpSessionGen(v.d);
    v.hub.revalidateHosts();
    run(300);
    expect(v.screen.sock!.readyState).toBe(3);
  });

  it('the order so far: only the host sees it, and an earlier press that arrives late moves up', () => {
    open();
    go(TEXT);
    run(2000);
    phone('TT').press(60); // pressed first, held up on its way
    run(30);
    phone('SC').press();
    expect(until(() => host().cur!.buzzes.length === 1, 1000)).toBe(true);
    expect(host().cur!.buzzes[0].team).toBe('SC');
    expect(until(() => host().cur!.buzzes.length === 2, 1000)).toBe(true);
    expect(host().cur!.game.phase).toBe('live');
    expect(host().cur!.buzzes.map((b) => b.team)).toEqual(['TT', 'SC']);
    expect(Math.abs(host().cur!.buzzes[1].gapMs - 30)).toBeLessThan(12);
    run(300);
    expect(screen().game!.photo).toEqual([]);
    expect(screen().game!.pressed).toEqual(['SC', 'TT']); // team order, not press order
    for (const t of ['TT', 'SC', 'GR']) expect(phone(t).view).toMatchObject({ place: null });
  });

  it('text questions have no clip to stop or replay', () => {
    open();
    go(TEXT);
    expect(screen().game!.media).toBeNull();
    expect(say({ k: 'clip', do: 'replay' }).ok).toBe(false);
  });
});
