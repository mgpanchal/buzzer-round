import type { Hub } from './hub';

/** The realtime hub running in this process (set by server.ts). Admin routes tell it when data changes. */
export function liveHub(): Hub | null {
  return (globalThis as { __buzzerHub?: Hub }).__buzzerHub ?? null;
}
