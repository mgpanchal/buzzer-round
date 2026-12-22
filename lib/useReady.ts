'use client';

import { useEffect, useRef } from 'react';
import type { ClientMsg } from './protocol';

/**
 * Tells the server, once a second, that this page really has `load` on screen. The report is sent from a drawn
 * frame (requestAnimationFrame), which browsers stop for a hidden tab, a locked phone or another app in front:
 * no drawn frame, no report. Hiding the page is reported at once.
 */
type MediaState = 'none' | 'loading' | 'ready' | 'error';
export function useReady({ load, open, clock, started, media, stored, send }: {
  load: string | null | undefined; open: boolean; clock: () => number | null; started?: boolean;
  /** Projector: is this question's file loaded, and how many of the show's files are on this laptop. */
  media?: MediaState; stored?: number; send: (m: ClientMsg) => boolean;
}) {
  const f = useRef({ clock, send, media, stored });
  useEffect(() => {
    f.current = { clock, send, media, stored };
  });
  useEffect(() => {
    if (!load || !open) return;
    let raf = 0;
    const report = (visible: boolean) => f.current.send({ t: 'ready', load, visible, clock: f.current.clock(), started, media: f.current.media, stored: f.current.stored });
    const drawn = () => {
      // A report still waiting for its frame is left to finish: starting over each second would mean a very slow
      // phone never reports at all, and the clock would stop for a phone that is fine.
      if (raf) return;
      // Two frames: the first may still be painting the previous question.
      raf = requestAnimationFrame(() => {
        raf = requestAnimationFrame(() => {
          raf = 0;
          report(document.visibilityState === 'visible');
        });
      });
    };
    const onVisibility = () => (document.visibilityState === 'visible' ? drawn() : report(false));
    const onHide = () => report(false);
    drawn();
    const t = setInterval(drawn, 1000);
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', onHide);
    return () => {
      clearInterval(t);
      cancelAnimationFrame(raf);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', onHide);
    };
  }, [load, open, started, media]);
}
