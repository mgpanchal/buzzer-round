import { db } from '@/lib/db';
import { readQuestionsWorkbook } from '@/lib/excel';
import { liveHub } from '@/lib/hubRef';
import { json } from '@/lib/http';
import { guard } from '@/lib/session';
import { audit, backupNow, importQuestions } from '@/lib/store';

/** POST the .xlsx file as the body. Without ?add=1 it only says what would happen, row by row. */
export async function POST(req: Request) {
  const g = await guard(req);
  if (g) return g;
  const buf = await req.arrayBuffer();
  if (!buf.byteLength || buf.byteLength > 8 * 1024 * 1024) return json({ ok: false, message: 'Choose the filled Excel sheet (.xlsx).' }, 400);
  const d = db();
  const r = await readQuestionsWorkbook(d, buf);
  if (r.error) return json({ ok: false, message: r.error }, 400);
  if (!new URL(req.url).searchParams.has('add')) return json({ ok: true, rows: r.rows.map((x) => ({ row: x.row, kind: x.input?.kind ?? null, text: x.input?.text ?? '', result: x.result, todo: x.todo })) });
  const add = r.rows.filter((x) => x.input && x.result !== 'same');
  if (!add.length) return json({ ok: false, message: 'There is nothing new in this sheet.' }, 400);
  backupNow(d, 'before-import');
  importQuestions(d, add.map((x) => x.input!));
  audit(d, 'host', `Added ${add.length} questions from Excel`);
  liveHub()?.refreshData();
  return json({ ok: true, added: add.length });
}
