import path from 'node:path';

/** Where the database, uploads and backups live. On the server this is outside the app folder, so deploys never touch it. */
export const DATA_DIR = process.env.BUZZER_DATA_DIR || path.join(process.cwd(), '.data');
export const DB_FILE = path.join(DATA_DIR, 'buzzer.db');
export const BACKUP_DIR = path.join(DATA_DIR, 'backups');
export const MEDIA_DIR = path.join(DATA_DIR, 'media');

export const BASE_PATH = '/buzzer';
export const PORT = Number(process.env.PORT || 3104);
export const PUBLIC_URL = (process.env.BUZZER_PUBLIC_URL || 'https://mpanchal.com/buzzer').replace(/\/$/, '');

/** The PIN comes from the environment (.env.production on the server); one changed in Settings overrides it. */
export function envPin(): string {
  const p = process.env.BUZZER_PIN;
  if (!p || p.length < 4) throw new Error('BUZZER_PIN is not set (min 4 characters)');
  return p;
}
export function sessionSecret(): string {
  const s = process.env.BUZZER_SESSION_SECRET;
  if (!s || s.length < 32) throw new Error('BUZZER_SESSION_SECRET is not set (min 32 characters)');
  return s;
}
