import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import ExcelJS from 'exceljs';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

const dir = vi.hoisted(() => {
  const d = `${process.env.TEMP ?? process.env.TMPDIR ?? '/tmp'}/buzzer-test-${process.pid}`;
  process.env.BUZZER_DATA_DIR = d;
  return d;
});
import { MEDIA_DIR } from './config';
import { openDb } from './db';
import { parseTime, questionsWorkbook, readQuestionsWorkbook } from './excel';
import { clearTemp, looksRight, parseRange, receive, typeFor } from './mediaFiles';
import { emptyQuestion } from './questions';
import * as store from './store';

let d: DatabaseSync;
beforeEach(() => {
  d = openDb(':memory:');
});
afterAll(() => {
  expect(path.resolve(dir).startsWith(path.resolve(os.tmpdir()))).toBe(true);
  fs.rmSync(dir, { recursive: true, force: true });
});
const body = (...parts: Uint8Array[]) => new ReadableStream<Uint8Array>({ start(c) { parts.forEach((p) => c.enqueue(p)); c.close(); } });
const media = (id: string, name: string, kind: 'audio' | 'video' = 'audio') =>
  store.addMedia(d, { id, kind, name, file: `${id}.mp3`, mime: 'audio/mpeg', size: 1, sha256: id, durationMs: 60_000, width: 0, height: 0 });

describe('uploaded files', () => {
  it('ranges: videos can seek, nonsense is ignored, past the end is refused', () => {
    expect(parseRange(null, 100)).toBeNull();
    expect(parseRange('bytes=0-', 100)).toEqual({ start: 0, end: 99 });
    expect(parseRange('bytes=10-19', 100)).toEqual({ start: 10, end: 19 });
    expect(parseRange('bytes=90-500', 100)).toEqual({ start: 90, end: 99 });
    expect(parseRange('bytes=-10', 100)).toEqual({ start: 90, end: 99 });
    expect(parseRange('bytes=-500', 100)).toEqual({ start: 0, end: 99 });
    expect(parseRange('bytes=100-', 100)).toBe('bad');
    expect(parseRange('bytes=20-10', 100)).toBe('bad');
    expect(parseRange('bytes=-', 100)).toBeNull();
    expect(parseRange('pages=1-2', 100)).toBeNull();
  });

  it('a renamed file of another type is refused', () => {
    const html = Buffer.from('<!doctype html><script>');
    for (const n of ['a.mp3', 'a.mp4', 'a.png', 'a.jpeg', 'a.webp', 'a.wav', 'a.webm', 'a.mov']) {
      const t = typeFor(n)!;
      expect(looksRight(t.kind, t.ext, html), n).toBe(false);
    }
    expect(looksRight('audio', 'mp3', Buffer.from('ID3\x04'))).toBe(true);
    expect(looksRight('video', 'mp4', Buffer.from('\0\0\0\x20ftypisom', 'latin1'))).toBe(true);
    expect(typeFor('virus.exe')).toBeNull();
    expect(typeFor('x.svg')).toBeNull();
  });

  it('an upload is written whole; too large leaves nothing behind; half uploads are cleared at start-up', async () => {
    const r = await receive(body(Buffer.from('ID3'), Buffer.alloc(5000, 7)), 10_000);
    expect(r.size).toBe(5003);
    expect(fs.statSync(r.tmp).size).toBe(5003);
    expect(r.head.subarray(0, 3).toString()).toBe('ID3');
    await expect(receive(body(Buffer.alloc(6000), Buffer.alloc(6000)), 10_000)).rejects.toThrow('larger');
    expect(fs.readdirSync(MEDIA_DIR)).toHaveLength(1);
    fs.writeFileSync(path.join(MEDIA_DIR, 'keep.mp3'), 'x');
    clearTemp();
    expect(fs.readdirSync(MEDIA_DIR)).toEqual(['keep.mp3']);
  });
});

describe('Excel', () => {
  it('times as people type them', () => {
    expect(parseTime('')).toBeNull();
    expect(parseTime('0:42')).toBe(42_000);
    expect(parseTime('1:05.5')).toBe(65_500);
    expect(parseTime('1:05,5')).toBe(65_500);
    expect(parseTime('42')).toBe(42_000);
    expect(parseTime(String(42 / 1440))).toBe(42_000);
    expect(parseTime('soon')).toBeNaN();
  });

  it('what is exported comes back the same', async () => {
    d.exec('DELETE FROM questions');
    const m = media('m1', 'Song-1.mp3');
    store.createQuestion(d, { ...emptyQuestion(1, 'text'), text: 'भारत की राजधानी?', answer: 'नई दिल्ली', also: ['Delhi, India', 'New Delhi'], clue: 'c', fact: 'f', note: 'n' });
    const song = emptyQuestion(3, 'song');
    store.createQuestion(d, { ...song, text: 'Name this one', answer: 'Title', mediaId: m.id, opts: { ...song.opts, startMs: 42_000, endMs: 57_500 } });
    const before = store.listQuestions(d);
    const file = await questionsWorkbook(d, false);
    const buf = () => new Uint8Array(file).buffer as ArrayBuffer;
    const again = await readQuestionsWorkbook(d, buf());
    expect(again.rows.map((r) => r.result)).toEqual(['same', 'same']);
    d.exec('DELETE FROM questions');
    const r = await readQuestionsWorkbook(d, buf());
    expect(r.rows.map((x) => x.result)).toEqual(['ready', 'ready']);
    store.importQuestions(d, r.rows.map((x) => x.input!));
    const pick = (q: (typeof before)[number]) => ({ round: q.round, kind: q.kind, text: q.text, answer: q.answer, also: q.also, clue: q.clue, fact: q.fact, note: q.note, mediaId: q.mediaId, opts: q.opts });
    expect(store.listQuestions(d).map(pick)).toEqual(before.map(pick));
  });

  it('every row gets a verdict: ready, file missing, not right, and a real time cell is understood', async () => {
    media('v1', 'clip.mp4', 'video');
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Questions');
    ws.addRow(['head']);
    ws.addRow([1, 'Text', 'Example: skip me', 'x']);
    ws.addRow([1, 'Text', 'Which planet is red?', 'Mars']);
    ws.addRow([3, 'Song', 'Name this song', 'Jingle', '', '', '', '', '', 'not-there.mp3', '0:10', '0:20']);
    ws.addRow([4, 'Video', 'What is this?', 'Rocket', '', '', '', '', '', 'CLIP.mp4', new Date(Date.UTC(1899, 11, 30, 0, 10)), '0:20', 'Yes']);
    ws.addRow([9, 'Text', 'Bad round', 'x']);
    ws.addRow([1, 'Riddle', 'Bad type', 'x']);
    ws.addRow([3, 'Song', 'Bad time', 'x', '', '', '', '', '', '', 'later']);
    const r = await readQuestionsWorkbook(d, (await wb.xlsx.writeBuffer()) as ArrayBuffer);
    expect(r.rows.map((x) => x.result)).toEqual(['ready', 'file', 'ready', 'error', 'error', 'error']);
    expect(r.rows[1].todo).toBe('Upload not-there.mp3');
    expect(r.rows[2].input!.opts).toMatchObject({ startMs: 10_000, endMs: 20_000, muted: true });
  });

  it('a file that is not Excel is answered in plain words', async () => {
    expect((await readQuestionsWorkbook(d, new Uint8Array([1, 2, 3]).buffer)).error).toMatch('not an Excel');
  });
});

describe('backups', () => {
  it('brings questions, rules and teams back, keeps the PIN, the shows and the paired phones', () => {
    const real = openDb(path.join(dir, 'buzzer.db'));
    try {
      const was = store.listQuestions(real).length;
      const team = store.listTeams(real)[0];
      const b = store.backupNow(real, 'manual');
      real.exec('DELETE FROM questions');
      store.saveTeams(real, [{ id: team.id, name: 'Changed', color: team.color, sound: team.sound, sort: team.sort }]);
      store.setPin(real, 'new-pin-1');
      store.pairDevice(real, team.id, 'phone-1', 'Android');
      const pin = store.getSetting(real, 'pin') ?? real.prepare("SELECT value FROM settings WHERE key LIKE '%pin%'").get();
      expect(store.restoreBackup(real, b.file)).toEqual({ questions: was });
      expect(store.listTeams(real)[0].name).toBe(team.name);
      expect(Object.values(real.prepare('SELECT * FROM teams WHERE id = ?').get(team.id) as object)).toContain('phone-1');
      expect(store.getSetting(real, 'pin') ?? real.prepare("SELECT value FROM settings WHERE key LIKE '%pin%'").get()).toEqual(pin);
      expect(store.listBackups()).toHaveLength(2);
      expect(() => store.restoreBackup(real, '../buzzer.db')).toThrow();
      expect(() => store.restoreBackup(real, 'buzzer-nope.db')).toThrow();
    } finally {
      real.close();
    }
  });
});
