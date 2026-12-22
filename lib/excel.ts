import ExcelJS from 'exceljs';
import type { DatabaseSync } from 'node:sqlite';
import { standings, type GameState } from './game/engine';
import { checkQuestion, emptyQuestion, fmtTime, KIND_LABEL, KINDS, plain, QuestionInputSchema, type QuestionInput } from './questions';
import { getRules, listMedia, listQuestions, listTeams, publicMedia } from './store';

/** Excel in and out: the questions sheet, reading a filled one row by row, and the results of a show. */

const HEAD = { font: { bold: true, color: { argb: 'FF3A2600' } }, fill: { type: 'pattern' as const, pattern: 'solid' as const, fgColor: { argb: 'FFFFD166' } } };
const COLS: [string, number][] = [
  ['Round (1-5 or Spare)', 20], ['Type', 12], ['Question on the projector', 52], ['Correct answer', 28], ['Line under the answer', 30], ['Also right (separate with ;)', 34],
  ['Clue', 30], ['Fun fact', 44], ['Host note', 34], ['File name', 26], ['Starts at (m:ss)', 15], ['Ends at (m:ss)', 15], ['Mute video (Yes)', 16],
];

export async function questionsWorkbook(d: DatabaseSync, template: boolean): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Buzzer Round';
  const ws = wb.addWorksheet('Questions', { views: [{ state: 'frozen', ySplit: 1 }] });
  ws.columns = COLS.map(([header, width]) => ({ header, width }));
  ws.getRow(1).eachCell((c) => Object.assign(c, HEAD));
  const media = new Map(listMedia(d).map((m) => [m.id, m]));
  const time = (ms: number | null) => (ms === null ? '' : fmtTime(ms, ms % 1000 !== 0));
  if (template) {
    ws.addRow([1, 'Text', 'Example: Which planet spins the slowest?', 'Venus', 'One spin takes about 243 Earth days', 'Shukra; शुक्र', 'It is also the hottest planet']);
    ws.addRow([3, 'Song', 'Example: Name this song', 'The name of the song', 'Film and year', '', 'A clue', '', 'The film name alone is not enough', 'song-1.mp3', '0:42', '0:57']);
  } else {
    for (const q of listQuestions(d)) {
      ws.addRow([q.round || 'Spare', KIND_LABEL[q.kind], q.text, q.answer, q.sub, q.also.join('; '), q.clue, q.fact, q.note, q.mediaId ? (media.get(q.mediaId)?.name ?? '') : '', time(q.opts.startMs), time(q.opts.endMs), q.opts.muted ? 'Yes' : '']);
    }
  }
  for (let i = 2; i <= 120; i++) {
    ws.getCell(`A${i}`).dataValidation = { type: 'list', allowBlank: true, formulae: ['"1,2,3,4,5,Spare"'] };
    ws.getCell(`B${i}`).dataValidation = { type: 'list', allowBlank: true, formulae: [`"${KINDS.map((k) => KIND_LABEL[k]).join(',')}"`] };
    ws.getCell(`M${i}`).dataValidation = { type: 'list', allowBlank: true, formulae: ['"Yes"'] };
    ws.getCell(`K${i}`).numFmt = '@'; // text, so Excel does not turn 0:42 into a time of day
    ws.getCell(`L${i}`).numFmt = '@';
  }
  const how = wb.addWorksheet('How to fill');
  how.getColumn(1).width = 120;
  const rounds = getRules(d).rounds.map((r, i) => `${i + 1} ${r.name}`).join(', ');
  [
    'BUZZER ROUND: questions sheet',
    '',
    'One row for each question on the “Questions” sheet. Keep the column titles as they are, and delete the two example rows.',
    `Round: ${rounds}. Spare = used for a tie, or to replace a question.`,
    'Type: Text, Dialogue, Song, Video or Picture. There are no options: teams say the answer out loud.',
    'File name: the song, video or picture, for example song-1.mp3. Choose the files together with this sheet when you add it.',
    'Starts at and Ends at: the part of the song or video that plays, for example 0:42 to 0:57. Empty = the whole file.',
    'Mute video: Yes plays the video without its sound.',
    'Adding a sheet never deletes questions. A row that is already in the game is skipped.',
  ].forEach((t, i) => {
    const c = how.getCell(`A${i + 1}`);
    c.value = t;
    if (i === 0) c.font = { bold: true, size: 14 };
  });
  return Buffer.from(await wb.xlsx.writeBuffer());
}

function cellText(v: ExcelJS.CellValue): string {
  if (v === null || v === undefined) return '';
  // 0:42 typed into a normal cell becomes a time of day (0 h 42 min); people mean 0 min 42 s.
  if (v instanceof Date) return `${v.getUTCHours()}:${String(v.getUTCMinutes()).padStart(2, '0')}`;
  if (typeof v === 'object') {
    if ('richText' in v) return v.richText.map((r) => r.text).join('');
    if ('text' in v && typeof v.text === 'string') return v.text;
    if ('result' in v) return String(v.result ?? '');
    return '';
  }
  return String(v);
}

/** "0:42", "1:05.5" or "42" (seconds) in ms. Empty = null; anything else = NaN. */
export function parseTime(s: string): number | null {
  const t = s.trim().replace(',', '.');
  if (!t) return null;
  const m = /^(\d+):(\d{1,2}(?:\.\d+)?)$/.exec(t);
  if (m) return Math.round((Number(m[1]) * 60 + Number(m[2])) * 1000);
  // A time of day stored as a part of the day: 0:42 is 0.0291666…
  if (/^0\.\d+$/.test(t)) {
    const min = Math.round(Number(t) * 1440);
    return (Math.floor(min / 60) * 60 + (min % 60)) * 1000;
  }
  return /^\d+(\.\d+)?$/.test(t) ? Math.round(Number(t) * 1000) : NaN;
}

export interface ImportRow {
  row: number;
  input: QuestionInput | null;
  result: 'ready' | 'file' | 'work' | 'same' | 'error';
  todo: string;
}

export async function readQuestionsWorkbook(d: DatabaseSync, buf: ArrayBuffer): Promise<{ rows: ImportRow[]; error?: string }> {
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(buf);
  } catch {
    return { rows: [], error: 'That is not an Excel .xlsx file. Download the template and fill that in.' };
  }
  const ws = wb.getWorksheet('Questions') ?? wb.worksheets.find((w) => w.name !== 'How to fill');
  if (!ws) return { rows: [], error: 'There is no “Questions” sheet in this file.' };
  const files = new Map(listMedia(d).map((m) => [m.name.toLowerCase(), m]));
  const key = (q: { kind: string; text: string; answer: string }, file: string) => `${q.kind}|${plain(q.text)}|${plain(q.answer)}|${q.kind === 'text' ? '' : file}`;
  const have = new Set(listQuestions(d).map((q) => key(q, q.mediaId ?? '')));
  const rows: ImportRow[] = [];
  ws.eachRow((row, i) => {
    if (i === 1) return;
    const c = COLS.map((_, k) => cellText(row.getCell(k + 1).value).trim());
    if (c.every((x) => !x) || /^example:/i.test(c[2])) return;
    const bad = (todo: string) => void rows.push({ row: i, input: null, result: 'error', todo });
    const [round, type, text, answer, sub, also, clue, fact, note, file, from, to, mute] = c;
    const rn = /^spare/i.test(round) ? 0 : Number(/^[1-5]/.exec(round)?.[0] ?? NaN);
    if (Number.isNaN(rn)) return bad(`Round “${round || 'empty'}” should be 1 to 5 or Spare`);
    const kind = KINDS.find((k) => k === (type || 'text').toLowerCase());
    if (!kind) return bad(`Type “${type}” should be Text, Dialogue, Song, Video or Picture`);
    const startMs = parseTime(from);
    const endMs = parseTime(to);
    if (Number.isNaN(startMs) || Number.isNaN(endMs)) return bad('Write the times like 0:42');
    const m = file && kind !== 'text' ? (files.get(file.toLowerCase()) ?? null) : null;
    const base = emptyQuestion(rn, kind);
    const p = QuestionInputSchema.safeParse({
      ...base, text, answer, sub, clue, fact, note,
      also: also.split(also.includes(';') ? /;/ : /,/).map((s) => s.trim()).filter(Boolean).slice(0, 12),
      mediaId: m?.id ?? null,
      opts: { ...base.opts, startMs, endMs, muted: /^y/i.test(mute) },
    });
    if (!p.success) return bad(p.error.issues[0]?.message ?? 'Check this row');
    const q = p.data;
    const k = key(q, m?.id ?? file.toLowerCase());
    if (have.has(k)) return void rows.push({ row: i, input: q, result: 'same', todo: 'Already in the game, skipped' });
    have.add(k);
    const ch = checkQuestion(q, publicMedia(m));
    if (ch.status === 'ready') return void rows.push({ row: i, input: q, result: 'ready', todo: '' });
    const noFile = q.kind !== 'text' && !m;
    const rest = ch.problems.filter((x) => !(noFile && x.startsWith('Upload')));
    rows.push({
      row: i, input: q, result: rest.length ? 'work' : 'file',
      todo: [...rest, ...(noFile ? [file ? `Upload ${file}` : 'Upload the file later'] : [])].join('. '),
    });
  });
  if (!rows.length) return { rows, error: 'The Questions sheet is empty.' };
  if (rows.length > 300) return { rows: [], error: 'That is more than 300 questions. Keep it under 300.' };
  return { rows };
}

export async function resultsWorkbook(d: DatabaseSync, s: GameState, log: { at: number; text: string; undone: boolean }[]): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const teams = new Map(listTeams(d).map((t) => [t.id, t.name]));
  const sheet = (name: string, cols: [string, number][]) => {
    const w = wb.addWorksheet(name);
    w.columns = cols.map(([header, width]) => ({ header, width }));
    w.getRow(1).eachCell((c) => Object.assign(c, HEAD));
    return w;
  };
  const st = sheet('Scores', [['Place', 8], ['Team', 24], ['Points', 10], ['Right', 10], ['Wrong', 10], ['Fastest winning buzz (s)', 24]]);
  for (const t of standings(s)) st.addRow([t.place, teams.get(t.id) ?? t.id, t.score, t.solved, t.wrong, t.best !== null ? +(t.best / 1000).toFixed(2) : '']);
  const qs = sheet('Questions', [['No.', 6], ['Round', 14], ['Type', 12], ['Question', 50], ['Answer', 28], ['Result', 14], ['Won by', 24], ['Wrong answers', 40]]);
  s.qs.forEach((q, i) => {
    const h = s.history[q.id];
    qs.addRow([i + 1, q.round > (s.rules?.rounds.length ?? 5) ? 'Sudden death' : q.round, KIND_LABEL[q.kind], q.text, q.answer, h ? (h.outcome === 'correct' ? 'Right' : 'Nobody') : 'Not played', h?.team ? teams.get(h.team) : '', (h?.wrongBy ?? []).map((t) => teams.get(t) ?? t).join(', ')]);
  });
  const lg = sheet('Log', [['Time', 22], ['What happened', 70], ['Undone', 10]]);
  for (const e of log) lg.addRow([new Date(e.at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }), e.text, e.undone ? 'yes' : '']);
  return Buffer.from(await wb.xlsx.writeBuffer());
}
