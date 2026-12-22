import { db } from '@/lib/db';
import { liveHub } from '@/lib/hubRef';
import { json } from '@/lib/http';
import { DEFAULT_RULES, RulesSchema } from '@/lib/rules';
import { guard } from '@/lib/session';
import { audit, getRules, saveRules } from '@/lib/store';

export async function GET(req: Request) {
  const g = await guard(req, false);
  if (g) return g;
  return json({ ok: true, rules: getRules(db()), defaults: DEFAULT_RULES });
}

export async function PUT(req: Request) {
  const g = await guard(req);
  if (g) return g;
  const parsed = RulesSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    const i = parsed.error.issues[0];
    return json({ ok: false, message: i?.message ?? 'Check the rules.', path: i?.path.join('.') }, 400);
  }
  const d = db();
  saveRules(d, parsed.data);
  audit(d, 'host', 'Saved rules and timers');
  liveHub()?.refreshData();
  return json({ ok: true, rules: getRules(d) });
}
