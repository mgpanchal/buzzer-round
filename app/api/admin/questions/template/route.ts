import { db } from '@/lib/db';
import { questionsWorkbook } from '@/lib/excel';
import { guard } from '@/lib/session';

/** GET: the empty Excel sheet to fill, or every question with ?all=1. */
export async function GET(req: Request) {
  const g = await guard(req, false);
  if (g) return g;
  const all = new URL(req.url).searchParams.has('all');
  const buf = await questionsWorkbook(db(), !all);
  return new Response(new Uint8Array(buf), { headers: { 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': `attachment; filename="Buzzer_Round_${all ? 'All_Questions' : 'Questions_Template'}.xlsx"`, 'Cache-Control': 'no-store' } });
}
