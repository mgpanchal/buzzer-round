import type { Kind, MediaKind, Reveal } from '../questions';
import type { RoundCfg, Rules } from '../rules';

/**
 * The game as a pure state machine. Every host action (and every judged buzz) is an event with a server
 * timestamp; the state is the fold of all events that are not undone. The reducer never reads the clock,
 * so replaying the saved log after a restart, an undo or a correction always gives exactly the same show.
 */

export type Scene =
  | 'title' | 'pairing' | 'teams' | 'round' | 'game' | 'scoreboard'
  | 'sudden' | 'break' | 'champions' | 'thanks' | 'pause' | 'black';

export const SCENES: readonly Scene[] = ['title', 'pairing', 'teams', 'round', 'game', 'scoreboard', 'sudden', 'break', 'champions', 'thanks', 'pause', 'black'];

/** The clip or picture of a question, as the projector plays it. */
export interface GameMedia {
  id: string;
  kind: MediaKind;
  mime: string;
  /** How long the chosen part plays (for a picture: how long it takes to appear; 0 = at once). */
  ms: number;
  startMs: number;
  gainDb: number;
  fade: boolean;
  muted: boolean;
  hideBottom: boolean;
  reveal: Reveal;
  focusX: number;
  focusY: number;
}

export interface GameQuestion {
  id: number;
  round: number; // Sudden death follows the configured rounds.
  format?: string;
  topic?: string;
  instruction?: string;
  category?: string;
  lastClue?: string;
  kind: Kind;
  text: string;
  answer: string;
  sub: string;
  also: string[];
  clue: string;
  fact: string;
  buzzSec: number | null;
  /** 'end': the clip plays first, and the buzzers open when it is over. */
  buzzFrom: 'start' | 'end';
  replays: number | null;
  playRest: boolean;
  media: GameMedia | null;
}

/**
 * Where the clip is. It is a function of the server's clock, so the projector, the host and a page opened in
 * the middle all agree: `pos` ms had played when it last (re)started at server time `at` (null = stopped).
 */
export interface ClipState {
  at: number | null;
  pos: number;
  plays: number;
  muted: boolean;
  /** Stopped by a pause (not by a press): it carries on when the clock does. */
  resume?: boolean;
}

export interface BuzzRec {
  team: string;
  /** Server-time estimate of the moment the button was pressed. */
  pressAt: number;
  recvAt: number;
  rtt: number | null;
  /** Press time on the buzz clock, in ms since the question appeared (pauses not counted). */
  ms?: number;
  manual?: boolean;
  /** The phone's own press time, kept when it claimed an earlier press than its network allows. */
  claimedAt?: number;
  /** Arrived late or held up by the network, and its phone says it pressed first: the host may review it. */
  review?: boolean;
  /** The host gave this team the buzz after a photo-finish review. */
  reviewed?: boolean;
}

export interface TeamScore {
  id: string;
  score: number;
  solved: number;
  wrong: number;
  best: number | null; // fastest winning press, ms after the buttons lit
  streak: number;
  bestStreak: number;
}

/**
 * ready → live (every team may press; the first press gives the others `othersSec` more)
 *   → buzzed (pressing is over: the 1-4 list is up and one team answers at a time, in press order)
 *   → judged (host said correct; answer still hidden) or closed (time up / every team on the list was wrong)
 *   → revealed (only when the host presses Reveal; the +1 is recorded then).
 */
export type Phase = 'ready' | 'live' | 'buzzed' | 'judged' | 'closed' | 'revealed';

export interface Current {
  idx: number;
  q: GameQuestion;
  phase: Phase;
  /** When the buttons (last) lit up. */
  armAt: number | null;
  /** Buzz clock: running while endsAt is set; otherwise `remaining` ms are left. */
  endsAt: number | null;
  remaining: number;
  paused: boolean;
  answerEndsAt: number | null;
  clip: ClipState | null;
  locked: string[];
  winner: { team: string; pressMs: number; manual: boolean; queued?: boolean } | null;
  /** Every press so far, in press order (collected while live, then the list the host asks in order). */
  buzzes: BuzzRec[];
  /** Buzz-clock time already used before the current lights-on (a pause splits a question into several). */
  base?: number;
  /** Time the host added (+5 s) while the other teams were still pressing. */
  extra?: number;
  /** When the clock was stopped, so a press made just before it still counts. */
  pausedAt?: number | null;
  /** Teams whose phone confirmed the start: if one of them drops, the question is paused. */
  needs?: string[];
  /** The projector confirmed the start too. */
  needsScreen?: boolean;
  /** Why the question is paused by itself: these teams' phones (or 'screen') dropped. */
  heldBy?: string[];
  outcome: 'correct' | 'nobody' | null;
  solvedBy: string | null;
  wrongBy: string[];
  /** The host put the clue on the projector for this question (nobody knew it). */
  clueShown?: boolean;
  secondShown?: boolean;
}

export interface Outcome {
  outcome: 'correct' | 'nobody';
  team: string | null;
  wrongBy: string[];
}

export interface GameState {
  started: boolean;
  ended: boolean;
  rules: Rules | null;
  qs: GameQuestion[];
  teams: TeamScore[];
  cur: Current | null;
  history: Record<number, Outcome>;
  program: Scene;
  preview: Scene | null;
  autopilot: boolean;
  breakEndsAt: number | null;
  /** Times each scene went on air, for "on air 3:42". */
  programSince: number;
}

export type GameEvent =
  | { type: 'START'; qs: GameQuestion[]; teams: string[]; rules: Rules }
  | { type: 'QUESTIONS'; qs: GameQuestion[] }
  | { type: 'RULES'; rules: Rules }
  | { type: 'CUE'; scene: Scene | null }
  | { type: 'TAKE' }
  | { type: 'SCENE'; scene: Scene }
  | { type: 'AUTOPILOT'; on: boolean }
  | { type: 'LOAD'; idx: number }
  /** A question whose buzzers open after its clip: the clip plays first. */
  | { type: 'PLAY'; startAt: number }
  /** The host stops the clip, lets it carry on, or plays it again from the beginning. */
  | { type: 'CLIP'; do: 'stop' | 'play' | 'replay'; startAt: number }
  | { type: 'MUTE'; muted: boolean }
  /** needs/screen: the phones (and projector) that confirmed they are loaded and know this start time. */
  | { type: 'GO'; armAt: number; needs?: string[]; screen?: boolean }
  /** One team pressed; the others can still press. */
  | { type: 'PRESS'; rec: BuzzRec }
  /** Pressing is over: the list is up and `team` (the earliest press) answers. closed: nobody can press any more. */
  | { type: 'BUZZ'; team: string; pressAt: number; buzzes: BuzzRec[]; manual?: boolean; closed?: boolean }
  | { type: 'OVERRULE'; team: string; buzzes: BuzzRec[] }
  | { type: 'CORRECT' }
  /** queue: every press of this lights-on in press order; the next team in it answers without a new buzz. */
  | { type: 'WRONG'; queue: BuzzRec[]; team?: string }
  | { type: 'TIME_UP' }
  /** Nobody knows it: the clue goes on the projector. After the buzzers closed, they also reopen for `ms`. */
  | { type: 'CLUE'; armAt: number; ms: number; needs?: string[]; screen?: boolean }
  /** Everyone on the list was wrong: the buzzers open again for the teams that are left, and the clip carries on. */
  | { type: 'AGAIN'; armAt: number; ms: number; needs?: string[]; screen?: boolean }
  /** team: who scored, for the log. */
  | { type: 'REVEAL'; team?: string }
  /** by: the pause came by itself, because these teams' phones (or 'screen') dropped. */
  | { type: 'PAUSE'; by?: string[] }
  | { type: 'RESUME'; armAt: number; needs?: string[]; screen?: boolean }
  /** The question on air is replaced by a spare one (nobody has answered it yet). */
  | { type: 'SWAP'; idx: number; q: GameQuestion }
  /** System: after an undo lands back on a live question, hold the clock with this much time left. */
  | { type: 'HOLD'; remaining: number }
  | { type: 'ADD_TIME'; ms: number }
  | { type: 'ADJUST'; team: string; delta: number; note?: string }
  | { type: 'BREAK'; minutes: number }
  | { type: 'TIEBREAK'; q: GameQuestion }
  | { type: 'END' }
  | { type: 'REOPEN' };

export interface Stamped {
  seq: number;
  at: number;
  ev: GameEvent;
}

export const EMPTY: GameState = {
  started: false,
  ended: false,
  rules: null,
  qs: [],
  teams: [],
  cur: null,
  history: {},
  program: 'title',
  preview: null,
  autopilot: true,
  breakEndsAt: null,
  programSince: 0,
};

/* ------------------------------------------------------------------ helpers */

export function award(s: GameState) {
  const c = s.cur;
  return c?.q.lastClue ? (c.clueShown ? 10 : c.secondShown ? 20 : 30) : s.rules?.correct ?? 1;
}

export function roundCfg(s: GameState, round: number): RoundCfg {
  if (round > (s.rules?.rounds.length ?? 5)) return { name: 'Sudden death', kind: 'mixed', buzzSec: 60 };
  const r = s.rules?.rounds[Math.max(round, 1) - 1];
  if (!r) return { name: `Round ${round}`, kind: 'mixed', buzzSec: 60 };
  return s.rules?.order === 'mixed' ? { name: `Round ${round}`, kind: 'mixed', buzzSec: r.buzzSec } : r;
}
export const buzzMs = (s: GameState, q: GameQuestion) => (q.buzzSec ?? roundCfg(s, q.round).buzzSec) * 1000;

/** Ms of the clip played so far, at server time `now`. */
export function clipPos(c: Pick<Current, 'clip' | 'q'>, now: number): number {
  const k = c.clip;
  if (!k) return 0;
  return Math.min(c.q.media?.ms ?? 0, k.pos + (k.at === null ? 0 : Math.max(0, now - k.at)));
}
export const clipPlaying = (c: Pick<Current, 'clip' | 'q'>, now: number) => !!c.clip && c.clip.at !== null && clipPos(c, now) < (c.q.media?.ms ?? 0);
/** The clip, stopped at server time `now`. `resume`: it should carry on by itself later. */
function stopClip(c: Current, now: number, resume = false): ClipState | null {
  if (!c.clip) return null;
  return { ...c.clip, pos: clipPos(c, now), at: null, resume: resume && clipPlaying(c, now) };
}
function startClip(c: Current, at: number, from?: number): ClipState | null {
  if (!c.clip) return null;
  return { ...c.clip, at, pos: from ?? c.clip.pos, plays: from === 0 || c.clip.plays === 0 ? c.clip.plays + 1 : c.clip.plays, resume: false };
}

/** The question to play next: the first one not played yet, after the current one. */
export function nextIndex(s: GameState): number | null {
  const start = s.rules?.tieQuestions && s.cur ? s.cur.idx + 1 : 0;
  for (let offset = 0; offset < s.qs.length; offset++) {
    const i = (start + offset) % s.qs.length;
    if (s.history[s.qs[i].id]) continue;
    if (s.cur && s.cur.q.id === s.qs[i].id) continue;
    return i;
  }
  return null;
}

/** Ranked teams: score, then questions solved, then fewer wrong answers. Ties share a place. */
export function standings(s: GameState): (TeamScore & { place: number })[] {
  const sorted = s.teams.slice().sort((a, b) => b.score - a.score || b.solved - a.solved || a.wrong - b.wrong);
  let place = 0;
  return sorted.map((t, i) => {
    const prev = sorted[i - 1];
    if (!prev || prev.score !== t.score) place = i + 1;
    return { ...t, place };
  });
}

/** Teams level on points at the top (a sudden-death question is needed if there are 2+). */
export function leaders(s: GameState): string[] {
  const top = Math.max(...s.teams.map((t) => t.score));
  return s.teams.filter((t) => t.score === top).map((t) => t.id);
}

function setScene(s: GameState, scene: Scene, at: number): GameState {
  if (s.program === scene) return s;
  return { ...s, program: scene, programSince: at };
}

function patchTeam(s: GameState, id: string, f: (t: TeamScore) => TeamScore): TeamScore[] {
  return s.teams.map((t) => (t.id === id ? f(t) : t));
}

function floorScore(s: GameState, n: number) {
  return s.rules && !s.rules.allowNegative ? Math.max(0, n) : n;
}

/** Buzz-clock time used so far in this question (ms), up to server time `until`. */
function clockUsed(c: Current, until: number) {
  return (c.base ?? 0) + (c.armAt === null || c.endsAt === null ? 0 : Math.max(0, until - c.armAt));
}

/**
 * When pressing ends (server time): the end of the clock, or `othersSec` after the first press if that comes
 * sooner. Pauses don't count. null while the clock isn't running.
 */
export function pressingEndsAt(s: GameState): number | null {
  const c = s.cur;
  if (!c || c.phase !== 'live' || c.paused || c.endsAt === null || c.armAt === null) return null;
  if (!c.buzzes.length) return c.endsAt;
  const first = Math.min(...c.buzzes.map((b) => b.ms ?? 0));
  return Math.min(c.endsAt, c.armAt - (c.base ?? 0) + first + othersMs(s) + (c.extra ?? 0));
}
export const othersMs = (s: GameState) => (s.rules?.othersSec ?? 10) * 1000;

function freshCurrent(s: GameState, idx: number): Current {
  const q = s.qs[idx];
  return {
    idx,
    q,
    phase: 'ready',
    armAt: null,
    endsAt: null,
    remaining: buzzMs(s, q),
    paused: false,
    answerEndsAt: null,
    clip: q.media && q.media.ms > 0 ? { at: null, pos: 0, plays: 0, muted: q.media.muted } : null,
    locked: [],
    winner: null,
    buzzes: [],
    outcome: null,
    solvedBy: null,
    wrongBy: [],
  };
}

/* ------------------------------------------------------------------ reducer */

export function reduce(s: GameState, { at, ev }: Stamped): GameState {
  if (ev.type === 'START') {
    return {
      ...EMPTY,
      started: true,
      rules: ev.rules,
      qs: ev.qs,
      teams: ev.teams.map((id) => ({ id, score: 0, solved: 0, wrong: 0, best: null, streak: 0, bestStreak: 0 })),
      program: 'title',
      programSince: at,
    };
  }
  if (!s.started) return s;
  const c = s.cur;

  switch (ev.type) {
    case 'QUESTIONS': {
      const next = { ...s, qs: ev.qs };
      if (!c) return next;
      const at_ = ev.qs.findIndex((n) => n.id === c.q.id);
      if (at_ < 0) return next; // taken out of the bank while on air: it is still played to its end
      // Before Go, the question on air is simply loaded again. Later only its words can change, not its clip.
      if (c.phase === 'ready' && !c.clip?.plays) return { ...next, cur: { ...freshCurrent(next, at_), locked: c.locked } };
      const { media, kind, buzzFrom, buzzSec } = c.q;
      return { ...next, cur: { ...c, idx: at_, q: { ...ev.qs[at_], media, kind, buzzFrom, buzzSec } } };
    }
    case 'RULES':
      return { ...s, rules: ev.rules };
    case 'CUE':
      return { ...s, preview: ev.scene };
    case 'TAKE':
      return s.preview ? { ...setScene(s, s.preview, at), preview: null } : s;
    case 'SCENE':
      return { ...setScene(s, ev.scene, at), preview: s.preview === ev.scene ? null : s.preview };
    case 'AUTOPILOT':
      return { ...s, autopilot: ev.on };
    case 'BREAK':
      return { ...setScene(s, 'break', at), breakEndsAt: at + ev.minutes * 60_000 };
    case 'END':
      return { ...setScene(s, 'champions', at), ended: true };
    case 'REOPEN':
      return { ...s, ended: false };
    case 'TIEBREAK':
      return { ...s, qs: [...s.qs, ev.q] };
    case 'ADJUST':
      return { ...s, teams: patchTeam(s, ev.team, (t) => ({ ...t, score: floorScore(s, t.score + ev.delta) })) };

    case 'LOAD': {
      if (ev.idx < 0 || ev.idx >= s.qs.length) return s;
      if (c && c.phase !== 'ready' && c.phase !== 'revealed') return s; // show the answer of the one on air first
      const prevRound = c ? c.q.round : null;
      let cur = freshCurrent(s, ev.idx);
      if (cur.q.round > (s.rules?.rounds.length ?? 5) && s.teams.length) {
        // Sudden death: only the teams tied for first may buzz.
        const top = leaders(s);
        cur = { ...cur, locked: s.teams.map((t) => t.id).filter((id) => !top.includes(id)) };
      }
      let next: GameState = { ...s, cur };
      // Round-robin questions go straight on air. GO still arms all phones together.
      if (cur.q.topic && s.rules?.tieQuestions) return setScene(next, 'game', at);
      if (s.autopilot) next = setScene(next, cur.q.round > (s.rules?.rounds.length ?? 5) ? 'sudden' : prevRound !== cur.q.round ? 'round' : 'game', at);
      return next;
    }
    case 'PLAY': {
      if (!c || c.phase !== 'ready' || !c.clip) return s;
      const next = { ...s, cur: { ...c, clip: startClip(c, ev.startAt, 0) } };
      return s.autopilot ? setScene(next, 'game', at) : next;
    }
    case 'CLIP': {
      if (!c?.clip) return s;
      if (ev.do === 'stop') return { ...s, cur: { ...c, clip: stopClip(c, at) } };
      // Nothing plays over a team that is pressing or answering, or while the clock is stopped.
      if (c.phase === 'buzzed' || c.phase === 'judged' || (c.phase === 'live' && (c.paused || c.buzzes.length > 0))) return s;
      if (c.phase === 'ready' && !c.clip.plays) return s;
      const done = clipPos(c, at) >= (c.q.media?.ms ?? 0);
      const stopped = { ...c, clip: stopClip(c, at) };
      return { ...s, cur: { ...c, clip: startClip(stopped, ev.startAt, ev.do === 'replay' || done ? 0 : undefined) } };
    }
    case 'MUTE':
      return c?.clip ? { ...s, cur: { ...c, clip: { ...c.clip, muted: ev.muted } } } : s;

    case 'GO': {
      if (!c || c.phase !== 'ready') return s;
      const cur: Current = { ...c, phase: 'live', armAt: ev.armAt, endsAt: ev.armAt + c.remaining, paused: false, base: 0, extra: 0, needs: ev.needs, needsScreen: ev.screen };
      // The clip starts at the very moment the buttons light (or has just finished, if the buzzers come after it).
      cur.clip = c.q.buzzFrom === 'end' && c.clip?.plays ? stopClip(c, at) : startClip(c, ev.armAt);
      const next = { ...s, cur };
      return s.autopilot ? setScene(next, 'game', at) : next;
    }
    case 'PAUSE': {
      if (!c || c.phase !== 'live' || c.paused || c.endsAt === null) return s;
      return {
        ...s,
        cur: {
          ...c, paused: true, pausedAt: at, heldBy: ev.by, endsAt: null,
          remaining: Math.max(0, Math.min(c.endsAt - at, c.endsAt - (c.armAt ?? at))),
          base: clockUsed(c, at), clip: stopClip(c, at, true),
        },
      };
    }
    case 'RESUME': {
      if (!c || c.phase !== 'live' || !c.paused) return s;
      return { ...s, cur: { ...c, paused: false, pausedAt: null, heldBy: undefined, armAt: ev.armAt, endsAt: ev.armAt + c.remaining, needs: ev.needs, needsScreen: ev.screen, clip: c.clip?.resume ? startClip(c, ev.armAt) : c.clip } };
    }
    case 'HOLD': {
      if (!c || c.phase !== 'live') return s;
      // The clip is put back to where it was at the moment being restored (endsAt − remaining), not where it
      // would be now, after all the time that passed before the undo or the restart.
      const until = c.endsAt !== null ? Math.min(at, c.endsAt - ev.remaining) : at;
      return { ...s, cur: { ...c, paused: true, pausedAt: until, heldBy: undefined, remaining: Math.max(0, ev.remaining), endsAt: null, base: clockUsed(c, until), clip: stopClip(c, until, true) } };
    }
    case 'ADD_TIME': {
      if (!c) return s;
      const extra = c.phase === 'live' && c.buzzes.length ? (c.extra ?? 0) + ev.ms : c.extra;
      if (c.phase === 'live' && c.endsAt !== null) return { ...s, cur: { ...c, endsAt: c.endsAt + ev.ms, extra } };
      if (c.phase === 'buzzed' && c.answerEndsAt !== null) return { ...s, cur: { ...c, answerEndsAt: c.answerEndsAt + ev.ms } };
      if (c.phase === 'live' || c.phase === 'ready') return { ...s, cur: { ...c, remaining: c.remaining + ev.ms, extra } };
      return s;
    }

    case 'PRESS': {
      // Every team may press, once. Nobody is locked by another team's press.
      const r = ev.rec;
      if (!c || c.phase !== 'live' || c.armAt === null || c.locked.includes(r.team) || c.buzzes.some((b) => b.team === r.team)) return s;
      if (!s.teams.some((t) => t.id === r.team)) return s;
      // While paused, only a press made before the clock stopped (and still on its way then) counts.
      if (c.paused && (c.pausedAt == null || r.pressAt > c.pausedAt)) return s;
      const used = c.base ?? 0;
      const ms = Math.max(0, c.paused ? used - (c.pausedAt! - r.pressAt) : used + r.pressAt - c.armAt);
      const buzzes = [...c.buzzes, { ...r, ms }].sort((a, b) => a.ms! - b.ms! || a.recvAt - b.recvAt);
      // The first press stops the clip where it is.
      return { ...s, cur: { ...c, buzzes, clip: c.buzzes.length || c.paused ? c.clip : stopClip(c, at) } };
    }

    case 'BUZZ': {
      if (!c || c.phase !== 'live' || c.paused || c.locked.includes(ev.team)) return s;
      if (!s.teams.some((t) => t.id === ev.team)) return s;
      const pressAt = Math.max(ev.pressAt, c.armAt ?? ev.pressAt);
      const cur: Current = {
        ...c,
        phase: 'buzzed',
        // closed: every team had its chance to press, so no time is left for this question.
        remaining: ev.closed ? 0 : c.endsAt === null ? c.remaining : Math.max(0, c.endsAt - pressAt),
        endsAt: null,
        clip: stopClip(c, at),
        winner: { team: ev.team, pressMs: ev.buzzes.find((b) => b.team === ev.team)?.ms ?? Math.max(0, pressAt - (c.armAt ?? pressAt)), manual: !!ev.manual },
        buzzes: ev.buzzes,
        answerEndsAt: at + (s.rules?.answerSec ?? 5) * 1000,
      };
      const next = { ...s, cur };
      return s.autopilot ? setScene(next, 'game', at) : next;
    }
    case 'OVERRULE': {
      // Photo-finish review: the host gives the buzz to a team whose earlier press the network held up.
      if (!c || c.phase !== 'buzzed' || !c.winner || c.winner.team === ev.team || c.locked.includes(ev.team)) return s;
      const b = ev.buzzes.find((x) => x.team === ev.team);
      if (!b || !s.teams.some((t) => t.id === ev.team)) return s;
      const oldPress = (c.armAt ?? 0) + c.winner.pressMs;
      const pressAt = Math.max(b.pressAt, c.armAt ?? b.pressAt);
      return {
        ...s,
        cur: {
          ...c,
          remaining: c.remaining === 0 ? 0 : Math.max(0, c.remaining + Math.max(0, oldPress - pressAt)),
          winner: { team: ev.team, pressMs: b.ms ?? Math.max(0, pressAt - (c.armAt ?? pressAt)), manual: false },
          buzzes: ev.buzzes,
          answerEndsAt: at + (s.rules?.answerSec ?? 5) * 1000,
        },
      };
    }
    case 'CORRECT': {
      // The host heard the right answer. Nothing is shown or scored yet: that happens on REVEAL.
      if (!c || c.phase !== 'buzzed' || !c.winner) return s;
      return { ...s, cur: { ...c, phase: 'judged', solvedBy: c.winner.team, answerEndsAt: null } };
    }
    case 'WRONG': {
      if (!c || c.phase !== 'buzzed' || !c.winner) return s;
      const team = c.winner.team;
      const pts = s.rules?.wrong ?? 1;
      const teams = patchTeam(s, team, (t) => ({ ...t, score: floorScore(s, t.score - pts), wrong: t.wrong + 1, streak: 0 }));
      const locked = [...c.locked, team];
      const wrongBy = [...c.wrongBy, team];
      // The list: the next team that pressed answers now, without a new buzz.
      const next = (s.rules?.rebound ?? true) ? ev.queue.find((b) => !locked.includes(b.team) && s.teams.some((t) => t.id === b.team)) : undefined;
      if (next) {
        const pressAt = Math.max(next.pressAt, c.armAt ?? next.pressAt);
        return {
          ...s,
          teams,
          cur: {
            ...c, locked, wrongBy, buzzes: ev.queue,
            winner: { team: next.team, pressMs: next.ms ?? Math.max(0, pressAt - (c.armAt ?? pressAt)), manual: !!next.manual, queued: true },
            answerEndsAt: at + (s.rules?.answerSec ?? 5) * 1000,
          },
        };
      }
      // Everyone on the list was wrong: the answer stays hidden until the host shows it or opens the buzzers again.
      return { ...s, teams, cur: { ...c, phase: 'closed', locked, wrongBy, winner: null, answerEndsAt: null } };
    }
    case 'TIME_UP': {
      // Time ran out: buzzers close. The answer is NOT shown; the host reveals it with the button.
      if (!c || c.phase !== 'live') return s;
      return {
        ...s,
        cur: { ...c, phase: 'closed', clip: stopClip(c, at), remaining: 0, endsAt: null },
      };
    }
    case 'CLUE': {
      if (!c || !c.q.clue || c.clueShown) return s;
      const step = c.q.lastClue && !c.secondShown ? { secondShown: true } : { clueShown: true };
      if (c.phase === 'live') {
        if (c.q.lastClue && (c.paused || c.buzzes.length)) return s;
        return { ...s, cur: { ...c, ...step } };
      }
      if (c.phase !== 'closed' || !s.teams.some((t) => !c.locked.includes(t.id))) return s;
      return { ...s, cur: { ...reopened(c, ev), ...step } };
    }
    case 'AGAIN': {
      if (!c || c.phase !== 'closed' || !s.teams.some((t) => !c.locked.includes(t.id))) return s;
      const cur = reopened(c, ev);
      return { ...s, cur: { ...cur, clip: c.clip && c.clip.pos < (c.q.media?.ms ?? 0) ? startClip(c, ev.armAt) : c.clip } };
    }
    case 'SWAP': {
      if (!c || c.idx !== ev.idx || c.wrongBy.length || (c.phase !== 'ready' && c.phase !== 'live' && c.phase !== 'closed')) return s;
      const next = { ...s, qs: s.qs.map((n, i) => (i === ev.idx ? { ...ev.q, round: n.round } : n)) };
      return { ...next, cur: { ...freshCurrent(next, ev.idx), locked: c.q.round > (s.rules?.rounds.length ?? 5) ? c.locked : [] } };
    }
    case 'REVEAL': {
      if (!c || c.phase === 'revealed') return s;
      const base: Current = {
        ...c, phase: 'revealed', answerEndsAt: null, paused: false, pausedAt: null, heldBy: undefined,
        // With the answer, a clip carries on from where it stopped; a picture is simply shown whole.
        clip: c.clip && c.q.playRest && c.q.media?.kind !== 'image' && clipPos(c, at) < (c.q.media?.ms ?? 0) ? startClip({ ...c, clip: stopClip(c, at) }, at + 400) : stopClip(c, at),
        remaining: c.endsAt === null ? c.remaining : Math.max(0, c.endsAt - at), endsAt: null,
      };
      if (c.phase === 'judged' && c.solvedBy) {
        // The +1 is recorded now, at the reveal.
        const team = c.solvedBy;
        const w = c.winner;
        const pts = award(s);
        const teams = s.teams.map((t) => {
          if (t.id !== team) return { ...t, streak: 0 };
          const streak = t.streak + 1;
          const best = !w || w.manual ? t.best : t.best === null ? w.pressMs : Math.min(t.best, w.pressMs);
          return { ...t, score: floorScore(s, t.score + pts), solved: t.solved + 1, streak, bestStreak: Math.max(t.bestStreak, streak), best };
        });
        const next = { ...s, teams, cur: { ...base, outcome: 'correct' as const }, history: { ...s.history, [c.q.id]: { outcome: 'correct' as const, team, wrongBy: c.wrongBy } } };
        return s.autopilot ? setScene(next, 'game', at) : next;
      }
      const next = { ...s, cur: { ...base, outcome: 'nobody' as const, winner: null, solvedBy: null }, history: { ...s.history, [c.q.id]: { outcome: 'nobody' as const, team: null, wrongBy: c.wrongBy } } };
      return s.autopilot ? setScene(next, 'game', at) : next;
    }
  }
  return s;
}

/** The buzzers open once more, for the teams that have not answered yet. */
function reopened(c: Current, ev: { armAt: number; ms: number; needs?: string[]; screen?: boolean }): Current {
  return {
    ...c, phase: 'live', winner: null, buzzes: [], answerEndsAt: null, paused: false, pausedAt: null,
    remaining: ev.ms, armAt: ev.armAt, endsAt: ev.armAt + ev.ms, base: 0, extra: 0, needs: ev.needs, needsScreen: ev.screen,
  };
}

export function replay(events: Stamped[]): GameState {
  return events.reduce(reduce, EMPTY);
}

/* ------------------------------------------------------------------ for screens */

/** Human line for the host's timeline. */
export function describe(ev: GameEvent, teamName: (id: string) => string, s?: GameState): string {
  switch (ev.type) {
    case 'START': return `Show started: ${ev.qs.length} questions, ${ev.teams.length} teams`;
    case 'QUESTIONS': return 'Questions updated from Settings';
    case 'RULES': return 'Rules updated from Settings';
    case 'CUE': return ev.scene ? `Cued: ${ev.scene}` : 'Cue cleared';
    case 'TAKE': return 'Take: next scene on air';
    case 'SCENE': return `On air: ${ev.scene}`;
    case 'AUTOPILOT': return ev.on ? 'Screens change by themselves: on' : 'Screens change by themselves: off';
    case 'LOAD': return `Question ${ev.idx + 1} loaded${s?.qs[ev.idx] ? ` (${s.qs[ev.idx].kind}): ${s.qs[ev.idx].answer}` : ''}`;
    case 'PLAY': return 'Clip started, buzzers open after it';
    case 'CLIP': return ev.do === 'stop' ? 'Clip stopped' : ev.do === 'play' ? 'Clip carries on' : 'Clip played again';
    case 'MUTE': return ev.muted ? 'Video muted' : 'Video sound on';
    case 'GO': return 'Go: buzzers open';
    case 'PRESS': return `${ev.rec.manual ? 'Host buzzed for' : 'Pressed:'} ${teamName(ev.rec.team)}`;
    case 'BUZZ': return ev.closed ? `The list: ${ev.buzzes.map((b) => teamName(b.team)).join(', ')}` : `${ev.manual ? 'Host buzzed for' : 'Buzz:'} ${teamName(ev.team)}`;
    case 'OVERRULE': return `Photo-finish review: buzz given to ${teamName(ev.team)}`;
    case 'CORRECT': return 'Judged correct, not shown yet';
    case 'WRONG': return ev.team ? `${teamName(ev.team)} wrong` : 'Wrong answer';
    case 'TIME_UP': return 'Time up, buzzers closed';
    case 'CLUE': return 'Clue shown on the projector';
    case 'AGAIN': return 'Buzzers open again for the teams that are left';
    case 'REVEAL': return ev.team ? `Answer shown, point for ${teamName(ev.team)}` : 'Answer shown, nobody scored';
    case 'PAUSE': return ev.by?.length ? `Paused: ${ev.by.map((b) => (b === 'screen' ? 'the projector' : teamName(b))).join(', ')} dropped` : 'Clock paused';
    case 'SWAP': return `Question ${ev.idx + 1} replaced by a spare`;
    case 'RESUME': return 'Clock resumed';
    case 'HOLD': return 'Clock held after an undo';
    case 'ADD_TIME': return `+${Math.round(ev.ms / 1000)} s`;
    case 'ADJUST': return `Score fix: ${teamName(ev.team)} ${ev.delta > 0 ? '+' : ''}${ev.delta}`;
    case 'BREAK': return `Break, ${ev.minutes} min`;
    case 'TIEBREAK': return 'Sudden-death question added';
    case 'END': return 'Show ended';
    case 'REOPEN': return 'Show reopened';
  }
}
