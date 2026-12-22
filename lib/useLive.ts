'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ClockSync } from './clock';
import type { ClientMsg, Command, ServerMsg } from './protocol';

/**
 * The live link from a browser: one WebSocket that reconnects by itself and keeps a steady local clock synced
 * to the server (lib/clock.ts: every ping/pong bounds the offset; their intersection is the estimate), so
 * buzz times, lights and countdowns agree everywhere.
 */

/** This browser's steady clock (ms). Same timebase as event.timeStamp, and immune to wall-clock changes. */
export function localNow(): number {
  return performance.timeOrigin + performance.now();
}

/** An event's own timestamp on the steady clock (when the touch happened, even if the page was busy). */
export function eventTime(e: { timeStamp: number }): number {
  const now = localNow();
  const t = performance.timeOrigin + e.timeStamp;
  return Number.isFinite(t) && t <= now + 1 && now - t < 1000 ? Math.min(t, now) : now;
}

export type LiveStatus = 'connecting' | 'open' | 'closed' | 'denied' | 'replaced';

export interface LiveOptions {
  role: 'screen' | 'host' | 'phone' | 'join';
  token?: string | null;
  enabled?: boolean;
  onMessage?: (m: ServerMsg) => void;
  /** Reload the page when the server reports a new build (projector and phones stay current after a deploy). */
  reloadOnNewBuild?: boolean;
  /** Mark this connection as a preview monitor (not counted as the projector). */
  preview?: boolean;
}

export function useLive<V>({ role, token, enabled = true, onMessage, reloadOnNewBuild = true, preview = false }: LiveOptions) {
  const [view, setView] = useState<V | null>(null);
  const [status, setStatus] = useState<LiveStatus>('connecting');
  const [rtt, setRtt] = useState<number | null>(null);
  const [offsetState, setOffsetState] = useState(0);
  const wsRef = useRef<WebSocket | null>(null);
  const sync = useRef(new ClockSync());
  const offset = useRef(0);
  const [syncError, setSyncError] = useState<number | null>(null);
  const acks = useRef(new Map<string, (r: { ok: boolean; message?: string }) => void>());
  const onMsgRef = useRef(onMessage);
  const build = useRef<string | null>(null);
  useEffect(() => {
    onMsgRef.current = onMessage;
  }, [onMessage]);

  const send = useCallback((m: ClientMsg) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(m));
      return true;
    }
    return false;
  }, []);

  /** Server time now (ms), from the synced offset. */
  const serverNow = useCallback(() => localNow() + offset.current, []);
  /** A local steady-clock time (localNow, eventTime) in server time. */
  const toServer = useCallback((local: number) => local + offset.current, []);

  const command = useCallback(
    (cmd: Command) =>
      new Promise<{ ok: boolean; message?: string }>((resolve) => {
        const id = Math.random().toString(36).slice(2, 12);
        const t = setTimeout(() => {
          acks.current.delete(id);
          resolve({ ok: false, message: 'No answer from the server. Check the connection and try again.' });
        }, 6000);
        acks.current.set(id, (r) => {
          clearTimeout(t);
          resolve(r);
        });
        if (!send({ t: 'cmd', id, cmd })) {
          clearTimeout(t);
          acks.current.delete(id);
          resolve({ ok: false, message: 'Not connected right now. It reconnects by itself; try again in a moment.' });
        }
      }),
    [send],
  );

  useEffect(() => {
    if (!enabled) return;
    let stopped = false;
    let attempt = 0;
    let retry: ReturnType<typeof setTimeout> | null = null;
    let pinger: ReturnType<typeof setInterval> | null = null;
    let burst: ReturnType<typeof setTimeout>[] = [];
    let resync: (() => void) | null = null;

    const connect = () => {
      if (stopped) return;
      setStatus('connecting');
      const q = new URLSearchParams({ role });
      if (token) q.set('token', token);
      if (preview) q.set('preview', '1');
      const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/buzzer/ws?${q}`);
      wsRef.current = ws;
      let lastPong = localNow();
      const ping = () => {
        if (ws.readyState !== WebSocket.OPEN) return;
        // No answer for 10 s: the link is dead even if the browser has not noticed (Wi-Fi roaming). Reconnect.
        if (localNow() - lastPong > 10_000) {
          ws.close();
          return;
        }
        // c: our clock; e: our estimate of the server's clock, so the server can measure our real delivery lag.
        const c = localNow();
        ws.send(JSON.stringify({ t: 'ping', c, e: sync.current.ready ? c + sync.current.offset : undefined } satisfies ClientMsg));
      };
      const burstNow = () => {
        burst.forEach(clearTimeout);
        burst = [0, 120, 240, 360, 480, 700].map((d) => setTimeout(ping, d));
      };
      resync = burstNow;

      ws.onopen = () => {
        if (wsRef.current !== ws) return;
        lastPong = localNow();
        attempt = 0;
        setStatus('open');
        burstNow();
        pinger = setInterval(ping, 4000);
      };
      ws.onmessage = (e) => {
        if (wsRef.current !== ws) return;
        lastPong = localNow();
        let m: ServerMsg;
        try {
          m = JSON.parse(e.data as string);
        } catch {
          return;
        }
        if (m.t === 'pong') {
          const jumped = sync.current.add(m.c, m.s, localNow());
          offset.current = sync.current.offset;
          setOffsetState(Math.round(offset.current));
          setRtt(sync.current.rtt === null ? null : Math.round(sync.current.rtt));
          setSyncError(Math.round(sync.current.error));
          // Our clock jumped (the phone slept, or its time changed): re-sync quickly.
          if (jumped) burstNow();
          return;
        }
        if (m.t === 'hello') {
          if (!sync.current.ready) {
            offset.current = m.s - localNow();
            setOffsetState(Math.round(offset.current));
          }
          if (reloadOnNewBuild && build.current && build.current !== m.build && !m.build.startsWith('dev')) location.reload();
          build.current = m.build;
          return;
        }
        if (m.t === 'view') setView(m.v as V);
        if (m.t === 'ack') {
          acks.current.get(m.id)?.({ ok: m.ok, message: m.message });
          acks.current.delete(m.id);
        }
        if (m.t === 'denied') setStatus('denied');
        if (m.t === 'replaced') setStatus('replaced');
        onMsgRef.current?.(m);
      };
      ws.onclose = (e) => {
        if (wsRef.current !== ws) return; // an old socket closing after a newer one took over: leave its timers alone
        if (pinger) clearInterval(pinger);
        burst.forEach(clearTimeout);
        wsRef.current = null;
        if (stopped) return;
        if (e.code === 4001 || e.code === 4002 || e.code === 4003) {
          setStatus((s) => (s === 'open' || s === 'connecting' ? (e.code === 4001 ? 'denied' : 'replaced') : s));
          return;
        }
        setStatus('closed');
        attempt++;
        retry = setTimeout(connect, Math.min(5000, 400 * 2 ** Math.min(attempt, 4)));
      };
      ws.onerror = () => ws.close();
    };
    connect();

    const wake = () => {
      if (document.visibilityState !== 'visible') return;
      // Back from sleep: the steady clock may have paused, so re-sync at once.
      if (wsRef.current?.readyState === WebSocket.OPEN) resync?.();
      // Coming back from a sleeping phone or laptop: reconnect at once instead of waiting for the backoff.
      if (!wsRef.current || wsRef.current.readyState > 1) {
        if (retry) clearTimeout(retry);
        if (pinger) clearInterval(pinger);
        burst.forEach(clearTimeout);
        attempt = 0;
        connect();
      }
    };
    document.addEventListener('visibilitychange', wake);
    window.addEventListener('online', wake);
    return () => {
      stopped = true;
      document.removeEventListener('visibilitychange', wake);
      window.removeEventListener('online', wake);
      if (retry) clearTimeout(retry);
      if (pinger) clearInterval(pinger);
      burst.forEach(clearTimeout);
      wsRef.current?.close();
    };
  }, [role, token, enabled, reloadOnNewBuild, preview]);

  /** How far off our idea of the server's clock can be (ms); null until a few pings have come back. */
  const clockError = useCallback(() => (sync.current.count >= 3 ? Math.round(sync.current.error) : null), []);

  return { view, status, rtt, send, command, serverNow, toServer, clockError, offset: offsetState, syncError };
}

/**
 * The local steady-clock time, refreshed every `ms` (for countdowns) and exactly at each `wakeAt` (local
 * times: the moment the lights come on), so nothing waits for the next tick. Add the live offset for server time.
 */
export function useTick(ms = 100, wakeAt: (number | null | undefined)[] = []): number {
  const [now, set] = useState(() => localNow());
  useEffect(() => {
    const t = setInterval(() => set(localNow()), ms);
    return () => clearInterval(t);
  }, [ms]);
  const key = wakeAt.map((w) => (w == null ? '' : Math.round(w))).join(',');
  useEffect(() => {
    const ts = key
      .split(',')
      .filter(Boolean)
      .map(Number)
      .map((at) => at - localNow())
      .filter((d) => d > 0 && d < 60_000)
      .map((d) => setTimeout(() => set(localNow()), d + 1));
    return () => ts.forEach(clearTimeout);
  }, [key]);
  return now;
}
