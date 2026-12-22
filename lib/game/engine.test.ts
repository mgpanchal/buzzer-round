import { describe, expect, it } from 'vitest';
import { DEFAULT_RULES, type Rules } from '../rules';
import { clipPlaying, clipPos, leaders, nextIndex, pressingEndsAt, reduce, replay, standings, type BuzzRec, type GameEvent, type GameMedia, type GameQuestion, type GameState, type Stamped } from './engine';

const media = (over: Partial<GameMedia> = {}): GameMedia => ({ id: 'm1', kind: 'audio', mime: 'audio/mpeg', ms: 12_000, startMs: 0, gainDb: 0, fade: true, muted: false, hideBottom: false, reveal: 'all', focusX: 0.5, focusY: 0.5, ...over });
const q = (id: number, round: number, over: Partial<GameQuestion> = {}): GameQuestion => ({ id, round, kind: 'text', text: `Q${id}?`, answer: `A${id}`, sub: '', also: [], clue: 'hint', fact: '', buzzSec: null, buzzFrom: 'start', replays: null, playRest: true, media: null, ...over });
const QS = [
  q(1, 1), q(2, 1),
  q(3, 3, { kind: 'song', media: media() }),
  q(4, 4, { kind: 'video', media: media({ kind: 'video', muted: true }) }),
  q(5, 5, { kind: 'picture', media: media({ kind: 'image', ms: 24_000, reveal: 'tiles' }) }),
  q(6, 2, { kind: 'dialogue', buzzFrom: 'end', media: media({ ms: 5000 }) }),
];
const TEAMS = ['SC', 'TT', 'GR', 'DD'];
const RULES: Rules = { ...DEFAULT_RULES, rounds: DEFAULT_RULES.rounds.map((r) => ({ ...r, buzzSec: 20 })) };
const rec = (team: string, pressAt: number): BuzzRec => ({ team, pressAt, recvAt: pressAt + 40, rtt: 80 });

class Game {
  log: Stamped[] = [];
  s: GameState;
  constructor(rules: Rules = RULES) {
    this.log.push({ seq: 1, at: 0, ev: { type: 'START', qs: QS, teams: TEAMS, rules } });
    this.s = replay(this.log);
  }
  at(at: number, ev: GameEvent) {
    const e = { seq: this.log.length + 1, at, ev };
    this.log.push(e);
    this.s = reduce(this.s, e);
    return this;
  }
  go(idx: number, at = 1000) {
    return this.at(at - 500, { type: 'LOAD', idx }).at(at - 100, { type: 'GO', armAt: at });
  }
  press(team: string, pressAt: number) {
    return this.at(pressAt + 40, { type: 'PRESS', rec: rec(team, pressAt) });
  }
  list(at: number) {
    const b = this.s.cur!.buzzes;
    return this.at(at, { type: 'BUZZ', team: b[0].team, pressAt: b[0].pressAt, buzzes: b, closed: true });
  }
  wrong(at: number) {
    return this.at(at, { type: 'WRONG', queue: this.s.cur!.buzzes });
  }
  get c() {
    return this.s.cur!;
  }
  score(id: string) {
    return this.s.teams.find((t) => t.id === id)!.score;
  }
}

describe('pressing, the list and points', () => {
  it('everyone may press; the first press leaves the others 10 s; the list is in press order', () => {
    const g = new Game().go(0).press('TT', 3000);
    expect(pressingEndsAt(g.s)).toBe(13_000);
    g.press('SC', 2900); // really earlier, arrived later
    expect(g.c.buzzes.map((b) => b.team)).toEqual(['SC', 'TT']);
    expect(pressingEndsAt(g.s)).toBe(12_900);
    g.list(12_950);
    expect(g.c).toMatchObject({ phase: 'buzzed', winner: { team: 'SC', pressMs: 1900 } });
  });

  it('wrong costs 1 at once and the next on the list answers; right scores only when the answer is shown', () => {
    const g = new Game().go(0).press('TT', 3000).press('GR', 3500).list(13_050).wrong(15_000);
    expect(g.score('TT')).toBe(-1);
    expect(g.c).toMatchObject({ phase: 'buzzed', winner: { team: 'GR', queued: true }, locked: ['TT'] });
    g.at(17_000, { type: 'CORRECT' });
    expect(g.c.phase).toBe('judged');
    expect(g.score('GR')).toBe(0);
    g.at(18_000, { type: 'REVEAL' });
    expect(g.score('GR')).toBe(1);
    expect(g.s.history[1]).toEqual({ outcome: 'correct', team: 'GR', wrongBy: ['TT'] });
  });

  it('everyone on the list wrong: closed, hidden; opening again is only for the teams that are left', () => {
    const g = new Game().go(0).press('TT', 3000).list(13_050).wrong(14_000);
    expect(g.c.phase).toBe('closed');
    g.at(15_000, { type: 'AGAIN', armAt: 15_600, ms: 30_000 });
    expect(g.c).toMatchObject({ phase: 'live', locked: ['TT'], endsAt: 45_600, buzzes: [] });
    g.press('TT', 16_000);
    expect(g.c.buzzes).toEqual([]);
    g.press('DD', 17_000).list(27_050);
    expect(g.c.winner).toMatchObject({ team: 'DD', pressMs: 1400 });
    for (const t of ['DD']) void t;
    g.wrong(28_000).at(29_000, { type: 'AGAIN', armAt: 30_000, ms: 5000 });
    expect(g.c.locked).toEqual(['TT', 'DD']);
  });

  it('cannot open again when all four were wrong', () => {
    const g = new Game().go(0);
    TEAMS.forEach((t, i) => g.press(t, 2000 + i * 100));
    g.list(2500);
    for (let i = 0; i < 4; i++) g.wrong(3000 + i * 1000);
    expect(g.s.teams.every((t) => t.score === -1)).toBe(true);
    g.at(9000, { type: 'AGAIN', armAt: 9500, ms: 5000 });
    expect(g.c.phase).toBe('closed');
  });

  it('no rebound, no negative scores, when the rules say so', () => {
    const g = new Game({ ...RULES, rebound: false, allowNegative: false }).go(0).press('TT', 3000).press('SC', 3100).list(13_050).wrong(14_000);
    expect(g.score('TT')).toBe(0);
    expect(g.c.phase).toBe('closed');
  });

  it('time up never shows the answer; nobody scores', () => {
    const g = new Game().go(0).at(21_000, { type: 'TIME_UP' });
    expect(g.c.phase).toBe('closed');
    g.at(22_000, { type: 'REVEAL' });
    expect(g.c.outcome).toBe('nobody');
  });

  it('the next question is the first one not played; a tie is for the leaders only', () => {
    const g = new Game().go(0).press('TT', 3000).list(13_050).at(14_000, { type: 'CORRECT' }).at(15_000, { type: 'REVEAL' });
    expect(nextIndex(g.s)).toBe(1);
    g.at(16_000, { type: 'ADJUST', team: 'SC', delta: 1 });
    expect(leaders(g.s)).toEqual(['SC', 'TT']);
    expect(standings(g.s).filter((t) => t.place === 1)).toHaveLength(2);
    g.at(17_000, { type: 'TIEBREAK', q: q(90, 6) }).at(17_100, { type: 'LOAD', idx: g.s.qs.length - 1 });
    expect(g.c.locked.sort()).toEqual(['DD', 'GR']);
    expect(g.s.program).toBe('sudden');
  });
});

describe('clips', () => {
  it('starts the moment the buttons light, and the first press stops it where it is', () => {
    const g = new Game().go(2);
    expect(clipPos(g.c, 900)).toBe(0);
    expect(clipPos(g.c, 4000)).toBe(3000);
    g.press('TT', 4000);
    expect(g.c.clip).toMatchObject({ at: null, pos: 3040, plays: 1 });
    g.press('SC', 6000); // a later press does not move it
    expect(clipPos(g.c, 99_000)).toBe(3040);
  });

  it('a pause holds the clip and it carries on with the clock; a clip stopped by the host stays stopped', () => {
    const g = new Game().go(2).at(5000, { type: 'PAUSE' });
    expect(g.c.clip).toMatchObject({ at: null, pos: 4000, resume: true });
    g.at(60_000, { type: 'RESUME', armAt: 60_600 });
    expect(clipPos(g.c, 61_600)).toBe(5000);
    g.at(62_000, { type: 'CLIP', do: 'stop', startAt: 0 }).at(63_000, { type: 'PAUSE' }).at(70_000, { type: 'RESUME', armAt: 70_600 });
    expect(clipPlaying(g.c, 71_000)).toBe(false);
  });

  it('replay starts at the beginning and counts; nothing plays over a team that pressed or answers', () => {
    const g = new Game().go(2).at(9000, { type: 'CLIP', do: 'replay', startAt: 9300 });
    expect(g.c.clip).toMatchObject({ at: 9300, pos: 0, plays: 2 });
    g.press('GR', 10_000).at(10_500, { type: 'CLIP', do: 'play', startAt: 10_800 });
    expect(clipPlaying(g.c, 11_000)).toBe(false);
    g.list(20_100).at(20_200, { type: 'CLIP', do: 'replay', startAt: 20_500 });
    expect(clipPlaying(g.c, 21_000)).toBe(false);
  });

  it('opening again carries the clip on from where it stopped', () => {
    const g = new Game().go(2).press('TT', 4000).list(14_100).wrong(15_000).at(16_000, { type: 'AGAIN', armAt: 16_600, ms: 30_000 });
    expect(clipPos(g.c, 17_600)).toBe(4040);
  });

  it('with the answer the rest of the clip plays; a picture just shows whole', () => {
    const g = new Game().go(2).press('TT', 4000).list(14_100).at(15_000, { type: 'CORRECT' }).at(16_000, { type: 'REVEAL' });
    expect(clipPlaying(g.c, 17_000)).toBe(true);
    expect(clipPos(g.c, 17_400)).toBe(4040);
    const p = new Game().go(4).press('TT', 4000).list(14_100).at(15_000, { type: 'CORRECT' }).at(16_000, { type: 'REVEAL' });
    expect(clipPlaying(p.c, 17_000)).toBe(false);
  });

  it('mute follows the question’s setting and the host can change it at any time', () => {
    const g = new Game().go(3);
    expect(g.c.clip!.muted).toBe(true);
    g.at(3000, { type: 'MUTE', muted: false });
    expect(g.c.clip).toMatchObject({ muted: false, at: 1000 });
    expect(new Game().go(0).at(2000, { type: 'MUTE', muted: true }).c.clip).toBeNull();
  });

  it('buzzers after the clip: it plays first, and Go does not start it again', () => {
    const g = new Game().at(500, { type: 'LOAD', idx: 5 }).at(1000, { type: 'PLAY', startAt: 1700 });
    expect(g.c.phase).toBe('ready');
    expect(clipPos(g.c, 4700)).toBe(3000);
    g.press('TT', 3000);
    expect(g.c.buzzes).toEqual([]); // not open yet
    g.at(6800, { type: 'GO', armAt: 7400 });
    expect(g.c.phase).toBe('live');
    expect(clipPlaying(g.c, 7500)).toBe(false);
    expect(g.c.clip!.plays).toBe(1);
  });

  it('after an undo the clip is held where it was at that moment', () => {
    const g = new Game().go(2).at(50_000, { type: 'HOLD', remaining: 15_000 }); // 5 s of 20 used
    expect(g.c).toMatchObject({ paused: true, remaining: 15_000 });
    expect(g.c.clip).toMatchObject({ pos: 5000, resume: true });
  });
});

describe('changes while the show runs', () => {
  it('before Go a corrected question is loaded again; later only its words change', () => {
    const g = new Game().at(500, { type: 'LOAD', idx: 2 });
    const longer = QS.map((x) => (x.id === 3 ? { ...x, answer: 'New', media: media({ id: 'm2', ms: 8000 }) } : x));
    g.at(600, { type: 'QUESTIONS', qs: longer });
    expect(g.c.q).toMatchObject({ answer: 'New', media: { id: 'm2' } });
    g.at(700, { type: 'GO', armAt: 1200 });
    g.at(2000, { type: 'QUESTIONS', qs: QS });
    expect(g.c.q).toMatchObject({ answer: 'A3', media: { id: 'm2' } });
    g.at(2500, { type: 'QUESTIONS', qs: QS.filter((x) => x.id !== 3) });
    expect(g.c.q.id).toBe(3);
  });

  it('a spare takes the place and the round of the question on air', () => {
    const g = new Game().go(2).at(3000, { type: 'PAUSE' }).at(4000, { type: 'SWAP', idx: 2, q: q(80, 6) });
    expect(g.c).toMatchObject({ phase: 'ready', q: { id: 80, round: 3 }, clip: null });
    expect(g.s.qs).toHaveLength(QS.length);
  });
});

/** Same tests as in Name Scramble: both games share the pressing rules. */
function run(evs: [number, GameEvent][], rules: Rules = RULES) {
  const g = new Game(rules);
  for (const [at, ev] of evs) g.at(at, ev);
  return g.s;
}
describe('free pressing: the first press locks nobody', () => {
  const TE = TEAMS;
  const press = (team: string, pressAt: number): [number, GameEvent] => [pressAt + 50, { type: 'PRESS', rec: rec(team, pressAt) }];
  const live: [number, GameEvent][] = [[0, { type: 'LOAD', idx: 0 }], [500, { type: 'GO', armAt: 1000, needs: TE, screen: true }]];

  it('the others get 10 s from the first press, or the end of the clock if that comes sooner', () => {
    expect(pressingEndsAt(run(live))).toBe(21_000);
    expect(pressingEndsAt(run([...live, press('TT', 5000)]))).toBe(15_000);
    expect(pressingEndsAt(run([...live, press('TT', 5000), press('SC', 9000)]))).toBe(15_000);
    expect(pressingEndsAt(run([...live, press('TT', 18_000)]))).toBe(21_000);
    expect(pressingEndsAt(run([...live, press('TT', 5000)], { ...RULES, othersSec: 3 }))).toBe(8000);
  });
  it('a slower phone’s earlier press takes its true place; one press per team', () => {
    const s = run([...live, press('TT', 5000), [5200, { type: 'PRESS', rec: rec('SC', 4900) }], press('TT', 6000)]);
    expect(s.cur!.buzzes.map((b) => [b.team, b.ms])).toEqual([['SC', 3900], ['TT', 4000]]);
    expect(s.cur!.phase).toBe('live');
  });
  it('a pause stops the buzz clock and the others’ seconds; +5 s adds to both', () => {
    const held = run([...live, press('TT', 5000), [8000, { type: 'PAUSE', by: ['GR'] }]]);
    expect(held.cur).toMatchObject({ paused: true, heldBy: ['GR'], base: 7000, remaining: 13_000 });
    expect(pressingEndsAt(held)).toBeNull();
    const on = run([...live, press('TT', 5000), [8000, { type: 'PAUSE' }], [60_000, { type: 'RESUME', armAt: 61_000 }], press('GR', 63_000)]);
    expect(pressingEndsAt(on)).toBe(61_000 + 7000); // 10 s after TT, 3 of them before the pause
    expect(on.cur!.buzzes.map((b) => b.ms)).toEqual([4000, 9000]);
    expect(pressingEndsAt(run([...live, press('TT', 5000), [6000, { type: 'ADD_TIME', ms: 5000 }]]))).toBe(20_000);
  });
  it('a press made just before the clock stopped, but arriving after, counts; a later one does not', () => {
    const s = run([...live, [8000, { type: 'PAUSE' }], [8100, { type: 'PRESS', rec: rec('SC', 7950) }], [8200, { type: 'PRESS', rec: rec('TT', 8050) }]]);
    expect(s.cur!.buzzes.map((b) => [b.team, b.ms])).toEqual([['SC', 6950]]);
  });
});
