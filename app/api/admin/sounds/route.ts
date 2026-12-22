import { z } from 'zod';
import { db } from '@/lib/db';
import { liveHub } from '@/lib/hubRef';
import { json } from '@/lib/http';
import { guard } from '@/lib/session';
import { MOMENT_IDS, SoundSchema } from '@/lib/sounds';
import { audit, getMedia, getSounds, saveSounds } from '@/lib/store';

/** PUT {id, sound}: what one moment of the show plays. */
export async function PUT(req: Request) {
  const g = await guard(req);
  if (g) return g;
  const p = z.object({ id: z.enum(MOMENT_IDS), sound: SoundSchema }).safeParse(await req.json().catch(() => null));
  if (!p.success) return json({ ok: false, message: 'Bad request.' }, 400);
  const d = db();
  const { id, sound } = p.data;
  if (sound.mode === 'file' && getMedia(d, sound.mediaId)?.kind !== 'audio') return json({ ok: false, message: 'Choose a sound file (MP3, M4A or WAV).' }, 400);
  saveSounds(d, { ...getSounds(d), [id]: sound });
  audit(d, 'host', `Changed the sound “${id}”`);
  liveHub()?.refreshData();
  return json({ ok: true, sounds: getSounds(d) });
}
