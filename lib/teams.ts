/** The four Beyond Premier League teams (same names, colours and logos as the auction). Editable in admin. */

export interface Team {
  id: string; // SC, TT, GR, DD: fixed, also the logo file name
  name: string;
  color: string;
  ink: string; // text colour that reads on the team colour
  sound: number; // 1-4: which buzz tone the projector plays
  sort: number;
}

export const DEFAULT_TEAMS: Team[] = [
  { id: 'SC', name: 'Super Challengers', color: '#E5484D', ink: '#FFFFFF', sound: 1, sort: 1 },
  { id: 'TT', name: 'The Titans', color: '#3E8EF7', ink: '#FFFFFF', sound: 2, sort: 2 },
  { id: 'GR', name: 'Golden Rays', color: '#FFB224', ink: '#1A1203', sound: 3, sort: 3 },
  { id: 'DD', name: 'Delta Defender', color: '#2EC4A0', ink: '#04211A', sound: 4, sort: 4 },
];

export const TEAM_IDS = DEFAULT_TEAMS.map((t) => t.id);

export const SOUND_LABEL: Record<number, string> = {
  1: 'Low horn',
  2: 'Bright bell',
  3: 'Rising chime',
  4: 'Double beep',
};

export function logoUrl(id: string) {
  return `/buzzer/logos/${id}.webp`;
}

/** Relative luminance, for picking readable text on a team colour. */
function lum(hex: string): number {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!m) return 0;
  const n = parseInt(m[1], 16);
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
}

export function contrast(a: string, b: string): number {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

/** White or a dark ink, whichever reads better on `color`. */
export function inkFor(color: string): string {
  return contrast(color, '#FFFFFF') >= contrast(color, '#14100A') ? '#FFFFFF' : '#14100A';
}
