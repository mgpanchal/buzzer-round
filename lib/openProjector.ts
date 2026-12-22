'use client';

/**
 * Opens the projector page in its own window, on the second screen when the browser can tell where that is
 * (Chrome and Edge ask once for "manage windows on all your displays"). Clicking again brings the same window
 * to the front instead of opening another or reloading it.
 * Returns false if the browser blocked the window (pop-ups off): the caller says so.
 */

const URL_PATH = '/buzzer/screen/';
const NAME = 'buzzer-projector';

interface ScreenBox {
  availLeft: number;
  availTop: number;
  availWidth: number;
  availHeight: number;
}

async function secondScreen(): Promise<ScreenBox | null> {
  const w = window as unknown as { getScreenDetails?: () => Promise<{ screens: ScreenBox[]; currentScreen: ScreenBox }> };
  if (typeof w.getScreenDetails !== 'function') return null;
  try {
    // Don't wait long: a window must open soon after the click, or the browser treats it as a pop-up.
    const details = await Promise.race([w.getScreenDetails(), new Promise<null>((r) => setTimeout(() => r(null), 1500))]);
    if (!details) return null;
    return details.screens.find((s) => s !== details.currentScreen) ?? null;
  } catch {
    return null; // permission refused: open it on this screen
  }
}

export async function openProjector(): Promise<boolean> {
  const screen = await secondScreen();
  const features = screen
    ? `popup,left=${screen.availLeft},top=${screen.availTop},width=${screen.availWidth},height=${screen.availHeight}`
    : 'popup,width=1280,height=720';
  // Reuse the projector window if it is already open (an empty name lookup never reloads it).
  const win = window.open('', NAME, features);
  if (!win) return false;
  try {
    if (win.location.href === 'about:blank' || !win.location.pathname.startsWith(URL_PATH)) win.location.href = URL_PATH;
  } catch {
    win.location.href = URL_PATH;
  }
  win.focus();
  return true;
}
