import widths from './fontWidths.json';

/** How wide a text comes out in the two Alexandria weights, with Arabic letters in their joined shapes (made with HarfBuzz). */
export const FACES = { heavy: { family: 'Qasreel Alexandria Black', table: widths.Black }, calm: { family: 'Qasreel Alexandria SemiBold', table: widths.SemiBold } } as const;
export type Face = keyof typeof FACES;
/** An ASS font size counts the font's full line height; the tables count its em. */
const EM = 1000 / (1166 + 566);
const MARKS = /[\u064B-\u065F\u0670\u0640\u200c-\u200f]/g;
/** Letters that never join the one after them. */
const ENDS = new Set('ءآأؤإاةدذرزوى'.replace('ى', ''));

export function textWidth(text: string, size: number, face: Face = 'heavy'): number {
  const table = FACES[face].table as Record<string, number[]>;
  const units = text.replace(MARKS, '').replace(/ل[اأإآ]/g, '\u0001').split('').map((c) => (c === '\u0001' ? 'لا' : c));
  let sum = 0, joined = false;
  units.forEach((c, i) => {
    const w = table[c];
    if (!w) { sum += 620; joined = false; return; }
    if (w.length < 4) { sum += w[0]; joined = false; return; }
    const open = c !== 'لا' && !ENDS.has(c), next = units[i + 1], on = open && !!next && (table[next]?.length ?? 0) === 4 && next !== 'ء';
    sum += w[joined && c !== 'ء' ? (on ? 2 : 3) : on ? 1 : 0];
    joined = on;
  });
  return (sum / 1000) * size * EM;
}

/** The largest size, up to `size`, at which the text fits. */
export const fitSize = (text: string, room: number, size: number, face: Face = 'heavy') => Math.floor(Math.min(size, (size * room) / Math.max(1, textWidth(text, size, face))));
