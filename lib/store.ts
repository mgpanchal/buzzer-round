import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { BACKUP_DIR } from './config';
import { buzzCode, tx } from './db';
import type { GameEvent, GameQuestion, Stamped } from './game/engine';
import {
  checkQuestion, DEFAULT_OPTS, isClip, OptsSchema, plain, playMs, ROUNDS, SPARE, TIEBREAK,
  type Check, type Kind, type MediaInfo, type MediaKind, type Question, type QuestionInput,
} from './questions';
import { parseRules, type Rules } from './rules';
import { parseSounds, type SoundMap } from './sounds';
import { inkFor, type Team } from './teams';

/** All reads and writes of saved data. Synchronous (node:sqlite) and shared by the admin routes and the hub. */

const now = () => new Date().toISOString();

/* ------------------------------------------------------------------ settings */

export function getSetting(d: DatabaseSync, key: string): string | null {
  const r = d.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined;
  return r?.value ?? null;
}
export function setSetting(d: DatabaseSync, key: string, value: string) {
  d.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value);
}
export function audit(d: DatabaseSync, who: string, action: string) {
  d.prepare('INSERT INTO audit (at, who, action) VALUES (?, ?, ?)').run(now(), who, action);
}
export function recentAudit(d: DatabaseSync, limit = 20) {
  return d.prepare('SELECT at, who, action FROM audit ORDER BY id DESC LIMIT ?').all(limit) as { at: string; who: string; action: string }[];
}

/* ------------------------------------------------------------------ rules */

export function getRules(d: DatabaseSync): Rules {
  try {
    return parseRules(JSON.parse(getSetting(d, 'rules') || '{}'));
  } catch {
    return parseRules({});
  }
}
export function saveRules(d: DatabaseSync, rules: Rules) {
  setSetting(d, 'rules', JSON.stringify(rules));
}

export function getSounds(d: DatabaseSync): SoundMap {
  return parseSounds(parseJson<unknown>(getSetting(d, 'sounds') || '{}', {}));
}
export function saveSounds(d: DatabaseSync, m: SoundMap) {
  setSetting(d, 'sounds', JSON.stringify(m));
}

/* ------------------------------------------------------------------ teams */

export interface TeamRow extends Team {
  buzzCode: string;
  device: string | null;
  deviceInfo: string;
  pairedAt: string | null;
  pairOpen: boolean;
}

type RawTeam = { id: string; name: string; color: string; ink: string; sound: number; sort: number; buzz_code: string; device: string | null; device_info: string; paired_at: string | null; pair_open: number };

const mapTeam = (r: RawTeam): TeamRow => ({
  id: r.id, name: r.name, color: r.color, ink: r.ink, sound: r.sound, sort: r.sort,
  buzzCode: r.buzz_code, device: r.device, deviceInfo: r.device_info, pairedAt: r.paired_at, pairOpen: !!r.pair_open,
});

export function listTeams(d: DatabaseSync): TeamRow[] {
  return (d.prepare('SELECT * FROM teams ORDER BY sort, id').all() as RawTeam[]).map(mapTeam);
}

export const TeamEditSchema = z.object({
  id: z.string(),
  name: z.string().trim().min(2, 'Team name is too short').max(40, 'Team name is too long'),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Colour must look like #3E8EF7'),
  sound: z.number().int().min(1).max(4),
  sort: z.number().int().min(1).max(9),
});
export type TeamEdit = z.infer<typeof TeamEditSchema>;

export function saveTeams(d: DatabaseSync, edits: TeamEdit[]) {
  tx(d, () => {
    const up = d.prepare('UPDATE teams SET name = ?, color = ?, ink = ?, sound = ?, sort = ? WHERE id = ?');
    for (const e of edits) up.run(e.name, e.color.toUpperCase(), inkFor(e.color), e.sound, e.sort, e.id);
  });
}

/** A new code unpairs the team's phone; the next phone to use the new code becomes its buzzer. */
export function renewBuzzCode(d: DatabaseSync, team: string): string {
  for (let i = 0; i < 20; i++) {
    const code = buzzCode(team);
    try {
      d.prepare('UPDATE teams SET buzz_code = ?, device = NULL, paired_at = NULL, pair_open = 1 WHERE id = ?').run(code, team);
      return code;
    } catch {
      /* code taken, try another */
    }
  }
  throw new Error('Could not make a new code');
}

export function findTeamByCode(d: DatabaseSync, code: string): TeamRow | null {
  const r = d.prepare('SELECT * FROM teams WHERE upper(buzz_code) = upper(?)').get(code.trim()) as RawTeam | undefined;
  return r ? mapTeam(r) : null;
}
export function pairDevice(d: DatabaseSync, team: string, device: string, info: string) {
  // One phone is one team's buzzer: if it scanned another team's code before, that team's slot is free again.
  d.prepare('UPDATE teams SET device = NULL, paired_at = NULL, pair_open = 1 WHERE device = ? AND id <> ?').run(device, team);
  d.prepare('UPDATE teams SET device = ?, device_info = ?, paired_at = ?, pair_open = 0 WHERE id = ?').run(device, info.slice(0, 120), now(), team);
}
export function openPairing(d: DatabaseSync, team: string) {
  d.prepare('UPDATE teams SET device = NULL, paired_at = NULL, pair_open = 1 WHERE id = ?').run(team);
}
export function forgetAllPhones(d: DatabaseSync) {
  d.prepare('UPDATE teams SET device = NULL, paired_at = NULL, pair_open = 1').run();
}

/* ------------------------------------------------------------------ uploaded files */

type RawMedia = { id: string; kind: MediaKind; name: string; file: string; mime: string; size: number; sha256: string; duration_ms: number; width: number; height: number; created_at: string };
export interface MediaRow extends MediaInfo {
  file: string;
  sha256: string;
}
const mapMedia = (r: RawMedia): MediaRow => ({
  id: r.id, kind: r.kind, name: r.name, file: r.file, mime: r.mime, size: r.size, sha256: r.sha256,
  durationMs: r.duration_ms, width: r.width, height: r.height, createdAt: r.created_at,
});
export function getMedia(d: DatabaseSync, id: string | null): MediaRow | null {
  if (!id) return null;
  const r = d.prepare('SELECT * FROM media WHERE id = ?').get(id) as RawMedia | undefined;
  return r ? mapMedia(r) : null;
}
export function listMedia(d: DatabaseSync): MediaRow[] {
  return (d.prepare('SELECT * FROM media ORDER BY created_at DESC, id').all() as RawMedia[]).map(mapMedia);
}
/** The same file uploaded before (same bytes) is used again instead of being stored twice. */
export function mediaBySha(d: DatabaseSync, sha: string, kind: MediaKind): MediaRow | null {
  const r = d.prepare('SELECT * FROM media WHERE sha256 = ? AND kind = ? LIMIT 1').get(sha, kind) as RawMedia | undefined;
  return r ? mapMedia(r) : null;
}
export function addMedia(d: DatabaseSync, m: Omit<MediaRow, 'createdAt'>): MediaRow {
  d.prepare('INSERT INTO media (id, kind, name, file, mime, size, sha256, duration_ms, width, height, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
    m.id, m.kind, m.name.slice(0, 160), m.file, m.mime, m.size, m.sha256, m.durationMs, m.width, m.height, now(),
  );
  return getMedia(d, m.id)!;
}
export const newMediaId = () => crypto.randomBytes(12).toString('hex');
export const publicMedia = (m: MediaRow | null): MediaInfo | null =>
  m && { id: m.id, kind: m.kind, name: m.name, mime: m.mime, size: m.size, durationMs: m.durationMs, width: m.width, height: m.height, createdAt: m.createdAt };

/* ------------------------------------------------------------------ questions */

type RawQ = { id: number; round: number; pos: number; kind: Kind; text: string; answer: string; sub: string; also: string; clue: string; fact: string; note: string; buzz_sec: number | null; media_id: string | null; opts: string; version: number; updated_at: string };
const parseJson = <T,>(s: string, fallback: T): T => {
  try {
    return JSON.parse(s) as T;
  } catch {
    return fallback;
  }
};
const mapQ = (r: RawQ): Question => {
  const also = parseJson<unknown>(r.also, []);
  const opts = OptsSchema.safeParse({ ...DEFAULT_OPTS, ...parseJson<object>(r.opts, {}) });
  return {
    id: r.id, round: r.round, pos: r.pos, kind: r.kind, text: r.text, answer: r.answer, sub: r.sub,
    also: Array.isArray(also) ? also.filter((x): x is string => typeof x === 'string') : [],
    clue: r.clue, fact: r.fact, note: r.note, buzzSec: r.buzz_sec, mediaId: r.media_id, opts: opts.success ? opts.data : { ...DEFAULT_OPTS },
    version: r.version, updatedAt: r.updated_at,
  };
};

/** Rounds 1-5 in play order, spares (round 0) last. */
export function listQuestions(d: DatabaseSync): Question[] {
  return (d.prepare('SELECT * FROM questions ORDER BY CASE WHEN round = 0 THEN 9 ELSE round END, pos, id').all() as RawQ[]).map(mapQ);
}
export function getQuestion(d: DatabaseSync, id: number): Question | null {
  const r = d.prepare('SELECT * FROM questions WHERE id = ?').get(id) as RawQ | undefined;
  return r ? mapQ(r) : null;
}

export interface QuestionView extends Question {
  media: MediaInfo | null;
  check: Check;
}
export function questionViews(d: DatabaseSync): QuestionView[] {
  const qs = listQuestions(d);
  const media = new Map(listMedia(d).map((m) => [m.id, m]));
  const seen = new Map<string, number[]>();
  const key = (q: Question) => `${q.kind === 'text' ? '' : (q.mediaId ?? '')}|${plain(q.text)}|${plain(q.answer)}`;
  for (const q of qs) if (q.text && q.answer) seen.set(key(q), [...(seen.get(key(q)) ?? []), q.id]);
  return qs.map((q) => {
    const m = q.mediaId ? (media.get(q.mediaId) ?? null) : null;
    const check = checkQuestion(q, m);
    if ((seen.get(key(q))?.length ?? 0) > 1) check.warnings.push('The same question is in the list twice');
    return { ...q, media: publicMedia(m), check };
  });
}
export function questionView(d: DatabaseSync, id: number): QuestionView | null {
  return questionViews(d).find((q) => q.id === id) ?? null;
}

const cleanList = (xs: string[]) => Array.from(new Set(xs.map((x) => x.trim().replace(/\s+/g, ' ')).filter(Boolean))).slice(0, 12);
function nextPos(d: DatabaseSync, round: number) {
  return ((d.prepare('SELECT MAX(pos) AS m FROM questions WHERE round = ?').get(round) as { m: number | null }).m ?? 0) + 1;
}

function logChange(d: DatabaseSync, id: number, summary: string, before: Question | null, after: Question | null) {
  d.prepare('INSERT INTO changes (at, question_id, summary, before, after) VALUES (?, ?, ?, ?, ?)').run(now(), id, summary, before ? JSON.stringify(before) : null, after ? JSON.stringify(after) : null);
}

/** What changed, in the user's words: "Answer and clue changed". */
function summarize(a: Question, b: Question): string {
  const names: [keyof Question, string][] = [['kind', 'type'], ['round', 'round'], ['text', 'question'], ['answer', 'answer'], ['sub', 'line under the answer'], ['also', 'other right answers'], ['clue', 'clue'], ['fact', 'fun fact'], ['note', 'host note'], ['buzzSec', 'time to buzz'], ['mediaId', 'file'], ['opts', 'clip settings']];
  const diff = names.filter(([k]) => JSON.stringify(a[k]) !== JSON.stringify(b[k])).map(([, n]) => n);
  if (!diff.length) return 'Saved without changes';
  const s = diff.length === 1 ? diff[0] : `${diff.slice(0, -1).join(', ')} and ${diff.at(-1)}`;
  return `${s[0].toUpperCase()}${s.slice(1)} changed`;
}

const values = (q: QuestionInput) => [q.kind, q.text, q.answer, q.sub, JSON.stringify(cleanList(q.also)), q.clue, q.fact, q.note, q.buzzSec, q.mediaId, JSON.stringify(q.opts)] as const;

export function createQuestion(d: DatabaseSync, q: QuestionInput, summary = 'Question written'): Question {
  return tx(d, () => {
    const t = now();
    const r = d
      .prepare('INSERT INTO questions (round, pos, kind, text, answer, sub, also, clue, fact, note, buzz_sec, media_id, opts, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(q.round, nextPos(d, q.round), ...values(q), t, t);
    const row = getQuestion(d, Number(r.lastInsertRowid))!;
    logChange(d, row.id, summary, null, row);
    return row;
  });
}

/** Saves an edit made on `version`. If someone else saved meanwhile, returns their version instead of overwriting it. */
export function updateQuestion(d: DatabaseSync, id: number, q: QuestionInput, version?: number): { ok: true; q: Question } | { ok: false; current: Question | null } {
  return tx(d, () => {
    const old = getQuestion(d, id);
    if (!old || (version !== undefined && old.version !== version)) return { ok: false as const, current: old };
    const pos = old.round === q.round ? old.pos : nextPos(d, q.round);
    d.prepare('UPDATE questions SET round = ?, pos = ?, kind = ?, text = ?, answer = ?, sub = ?, also = ?, clue = ?, fact = ?, note = ?, buzz_sec = ?, media_id = ?, opts = ?, version = version + 1, updated_at = ? WHERE id = ?').run(q.round, pos, ...values(q), now(), id);
    const row = getQuestion(d, id)!;
    const summary = summarize(old, row);
    if (summary !== 'Saved without changes') logChange(d, id, summary, old, row);
    return { ok: true as const, q: row };
  });
}

export function importQuestions(d: DatabaseSync, rows: QuestionInput[]) {
  tx(d, () => rows.forEach((q) => createQuestion(d, q, 'Added from Excel')));
}

export function deleteQuestion(d: DatabaseSync, id: number): boolean {
  return tx(d, () => {
    const old = getQuestion(d, id);
    if (!old) return false;
    d.prepare('DELETE FROM questions WHERE id = ?').run(id);
    logChange(d, id, 'Question deleted', old, null);
    return true;
  });
}

/** Sets the order of one round. Ids that are not in that round are ignored; missing ones keep their order at the end. */
export function orderRound(d: DatabaseSync, round: number, ids: number[]) {
  tx(d, () => {
    const have = listQuestions(d).filter((q) => q.round === round).map((q) => q.id);
    const want = [...new Set(ids)].filter((i) => have.includes(i));
    const st = d.prepare('UPDATE questions SET pos = ? WHERE id = ?');
    [...want, ...have.filter((i) => !want.includes(i))].forEach((id, k) => st.run(k + 1, id));
  });
}

export interface ChangeRow {
  id: number;
  at: string;
  questionId: number;
  summary: string;
  title: string;
  canUndo: boolean;
}
export function listChanges(d: DatabaseSync, questionId?: number, limit = 20): ChangeRow[] {
  const rows = (questionId === undefined
    ? d.prepare('SELECT * FROM changes ORDER BY id DESC LIMIT ?').all(limit)
    : d.prepare('SELECT * FROM changes WHERE question_id = ? ORDER BY id DESC LIMIT ?').all(questionId, limit)) as { id: number; at: string; question_id: number; summary: string; before: string | null; after: string | null; undone: number }[];
  return rows.map((r) => ({
    id: r.id, at: r.at, questionId: r.question_id, summary: r.summary,
    title: parseJson<Question | null>(r.after ?? r.before ?? 'null', null)?.text ?? '',
    canUndo: !r.undone && r.before !== null,
  }));
}

/** Puts a question back as it was before a change (a deleted question comes back under its old number). */
export function undoChange(d: DatabaseSync, changeId: number): Question | null {
  return tx(d, () => {
    const c = d.prepare('SELECT * FROM changes WHERE id = ?').get(changeId) as { question_id: number; before: string | null; undone: number } | undefined;
    if (!c || c.undone || !c.before) return null;
    const b = parseJson<Question | null>(c.before, null);
    if (!b) return null;
    const cur = getQuestion(d, c.question_id);
    const media = getMedia(d, b.mediaId) ? b.mediaId : null;
    const t = now();
    if (cur) {
      d.prepare('UPDATE questions SET round = ?, pos = ?, kind = ?, text = ?, answer = ?, sub = ?, also = ?, clue = ?, fact = ?, note = ?, buzz_sec = ?, media_id = ?, opts = ?, version = version + 1, updated_at = ? WHERE id = ?').run(b.round, b.round === cur.round ? cur.pos : nextPos(d, b.round), ...values({ ...b, mediaId: media }), t, cur.id);
    } else {
      d.prepare('INSERT INTO questions (id, round, pos, kind, text, answer, sub, also, clue, fact, note, buzz_sec, media_id, opts, version, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(c.question_id, b.round, b.pos, ...values({ ...b, mediaId: media }), b.version + 1, t, t);
    }
    d.prepare('UPDATE changes SET undone = 1 WHERE id = ?').run(changeId);
    const row = getQuestion(d, c.question_id)!;
    logChange(d, row.id, 'Change taken back', cur, row);
    return row;
  });
}

/* ------------------------------------------------------------------ what a show plays */

function toGame(q: Question, m: MediaRow | null, round: number): GameQuestion {
  return {
    id: q.id, round, kind: q.kind, text: q.text, answer: q.answer, sub: q.sub, also: q.also, clue: q.clue, fact: q.fact, buzzSec: q.buzzSec,
    buzzFrom: isClip(q.kind) ? q.opts.buzzFrom : 'start', replays: q.opts.replays, playRest: q.opts.playRest,
    media: m && q.kind !== 'text'
      ? {
          id: m.id, kind: m.kind, mime: m.mime, ms: playMs(q.kind, q.opts, m), startMs: q.opts.startMs ?? 0, gainDb: q.opts.gainDb, fade: q.opts.fade,
          muted: q.kind === 'video' && q.opts.muted, hideBottom: q.kind === 'video' && q.opts.hideBottom,
          reveal: q.opts.reveal, focusX: q.opts.focusX, focusY: q.opts.focusY,
        }
      : null,
  };
}

/**
 * The questions a show plays, in order. Only questions that are ready go in. "Mixed" takes one question from
 * each round in turn (text, dialogue, song…) and cuts the result into five equal rounds.
 */
export function gameQuestions(d: DatabaseSync): GameQuestion[] {
  const media = new Map(listMedia(d).map((m) => [m.id, m]));
  const of = (q: Question) => (q.mediaId ? (media.get(q.mediaId) ?? null) : null);
  const ready = listQuestions(d).filter((q) => q.round >= 1 && checkQuestion(q, of(q)).status === 'ready');
  if (getRules(d).order !== 'mixed') return ready.map((q) => toGame(q, of(q), q.round));
  const lists = Array.from({ length: ROUNDS }, (_, i) => ready.filter((q) => q.round === i + 1));
  const mixed: Question[] = [];
  for (let i = 0; i < Math.max(0, ...lists.map((l) => l.length)); i++) for (const l of lists) if (l[i]) mixed.push(l[i]);
  const per = Math.max(1, Math.ceil(mixed.length / ROUNDS));
  return mixed.map((q, i) => toGame(q, of(q), Math.min(ROUNDS, Math.floor(i / per) + 1)));
}
export function spareQuestions(d: DatabaseSync): GameQuestion[] {
  return listQuestions(d)
    .filter((q) => q.round === SPARE)
    .map((q) => ({ q, m: getMedia(d, q.mediaId) }))
    .filter(({ q, m }) => checkQuestion(q, m).status === 'ready')
    .map(({ q, m }) => toGame(q, m, TIEBREAK));
}
/** A spare takes a question's place in its round; the old one becomes a spare. */
export function swapWithSpare(d: DatabaseSync, id: number, spareId: number) {
  tx(d, () => {
    const a = getQuestion(d, id);
    const b = getQuestion(d, spareId);
    if (!a || !b) return;
    const set = d.prepare('UPDATE questions SET round = ?, pos = ?, version = version + 1, updated_at = ? WHERE id = ?');
    set.run(b.round, b.pos, now(), id);
    set.run(a.round, a.pos, now(), spareId);
  });
}

/* ------------------------------------------------------------------ shows and events */

export interface ShowRow {
  id: number;
  name: string;
  createdAt: string;
  endedAt: string | null;
}

export function currentShowId(d: DatabaseSync): number {
  const v = Number(getSetting(d, 'current_show'));
  if (v && d.prepare('SELECT id FROM shows WHERE id = ?').get(v)) return v;
  const last = d.prepare('SELECT id FROM shows ORDER BY id DESC LIMIT 1').get() as { id: number } | undefined;
  if (last) return last.id;
  const r = d.prepare('INSERT INTO shows (name, created_at) VALUES (?, ?)').run('Christmas party', now());
  return Number(r.lastInsertRowid);
}
export function listShows(d: DatabaseSync): ShowRow[] {
  return (d.prepare('SELECT id, name, created_at, ended_at FROM shows ORDER BY id DESC').all() as { id: number; name: string; created_at: string; ended_at: string | null }[]).map((r) => ({
    id: r.id, name: r.name, createdAt: r.created_at, endedAt: r.ended_at,
  }));
}
export function createShow(d: DatabaseSync, name: string): number {
  const r = d.prepare('INSERT INTO shows (name, created_at) VALUES (?, ?)').run(name, now());
  const id = Number(r.lastInsertRowid);
  setSetting(d, 'current_show', String(id));
  return id;
}
export function setCurrentShow(d: DatabaseSync, id: number) {
  setSetting(d, 'current_show', String(id));
}
export function deleteShow(d: DatabaseSync, id: number) {
  d.prepare('DELETE FROM shows WHERE id = ?').run(id);
}
export function markShowEnded(d: DatabaseSync, id: number, ended: boolean) {
  d.prepare('UPDATE shows SET ended_at = ? WHERE id = ?').run(ended ? now() : null, id);
}

export interface EventRow extends Stamped {
  id: number;
  undone: boolean;
}
export function listEvents(d: DatabaseSync, showId: number): EventRow[] {
  return (d.prepare('SELECT id, seq, at, payload, undone FROM events WHERE show_id = ? ORDER BY seq').all(showId) as { id: number; seq: number; at: number; payload: string; undone: number }[]).map((r) => ({
    id: r.id, seq: r.seq, at: r.at, ev: JSON.parse(r.payload) as GameEvent, undone: !!r.undone,
  }));
}
export function appendEvent(d: DatabaseSync, showId: number, seq: number, at: number, ev: GameEvent): EventRow {
  const r = d.prepare('INSERT INTO events (show_id, seq, at, type, payload) VALUES (?, ?, ?, ?, ?)').run(showId, seq, at, ev.type, JSON.stringify(ev));
  return { id: Number(r.lastInsertRowid), seq, at, ev, undone: false };
}
export function setUndone(d: DatabaseSync, ids: number[], undone: boolean) {
  const st = d.prepare('UPDATE events SET undone = ? WHERE id = ?');
  tx(d, () => ids.forEach((id) => st.run(undone ? 1 : 0, id)));
}

/* ------------------------------------------------------------------ passwords and sessions */

function hashPw(pw: string, salt = crypto.randomBytes(16).toString('hex')): string {
  return `${salt}:${crypto.scryptSync(pw, salt, 32).toString('hex')}`;
}
export function checkHash(pw: string, stored: string): boolean {
  const [salt, h] = stored.split(':');
  if (!salt || !h) return false;
  const a = Buffer.from(crypto.scryptSync(pw, salt, 32).toString('hex'));
  const b = Buffer.from(h);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
export function setPin(d: DatabaseSync, pin: string) {
  setSetting(d, 'pin', hashPw(pin));
}
export function sessionGen(d: DatabaseSync): number {
  return Number(getSetting(d, 'session_gen') || '1');
}
export function bumpSessionGen(d: DatabaseSync) {
  setSetting(d, 'session_gen', String(sessionGen(d) + 1));
}

/* ------------------------------------------------------------------ backups */

export interface BackupFile {
  file: string;
  size: number;
  at: string;
  label: string;
}
export const BACKUP_NAME = /^buzzer-[\w-]+\.db$/;
export function listBackups(): BackupFile[] {
  try {
    return fs
      .readdirSync(BACKUP_DIR)
      .filter((f) => BACKUP_NAME.test(f))
      .map((f) => {
        const st = fs.statSync(path.join(BACKUP_DIR, f));
        return { file: f, size: st.size, at: st.mtime.toISOString(), label: /nightly/.test(f) ? 'Nightly' : /before/.test(f) ? 'Made by itself, before a big change' : 'Made by you' };
      })
      .sort((a, b) => b.at.localeCompare(a.at));
  } catch {
    return [];
  }
}
export function backupNow(d: DatabaseSync, label = 'manual'): BackupFile {
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 23);
  const file = `buzzer-${stamp}-${label}.db`;
  d.exec(`VACUUM INTO '${path.join(BACKUP_DIR, file).replace(/\\/g, '/').replace(/'/g, "''")}'`);
  const st = fs.statSync(path.join(BACKUP_DIR, file));
  return { file, size: st.size, at: st.mtime.toISOString(), label };
}

/**
 * Brings the questions, files list, teams and rules back from a backup, in one transaction (all or nothing).
 * Shows and their scores, the PIN and the phones that are paired now stay as they are. Uploaded files are never
 * deleted, so every file a backup refers to is still there. A backup of the present is made first.
 */
export function restoreBackup(d: DatabaseSync, file: string): { questions: number } {
  if (!BACKUP_NAME.test(file)) throw new Error('That is not a backup of this game.');
  const full = path.join(BACKUP_DIR, file);
  if (!fs.existsSync(full)) throw new Error('That backup is not there any more.');
  backupNow(d, 'before-restore');
  d.exec(`ATTACH DATABASE '${full.replace(/\\/g, '/').replace(/'/g, "''")}' AS old`);
  try {
    if ((d.prepare("SELECT COUNT(*) AS n FROM old.sqlite_master WHERE type = 'table' AND name IN ('questions','media','teams','settings')").get() as { n: number }).n !== 4) throw new Error('That file is not a complete backup.');
    return tx(d, () => {
      d.exec(`
        INSERT OR IGNORE INTO media SELECT * FROM old.media;
        DELETE FROM questions;
        INSERT INTO questions SELECT * FROM old.questions;
        UPDATE teams SET (name, color, ink, sound, sort) = (SELECT o.name, o.color, o.ink, o.sound, o.sort FROM old.teams o WHERE o.id = teams.id) WHERE id IN (SELECT id FROM old.teams);
        INSERT OR REPLACE INTO settings (key, value) SELECT key, value FROM old.settings WHERE key IN ('rules', 'sounds');
      `);
      return { questions: (d.prepare('SELECT COUNT(*) AS n FROM questions').get() as { n: number }).n };
    });
  } finally {
    d.exec('DETACH DATABASE old');
  }
}
