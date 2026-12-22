import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clipPlaying, replay, SCENES, type GameState } from './game/engine';
import { makeRng, pick, uni, type Link, type Rng } from './game/netsim';
import type { Command } from './protocol';
import { fillBank } from './testkit/bank';
import { Venue } from './testkit/venue';
import * as store from './store';

/**
 * Flow fuzz: thousands of random actions against the REAL hub over a simulated network: every host command
 * (valid or not, at any moment), phones buzzing at random times, phones dropping and reconnecting, undo/redo
 * anywhere, time jumping forward. After every action the game's rules must still hold:
 *   - nothing crashes;  the projector and phones never get the name before it is revealed;
 *   - the live state always equals a fresh replay of the event log (undo/redo can never corrupt a show);
 *   - scores move only through a reveal, a wrong answer, a score fix, or undo/redo of those;
 *   - every phase is consistent (a buzz has a winner who isn't locked out, a live name has a clock, …);
 *   - a buzz is never being judged outside a running clock, and a running clock always has its deadline set.
 *   FUZZ_STEPS=20000 npx vitest run lib/hub.fuzz.test.ts
 */
const STEPS = Number(process.env.FUZZ_STEPS ?? 5000);
const TEAMS = ['SC', 'TT', 'GR', 'DD'];

const link = (r: Rng): Link => ({ up: uni(r, 20, 160), down: uni(r, 20, 160), jitter: 10, spikeP: 0.03, spike: [30, 250], lossP: 0.01 });

function randomCommand(r: Rng, v: Venue): Command {
  const team = pick(r, [...TEAMS, 'SC', 'TT']);
  const s = v.state;
  const k = pick(r, [
    'go', 'go', 'go', 'next', 'next', 'correct', 'correct', 'wrong', 'wrong', 'reveal', 'reveal', 'reveal', 'pause', 'resume', 'addTime', 'clue', 'clue', 'pairStep', 'closeBuzz', 'closeBuzz', 'swapName', 'resume', 'adjust',
    'manualBuzz', 'overrule', 'clip', 'clip', 'mute', 'again', 'again', 'cue', 'take', 'scene', 'autopilot', 'break', 'end', 'reopen', 'tiebreak', 'undo', 'undo',
    'redo', 'undoTo', 'testStart', 'testStop', 'volume', 'load', 'resetPhones',
  ] as const);
  switch (k) {
    case 'addTime': return { k, sec: Math.ceil(uni(r, 1, 30)) };
    case 'adjust': return { k, team, delta: Math.round(uni(r, -3, 3)) || 1 };
    case 'manualBuzz': case 'overrule': return { k, team };
    case 'go': case 'resume': case 'clue': return { k, force: r() < 0.6 };
    case 'pairStep': return { k, team: r() < 0.2 ? null : team };
    case 'clip': return { k, do: pick(r, ['stop', 'play', 'replay'] as const) };
    case 'mute': return { k, on: r() < 0.5 };
    case 'cue': return { k, scene: r() < 0.2 ? null : pick(r, SCENES) };
    case 'scene': return { k, scene: pick(r, SCENES) };
    case 'autopilot': return { k, on: r() < 0.7 };
    case 'break': return { k, minutes: Math.ceil(uni(r, 1, 10)) };
    case 'undoTo': return { k, seq: Math.max(1, Math.floor(uni(r, 1, (v.hub as unknown as { events: unknown[] }).events.length + 1))) };
    case 'volume': return { k, value: Math.round(uni(r, 0, 100)), clips: Math.round(uni(r, 0, 100)), muted: r() < 0.2 };
    case 'load': return { k, idx: Math.floor(uni(r, 0, Math.max(1, s.qs.length + 2))) };
    default: return { k } as Command;
  }
}

function checkPhases(s: GameState): string | null {
  const c = s.cur;
  if (!c) return null;
  if (c.phase === 'buzzed' && (!c.winner || c.locked.includes(c.winner.team))) return 'buzzed without a valid winner';
  if (c.phase === 'judged' && !c.solvedBy) return 'judged without a solver';
  if (c.phase === 'live' && !c.paused && (c.armAt === null || c.endsAt === null)) return 'live without a clock';
  if (c.phase === 'live' && c.paused && c.endsAt !== null) return 'paused but the clock still runs';
  if (c.phase === 'revealed' && !s.history[c.q.id]) return 'revealed without a result';
  if (c.phase === 'ready' && (c.winner || c.buzzes.length)) return 'ready but carrying a buzz';
  if (c.remaining < 0) return 'negative time';
  if (c.clip && clipPlaying(c, Date.now()) && (c.phase === 'buzzed' || c.phase === 'judged' || (c.phase === 'live' && (c.paused || c.buzzes.length > 0)))) return `the clip plays while ${c.phase}${c.paused ? ' (paused)' : ''}`;
  if (c.clip && c.clip.pos > (c.q.media?.ms ?? 0)) return 'the clip is past its end';
  return null;
}

describe('flow fuzz: random actions against the real hub', () => {
  let errors: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    vi.stubEnv('BUZZER_SESSION_SECRET', 'venue-test-secret-0123456789abcdefghijklmnop');
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
    errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    errors.mockRestore();
  });

  for (const seed of [11, 22, 33]) {
    it(`seed ${seed}: ${STEPS} random actions, every rule holds after each`, () => {
      const r = makeRng(seed);
      const v = new Venue(r, { bank: (d) => fillBank(d, 10, { buzzFrom: seed === 22 ? 'end' : 'start' }), phoneLinks: TEAMS.map(() => link(r)), clocks: TEAMS.map(() => ({ skew: uni(r, -9000, 9000), driftPpm: uni(r, -80, 80) })) });
      const problems: string[] = [];
      const note = (p: string) => problems.length < 8 && problems.push(p);
      v.onSend = (to, data) => {
        if (to.role === 'host') return;
        const cur = v.state.cur;
        if (!cur || cur.phase === 'revealed') return;
        const json = data.toLowerCase();
        if (json.includes(cur.q.answer.toLowerCase()) || json.includes(cur.q.fact.toLowerCase()) || json.includes(cur.q.sub.toLowerCase())) note(`secrecy: ${to.role} got "${cur.q.answer}" in ${cur.phase}`);
      };
      const send = v.onSend!;
      v.onSend = (to, data) => {
        send(to, data);
        const m = JSON.parse(data) as import('./protocol').ServerMsg;
        if (to.role !== 'screen' || m.t !== 'view' || m.v.kind !== 'screen' || !m.v.game) return;
        const g = m.v.game;
        const letters = g.text !== null;
        if (letters && ((g.phase === 'ready' && !g.media?.plays) || g.paused)) note(`letters on the projector while ${g.paused ? 'paused' : 'not started'}`);
        if (g.phase === 'live' && g.photo.length) note('the order was shown while teams can still press');
      };
      vi.advanceTimersByTime(15_000);
      const events = () => (v.hub as unknown as { events: { seq: number; ev: { type: string }; undone: boolean; at: number }[] }).events;
      const scoreOf = (s: GameState) => s.teams.map((x) => x.score).join(',');
      const counts: Record<string, number> = {};

      for (let i = 0; i < STEPS; i++) {
        const before = scoreOf(v.state);
        const nBefore = events().length;
        const roll = r();
        let what: string;
        if (roll < 0.5) {
          const cmd = randomCommand(r, v);
          what = `cmd ${cmd.k}`;
          v.cmd(cmd);
        } else if (roll < 0.8) {
          const p = pick(r, v.phones);
          what = `buzz ${p.team}`;
          if (r() < 0.6) p.press();
          else p.up({ t: 'buzz', at: r() < 0.9 ? p.est() : uni(r, 0, 2e12), id: `f${i}` });
        } else if (roll < 0.86) {
          const p = pick(r, v.phones);
          what = `reconnect ${p.team}`;
          p.disconnect();
          vi.advanceTimersByTime(uni(r, 0, 3000));
          store.pairDevice(v.d, p.team!, `dev-${p.team}-0001`, 'scans the code again'); // after Reset all phones
          p.connect();
        } else if (roll < 0.875) {
          const p = pick(r, [...v.phones, v.screen]);
          what = `page ${p.team ?? 'screen'}`;
          if (!p.visible) p.show();
          else if (r() < 0.5) p.hide();
          else p.frozen = !p.frozen;
        } else if (roll < 0.9) {
          const p = pick(r, v.phones);
          what = `test press ${p.team}`;
          p.up({ t: 'test', at: p.est() });
        } else {
          what = 'wait';
          vi.advanceTimersByTime(uni(r, 500, 25_000));
        }
        counts[what.split(' ')[0] + (what.startsWith('cmd') ? ` ${what.split(' ')[1]}` : '')] = 1 + (counts[what] ?? 0);
        vi.advanceTimersByTime(uni(r, 0, 1500));

        const s = v.state;
        const ph = checkPhases(s);
        if (ph) note(`step ${i} (${what}): ${ph}`);
        const hub = v.hub as unknown as { deadlineTimer: unknown; start_: unknown };
        if (hub.start_ && (!s.cur || (s.cur.phase !== 'ready' && s.cur.phase !== 'closed' && !(s.cur.phase === 'live' && s.cur.paused)))) note(`step ${i} (${what}): a start is being confirmed in ${s.cur?.phase}`);
        if (s.cur?.paused && s.cur.heldBy?.some((x) => x !== 'screen')) note(`step ${i} (${what}): a phone stopped the clock`);
        if (s.cur && s.cur.phase !== 'revealed' && new Set(s.cur.buzzes.map((b) => b.team)).size !== s.cur.buzzes.length) note(`step ${i} (${what}): a team is on the list twice`);
        if (s.cur?.phase === 'live' && !s.cur.paused && !hub.deadlineTimer) note(`step ${i} (${what}): running clock with no deadline timer`);
        if (scoreOf(s) !== before) {
          const changed = events().slice(nBefore).map((e) => e.ev.type);
          const ok = changed.some((t) => ['REVEAL', 'WRONG', 'ADJUST', 'START'].includes(t)) || what.includes('undo') || what.includes('redo') || what.includes('undoTo');
          if (!ok) note(`step ${i} (${what}): scores changed by ${changed.join(',') || 'nothing in the log'}`);
        }
        if (i % 50 === 0 || i === STEPS - 1) {
          const fresh = replay(events().filter((e) => !e.undone) as never);
          if (JSON.stringify(fresh) !== JSON.stringify(s)) note(`step ${i} (${what}): live state differs from a replay of the log`);
        }
        if (s.ended && r() < 0.05) {
          v.cmd({ k: 'reopen' });
          vi.advanceTimersByTime(500);
        }
        if (events().length > 4000) {
          v.hub.switchShow(store.createShow(v.d, `Fuzz ${i}`));
          vi.advanceTimersByTime(500);
        }
      }

      // The show can always be finished from wherever the fuzz left it.
      for (const k of ['resume', 'go', 'closeBuzz', 'correct', 'reveal'] as const) {
        v.cmd(k === 'resume' || k === 'go' ? { k, force: true } : { k });
        vi.advanceTimersByTime(30_000);
      }
      const c = v.state.cur;
      expect(!c || c.phase === 'revealed' || c.phase === 'ready' || v.state.ended, `stuck in ${c?.phase}`).toBe(true);
      v.stop();
      const kinds: Record<string, number> = {};
      for (const e of (v.hub as unknown as { events: { ev: { type: string } }[] }).events) kinds[e.ev.type] = (kinds[e.ev.type] ?? 0) + 1;
      console.info(`[fuzz ${seed}] last show's log: ${JSON.stringify(kinds)}`);
      expect(problems, problems.join('\n')).toEqual([]);
      expect(errors).not.toHaveBeenCalled();
    }, 600_000);
  }
});
