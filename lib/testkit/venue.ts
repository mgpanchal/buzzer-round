import { EventEmitter } from 'node:events';
import type { IncomingMessage } from 'node:http';
import type { DatabaseSync } from 'node:sqlite';
import type { WebSocket, WebSocketServer } from 'ws';
import { makePhoneToken, makeSession } from '../auth';
import { ClockSync, setClockSource } from '../clock';
import { openDb } from '../db';
import type { GameState } from '../game/engine';
import { oneWay, type Link, type Rng } from '../game/netsim';
import { Hub } from '../hub';
import type { ClientMsg, Command, HostView, PhoneView, ScreenView, ServerMsg } from '../protocol';
import * as store from '../store';
import { fillBank } from './bank';

/**
 * A virtual venue for testing the REAL hub: fake WebSockets carried over a simulated network (per-direction
 * delays, jitter, spikes, loss, TCP in-order delivery), phones with their own drifting clocks running the real
 * clock sync, a host laptop and a projector. Time is virtual (vitest fake timers drive Date and the hub clock).
 */

const LOOPBACK: Link = { up: 1, down: 1, jitter: 0.5, spikeP: 0, spike: [0, 0], lossP: 0 };

/** The server end of a fake socket. */
class FakeSocket extends EventEmitter {
  readyState = 1;
  constructor(private dev: Device) {
    super();
  }
  send(data: string) {
    if (this.readyState !== 1) return;
    this.dev.venue.onSend?.(this.dev, String(data));
    this.dev.fromServer(String(data));
  }
  ping() {
    if (this.readyState === 1) this.dev.serverPing(this);
  }
  close() {
    if (this.readyState !== 1) return;
    this.readyState = 3;
    setTimeout(() => this.emit('close'), 0);
  }
  /** The server gave up on a link that went quiet: the real page notices and connects again by itself. */
  terminate() {
    this.close();
    this.dev.dropped(this);
  }
}

export type Role = 'phone' | 'host' | 'screen';

export class Device {
  sock: FakeSocket | null = null;
  sync = new ClockSync();
  view: PhoneView | ScreenView | HostView | null = null;
  acks = new Map<string, { ok: boolean; message?: string }>();
  buzzAcks = new Map<string, { ok: boolean; reason?: string }>();
  received: ServerMsg[] = [];
  private lastUp = 0;
  private lastDown = 0;
  private pinger: ReturnType<typeof setInterval> | null = null;
  private redial: ReturnType<typeof setTimeout> | null = null;
  onView?: (v: PhoneView | ScreenView | HostView, d: Device) => void;
  /** a network blip: nothing gets through until this true time */
  blipUntil = 0;
  /** the page is on screen (a hidden page says so once, then goes quiet, like a real one) */
  visible = true;
  /** the page is frozen: the connection looks open, but nothing on it runs. What arrives meanwhile waits for it. */
  private asleep = false;
  private inbox: ServerMsg[] = [];
  get frozen() {
    return this.asleep;
  }
  set frozen(on: boolean) {
    this.asleep = on;
    if (!on) for (const m of this.inbox.splice(0)) this.receive(m);
  }
  /** projector only: the clip or picture is loaded */
  media: 'none' | 'loading' | 'ready' | 'error' = 'ready';
  /** projector only: Start was clicked */
  started = true;
  /** phones: the start time the server offered (the button lights by itself at armAt) */
  offer: { id: string; armAt: number; ms: number } | null = null;
  private reporter: ReturnType<typeof setInterval> | null = null;

  constructor(
    public venue: Venue,
    public role: Role,
    public link: Link,
    public team: string | null = null,
    public skew = 0,
    public driftPpm = 0,
  ) {}

  /** This device's own clock (drifting, offset) at true time t. */
  local(t = Date.now()) {
    return t + this.skew + this.driftPpm * 1e-6 * (t - 1e12);
  }
  /** Its estimate of the server clock at true time t. */
  est(t = Date.now()) {
    return this.local(t) + this.sync.offset;
  }

  connect() {
    const sock = new FakeSocket(this);
    this.sock = sock;
    const q = new URLSearchParams({ role: this.role });
    if (this.role === 'phone') q.set('token', makePhoneToken(this.team!, `dev-${this.team}-0001`));
    const headers: Record<string, string> = { 'user-agent': `venue-${this.role}` };
    if (this.role !== 'phone') headers.cookie = `bzr_session=${encodeURIComponent(this.venue.hostToken)}`;
    const req = { url: `/buzzer/ws?${q}`, headers, socket: { remoteAddress: '10.0.0.9' } } as unknown as IncomingMessage;
    this.venue.wss.emit('connection', sock as unknown as WebSocket, req);
    if (this.role === 'phone') {
      for (const d of [0, 120, 240, 360, 480, 700]) setTimeout(() => this.ping(), d);
      this.pinger = setInterval(() => this.ping(), 4000);
    }
    if (this.role !== 'host') this.reporter = setInterval(() => this.report(), 1000);
  }

  /** "This name is on my screen", as the real page sends it from a drawn frame. */
  report() {
    if (this.frozen || !this.view || !this.visible) return;
    const load = (this.view as PhoneView | ScreenView).load;
    this.up({ t: 'ready', load, visible: true, clock: this.role === 'screen' ? 0 : this.sync.count >= 3 ? Math.round(this.sync.error) : null, started: this.role === 'screen' ? this.started : undefined, media: this.role === 'screen' ? this.media : undefined });
  }
  hide() {
    this.visible = false;
    if (this.view) this.up({ t: 'ready', load: (this.view as PhoneView).load, visible: false, clock: null });
  }
  show() {
    this.visible = true;
    this.report();
  }

  /** The lights as this phone sees them: from the game view, or from the start it has confirmed. */
  lights(): { armAt: number; endsAt: number } | null {
    const v = this.view as PhoneView | null;
    if (!v) return null;
    if (v.mode === 'live' && v.armAt !== null) return { armAt: v.armAt, endsAt: v.endsAt ?? Infinity };
    if (this.offer && (v.mode === 'waiting' || v.mode === 'paused' || v.mode === 'closed')) return { armAt: this.offer.armAt, endsAt: this.offer.armAt + this.offer.ms };
    return null;
  }
  /** A finger touches the button now. Returns the press time it claims, or null if the button was dark. */
  press(delay = 0): number | null {
    const l = this.lights();
    const est = this.est();
    if (this.frozen || !this.visible || !l || est < l.armAt || est >= l.endsAt + 250) return null;
    this.up({ t: 'buzz', at: est, id: `${this.team}:${l.armAt}`, arm: l.armAt }, delay);
    return est;
  }

  /** The page redials once a second, as soon as it runs again and the network lets it. */
  dropped(sock: FakeSocket) {
    if (this.sock !== sock) return;
    this.disconnect();
    const redial = () => {
      if (this.sock) return;
      if (this.frozen || !this.visible || this.blipUntil > Date.now()) this.redial = setTimeout(redial, 1000);
      else this.connect();
    };
    this.redial = setTimeout(redial, 800);
  }

  disconnect() {
    if (this.redial) clearTimeout(this.redial);
    this.redial = null;
    if (this.pinger) clearInterval(this.pinger);
    this.pinger = null;
    if (this.reporter) clearInterval(this.reporter);
    this.reporter = null;
    this.offer = null;
    this.inbox = [];
    if (this.sock && this.sock.readyState === 1) {
      this.sock.readyState = 3;
      this.sock.emit('close');
    }
    this.sock = null;
  }

  private delay(dir: 'up' | 'down'): number {
    const now = Date.now();
    const start = Math.max(now, this.blipUntil);
    let at = start + oneWay(this.link, dir, start, this.venue.r);
    // TCP: one connection delivers in order.
    if (dir === 'up') at = this.lastUp = Math.max(at, this.lastUp);
    else at = this.lastDown = Math.max(at, this.lastDown);
    return at - now;
  }

  /** Send a message to the server over the simulated network. */
  up(m: ClientMsg, extraDelay = 0) {
    const sock = this.sock;
    if (!sock) return false;
    const go = () => {
      const d = this.delay('up');
      setTimeout(() => {
        if (sock.readyState !== 1) return;
        this.venue.onArrive?.(this, m, Date.now());
        sock.emit('message', Buffer.from(JSON.stringify(m)), false);
      }, d);
    };
    if (extraDelay > 0) setTimeout(go, extraDelay);
    else go();
    return true;
  }

  fromServer(data: string) {
    const d = this.delay('down');
    setTimeout(() => this.receive(JSON.parse(data) as ServerMsg), d);
  }

  serverPing(sock: FakeSocket) {
    const d1 = this.delay('down');
    setTimeout(() => {
      const d2 = this.delay('up');
      setTimeout(() => sock.readyState === 1 && sock.emit('pong'), d2);
    }, d1);
  }

  ping() {
    if (!this.sock || this.frozen) return;
    const c = this.local();
    this.up({ t: 'ping', c, e: this.sync.ready ? c + this.sync.offset : undefined });
  }

  private receive(m: ServerMsg) {
    if (this.frozen) return void this.inbox.push(m);
    this.received.push(m);
    if (m.t === 'arm' && this.visible) {
      this.offer = m;
      this.up({ t: 'armed', id: m.id }, 16); // answered from the next drawn frame
    }
    if (m.t === 'disarm') this.offer = null;
    if (this.received.length > 50) this.received.splice(0, this.received.length - 50);
    if (m.t === 'pong') this.sync.add(m.c, m.s, this.local());
    else if (m.t === 'view') {
      const fresh = (this.view as PhoneView | null)?.load !== (m.v as PhoneView).load;
      if (m.v.kind === 'phone' && m.v.mode !== 'waiting' && m.v.mode !== 'paused' && m.v.mode !== 'closed') this.offer = null;
      if (fresh && this.role !== 'host') setTimeout(() => this.report(), 33);
      this.view = m.v as PhoneView | ScreenView | HostView;
      this.onView?.(this.view, this);
    } else if (m.t === 'ack') this.acks.set(m.id, { ok: m.ok, message: m.message });
    else if (m.t === 'buzzAck') this.buzzAcks.set(m.id, { ok: m.ok, reason: m.reason });
  }
}

let cmdN = 0;

export interface VenueOptions {
  /** Fills the question bank (default: 10 questions of each type). */
  bank?: (d: DatabaseSync) => void;
  phoneLinks: Link[];
  teams?: string[];
  clocks?: { skew: number; driftPpm: number }[];
  hostLink?: Link;
  /** Reuse a database: the same show after a server restart. */
  db?: ReturnType<typeof openDb>;
}

export class Venue {
  d: ReturnType<typeof openDb>;
  wss = new EventEmitter();
  hub: Hub;
  hostToken: string;
  phones: Device[];
  host: Device;
  screen: Device;
  onArrive?: (from: Device, m: ClientMsg, at: number) => void;
  /** Every message the hub sends, at the moment it sends it (to check what each screen may see). */
  onSend?: (to: Device, data: string) => void;

  constructor(
    public r: Rng,
    o: VenueOptions,
  ) {
    this.d = o.db ?? openDb(':memory:');
    setClockSource(() => Date.now());
    if (!o.db) (o.bank ?? fillBank)(this.d);
    const teams = o.teams ?? store.listTeams(this.d).map((t) => t.id);
    for (const t of teams) store.pairDevice(this.d, t, `dev-${t}-0001`, 'venue phone');
    this.hostToken = makeSession(this.d, 'host');
    this.hub = new Hub(this.d, 'venue');
    this.hub.attach(this.wss as unknown as WebSocketServer);
    this.host = new Device(this, 'host', o.hostLink ?? LOOPBACK);
    this.screen = new Device(this, 'screen', o.hostLink ?? LOOPBACK);
    this.phones = teams.map((t, i) => new Device(this, 'phone', o.phoneLinks[i % o.phoneLinks.length], t, o.clocks?.[i]?.skew ?? 0, o.clocks?.[i]?.driftPpm ?? 0));
    this.host.connect();
    this.screen.connect();
    for (const p of this.phones) p.connect();
  }

  get state(): GameState {
    return (this.hub as unknown as { state: GameState }).state;
  }
  /** The allowance the hub gives a team's phone now. */
  allowance(team: string): number {
    const h = this.hub as unknown as { phoneClient(t: string): unknown; allowanceFor(c: unknown): number };
    const c = h.phoneClient(team);
    return c ? h.allowanceFor(c) : 1000;
  }
  hostView(): HostView {
    return (this.hub as unknown as { hostView(r: string): HostView }).hostView('host');
  }

  /** Send a host command; returns its id (the ack lands in host.acks once the network delivers it). */
  cmd(c: Command): string {
    const id = `c${++cmdN}`;
    this.host.up({ t: 'cmd', id, cmd: c });
    return id;
  }

  stop() {
    for (const p of this.phones) p.disconnect();
    this.host.disconnect();
    this.screen.disconnect();
    this.hub.stop();
  }
}
