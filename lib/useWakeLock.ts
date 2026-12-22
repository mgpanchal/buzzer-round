'use client';

import { useEffect } from 'react';

/**
 * Keeps the laptop screen on (and so the Wi-Fi awake) while the host panel or projector is open. Without it,
 * Windows dims and sleeps after a few idle minutes, and the next click finds no connection.
 * Browsers drop the lock when the tab is hidden, so it is taken again when the page is shown.
 */
export function useWakeLock(enabled = true) {
  useEffect(() => {
    if (!enabled) return;
    type Sentinel = { release: () => Promise<void> };
    const wl = (navigator as Navigator & { wakeLock?: { request: (t: 'screen') => Promise<Sentinel> } }).wakeLock;
    if (!wl) return;
    let lock: Sentinel | null = null;
    let alive = true;
    const take = async () => {
      if (document.visibilityState !== 'visible') return;
      try {
        const l = await wl.request('screen');
        if (alive) lock = l;
        else void l.release();
      } catch {
        /* not allowed right now (battery saver); the next visibility change tries again */
      }
    };
    void take();
    document.addEventListener('visibilitychange', take);
    return () => {
      alive = false;
      document.removeEventListener('visibilitychange', take);
      void lock?.release().catch(() => undefined);
    };
  }, [enabled]);
}
