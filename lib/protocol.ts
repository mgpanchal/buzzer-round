import { z } from 'zod';
import { SCENES, type Phase, type Scene } from './game/engine';
import type { Kind, MediaKind, Reveal } from './questions';
import type { RoundCfg } from './rules';
import type { SoundMap } from './sounds';

/**
 * The live link (WebSocket at /buzzer/ws). Every message from a browser is checked against these schemas;
 * anything else is dropped. Views are built per role on the server, so the projector and the phones never
 * receive an answer before it is revealed.
 */

const SceneSchema = z.enum(SCENES as [Scene, ...Scene[]]);
const Team = z.string().regex(/^[A-Z]{2,3}$/);

export const CommandSchema = z.discriminatedUnion('k', [
  z.object({ k: z.literal('load'), idx: z.number().int().min(0).max(500) }),
  z.object({ k: z.literal('next') }),
  /** force: start without the phones (or projector) that are not loaded. */
  z.object({ k: z.literal('go'), force: z.boolean().optional() }),
  /** Stop waiting for the others and put the 1-4 list up now. */
  z.object({ k: z.literal('closeBuzz') }),
  /** Replace the question on air with a spare one (nobody has answered yet). */
  z.object({ k: z.literal('swap') }),
  z.object({ k: z.literal('correct') }),
  z.object({ k: z.literal('wrong') }),
  z.object({ k: z.literal('reveal') }),
  z.object({ k: z.literal('clue'), force: z.boolean().optional() }),
  z.object({ k: z.literal('pause') }),
  z.object({ k: z.literal('resume'), force: z.boolean().optional() }),
  z.object({ k: z.literal('addTime'), sec: z.number().int().min(1).max(120) }),
  z.object({ k: z.literal('adjust'), team: Team, delta: z.number().int().min(-20).max(20) }),
  z.object({ k: z.literal('manualBuzz'), team: Team }),
  z.object({ k: z.literal('overrule'), team: Team }),
  /** The clip: stop it, let it carry on, or play it again from the beginning. */
  z.object({ k: z.literal('clip'), do: z.enum(['stop', 'play', 'replay']) }),
  /** The video's sound, for the question on air. */
  z.object({ k: z.literal('mute'), on: z.boolean() }),
  /** Everyone on the list was wrong: open the buzzers again for the teams that are left. */
  z.object({ k: z.literal('again'), force: z.boolean().optional() }),
  z.object({ k: z.literal('cue'), scene: SceneSchema.nullable() }),
  z.object({ k: z.literal('take') }),
  z.object({ k: z.literal('scene'), scene: SceneSchema }),
  z.object({ k: z.literal('autopilot'), on: z.boolean() }),
  z.object({ k: z.literal('break'), minutes: z.number().int().min(1).max(60) }),
  z.object({ k: z.literal('end') }),
  z.object({ k: z.literal('reopen') }),
  z.object({ k: z.literal('tiebreak') }),
  z.object({ k: z.literal('undo') }),
  z.object({ k: z.literal('redo') }),
  z.object({ k: z.literal('undoTo'), seq: z.number().int().min(1) }),
  z.object({ k: z.literal('testStart') }),
  z.object({ k: z.literal('testStop') }),
  z.object({ k: z.literal('replacePhone'), team: Team }),
  /** Every phone is freed, for a fresh pairing. Scores and questions stay. */
  z.object({ k: z.literal('resetPhones') }),
  /** Connect buzzers, one team at a time: whose QR code is on the projector (null = the summary of all teams). */
  z.object({ k: z.literal('pairStep'), team: Team.nullable() }),
  z.object({ k: z.literal('volume'), value: z.number().int().min(0).max(100), clips: z.number().int().min(0).max(100), muted: z.boolean() }),
]);
export type Command = z.infer<typeof CommandSchema>;

export const ClientMsgSchema = z.discriminatedUnion('t', [
  z.object({ t: z.literal('ping'), c: z.number(), e: z.number().optional() }),
  z.object({ t: z.literal('stats'), rtt: z.number().min(0).max(60_000) }),
  /**
   * Sent every second while the page is really on screen (from a drawn frame), and at once when it is hidden:
   * which question's button it has loaded, how exact its clock is, and (projector) that Start was clicked.
   */
  z.object({ t: z.literal('ready'), load: z.string().max(80), visible: z.boolean(), clock: z.number().min(0).max(1e9).nullable(), started: z.boolean().optional(),
    /** Projector: the clip or picture of this question is loaded and can play at once. */
    media: z.enum(['none', 'loading', 'ready', 'error']).optional(),
    /** Projector: how many of the show's files are stored on this laptop. */
    stored: z.number().int().min(0).max(5000).optional() }),
  /** "I have the start time": answers the server's `arm`. The question waits for every phone's answer. */
  z.object({ t: z.literal('armed'), id: z.string().max(40) }),
  /** arm: the lights this press answers, so a press stuck in the network never counts for a later question. */
  z.object({ t: z.literal('buzz'), at: z.number(), id: z.string().max(40), arm: z.number().optional() }),
  z.object({ t: z.literal('test'), at: z.number() }),
  z.object({ t: z.literal('pair'), code: z.string().max(20), device: z.string().regex(/^[\w-]{8,64}$/), info: z.string().max(200) }),
  z.object({ t: z.literal('cmd'), id: z.string().max(40), cmd: CommandSchema }),
]);
export type ClientMsg = z.infer<typeof ClientMsgSchema>;

/* ------------------------------------------------------------------ views */

/** Why a phone (or the projector) is not ready for this question. */
export type ReadyWhy = 'no-phone' | 'offline' | 'hidden' | 'silent' | 'loading' | 'clock' | 'slow' | 'not-started' | 'media-loading' | 'media-error';

export interface TeamView {
  id: string;
  name: string;
  color: string;
  ink: string;
  sound: number;
  score: number;
  solved: number;
  wrong: number;
  place: number;
  streak: number;
  best: number | null;
  online: boolean;
  locked: boolean;
  pressed: boolean;
  /** This team's buzzer is loaded for the name: page on screen, button drawn, clock synced. */
  ready: boolean;
  /** Its phone is off right now: locked, page closed or hidden, or no connection. The show goes on without it. */
  away: boolean;
}

/** The clip or picture on air, for the projector and the host. `at`/`pos` as in ClipState (server time). */
export interface MediaView {
  id: string;
  kind: MediaKind;
  url: string;
  ms: number;
  startMs: number;
  gainDb: number;
  fade: boolean;
  hideBottom: boolean;
  reveal: Reveal;
  focusX: number;
  focusY: number;
  at: number | null;
  pos: number;
  muted: boolean;
  plays: number;
  replaysLeft: number;
}

export interface PhotoRow {
  team: string;
  pressMs: number;
  gapMs: number;
}

export interface GameView {
  format?: string;
  instruction?: string;
  category?: string;
  phase: Phase;
  paused: boolean;
  armAt: number | null;
  /** When pressing ends: the end of the clock, or the others' last seconds after the first press. */
  endsAt: number | null;
  remaining: number;
  buzzMs: number;
  /** Someone pressed: the other teams' last seconds are running (of `othersMs`). */
  closing: boolean;
  othersMs: number;
  /** Teams that pressed, in team order (the press order stays secret until the list is up). */
  pressed: string[];
  /** Paused by itself: these teams' phones (or 'screen') dropped. */
  heldBy: string[];
  /** The start is being confirmed: no question yet. */
  starting: boolean;
  answerEndsAt: number | null;
  answerMs: number;
  clue: string | null;
  kind: Kind;
  /** The question's words. Round-robin shows display these on load. Other shows wait for Go or clip playback. */
  text: string | null;
  /** Only once the host shows it. */
  answer: { text: string; sub: string; fact: string } | null;
  media: MediaView | null;
  /** The clip is playing first; the buzzers open after it. */
  listening: boolean;
  /** queued: this team got the turn because the team before it in the buzz queue was wrong. */
  winner: { team: string; pressMs: number; manual: boolean; queued?: boolean } | null;
  photo: PhotoRow[];
  outcome: 'correct' | 'nobody' | null;
  solvedBy: string | null;
  wrongBy: string[];
  roundNo: number;
  roundName: string;
  no: number;
  noInRound: number;
  roundTotal: number;
  tiebreak: boolean;
}

export interface RoundInfo {
  no: number;
  name: string;
  kind: RoundCfg['kind'];
  hint: string;
  count: number;
  buzzSec: number;
}

export interface SoundCue {
  n: number;
  kind: 'go' | 'buzz' | 'correct' | 'wrong' | 'timeup' | 'reveal' | 'take' | 'test' | 'list';
  team?: string;
}

export interface Stats {
  fastest: { team: string; ms: number } | null;
  solved: number;
  unsolved: number;
  bestStreak: { team: string; n: number } | null;
  played: number;
}

export interface ScreenView {
  roundRobin?: boolean;
  kind: 'screen';
  program: Scene;
  programSince: number;
  calm: boolean;
  volume: number;
  clipVolume: number;
  muted: boolean;
  sounds: SoundMap;
  teams: TeamView[];
  round: RoundInfo | null;
  rounds: { no: number; name: string; count: number }[];
  points: { correct: number; wrong: number; rebound: boolean };
  game: GameView | null;
  played: number;
  total: number;
  /** `code` is sent only for the team whose turn it is to scan (pairTeam), so no other team can scan it. */
  pairing: { team: string; code: string; paired: boolean; rtt: number | null; test: number | null }[];
  pairTeam: string | null;
  /** What the projector must have drawn to be ready; it reports this back. */
  load: string;
  /** Every file of the show, in play order: the projector stores them on the laptop before they are needed. */
  files: string[];
  joinBase: string;
  testActive: boolean;
  breakEndsAt: number | null;
  ended: boolean;
  tie: string[];
  stats: Stats;
  cue: SoundCue;
}

export interface DeviceView {
  team: string;
  code: string;
  paired: boolean;
  pairOpen: boolean;
  online: boolean;
  rtt: number | null;
  info: string;
  pairedAt: string | null;
  test: number | null;
}

export interface QuestionListItem {
  section?: string;
  idx: number;
  id: number;
  round: number;
  kind: Kind;
  text: string;
  answer: string;
  ms: number;
  outcome: 'correct' | 'nobody' | null;
  team: string | null;
}

export interface LogItem {
  seq: number;
  at: number;
  /** Safe to show in private mode: an answer appears only once it has been shown. */
  text: string;
  /** The same line with the answer, for when private mode is off (only while it is still hidden). */
  secret?: string;
  undone: boolean;
  undoable: boolean;
  kind: string;
}

export interface HostCurrent {
  idx: number;
  id: number;
  kind: Kind;
  text: string;
  answer: string;
  sub: string;
  also: string[];
  clue: string;
  fact: string;
  note: string;
  round: number;
  roundName: string;
  buzzFrom: 'start' | 'end';
  game: GameView;
  buzzes: (PhotoRow & { rtt: number | null; manual?: boolean; review?: boolean; reviewed?: boolean; claimGapMs?: number })[];
  /** The team that answers next if this one is wrong (the next on the list), or null: the buzzers stay closed. */
  nextInLine: string | null;
  lockedTeams: string[];
}

export interface HostView {
  roundRobin?: boolean;
  kind: 'host';
  role: 'host';
  show: { id: number; name: string };
  teams: TeamView[];
  devices: DeviceView[];
  questions: QuestionListItem[];
  /** Questions in the rounds that are not ready yet, so they are not in the show. */
  unfinished: number;
  cur: HostCurrent | null;
  next: number | null;
  program: Scene;
  programSince: number;
  preview: Scene | null;
  /** Connect buzzers: the team whose QR code is up (null = the summary). */
  pairTeam: string | null;
  autopilot: boolean;
  log: LogItem[];
  canUndo: boolean;
  canRedo: boolean;
  test: { active: boolean; startedAt: number | null };
  ended: boolean;
  tie: string[];
  spares: number;
  volume: number;
  clipVolume: number;
  muted: boolean;
  screens: number;
  /** Files of the show stored on the projector laptop. */
  files: { stored: number; total: number };
  rules: { correct: number; wrong: number; rebound: boolean; answerSec: number; suddenDeath: boolean };
  round: RoundInfo | null;
  stats: Stats;
  played: number;
  total: number;
  /** The load check: who is ready now, and what the start button really waits for (see `holding`). */
  ready: {
    /** hold: Go waits for this team (it never connected a phone, or its page is loading this question right now). */
    teams: { team: string; ok: boolean; why: ReadyWhy | null; tested: boolean; hold: boolean }[];
    screen: { ok: boolean; why: ReadyWhy | null };
    /** Everything is loaded. For showing only: a missing phone does not lock anything. */
    all: boolean;
    /** Before the first question every buzzer must have passed a real press (Test all buzzers). */
    needsTest: boolean;
  };
  /** Waiting for every phone to confirm the start time. */
  starting: { kind: StartKind; confirmed: string[]; waiting: string[] } | null;
}

export type StartKind = 'go' | 'resume' | 'clue' | 'again';

/**
 * What a start waits for: team ids, and 'screen' for the projector. THE OWNER'S RULE: once a team's phone has
 * connected, keeping it on is the player's job. A phone that locks, closes the page or loses the Wi-Fi never
 * stops or delays the show; it lights up again by itself when it is back.
 */
export function holding(r: HostView['ready'], kind: StartKind): string[] {
  return [...(kind === 'go' ? r.teams.filter((t) => t.hold).map((t) => t.team) : []), ...(r.screen.ok ? [] : ['screen'])];
}

export type PhoneMode = 'waiting' | 'live' | 'pressed' | 'first' | 'late' | 'locked' | 'judged' | 'closed' | 'revealed' | 'paused' | 'result' | 'test';

export interface PhoneView {
  kind: 'phone';
  team: TeamView;
  mode: PhoneMode;
  /** What the phone must have on screen to be ready; it reports this back once drawn. */
  load: string;
  armAt: number | null;
  endsAt: number | null;
  /** Another team pressed: the last seconds to press are running. */
  closing: boolean;
  /** This team's place on the list (1 = first), once it is up. */
  place: number | null;
  answerEndsAt: number | null;
  answerMs: number;
  roundName: string | null;
  no: number;
  total: number;
  winner: { id: string; name: string; color: string; ink: string } | null;
  myPressMs: number | null;
  gapMs: number | null;
  /** This team already pressed and waits in the buzz queue: 1 = answers next if the team on now is wrong. */
  queuePos: number | null;
  /** The team answering now got its turn from the queue (the one before it was wrong). */
  queued: boolean;
  /** This phone's typical round trip as the server measures it (ms), to warn a team on a slow connection. */
  myRtt: number | null;
  outcome: 'correct' | 'nobody' | null;
  /** Shown on the phone once the host has shown it on the projector. */
  answer: string | null;
  questionKind: Kind | null;
  cooldownMs: number;
  wrongPoints: number;
  correctPoints: number;
  teamsCount: number;
  testActive: boolean;
  testAt: number | null;
  testMs: number | null;
  ended: boolean;
}

export type ServerMsg =
  | { t: 'pong'; c: number; s: number }
  | { t: 'hello'; role: string; build: string; s: number }
  | { t: 'view'; v: ScreenView | HostView | PhoneView }
  | { t: 'paired'; team: string; token: string }
  | { t: 'pairError'; message: string }
  | { t: 'ack'; id: string; ok: boolean; message?: string }
  | { t: 'buzzAck'; id: string; ok: boolean; reason?: string }
  /** The buttons light at this server time. The phone confirms with `armed`; the question waits for all of them. */
  | { t: 'arm'; id: string; armAt: number; ms: number }
  | { t: 'disarm' }
  | { t: 'replaced' }
  | { t: 'denied'; message: string };
