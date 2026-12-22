import { liveHub } from '@/lib/hubRef';
import { json } from '@/lib/http';

export function GET() {
  const hub = liveHub();
  return json({ ok: !!hub, live: hub ? hub.summary().started : false });
}
