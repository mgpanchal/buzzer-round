'use client';

import { useEffect, useState } from 'react';

type Sentinel = EventTarget & { release: () => Promise<void> };
type WakeLock = { request: (t: 'screen') => Promise<Sentinel> };

/**
 * Keeps the screen on (and so the Wi-Fi awake) while the host panel, the projector or a buzzer is open. Returns
 * true while the browser really holds the screen on.
 *
 * An iPhone refuses this until the player has touched the page, so asking once when the page opens is not
 * enough: the phone then locks itself after its usual 30 seconds, in the middle of a question. We ask again at
 * every touch until it is granted, and again whenever the page is shown or the browser lets the lock go.
 */
export function useWakeLock(enabled = true): boolean {
  const [held, setHeld] = useState(false);
  useEffect(() => {
    const wl = (navigator as Navigator & { wakeLock?: WakeLock }).wakeLock;
    if (!enabled || !wl) return;
    let lock: Sentinel | null = null;
    let alive = true;
    let retry: ReturnType<typeof setTimeout> | null = null;
    // Must call request() inside the touch itself: that is what the iPhone checks.
    const take = () => {
      if (lock || document.visibilityState !== 'visible') return;
      wl.request('screen').then(
        (l) => {
          if (!alive || lock) return void l.release().catch(() => undefined);
          lock = l;
          setHeld(true);
          l.addEventListener('release', () => {
            if (lock !== l) return;
            lock = null;
            if (!alive) return;
            setHeld(false);
            retry = setTimeout(take, 1000);
          });
        },
        () => undefined, // not allowed yet, or the battery is low: the next touch asks again
      );
    };
    take();
    // A finger counts as a touch when it lifts, not when it lands.
    const touches = ['pointerup', 'touchend', 'click', 'keydown'] as const;
    touches.forEach((e) => window.addEventListener(e, take, { passive: true, capture: true }));
    document.addEventListener('visibilitychange', take);
    return () => {
      alive = false;
      if (retry) clearTimeout(retry);
      touches.forEach((e) => window.removeEventListener(e, take, { capture: true }));
      document.removeEventListener('visibilitychange', take);
      void lock?.release().catch(() => undefined);
    };
  }, [enabled]);
  return held;
}
