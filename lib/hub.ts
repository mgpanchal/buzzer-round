import crypto from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import type { DatabaseSync } from 'node:sqlite';
import { WebSocket, type WebSocketServer } from 'ws';
import { cookieFromHeader, makePhoneToken, readPhoneToken, readSession, type Role } from './auth';
import { BASE_PATH, PUBLIC_URL } from './config';
import {
  award, buzzMs, clipPlaying, describe, EMPTY, leaders, nextIndex, othersMs, pressingEndsAt, reduce, replay, roundCfg, standings,
  type BuzzRec, type GameEvent, type GameState,
} from './game/engine';
import { now as clockNow } from './clock';
import { ALLOW, allowance, creditPress, finalAt, rank } from './game/referee';
import {
  ClientMsgSchema, holding, type Command, type DeviceView, type GameView, type HostView, type LogItem, type PhoneView,
  type ReadyWhy, type RoundInfo, type ScreenView, type MediaView, type ServerMsg, type SoundCue, type StartKind, type Stats, type TeamView,
} from './protocol';
import { KIND_NOUN, type Kind } from './questions';
import type { Rules } from './rules';
import * as store from './store';

/**
 * The realtime hub: one per server process. It owns the live show (replayed from the event log), talks to
 * every screen, host laptop and phone over WebSocket, judges buzzes fairly and runs the clocks.
 */

/**
 * BUZZERS FIRST, THE QUESTION LAST. A question starts in two steps:
 *  1. The load check: every phone (and the projector) reports once a second, from a drawn frame, that this
 *     question's button is on its screen and its clock is synced. Go gives phones that are loading a moment.
 *  2. The confirmed start: Go sends every phone the start time; each answers. Only when all phones that are
 *     there have answered does the GO event exist, and only that event sends the question to the projector.
 * So the question never appears before the buzzers of the phones that are there are loaded and know the start.
 *
 * And the show never waits for a phone that is not there. Once a team has connected its phone, keeping it on is
 * the player's job (the owner's rule): a phone that locks, closes the page or loses the Wi-Fi does not stop the
 * clock, does not lock Go, Carry on, Show clue or Open again, and does not call a start off. It lights up again
 * by itself when it is back, also in the middle of a question.
 */
const ARM_MIN = 600;
const ARM_MAX = 4000;
const ARM_UNKNOWN_RTT = 700;
/** A phone that is there but has not confirmed the start gets new offers for this long; then we go without it. */
const START_WAIT_MS = 2500;
/** After a question is loaded, Go waits at most this long for phones that are still drawing it. */
const LOAD_WAIT_MS = 4000;
/** A phone that has not reported for this long is not ready, even if its connection still looks open. */
const READY_TTL = 3500;
const SLOW_RTT = 2000;
const CLOCK_MAX_ERR = 1000;
/** How long the projector may be gone during a question before the clock stops by itself (nobody can see it). */
const DROP_GRACE_SCREEN = 3000;
/** The phone is not there: the player has to bring it back. Anything else is a phone that is loading or slow. */
const AWAY = new Set<ReadyWhy | null>(['offline', 'no-phone', 'hidden', 'silent']);
/** A press claimed this long before the lights belongs to earlier lights (more than any clock error). */
const STALE_PRESS = 500;
/** A clip that plays before the buzzers open starts this long after Go, so the projector is never late. */
const CLIP_LEAD = 700;
const UNDOABLE = new Set<GameEvent['type']>([
  'LOAD', 'PLAY', 'CLIP', 'MUTE', 'AGAIN', 'GO', 'SWAP', 'BUZZ', 'OVERRULE', 'CORRECT', 'WRONG', 'TIME_UP', 'CLUE', 'REVEAL', 'PAUSE', 'RESUME', 'ADD_TIME', 'ADJUST', 'BREAK', 'TIEBREAK', 'END', 'REOPEN',
]);

type ClientRole = 'screen' | 'host' | 'phone' | 'join';
interface Client {
  ws: WebSocket;
  role: ClientRole;
  auth?: Role;
  token?: string | null;
  preview?: boolean;
  team?: string;
  device?: string;
  /** Round trip measured by the server (WebSocket ping/pong), never taken from the phone's word. */
  rtt: number | null;
  /** Highest of the recent pings: used for judging, so a slow moment never costs an honest press. */
  rttHi: number | null;
  rtts: number[];
  /** Real delivery lag of the phone's recent sync pings (arrival − the phone's own server-time stamp). */
  lags: number[];
  pingAt: number | null;
  since: number;
  /** Its last "this is on my screen" report. */
  ready: { load: string; visible: boolean; clock: number | null; started: boolean; media: 'none' | 'loading' | 'ready' | 'error'; at: number } | null;
  /** Projector: files of the show stored on its laptop. */
  stored: number;
  info: string;
  ip: string;
  alive: boolean;
}

interface Start {
  id: string;
  kind: StartKind;
  teams: string[];
  confirmed: Set<string>;
  screen: boolean;
  armAt: number;
  since: number;
  timer: ReturnType<typeof setTimeout>;
}

const rid = () => crypto.randomBytes(5).toString('base64url');

export class Hub {
  private d: DatabaseSync;
  private build: string;
  private showId = 0;
  private events: store.EventRow[] = [];
  private state: GameState = EMPTY;
  private redoStack: number[] = [];
  private clients = new Set<Client>();
  /** The start being confirmed by the phones, and the last one that was called off. */
  private start_: Start | null = null;
  /** Which question is loaded, and since when. */
  private loaded = { id: '', at: 0 };
  /** Phones that proved a finger press works (a passed test or a real buzz), by team. */
  private proved = new Map<string, string>();
  private darkSince: number | null = null;
  private watcher: ReturnType<typeof setInterval> | null = null;
  private readySig = '';
  /** Connect buzzers: whose QR code is on the projector. */
  private pairTeam: string | null = null;
  private deadlineTimer: ReturnType<typeof setTimeout> | null = null;
  private clipTimer: ReturnType<typeof setTimeout> | null = null;
  private heartbeat: ReturnType<typeof setInterval> | null = null;
  private pinger: ReturnType<typeof setInterval> | null = null;
  private cue: SoundCue = { n: 0, kind: 'take' };
  private test = { active: false, startedAt: null as number | null, results: {} as Record<string, number> };
  private volume = 80;
  private clipVolume = 90;
  private muted = false;
  private pairFails = new Map<string, number[]>();
  private statsBroadcastAt = 0;

  constructor(d: DatabaseSync, build: string) {
    this.d = d;
    this.build = build;
    this.volume = Number(store.getSetting(d, 'volume') ?? store.getRules(d).volume);
    this.clipVolume = Number(store.getSetting(d, 'clip_volume') ?? store.getRules(d).clipVolume);
    this.muted = store.getSetting(d, 'muted') === '1';
    this.loadShow(store.currentShowId(d));
  }

  /* ================================================================ show and events */

  private loadShow(id: number) {
    this.pairTeam = this.firstToPair();
    this.clearLive();
    this.showId = id;
    this.bankCache = null;
    this.redoStack = [];
    this.rebuild();
    if (!this.state.started) return this.start();
    // After a restart in the middle of a live question, hold its clock; the host presses Resume when ready.
    const c = this.state.cur;
    if (c && c.phase === 'live' && !c.paused && c.endsAt !== null) {
      this.dispatch({ type: 'HOLD', remaining: Math.max(3000, c.endsAt - clockNow()) }, { keepRedo: true });
    } else if (!this.holdIntro()) {
      this.schedule();
    }
  }

  /** A clip that was playing before the buzzers open is stopped after a restart or an undo: the host plays it again. */
  private holdIntro(): boolean {
    const c = this.state.cur;
    if (!c || c.phase !== 'ready' || !c.clip || c.clip.at === null) return false;
    this.dispatch({ type: 'CLIP', do: 'stop', startAt: 0 }, { keepRedo: true });
    return true;
  }

  private start() {
    this.dispatch({ type: 'START', qs: store.gameQuestions(this.d), teams: store.listTeams(this.d).map((t) => t.id), rules: store.getRules(this.d) });
  }

  private rebuild() {
    this.events = store.listEvents(this.d, this.showId);
    this.state = replay(this.events.filter((e) => !e.undone));
  }

  private clearLive() {
    this.cancelStart();
    this.darkSince = null;
    if (this.deadlineTimer) clearTimeout(this.deadlineTimer);
    if (this.clipTimer) clearTimeout(this.clipTimer);
    this.deadlineTimer = this.clipTimer = null;
  }

  private dispatch(ev: GameEvent, opts: { keepRedo?: boolean } = {}) {
    const seq = (this.events.at(-1)?.seq ?? 0) + 1;
    const row = store.appendEvent(this.d, this.showId, seq, clockNow(), ev);
    this.events.push(row);
    this.state = reduce(this.state, row);
    if (UNDOABLE.has(ev.type) && !opts.keepRedo) this.redoStack = [];
    if (ev.type === 'END' || ev.type === 'REOPEN') store.markShowEnded(this.d, this.showId, ev.type === 'END');
    this.after();
  }

  private after() {
    this.schedule();
    this.broadcast();
  }

  /** Connect buzzers starts at the first team without a phone (or the summary, when every team has one). */
  private firstToPair(): string | null {
    return store.listTeams(this.d).find((t) => !t.device || t.pairOpen)?.id ?? null;
  }

  private setCue(kind: SoundCue['kind'], team?: string) {
    this.cue = { n: this.cue.n + 1, kind, team };
  }

  /* ================================================================ clocks */

  private schedule() {
    if (this.deadlineTimer) clearTimeout(this.deadlineTimer);
    if (this.clipTimer) clearTimeout(this.clipTimer);
    this.deadlineTimer = this.clipTimer = null;
    const c = this.state.cur;
    if (c?.phase === 'ready' && c.q.buzzFrom === 'end' && c.clip && c.clip.at !== null && !this.start_) {
      // The clip plays first: the buzzers open by themselves when it is over.
      const over = c.clip.at + (c.q.media?.ms ?? 0) - c.clip.pos;
      this.clipTimer = setTimeout(() => this.openAfterClip(), Math.max(0, over - clockNow()) + 20);
      return;
    }
    const closeAt = pressingEndsAt(this.state);
    if (!c || closeAt === null) return;
    const now = clockNow();
    this.deadlineTimer = setTimeout(() => this.onDeadline(), Math.max(0, Math.min(2 ** 31 - 1, this.listFinalAt(closeAt) - now)));
  }

  private openAfterClip() {
    this.clipTimer = null;
    const c = this.state.cur;
    if (!c || c.phase !== 'ready' || !c.clip || c.clip.at === null || clipPlaying(c, clockNow())) return;
    this.dispatch({ type: 'CLIP', do: 'stop', startAt: 0 }, { keepRedo: true });
    // The host has already said Go: only a dark projector makes the buzzers wait for the host now, never a phone.
    this.beginStart('go', this.screenWhy() === null);
  }

  /** When no press still on its way could change the list: see finalAt in lib/game/referee.ts. */
  private listFinalAt(closeAt: number): number {
    const c = this.state.cur!;
    const pending = this.state.teams.filter((t) => !c.locked.includes(t.id) && !c.buzzes.some((b) => b.team === t.id));
    const waiting = [...this.clients]
      .filter((x) => x.role === 'phone' && x.ws.readyState === WebSocket.OPEN && pending.some((t) => t.id === x.team))
      .map((x) => this.allowanceFor(x));
    return finalAt(closeAt, pending.length, waiting.length ? waiting : [ALLOW.min]);
  }

  private onDeadline() {
    this.deadlineTimer = null;
    const closeAt = pressingEndsAt(this.state);
    if (closeAt === null) return;
    // A phone's connection may have slowed down meanwhile: wait for it as long as its presses may need.
    if (this.listFinalAt(closeAt) > clockNow() + 2) return this.schedule();
    this.closePressing();
  }

  /** Pressing is over: the 1-4 list goes up and the first team answers; or nobody pressed and time is up. */
  private closePressing() {
    const c = this.state.cur;
    if (!c || c.phase !== 'live') return;
    if (!c.buzzes.length) {
      this.setCue('timeup');
      this.dispatch({ type: 'TIME_UP' });
      return;
    }
    const ranked = rank(c.buzzes, this.state.teams.map((t) => t.id));
    const w = ranked[0];
    // A rival whose phone says it pressed first, but whose message the network held up past its allowance
    // (and within the round-trip cap a phone cannot fake): flag it so the host can review the photo finish.
    const buzzes = ranked.map((b, i) => (i > 0 && this.reviewable(b, w.pressAt) ? { ...b, review: true } : b));
    this.setCue('list');
    this.dispatch({ type: 'BUZZ', team: w.team, pressAt: w.pressAt, buzzes, closed: true });
  }

  /** A phone's allowance now: capped by its server-measured round trip, tightened by its real ping lags. */
  private allowanceFor(cl: Client): number {
    return allowance(cl.rttHi, cl.lags);
  }

  /** The buzzer test's lights: far enough ahead for the slowest phone. */
  private armDelay(): number {
    const rtts = [...this.clients].filter((c) => c.role === 'phone' && c.ws.readyState === WebSocket.OPEN).map((c) => c.rtt ?? ARM_UNKNOWN_RTT);
    return Math.round(Math.min(ARM_MAX, Math.max(ARM_MIN, Math.max(0, ...rtts) + 200)));
  }

  /* ================================================================ load check */

  /** What every screen must have drawn to be ready for the question on air. */
  private loadId(): string {
    const c = this.state.cur;
    return c ? `${this.showId}:${c.idx}:${c.q.id}:${c.q.media?.id ?? ''}` : `${this.showId}:-`;
  }

  private why(cl: Client | null, now: number): ReadyWhy | null {
    if (!cl || cl.ws.readyState !== WebSocket.OPEN) return 'offline';
    const r = cl.ready;
    if (r && !r.visible) return 'hidden';
    if (r && now - r.at > READY_TTL) return 'silent';
    // Connected for a while but never drew a frame: the page is open somewhere, not on the screen.
    if (!r) return now - cl.since > READY_TTL ? 'hidden' : 'loading';
    if (r.load !== this.loadId()) return 'loading';
    if (cl.role === 'screen') return !r.started ? 'not-started' : r.media === 'error' ? 'media-error' : r.media === 'loading' ? 'media-loading' : null;
    if (r.clock === null || r.clock > CLOCK_MAX_ERR || cl.rtt === null) return 'clock';
    return cl.rtt > SLOW_RTT ? 'slow' : null;
  }

  private phoneWhy(team: string, now = clockNow()): ReadyWhy | null {
    const cl = this.phoneClient(team);
    if (cl) return this.why(cl, now);
    const row = store.listTeams(this.d).find((t) => t.id === team);
    return row?.device && !row.pairOpen ? 'offline' : 'no-phone';
  }

  /** The projector: any real projector window that is started and showing. */
  private screenWhy(now = clockNow()): ReadyWhy | null {
    const all = [...this.clients].filter((c) => c.role === 'screen' && !c.preview).map((c) => this.why(c, now));
    if (!all.length) return 'offline';
    return all.includes(null) ? null : all[0];
  }

  private readiness(): HostView['ready'] {
    const now = clockNow();
    const c = this.state.cur;
    const first = Object.keys(this.state.history).length === 0;
    if (this.loaded.id !== this.loadId()) this.loaded = { id: this.loadId(), at: now };
    const fresh = now - this.loaded.at < LOAD_WAIT_MS;
    const teams = this.state.teams
      .filter((t) => !c?.locked.includes(t.id))
      .map((t) => {
        const why = this.phoneWhy(t.id, now);
        const dev = this.phoneClient(t.id)?.device;
        // Before the first question every team connects a phone once. After that Go waits only for a phone that
        // is drawing the new question at this moment, and not for long.
        const hold = why === 'no-phone' ? first : (why === 'loading' || why === 'clock') && fresh;
        return { team: t.id, ok: why === null, why, tested: !!dev && this.proved.get(t.id) === dev, hold };
      });
    const sw = this.screenWhy(now);
    return { teams, screen: { ok: sw === null, why: sw }, all: sw === null && teams.every((t) => t.ok), needsTest: first && teams.some((t) => t.ok && !t.tested) };
  }

  /** Twice a second: tell the host and the projector when readiness changes, and stop the clock if the projector goes dark. */
  private watch() {
    const r = this.readiness();
    const sig = JSON.stringify(r);
    if (sig !== this.readySig) {
      this.readySig = sig;
      this.broadcast();
    }
    const c = this.state.cur;
    const now = clockNow();
    // Only the projector can stop the clock: without it nobody sees the question. A phone never does.
    const dark = c?.phase === 'live' && !c.paused && c.armAt !== null && now >= c.armAt && this.state.rules?.autoPause !== false && !!c.needsScreen && AWAY.has(this.screenWhy(now));
    if (!dark) return void (this.darkSince = null);
    this.darkSince ??= now;
    if (now - this.darkSince < DROP_GRACE_SCREEN) return;
    this.darkSince = null;
    this.setCue('timeup');
    this.dispatch({ type: 'PAUSE', by: ['screen'] });
  }

  /* ================================================================ confirmed start */

  /** Go, Resume and Show clue (when it reopens the buzzers) all light the buttons the same, confirmed way. */
  private beginStart(kind: StartKind, force = false): string | null {
    if (this.start_) return 'Starting: waiting for the phones to confirm.';
    const bad = force ? null : this.notYet(kind);
    if (bad) return bad;
    const r = this.readiness();
    this.offerStart({ kind, teams: r.teams.filter((t) => t.ok).map((t) => t.team), screen: r.screen.ok, since: clockNow() });
    return null;
  }

  /** Why this start has to wait, in words for the host; null when it can go. A phone that dropped out is never a reason. */
  private notYet(kind: StartKind): string | null {
    const r = this.readiness();
    const rows = store.listTeams(this.d);
    const bad = holding(r, kind).map((id) =>
      id !== 'screen' ? (rows.find((x) => x.id === id)?.name ?? id)
        : r.screen.why === 'media-loading' ? 'the projector (the file is still loading)'
        : r.screen.why === 'media-error' ? 'the projector (it cannot play this file)' : 'the projector');
    if (bad.length) return `Not ready yet: ${bad.join(', ')}.`;
    return kind === 'go' && r.needsTest ? 'Press Test all buzzers first, so every team proves its button works.' : null;
  }

  private replaysLeft(): number {
    const c = this.state.cur;
    if (!c?.clip) return 0;
    if (c.phase === 'revealed') return 99;
    return Math.max(0, (c.q.replays ?? this.state.rules?.replays ?? 1) - Math.max(0, c.clip.plays - 1));
  }

  private offerStart(o: Pick<Start, 'kind' | 'teams' | 'screen' | 'since'>) {
    const now = clockNow();
    const phones = o.teams.map((t) => this.phoneClient(t)).filter((c): c is Client => !!c);
    const slowest = Math.max(0, ...phones.map((c) => c.rtt ?? ARM_UNKNOWN_RTT));
    const screens = [...this.clients].filter((c) => c.role === 'screen' && !c.preview).map((c) => c.rtt ?? ARM_UNKNOWN_RTT);
    const toScreen = Math.max(0, ...screens) / 2;
    const delay = Math.round(Math.min(ARM_MAX, Math.max(ARM_MIN, slowest + toScreen + 250)));
    // The answers must be in while there is still time to get the question to the projector.
    const decideIn = Math.max(0, delay - toScreen - 60);
    const c = this.state.cur;
    const st: Start = { ...o, id: rid(), confirmed: new Set(), armAt: now + delay, timer: setTimeout(() => this.onStartDeadline(), decideIn) };
    this.start_ = st;
    if (!o.teams.length) return this.commitStart();
    const ms = o.kind === 'clue' || o.kind === 'again' ? this.againMs() : (c?.remaining ?? 0);
    for (const p of phones) this.send(p, { t: 'arm', id: st.id, armAt: st.armAt, ms });
    this.broadcastHosts();
    this.broadcastScreens();
  }

  private onArmed(cl: Client, id: string) {
    const st = this.start_;
    if (!st || st.id !== id || !cl.team || !st.teams.includes(cl.team)) return;
    st.confirmed.add(cl.team);
    if (st.teams.every((t) => st.confirmed.has(t))) this.commitStart();
    else this.broadcastHosts();
  }

  /** The phones that are there have the start time: now, and only now, the question goes out. */
  private commitStart() {
    const st = this.start_;
    if (!st) return;
    clearTimeout(st.timer);
    this.start_ = null;
    const with_ = { armAt: st.armAt, needs: st.teams.filter((t) => st.confirmed.has(t)), screen: st.screen };
    this.setCue('go');
    if (st.kind === 'go') this.dispatch({ type: 'GO', ...with_ });
    else if (st.kind === 'resume') this.dispatch({ type: 'RESUME', ...with_ });
    else this.dispatch({ type: st.kind === 'clue' ? 'CLUE' : 'AGAIN', ms: this.againMs(), ...with_ });
  }

  private againMs() {
    return (this.state.rules?.againSec ?? 30) * 1000;
  }

  /** Some phone has not confirmed in time. One that is there gets another offer; one that is gone is not waited for. */
  private onStartDeadline() {
    const st = this.start_;
    if (!st) return;
    const now = clockNow();
    const here = st.teams.filter((t) => st.confirmed.has(t) || !AWAY.has(this.phoneWhy(t, now)));
    if (here.some((t) => !st.confirmed.has(t)) && now - st.since < START_WAIT_MS) return this.offerStart({ ...st, teams: here });
    this.commitStart();
  }

  private disarm() {
    for (const c of this.clients) if (c.role === 'phone') this.send(c, { t: 'disarm' });
  }

  private cancelStart() {
    if (!this.start_) return;
    clearTimeout(this.start_.timer);
    this.start_ = null;
    this.disarm();
  }

  /* ================================================================ buzzes */

  private handleBuzz(cl: Client, claimed: number, id: string, arm?: number) {
    const team = cl.team!;
    const now = clockNow();
    const c = this.state.cur;
    const ack = (ok: boolean, reason?: string) => this.send(cl, { t: 'buzzAck', id, ok, reason });
    if (!c) return ack(false, 'No question on screen');
    if (c.buzzes.some((b) => b.team === team) && c.phase !== 'revealed') return ack(true); // a retry: already counted
    if (c.phase !== 'live' || c.armAt === null) return ack(false, c.phase === 'ready' ? 'Too early' : 'The buzzers had closed');
    if (c.locked.includes(team)) return ack(false, 'Locked for this question');
    if (now < c.armAt - 150) return ack(false, 'Too early');
    // Left over from an earlier question (or from before a pause): its message was stuck in the network for seconds.
    // No phone sends a press made before its button lit, so without `arm` the press time itself gives it away.
    if (arm !== undefined ? arm !== c.armAt : claimed < c.armAt - STALE_PRESS) return ack(false, 'That press was for an earlier question');
    const A = this.allowanceFor(cl);
    const pressAt = creditPress(claimed, now, c.armAt, A);
    // A press made just before the clock stopped, and still on its way then, counts.
    if (c.paused ? pressAt > (c.pausedAt ?? 0) : pressAt > (pressingEndsAt(this.state) ?? 0)) return ack(false, c.paused ? 'The clock was stopped' : "Time's up");
    const rec: BuzzRec = { team, pressAt, recvAt: now, rtt: cl.rttHi };
    if (Number.isFinite(claimed) && claimed < now - A) rec.claimedAt = claimed; // kept for the photo-finish review
    ack(true);
    if (cl.device) this.proved.set(team, cl.device);
    this.press(rec);
  }

  private press(rec: BuzzRec) {
    this.setCue('buzz', rec.team);
    this.dispatch({ type: 'PRESS', rec });
  }

  /** Who answers next if the team on now is wrong: the next team on the list still allowed to answer. */
  private nextInLine(): string | null {
    const c = this.state.cur;
    if (!c || c.phase !== 'buzzed' || !c.winner || !(this.state.rules?.rebound ?? true)) return null;
    const out = new Set([...c.locked, c.winner.team]);
    return c.buzzes.find((b) => !out.has(b.team) && this.state.teams.some((t) => t.id === b.team))?.team ?? null;
  }

  private reviewable(b: BuzzRec, winnerPress: number): boolean {
    return b.claimedAt !== undefined && !b.manual && b.claimedAt < winnerPress && b.claimedAt >= b.recvAt - allowance(b.rtt);
  }

  /* ================================================================ host commands */

  private command(cl: Client, cmd: Command): string | null {
    const s = this.state;
    const c = s.cur;
    const now = clockNow();
    // Anything that changes the question calls a start that is still being confirmed off.
    if (['load', 'next', 'undo', 'redo', 'undoTo', 'end', 'tiebreak', 'swap', 'testStart', 'reveal', 'pairStep', 'replacePhone', 'resetPhones'].includes(cmd.k)) {
      this.cancelStart();
    }
    switch (cmd.k) {
      case 'load':
        if (s.ended) return 'The show has ended. Reopen it in Setup to play more questions.';
        if (c && c.phase !== 'ready' && c.phase !== 'revealed') return 'Show the answer of the question on air first.';
        if (!s.qs[cmd.idx]) return 'That question is not in the show.';
        this.stopTest();
        this.dispatch({ type: 'LOAD', idx: cmd.idx });
        return null;
      case 'next': {
        if (s.ended) return 'The show has ended. Reopen it in Setup to play more questions.';
        if (c && c.phase === 'ready') return 'This question is loaded: press Go (or click another one in the list).';
        if (c && c.phase !== 'revealed') return 'Show the answer of the question on air first.';
        const i = nextIndex(s);
        if (i === null) return 'Every question has been played.';
        this.stopTest();
        this.dispatch({ type: 'LOAD', idx: i });
        return null;
      }
      case 'go':
        if (s.ended) return 'The show has ended.';
        if (!c || c.phase !== 'ready') return 'Load a question first.';
        this.stopTest();
        if (c.q.buzzFrom === 'end' && c.clip && !c.clip.plays) {
          // Listen first: the same load check as any start, then the clip; the buzzers open when it ends.
          const bad = cmd.force ? null : this.notYet('go');
          if (bad) return bad;
          this.dispatch({ type: 'PLAY', startAt: now + CLIP_LEAD });
          return null;
        }
        if (c.clip && clipPlaying(c, now)) this.dispatch({ type: 'CLIP', do: 'stop', startAt: 0 }, { keepRedo: true });
        return this.beginStart('go', cmd.force);
      case 'clip': {
        if (!c?.clip) return 'This question has no clip.';
        if (cmd.do === 'stop') {
          if (!clipPlaying(c, now)) return 'Nothing is playing.';
        } else {
          if (c.phase === 'buzzed' || c.phase === 'judged') return 'A team is answering. The clip stays stopped.';
          if (c.phase === 'ready' && !c.clip.plays) return 'Press Go to start.';
          if (c.phase === 'live' && (c.paused || c.buzzes.length)) return c.paused ? 'The clock is stopped. Press Resume first.' : 'A team has pressed. The clip stays stopped.';
          if (cmd.do === 'replay' && this.replaysLeft() <= 0) return 'No replays left for this question.';
        }
        this.dispatch({ type: 'CLIP', do: cmd.do, startAt: now + 300 });
        return null;
      }
      case 'mute':
        if (c?.q.media?.kind !== 'video' || c.q.kind !== 'video') return 'No video is loaded.';
        this.dispatch({ type: 'MUTE', muted: cmd.on });
        return null;
      case 'again':
        if (!c || c.phase !== 'closed') return 'The buzzers can open again only after they have closed.';
        if (!s.teams.some((t) => !c.locked.includes(t.id))) return 'Every team has answered. Show the answer.';
        return this.beginStart('again', cmd.force);
      case 'correct':
        // Judged only: the projector keeps the answer hidden until the host shows it.
        if (!c || c.phase !== 'buzzed') return 'Nobody has buzzed.';
        this.dispatch({ type: 'CORRECT' });
        return null;
      case 'wrong':
        if (!c || c.phase !== 'buzzed') return 'Nobody has buzzed.';
        // The next team on the list answers next, without buzzing again.
        this.setCue('wrong', c.winner?.team);
        this.dispatch({ type: 'WRONG', queue: c.buzzes, team: c.winner?.team });
        return null;
      case 'reveal':
        if (!c || c.phase === 'revealed') return 'Nothing to show.';
        if (c.phase === 'ready') return 'Press Go first (or pick another question in the list).';
        this.setCue(c.phase === 'judged' ? 'correct' : 'reveal', c.solvedBy ?? undefined);
        this.dispatch({ type: 'REVEAL', team: c.phase === 'judged' ? (c.solvedBy ?? undefined) : undefined });
        return null;
      case 'pause':
        if (!c || c.phase !== 'live' || c.paused) return 'The clock is not running.';
        // Presses already made stand; the other teams get their remaining seconds after Resume.
        this.dispatch({ type: 'PAUSE' });
        return null;
      case 'resume':
        if (!c || c.phase !== 'live' || !c.paused) return 'The clock is not paused.';
        return this.beginStart('resume', cmd.force);
      case 'closeBuzz':
        if (!c || c.phase !== 'live' || c.paused || c.armAt === null || now < c.armAt) return 'The buzzers are not open.';
        this.closePressing();
        return null;
      case 'swap': {
        if (s.rules?.tieQuestions) return 'Game 3 reserves its spares for sudden death.';
        if (!c || (c.phase !== 'ready' && c.phase !== 'live' && c.phase !== 'closed')) return 'Nothing to replace now.';
        if (c.wrongBy.length || (c.phase === 'live' && !c.paused)) return c.wrongBy.length ? 'A team has already answered this question. Show the answer instead.' : 'Pause first, then swap the question.';
        const used = new Set(s.qs.map((n) => n.id));
        const spare = (s.rules?.tieQuestions ?? store.spareQuestions(this.d)).find((n) => !used.has(n.id));
        if (!spare) return 'No spare questions left. Add one in Settings (round: Spare).';
        if (c.q.round <= 5 && s.rules?.order !== 'mixed') store.swapWithSpare(this.d, c.q.id, spare.id);
        this.bankCache = null;
        this.setCue('take');
        this.dispatch({ type: 'SWAP', idx: c.idx, q: spare });
        return null;
      }
      case 'clue':
        if (!c || (c.phase !== 'live' && c.phase !== 'closed')) return c?.phase === 'buzzed' ? 'A team is answering. Judge it first.' : 'No question is live.';
        if (!c.q.clue) return 'This question has no clue. Add one in Settings.';
        if (c.q.lastClue && c.phase === 'live' && (c.paused || c.buzzes.length)) return 'Wait until the buzzers are open.';
        if (c.clueShown) return 'The clue is already on the projector.';
        if (c.phase === 'closed' && !s.teams.some((t) => !c.locked.includes(t.id))) return 'Every team has answered. Show the answer.';
        if (c.phase === 'closed') return this.beginStart('clue', cmd.force); // reopens the buzzers: confirmed start
        this.setCue('take');
        this.dispatch({ type: 'CLUE', armAt: now, ms: 0 });
        return null;
      case 'addTime':
        if (!c || c.phase === 'revealed') return 'No clock to add time to.';
        this.dispatch({ type: 'ADD_TIME', ms: cmd.sec * 1000 });
        return null;
      case 'adjust':
        if (!s.teams.some((t) => t.id === cmd.team)) return 'Unknown team.';
        this.dispatch({ type: 'ADJUST', team: cmd.team, delta: cmd.delta });
        return null;
      case 'manualBuzz': {
        if (!c || c.phase !== 'live' || c.paused || c.armAt === null || now < c.armAt) return 'Buzzers are not live.';
        if (c.locked.includes(cmd.team)) return 'That team is locked out for this question.';
        if (c.buzzes.some((b) => b.team === cmd.team)) return 'That team has already pressed.';
        this.press({ team: cmd.team, pressAt: now, recvAt: now, rtt: null, manual: true });
        return null;
      }
      case 'overrule': {
        if (!c || c.phase !== 'buzzed' || !c.winner) return 'Nothing to review.';
        if (c.winner.team === cmd.team) return 'That team already has the buzz.';
        if (c.wrongBy.length) return 'A team has already answered. The order cannot change now.';
        const cand = c.buzzes.find((b) => b.team === cmd.team && b.review && b.claimedAt !== undefined);
        if (!cand) return 'That buzz cannot be reviewed.';
        const pressAt = Math.max(cand.claimedAt!, c.armAt ?? cand.claimedAt!);
        const reviewed: BuzzRec = { ...cand, pressAt, ms: Math.max(0, (cand.ms ?? 0) - (cand.pressAt - pressAt)), review: false, reviewed: true };
        const buzzes = [reviewed, ...c.buzzes.filter((b) => b.team !== cmd.team).map((b) => ({ ...b, review: false }))];
        this.setCue('buzz', cmd.team);
        this.dispatch({ type: 'OVERRULE', team: cmd.team, buzzes });
        return null;
      }
      case 'cue':
        this.dispatch({ type: 'CUE', scene: cmd.scene });
        return null;
      case 'take':
        if (!s.preview) return 'Cue a scene first.';
        if (this.blocksLive(s.preview)) return 'A question is on air. Show its answer before putting that scene on air.';
        this.setCue('take');
        if (s.preview === 'pairing' && s.program !== 'pairing') this.pairTeam = this.firstToPair();
        this.dispatch({ type: 'TAKE' });
        return null;
      case 'scene':
        if (this.blocksLive(cmd.scene)) return 'A question is on air. Show its answer before putting that scene on air.';
        this.setCue('take');
        if (cmd.scene === 'pairing' && s.program !== 'pairing') this.pairTeam = this.firstToPair();
        this.dispatch({ type: 'SCENE', scene: cmd.scene });
        return null;
      case 'pairStep': {
        if (cmd.team !== null && !store.listTeams(this.d).some((t) => t.id === cmd.team)) return 'Unknown team.';
        if (s.program !== 'pairing' && c && c.phase !== 'ready' && c.phase !== 'revealed') return 'A question is on air. Show its answer before connecting buzzers.';
        this.stopTest();
        this.pairTeam = cmd.team;
        if (s.program !== 'pairing') this.dispatch({ type: 'SCENE', scene: 'pairing' });
        else this.broadcast();
        return null;
      }
      case 'autopilot':
        this.dispatch({ type: 'AUTOPILOT', on: cmd.on });
        return null;
      case 'break':
        if (this.blocksLive('break')) return 'A question is on air. Show its answer before going to a break.';
        this.dispatch({ type: 'BREAK', minutes: cmd.minutes });
        return null;
      case 'end':
        if (c && c.phase !== 'ready' && c.phase !== 'revealed') return 'Show the answer of the question on air first.';
        this.dispatch({ type: 'END' });
        return null;
      case 'reopen':
        this.dispatch({ type: 'REOPEN' });
        return null;
      case 'tiebreak': {
        if (s.ended) return 'Reopen the show first.';
        if (c && c.phase !== 'ready' && c.phase !== 'revealed') return 'Show the answer of the question on air first.';
        const used = new Set(s.qs.map((n) => n.id));
        const spare = (s.rules?.tieQuestions ?? store.spareQuestions(this.d)).find((n) => !used.has(n.id));
        if (!spare) return 'No spare questions left. Add one in Settings (round: Spare).';
        this.stopTest();
        this.dispatch({ type: 'TIEBREAK', q: spare });
        this.dispatch({ type: 'LOAD', idx: this.state.qs.length - 1 });
        return null;
      }
      case 'undo':
        return this.undo();
      case 'redo':
        return this.redo();
      case 'undoTo':
        return this.undoTo(cmd.seq);
      case 'testStart':
        if (c && c.phase !== 'ready' && c.phase !== 'revealed') return 'Not while a question is on air.';
        this.pairTeam = null; // the test and what follows show all teams together, without QR codes
        this.test = { active: true, startedAt: now + this.armDelay(), results: {} };
        this.broadcast();
        return null;
      case 'testStop':
        this.test = { ...this.test, active: false };
        this.broadcast();
        return null;
      case 'replacePhone':
        store.openPairing(this.d, cmd.team);
        delete this.test.results[cmd.team]; // the next phone has to pass the press test itself
        if (s.program === 'pairing') this.pairTeam = cmd.team; // its QR code comes up for the new phone
        this.pairFails.clear();
        for (const x of this.clients) if (x.role === 'phone' && x.team === cmd.team) this.kick(x, { t: 'replaced' });
        store.audit(this.d, 'host', `Freed the buzzer slot of ${cmd.team}`);
        this.broadcast();
        return null;
      case 'resetPhones':
        for (const t of store.listTeams(this.d)) store.openPairing(this.d, t.id);
        this.stopTest();
        this.test.results = {};
        this.proved.clear();
        this.pairFails.clear();
        for (const x of [...this.clients]) if (x.role === 'phone') this.kick(x, { t: 'replaced' });
        store.audit(this.d, 'host', 'Reset all phones for a new pairing');
        // The first team's QR code comes up at once, unless a question is on air: then the show goes on.
        this.pairTeam = this.firstToPair();
        if (s.program !== 'pairing' && (!c || c.phase === 'ready' || c.phase === 'revealed') && !s.ended) this.dispatch({ type: 'SCENE', scene: 'pairing' });
        else this.broadcast();
        return null;
      case 'volume':
        this.volume = cmd.value;
        this.clipVolume = cmd.clips;
        store.setSetting(this.d, 'clip_volume', String(cmd.clips));
        this.muted = cmd.muted;
        store.setSetting(this.d, 'volume', String(cmd.value));
        store.setSetting(this.d, 'muted', cmd.muted ? '1' : '0');
        this.broadcast();
        return null;
    }
  }

  private lastUndoable(): store.EventRow | undefined {
    for (let i = this.events.length - 1; i >= 0; i--) {
      const e = this.events[i];
      if (!e.undone && UNDOABLE.has(e.ev.type)) return e;
    }
    return undefined;
  }

  /**
   * After an undo or redo. If that brings a live question back (for example a buzz was undone), hold its clock with
   * the time it had at the moment of the undone step, so nobody loses seconds; the host presses Resume.
   * If the question was live before and still is (an undone "+5 s"), the clock simply keeps running.
   */
  private afterTimeTravel(refAt: number | null) {
    const before = this.state.cur;
    const wasLive = !!before && before.phase === 'live' && !before.paused;
    this.clearLive();
    this.rebuild();
    const c = this.state.cur;
    if (c && c.phase !== 'ready' && c.phase !== 'revealed') this.stopTest();
    if (c && c.phase === 'live' && !c.paused && c.endsAt !== null && !(wasLive && before?.q.id === c.q.id)) {
      const at = refAt ?? clockNow();
      this.dispatch({ type: 'HOLD', remaining: Math.max(3000, c.endsAt - at) }, { keepRedo: true });
    } else if (!this.holdIntro()) {
      this.after();
    }
  }

  /**
   * Undoing the 1-4 list means "let them press again": the presses that made it go too. (Redo needs only the
   * list itself: it carries every press.)
   */
  private pressesBefore(e: store.EventRow): number[] {
    if (e.ev.type !== 'BUZZ') return [];
    const ids: number[] = [];
    for (let i = this.events.indexOf(e) - 1; i >= 0; i--) {
      const x = this.events[i];
      if (x.undone) continue;
      if (x.ev.type === 'GO' || x.ev.type === 'LOAD' || x.ev.type === 'AGAIN' || (x.ev.type === 'CLUE' && x.ev.ms > 0)) break;
      if (x.ev.type === 'PRESS') ids.push(x.id);
    }
    return ids;
  }

  private undo(): string | null {
    const e = this.lastUndoable();
    if (!e) return 'Nothing to undo.';
    store.setUndone(this.d, [e.id, ...this.pressesBefore(e)], true);
    this.redoStack.push(e.id);
    this.afterTimeTravel(e.at);
    return null;
  }

  private redo(): string | null {
    const id = this.redoStack.pop();
    if (id === undefined) return 'Nothing to redo.';
    store.setUndone(this.d, [id], false);
    this.afterTimeTravel(null);
    return null;
  }

  private undoTo(seq: number): string | null {
    const evs = this.events.filter((e) => e.seq > seq && !e.undone && (UNDOABLE.has(e.ev.type) || e.ev.type === 'PRESS'));
    if (!evs.length) return 'Nothing after that step to undo.';
    store.setUndone(this.d, evs.map((e) => e.id), true);
    this.redoStack = [];
    this.afterTimeTravel(evs[0].at);
    return null;
  }

  /* ================================================================ admin hooks */

  /** Called by admin routes after questions, rules or teams change: the running show picks the change up. */
  refreshData() {
    this.bankCache = null;
    if (!this.state.started || this.state.rules?.tieQuestions) return this.broadcast();
    const tiebreaks = this.state.qs.filter((n) => n.round === 6);
    const qs = [...store.gameQuestions(this.d), ...tiebreaks];
    if (JSON.stringify(qs) !== JSON.stringify(this.state.qs)) this.dispatch({ type: 'QUESTIONS', qs });
    const rules: Rules = store.getRules(this.d);
    if (JSON.stringify(rules) !== JSON.stringify(this.state.rules)) this.dispatch({ type: 'RULES', rules });
    this.broadcast();
  }

  /** Switches to another show (a new one, or a reset). */
  switchShow(id: number) {
    store.setCurrentShow(this.d, id);
    this.test = { active: false, startedAt: null, results: {} };
    this.loadShow(id);
    this.broadcast();
  }

  /** One team's phone must scan again (admin gave the team a new code). */
  kickTeam(team: string) {
    for (const x of this.clients) if (x.role === 'phone' && x.team === team) this.kick(x, { t: 'replaced' });
    this.broadcast();
  }

  /** After "Sign out everywhere": drop every open host connection whose session is no longer valid. */
  revalidateHosts() {
    for (const c of [...this.clients]) if ((c.role === 'host' || c.role === 'screen') && !readSession(this.d, c.token)) this.kick(c, { t: 'denied', message: 'Please sign in again.' });
  }

  /** Every phone must scan again (admin "Forget all phones"). */
  dropPhones() {
    for (const x of this.clients) if (x.role === 'phone') this.kick(x, { t: 'replaced' });
    this.broadcast();
  }

  summary() {
    return { showId: this.showId, started: this.state.started, ended: this.state.ended, program: this.state.program, clients: [...this.clients].filter((x) => x.role === 'screen' && !x.preview).length, played: Object.keys(this.state.history).length, total: this.state.qs.length, onAir: !!this.state.cur && this.state.cur.phase !== 'ready' && this.state.cur.phase !== 'revealed' };
  }

  /** Scenes that would hide a live question (or end the game on phones) wait until its answer is shown. */
  private blocksLive(scene: string): boolean {
    const c = this.state.cur;
    const onAir = !!c && (c.phase === 'live' || c.phase === 'buzzed' || c.phase === 'judged' || c.phase === 'closed');
    return onAir && (scene === 'champions' || scene === 'thanks' || scene === 'break' || scene === 'sudden' || scene === 'round');
  }

  private stopTest() {
    if (this.test.active) this.test = { ...this.test, active: false };
  }

  /* ================================================================ connections */

  attach(wss: WebSocketServer) {
    wss.on('connection', (ws: WebSocket, req: IncomingMessage) => this.onConnect(ws, req));
    this.heartbeat = setInterval(() => {
      for (const c of this.clients) {
        // A host whose sign-in ended (expired, or "Sign out everywhere") is disconnected.
        if ((c.role === 'host' || c.role === 'screen') && !readSession(this.d, c.token)) {
          this.kick(c, { t: 'denied', message: 'Please sign in again.' });
          continue;
        }
        if (!c.alive) {
          c.ws.terminate();
          continue;
        }
        c.alive = false;
        try {
          c.ws.ping();
        } catch {
          /* closing */
        }
      }
    }, 15_000);
    this.pinger = setInterval(() => {
      for (const c of this.clients) {
        // Phones (for judging and lights) and the projector (for lights) are timed by the server itself.
        if ((c.role !== 'phone' && !(c.role === 'screen' && !c.preview)) || c.ws.readyState !== WebSocket.OPEN) continue;
        c.pingAt = clockNow();
        try {
          c.ws.ping();
        } catch {
          /* closing */
        }
      }
    }, 3000);
    this.watcher = setInterval(() => this.watch(), 500);
  }

  stop() {
    if (this.watcher) clearInterval(this.watcher);
    if (this.heartbeat) clearInterval(this.heartbeat);
    if (this.pinger) clearInterval(this.pinger);
    this.clearLive();
    for (const c of this.clients) c.ws.close(1001, 'server restarting');
  }

  private onConnect(ws: WebSocket, req: IncomingMessage) {
    try {
      this.connect(ws, req);
    } catch (e) {
      console.error('connection refused', e);
      try {
        ws.close(1011, 'bad request');
      } catch {
        ws.terminate();
      }
    }
  }

  private connect(ws: WebSocket, req: IncomingMessage) {
    const url = new URL(req.url || '/', 'http://x');
    const role = url.searchParams.get('role') as ClientRole | null;
    const fwd = String(req.headers['x-forwarded-for'] || '').split(',').map((s) => s.trim()).filter(Boolean);
    const cl: Client = { ws, role: 'screen', rtt: null, rttHi: null, rtts: [], lags: [], pingAt: null, since: clockNow(), ready: null, stored: 0, info: String(req.headers['user-agent'] || '').slice(0, 160), ip: fwd.at(-1) || req.socket.remoteAddress || '?', alive: true };

    if (role === 'host') {
      const token = cookieFromHeader(req.headers.cookie);
      const auth = readSession(this.d, token);
      if (!auth) {
        this.sendRaw(ws, { t: 'denied', message: 'Please sign in again.' });
        ws.close(4001, 'auth');
        return;
      }
      cl.role = 'host';
      cl.auth = auth;
      cl.token = token;
    } else if (role === 'phone') {
      const tok = readPhoneToken(url.searchParams.get('token'));
      const team = tok ? store.listTeams(this.d).find((t) => t.id === tok.team) : null;
      if (!tok || !team || team.device !== tok.device) {
        this.sendRaw(ws, { t: 'replaced' });
        ws.close(4002, 'not paired');
        return;
      }
      cl.role = 'phone';
      cl.team = tok.team;
      cl.device = tok.device;
      // The same phone opened twice: keep the newest tab.
      for (const x of this.clients) if (x.role === 'phone' && x.team === cl.team) this.kick(x, { t: 'denied', message: 'This buzzer was opened in another tab.' });
    } else if (role === 'join') {
      cl.role = 'join';
    } else {
      // The projector loads each clip before it is played, so only a signed-in browser (the host laptop) may open it.
      const token = cookieFromHeader(req.headers.cookie);
      if (!readSession(this.d, token)) {
        this.sendRaw(ws, { t: 'denied', message: 'Open the projector from the control room.' });
        ws.close(4001, 'auth');
        return;
      }
      cl.token = token;
      cl.role = 'screen';
      cl.preview = url.searchParams.get('preview') === '1';
    }

    this.clients.add(cl);
    ws.on('pong', () => {
      cl.alive = true;
      if (cl.pingAt === null) return;
      cl.rtts = [...cl.rtts.slice(-4), clockNow() - cl.pingAt];
      cl.pingAt = null;
      const before = cl.rtt;
      const sorted = cl.rtts.slice().sort((a, b) => a - b);
      cl.rtt = sorted[Math.floor(sorted.length / 2)];
      cl.rttHi = sorted[sorted.length - 1];
      const now = clockNow();
      if (before === null || (now - this.statsBroadcastAt > 3000 && Math.abs(before - cl.rtt) > 5)) {
        this.statsBroadcastAt = now;
        this.broadcastHosts();
        this.broadcastScreens();
      }
    });
    ws.on('message', (data, isBinary) => {
      cl.alive = true;
      if (isBinary) return;
      let raw: unknown;
      try {
        raw = JSON.parse(String(data));
      } catch {
        return;
      }
      const msg = ClientMsgSchema.safeParse(raw);
      if (msg.success) this.onMessage(cl, msg.data);
    });
    ws.on('close', () => {
      this.clients.delete(cl);
      if (cl.role === 'phone') this.schedule(); // stop waiting for the presses of a phone that is gone
      if (cl.role === 'phone' || cl.role === 'screen') this.broadcastHosts();
      if (cl.role === 'phone') this.broadcastScreens();
    });
    ws.on('error', () => undefined);

    this.send(cl, { t: 'hello', role: cl.role, build: this.build, s: clockNow() });
    if (cl.role === 'phone' || (cl.role === 'screen' && !cl.preview)) {
      // Measure its round trip at once rather than at the next round of pings.
      cl.pingAt = clockNow();
      try {
        ws.ping();
      } catch {
        /* closing */
      }
    }
    if (cl.role !== 'join') this.sendView(cl);
    if (cl.role === 'phone' || cl.role === 'screen') {
      this.broadcastHosts();
      if (cl.role === 'phone') this.broadcastScreens();
    }
  }

  private onMessage(cl: Client, m: import('./protocol').ClientMsg) {
    switch (m.t) {
      case 'ping': {
        const now = clockNow();
        // The phone stamps each ping with its own server-time estimate: the difference is its real delivery lag.
        if (cl.role === 'phone' && m.e !== undefined && Math.abs(now - m.e) < 30_000) cl.lags = [...cl.lags.slice(-11), now - m.e];
        this.send(cl, { t: 'pong', c: m.c, s: now });
        return;
      }
      case 'stats':
        // Phones' pings are measured by the server itself; a phone's own report is not trusted.
        return;
      case 'ready': {
        if (cl.role !== 'phone' && cl.role !== 'screen') return;
        const was = cl.ready;
        cl.ready = { load: m.load, visible: m.visible, clock: m.clock, started: !!m.started, media: m.media ?? 'none', at: clockNow() };
        if (!was || was.load !== m.load || was.visible !== m.visible || was.started !== !!m.started || was.media !== cl.ready.media) this.watch();
        if (m.stored !== undefined && m.stored !== cl.stored) {
          cl.stored = m.stored;
          this.broadcastHosts();
        }
        return;
      }
      case 'armed':
        if (cl.role === 'phone') this.onArmed(cl, m.id);
        return;
      case 'buzz':
        if (cl.role === 'phone') this.handleBuzz(cl, m.at, m.id, m.arm);
        return;
      case 'test':
        if (cl.role === 'phone' && this.test.active && this.test.startedAt !== null && this.test.results[cl.team!] === undefined) {
          const now = clockNow();
          if (now < this.test.startedAt - 150 || m.at < this.test.startedAt - STALE_PRESS) return;
          this.test.results[cl.team!] = Math.max(0, creditPress(m.at, now, this.test.startedAt, this.allowanceFor(cl)) - this.test.startedAt);
          if (cl.device) this.proved.set(cl.team!, cl.device);
          this.setCue('test', cl.team);
          this.broadcast();
        }
        return;
      case 'pair':
        if (cl.role === 'join') this.pair(cl, m.code, m.device, m.info);
        return;
      case 'cmd': {
        if (cl.role !== 'host') return;
        let message: string | null;
        try {
          message = this.command(cl, m.cmd);
        } catch (e) {
          console.error('command failed', m.cmd, e);
          message = 'Something went wrong. Try again.';
        }
        this.send(cl, { t: 'ack', id: m.id, ok: message === null, message: message ?? undefined });
        return;
      }
    }
  }

  private pair(cl: Client, code: string, device: string, info: string) {
    const now = clockNow();
    const recent = (k: string) => (this.pairFails.get(k) ?? []).filter((t) => now - t < 5 * 60_000);
    const devKey = `d:${device}`;
    const ipKey = `i:${cl.ip}`;
    if (recent(devKey).length >= 8 || recent(ipKey).length >= 60) return this.send(cl, { t: 'pairError', message: 'Too many wrong codes. Wait a few minutes, or ask the host to press "Replace phone".' });
    const team = store.findTeamByCode(this.d, code);
    if (!team) {
      this.pairFails.set(devKey, [...recent(devKey), now]);
      this.pairFails.set(ipKey, [...recent(ipKey), now]);
      return this.send(cl, { t: 'pairError', message: "That code isn't right. Scan your team's QR code on the projector, or check the code under it." });
    }
    if (team.device && team.device !== device && !team.pairOpen) {
      return this.send(cl, { t: 'pairError', message: `${team.name} already have a buzzer phone. If this phone should replace it, ask the host to press "Replace phone".` });
    }
    store.pairDevice(this.d, team.id, device, info);
    // The team's old phone, and this phone's old team (if it scanned a wrong code before), let go.
    for (const x of this.clients) if (x.role === 'phone' && (x.team === team.id) !== (x.device === device)) this.kick(x, { t: 'replaced' });
    if (this.state.program === 'pairing') this.setCue('test', team.id); // the team hears its own buzzer sound
    this.send(cl, { t: 'paired', team: team.id, token: makePhoneToken(team.id, device) });
    this.broadcastHosts();
    this.broadcastScreens();
  }

  private kick(cl: Client, msg: ServerMsg) {
    this.send(cl, msg);
    this.clients.delete(cl);
    if (cl.role === 'phone') this.schedule();
    try {
      cl.ws.close(cl.role === 'host' || cl.role === 'screen' ? 4001 : 4003, 'replaced');
    } catch {
      /* already closed */
    }
  }

  private sendRaw(ws: WebSocket, msg: ServerMsg) {
    if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
  }
  private send(cl: Client, msg: ServerMsg) {
    this.sendRaw(cl.ws, msg);
  }

  /* ================================================================ views */

  private broadcast() {
    this.broadcastScreens();
    this.broadcastHosts();
    this.broadcastPhones();
  }
  private broadcastScreens() {
    const screens = [...this.clients].filter((c) => c.role === 'screen');
    if (!screens.length) return;
    const msg = JSON.stringify({ t: 'view', v: this.screenView() } satisfies ServerMsg);
    for (const c of screens) if (c.ws.readyState === WebSocket.OPEN) c.ws.send(msg);
  }
  private broadcastHosts() {
    const hosts = [...this.clients].filter((c) => c.role === 'host');
    if (!hosts.length) return;
    const byRole = new Map<string, string>();
    for (const c of hosts) {
      const r = c.auth ?? 'host';
      if (!byRole.has(r)) byRole.set(r, JSON.stringify({ t: 'view', v: this.hostView(r) } satisfies ServerMsg));
      if (c.ws.readyState === WebSocket.OPEN) c.ws.send(byRole.get(r)!);
    }
  }
  private broadcastPhones() {
    for (const c of this.clients) if (c.role === 'phone') this.sendView(c);
  }
  private sendView(cl: Client) {
    if (cl.role === 'screen') this.send(cl, { t: 'view', v: this.screenView() });
    else if (cl.role === 'host') this.send(cl, { t: 'view', v: this.hostView(cl.auth ?? 'host') });
    else if (cl.role === 'phone') this.send(cl, { t: 'view', v: this.phoneView(cl.team!) });
  }

  private phoneClient(team: string) {
    return [...this.clients].find((c) => c.role === 'phone' && c.team === team) ?? null;
  }

  private teamViews(): TeamView[] {
    const rows = store.listTeams(this.d);
    const places = new Map(standings(this.state).map((t) => [t.id, t.place]));
    const c = this.state.cur;
    const pressed = new Set((c?.buzzes ?? []).map((b) => b.team));
    const now = clockNow();
    return rows.map((r) => {
      const sc = this.state.teams.find((t) => t.id === r.id);
      const why = this.phoneWhy(r.id, now);
      return {
        id: r.id, name: r.name, color: r.color, ink: r.ink, sound: r.sound,
        score: sc?.score ?? 0, solved: sc?.solved ?? 0, wrong: sc?.wrong ?? 0, place: places.get(r.id) ?? 1,
        streak: sc?.streak ?? 0, best: sc?.best ?? null,
        online: !!this.phoneClient(r.id), locked: !!c?.locked.includes(r.id), pressed: pressed.has(r.id),
        ready: why === null, away: AWAY.has(why),
      };
    });
  }

  private roundInfo(no: number): RoundInfo {
    const s = this.state;
    const cfg = roundCfg(s, no);
    if (no > (s.rules?.rounds.length ?? 5)) return { no, name: cfg.name, kind: 'mixed', hint: 'One more question. The first right answer wins the night.', count: 1, buzzSec: cfg.buzzSec };
    const qs = s.qs.filter((n) => n.round === no);
    const kinds = new Set(qs.map((q) => q.kind));
    const kind = kinds.size === 1 ? [...kinds][0] : cfg.kind === 'mixed' || kinds.size > 1 ? 'mixed' : cfg.kind;
    return { no, name: cfg.name, kind, hint: cfg.hint ?? '', count: qs.length, buzzSec: cfg.buzzSec };
  }

  /** The round a round-intro screen should show: the current one, or the next if this round just finished. */
  private introRound(): RoundInfo | null {
    const s = this.state;
    if (!s.qs.length) return null;
    const c = s.cur;
    if (!c) return this.roundInfo(s.qs[0].round);
    if (c.phase === 'revealed') {
      const ni = nextIndex(s);
      if (ni !== null && s.qs[ni].round !== c.q.round) return this.roundInfo(s.qs[ni].round);
    }
    return this.roundInfo(c.q.round);
  }

  private mediaView(): MediaView | null {
    const c = this.state.cur;
    const m = c?.q.media;
    if (!c || !m) return null;
    return {
      id: m.id, kind: m.kind, url: `${BASE_PATH}/api/media/${m.id}/`, ms: m.ms, startMs: m.startMs, gainDb: m.gainDb, fade: m.fade,
      hideBottom: m.hideBottom && c.phase !== 'revealed', reveal: m.reveal, focusX: m.focusX, focusY: m.focusY,
      at: c.clip?.at ?? null, pos: c.clip?.pos ?? 0, muted: c.clip?.muted ?? m.muted, plays: c.clip?.plays ?? 0, replaysLeft: this.replaysLeft(),
    };
  }

  private gameView(now = clockNow(), forScreen = false): GameView | null {
    const s = this.state;
    const c = s.cur;
    if (!c) return null;
    const cfg = roundCfg(s, c.q.round);
    // Round-robin text is visible for reading before GO. Pauses still cover the question.
    const reading = c.q.topic && s.rules?.tieQuestions && !c.q.media;
    const hidden = forScreen && ((c.phase === 'ready' && !reading && !c.clip?.plays) || (c.phase === 'live' && c.paused));
    const first = c.buzzes[0];
    const pressMs = (b: BuzzRec) => b.ms ?? Math.max(0, b.pressAt - (c.armAt ?? b.pressAt));
    const closing = c.phase === 'live' && c.buzzes.length > 0;
    const inRound = s.qs.filter((n) => n.round === c.q.round);
    return {
      phase: c.phase,
      paused: c.paused,
      armAt: c.armAt,
      endsAt: pressingEndsAt(s),
      remaining: c.remaining,
      buzzMs: buzzMs(s, c.q),
      closing,
      othersMs: othersMs(s),
      pressed: s.teams.filter((t) => c.buzzes.some((b) => b.team === t.id)).map((t) => t.id),
      heldBy: (c.paused && c.heldBy) || [],
      starting: !!this.start_,
      answerEndsAt: c.answerEndsAt,
      answerMs: (s.rules?.answerSec ?? 5) * 1000,
      clue: !c.q.lastClue && c.clueShown && c.q.clue ? c.q.clue : null,
      kind: c.q.kind,
      format: c.q.format,
      category: hidden ? undefined : c.q.category,
      text: hidden ? null : c.q.lastClue
        ? [c.q.text, ...(c.secondShown ? [c.q.clue] : []), ...(c.clueShown ? [c.q.lastClue] : [])].join('\n')
        : c.q.text,
      answer: c.phase === 'revealed' ? { text: c.q.answer, sub: c.q.sub, fact: c.q.fact } : null,
      media: this.mediaView(),
      listening: c.phase === 'ready' && clipPlaying(c, now),
      winner: c.winner,
      // The order stays secret while teams can still press.
      photo: first && c.phase !== 'live' ? c.buzzes.map((b) => ({ team: b.team, pressMs: pressMs(b), gapMs: Math.max(0, pressMs(b) - pressMs(first)) })) : [],
      outcome: c.outcome,
      solvedBy: c.solvedBy,
      wrongBy: c.wrongBy,
      roundNo: c.q.round,
      roundName: c.q.topic ?? cfg.name,
      instruction: c.q.instruction,
      no: c.idx + 1,
      noInRound: inRound.findIndex((n) => n.id === c.q.id) + 1,
      roundTotal: inRound.length,
      tiebreak: c.q.round > (s.rules?.rounds.length ?? 5),
    };
  }

  private stats(): Stats {
    const s = this.state;
    const outcomes = Object.values(s.history);
    let fastest: Stats['fastest'] = null;
    let bestStreak: Stats['bestStreak'] = null;
    for (const t of s.teams) {
      if (t.best !== null && (!fastest || t.best < fastest.ms)) fastest = { team: t.id, ms: t.best };
      if (t.bestStreak > 1 && (!bestStreak || t.bestStreak > bestStreak.n)) bestStreak = { team: t.id, n: t.bestStreak };
    }
    return {
      fastest,
      bestStreak,
      solved: outcomes.filter((o) => o.outcome === 'correct').length,
      unsolved: outcomes.filter((o) => o.outcome === 'nobody').length,
      played: outcomes.length,
    };
  }

  private tie(): string[] {
    const l = this.state.teams.length ? leaders(this.state) : [];
    return l.length > 1 ? l : [];
  }

  screenView(): ScreenView {
    const s = this.state;
    const r = s.rules;
    const teams = store.listTeams(this.d);
    return {
      kind: 'screen',
      program: s.program,
      programSince: s.programSince,
      calm: r?.calmFlashes ?? true,
      volume: this.volume,
      clipVolume: this.clipVolume,
      muted: this.muted,
      sounds: store.getSounds(this.d),
      teams: this.teamViews(),
      round: this.introRound(),
      roundRobin: !!s.qs[0]?.topic,
      rounds: (r?.rounds.map((_, i) => i + 1) ?? [1, 2, 3, 4, 5]).map((no) => ({ no, name: roundCfg(s, no).name, count: s.qs.filter((n) => n.round === no).length })),
      points: { correct: award(s), wrong: r?.wrong ?? 1, rebound: r?.rebound ?? true },
      game: this.gameView(clockNow(), true),
      played: Object.keys(s.history).length,
      total: s.qs.length,
      pairing: teams.map((t) => {
        const showCodes = (s.program === 'pairing' || s.preview === 'pairing') && t.id === this.pairTeam;
        const needsPhone = !t.device || t.pairOpen;
        return { team: t.id, code: showCodes && needsPhone ? t.buzzCode : '', paired: !!t.device, rtt: this.phoneClient(t.id)?.rtt ?? null, test: this.test.results[t.id] ?? null };
      }),
      pairTeam: this.pairTeam,
      load: this.loadId(),
      files: this.files(),
      joinBase: `${PUBLIC_URL}/join/`,
      testActive: this.test.active,
      breakEndsAt: s.breakEndsAt,
      ended: s.ended,
      tie: this.tie(),
      stats: this.stats(),
      cue: this.cue,
    };
  }

  private bankCache: { unfinished: number; spares: ReturnType<typeof store.spareQuestions> } | null = null;
  /** Counts from the question bank that every host view needs; worked out again only when the bank changes. */
  private bank() {
    this.bankCache ??= {
      unfinished: store.questionViews(this.d).filter((q) => q.round >= 1 && q.check.status !== 'ready').length,
      spares: store.spareQuestions(this.d),
    };
    return this.bankCache;
  }

  /** Every file the show needs, the ones still to be played first. */
  private files(): string[] {
    const s = this.state;
    const ids = [...s.qs.filter((q) => !s.history[q.id]), ...s.qs.filter((q) => s.history[q.id])].flatMap((q) => (q.media ? [q.media.id] : []));
    const sounds = Object.values(store.getSounds(this.d)).flatMap((x) => (x?.mode === 'file' && x.mediaId ? [x.mediaId] : []));
    return [...new Set([...ids, ...sounds])].map((id) => `${BASE_PATH}/api/media/${id}/`);
  }

  hostView(role: Role): HostView {
    const s = this.state;
    const c = s.cur;
    const teams = this.teamViews();
    const teamName = (id: string) => teams.find((t) => t.id === id)?.name ?? id;
    const rows = store.listTeams(this.d);
    const devices: DeviceView[] = rows.map((t) => {
      const pc = this.phoneClient(t.id);
      return { team: t.id, code: t.buzzCode, paired: !!t.device, pairOpen: t.pairOpen, online: !!pc, rtt: pc?.rtt ?? null, info: t.deviceInfo, pairedAt: t.pairedAt, test: this.test.results[t.id] ?? null };
    });
    const log: LogItem[] = this.events
      .slice(-120)
      .reverse()
      .map((e) => {
        let text = describe(e.ev, teamName, s);
        let secret: string | undefined;
        // A question loaded but not yet shown: the line without its answer, for the host's private mode.
        if (e.ev.type === 'LOAD') {
          const n = s.qs[e.ev.idx];
          if (n && (!s.history[n.id] || (c?.q.id === n.id && c.phase !== 'revealed'))) {
            secret = text;
            text = `Question ${e.ev.idx + 1} loaded (${KIND_NOUN[n.kind]})`;
          }
        }
        return { seq: e.seq, at: e.at, text, secret, undone: e.undone, undoable: UNDOABLE.has(e.ev.type) && !e.undone, kind: e.ev.type };
      });
    let cur: HostView['cur'] = null;
    if (c) {
      const game = this.gameView()!;
      const first = c.buzzes[0];
      cur = {
        idx: c.idx,
        id: c.q.id,
        kind: c.q.kind,
        text: game.text ?? c.q.text,
        answer: c.q.answer,
        sub: c.q.sub,
        also: c.q.also,
        clue: c.q.lastClue && c.secondShown ? (c.clueShown ? '' : c.q.lastClue) : c.q.clue,
        fact: c.q.fact,
        note: store.getQuestion(this.d, c.q.id)?.note ?? '',
        round: c.q.round,
        roundName: game.roundName,
        buzzFrom: c.q.buzzFrom,
        game,
        buzzes: c.buzzes.map((b) => {
          const ms = (x: BuzzRec) => x.ms ?? Math.max(0, x.pressAt - (c.armAt ?? x.pressAt));
          return {
            team: b.team,
            pressMs: ms(b),
            gapMs: first ? Math.max(0, ms(b) - ms(first)) : 0,
            rtt: b.rtt,
            manual: b.manual,
            review: (b.review && c.phase === 'buzzed' && !c.wrongBy.length) || undefined,
            reviewed: b.reviewed || undefined,
            claimGapMs: b.review && b.claimedAt !== undefined && first ? Math.max(0, first.pressAt - b.claimedAt) : undefined,
          };
        }),
        lockedTeams: c.locked,
        nextInLine: this.nextInLine(),
      };
    }
    const r = s.rules;
    const used = new Set(s.qs.map((n) => n.id));
    const files = this.files();
    const bank = r?.tieQuestions ? {unfinished: 0, spares: r.tieQuestions} : this.bank();
    const screens = [...this.clients].filter((x) => x.role === 'screen' && !x.preview);
    return {
      kind: 'host',
      roundRobin: !!s.qs[0]?.topic,
      role,
      show: { id: this.showId, name: store.listShows(this.d).find((x) => x.id === this.showId)?.name ?? 'Show' },
      teams,
      devices,
      questions: s.qs.map((q, idx) => ({ idx, id: q.id, round: q.round, section: q.format ? r?.rounds[q.round - 1]?.name : undefined, kind: q.kind, text: q.text, answer: q.answer, ms: q.media?.ms ?? 0, outcome: s.history[q.id]?.outcome ?? null, team: s.history[q.id]?.team ?? null })),
      unfinished: bank.unfinished,
      cur,
      next: nextIndex(s),
      program: s.program,
      programSince: s.programSince,
      preview: s.preview,
      pairTeam: this.pairTeam,
      autopilot: s.autopilot,
      log,
      canUndo: !!this.lastUndoable(),
      canRedo: this.redoStack.length > 0,
      test: { active: this.test.active, startedAt: this.test.startedAt },
      ended: s.ended,
      tie: this.tie(),
      spares: bank.spares.filter((n) => !used.has(n.id)).length,
      volume: this.volume,
      clipVolume: this.clipVolume,
      muted: this.muted,
      screens: screens.length,
      files: { stored: Math.min(files.length, Math.max(0, ...screens.map((x) => x.stored))), total: files.length },
      rules: { correct: award(s), wrong: r?.wrong ?? 1, rebound: r?.rebound ?? true, answerSec: r?.answerSec ?? 5, suddenDeath: r?.suddenDeath ?? true },
      round: this.introRound(),
      stats: this.stats(),
      played: Object.keys(s.history).length,
      total: s.qs.length,
      ready: this.readiness(),
      starting: this.start_ ? { kind: this.start_.kind, confirmed: [...this.start_.confirmed], waiting: this.start_.teams.filter((t) => !this.start_!.confirmed.has(t)) } : null,
    };
  }

  phoneView(teamId: string): PhoneView {
    const s = this.state;
    const c = s.cur;
    const teams = this.teamViews();
    const team = teams.find((t) => t.id === teamId) ?? teams[0];
    const tv = (id: string | null | undefined) => {
      const t = teams.find((x) => x.id === id);
      return t ? { id: t.id, name: t.name, color: t.color, ink: t.ink } : null;
    };
    let mode: PhoneView['mode'] = 'waiting';
    let myPressMs: number | null = null;
    let gapMs: number | null = null;
    let queuePos: number | null = null;
    let place: number | null = null;
    if (this.test.active) mode = 'test';
    else if (s.ended) mode = 'result';
    else if (c) {
      const ms = (x: BuzzRec) => x.ms ?? Math.max(0, x.pressAt - (c.armAt ?? x.pressAt));
      const at = c.buzzes.findIndex((b) => b.team === teamId);
      if (at >= 0) {
        myPressMs = ms(c.buzzes[at]);
        // Place and gap stay secret until the list is up.
        if (c.phase !== 'live') {
          place = at + 1;
          gapMs = Math.max(0, myPressMs - ms(c.buzzes[0]));
        }
      }
      if (c.phase === 'buzzed' && c.winner && c.winner.team !== teamId && !c.locked.includes(teamId) && (this.state.rules?.rebound ?? true)) {
        const out = new Set([...c.locked, c.winner.team]);
        const pos = c.buzzes.filter((b) => !out.has(b.team)).findIndex((b) => b.team === teamId);
        if (pos >= 0) queuePos = pos + 1;
      }
      if (c.phase === 'ready') mode = 'waiting';
      else if (c.phase === 'live') mode = c.locked.includes(teamId) ? 'locked' : at >= 0 ? 'pressed' : c.paused ? 'paused' : 'live';
      else if (c.phase === 'buzzed') mode = c.winner?.team === teamId ? 'first' : c.locked.includes(teamId) ? 'locked' : 'late';
      else if (c.phase === 'judged') mode = 'judged';
      else if (c.phase === 'closed') mode = 'closed';
      else mode = 'revealed';
    }
    const game = c ? this.gameView() : null;
    return {
      kind: 'phone',
      team,
      mode,
      load: this.loadId(),
      armAt: c?.armAt ?? null,
      endsAt: pressingEndsAt(s),
      closing: c?.phase === 'live' && c.buzzes.length > 0,
      place,
      answerEndsAt: c?.answerEndsAt ?? null,
      answerMs: (s.rules?.answerSec ?? 5) * 1000,
      roundName: game?.roundName ?? null,
      no: c ? c.idx + 1 : 0,
      total: s.qs.length,
      winner: tv(c?.phase === 'revealed' || c?.phase === 'judged' ? c.solvedBy : c?.winner?.team),
      myPressMs,
      gapMs,
      queuePos,
      queued: !!c?.winner?.queued,
      myRtt: this.phoneClient(teamId)?.rtt ?? null,
      outcome: c?.outcome ?? null,
      answer: c?.phase === 'revealed' ? c.q.answer : null,
      questionKind: c ? (c.q.kind satisfies Kind) : null,
      cooldownMs: s.rules?.cooldownMs ?? 500,
      wrongPoints: s.rules?.wrong ?? 1,
      correctPoints: award(s),
      teamsCount: teams.length,
      testActive: this.test.active,
      testAt: this.test.startedAt,
      testMs: this.test.results[teamId] ?? null,
      ended: s.ended,
    };
  }
}

declare global {
  var __buzzerHub: Hub | undefined;
}
