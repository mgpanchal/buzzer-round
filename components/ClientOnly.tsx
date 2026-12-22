'use client';

import { useSyncExternalStore } from 'react';

const noop = () => () => {};

/** Renders its children only in the browser. The live pages depend on the clock and the URL, so they skip server HTML. */
export default function ClientOnly({ children, fallback = null }: { children: React.ReactNode; fallback?: React.ReactNode }) {
  const client = useSyncExternalStore(noop, () => true, () => false);
  return client ? children : fallback;
}
