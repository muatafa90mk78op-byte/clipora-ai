import type { TranscriptSegment } from './clipRanker';
import { captionLanguage, wrapUnspaced } from '../../packages/shared-types/captionLanguages';

export interface CaptionCue {
  start: number;
  end: number;
  text: string;
  /** When each word of the text starts. */
  words?: number[];
  /** Straight from speech recognition: not proofread or translated yet. */
  raw?: boolean;
}

const MAX_WORDS_PER_CUE = 4;
export const wordsOf = (text: string) => text.trim().split(/\s+/).filter(Boolean);

/** Word starts spread over the cue by word length, for text whose real word times are not known. */
export function spreadWords(text: string, start: number, end: number): number[] {
  const words = wordsOf(text);
  const total = words.reduce((n, w) => n + w.length + 1, 0) || 1;
  let done = 0;
  return words.map((w) => {
    const at = start + ((end - start) * done) / total;
    done += w.length + 1;
    return at;
  });
}

/** The cue with another text; the word times stay when the number of words is the same. */
export function withText(cue: CaptionCue, text: string): CaptionCue {
  const same = cue.words?.length === wordsOf(text).length;
  return { ...cue, text, words: same ? cue.words : spreadWords(text, cue.start, cue.end) };
}

/** The same cue on another clock. */
export const mapCue = (cue: CaptionCue, f: (t: number) => number): CaptionCue => ({ ...cue, start: f(cue.start), end: f(cue.end), ...(cue.words ? { words: cue.words.map(f) } : {}) });

/**
 * Cuts the transcript to the clip window and splits long segments into short cues (a few words each) so captions
 * read well on short-form video. Real word times are used where the transcript has them, otherwise the line's time
 * is shared out. Times are relative to the clip start.
 */
export function buildCaptionCues(segments: TranscriptSegment[], clipStart: number, clipEnd: number, maxWords = MAX_WORDS_PER_CUE): CaptionCue[] {
  const cues: CaptionCue[] = [];
  for (const seg of segments) {
    const start = Math.max(seg.start, clipStart);
    const end = Math.min(seg.end, clipEnd);
    if (end - start < 0.2) continue;
    const words = wordsOf(seg.text);
    if (!words.length) continue;
    const times = seg.times;
    if (times && times.length === words.length * 2) {
      const inside = words
        .map((w, i) => ({ w, s: Math.max(clipStart, times[i * 2]), e: Math.min(clipEnd, times[i * 2 + 1]), mid: (times[i * 2] + times[i * 2 + 1]) / 2 }))
        .filter((x) => x.mid >= clipStart && x.mid <= clipEnd);
      for (let i = 0; i < inside.length; i += maxWords) {
        const part = inside.slice(i, i + maxWords);
        const last = part[part.length - 1];
        // The line stays up until the next one, unless the speaker stops for a moment.
        const next = inside[i + maxWords]?.s ?? end;
        const until = next - last.e < 0.6 ? next : last.e + 0.2;
        cues.push({ start: part[0].s - clipStart, end: Math.max(until, part[0].s + 0.2) - clipStart, text: part.map((x) => x.w).join(' '), words: part.map((x) => x.s - clipStart) });
      }
      continue;
    }
    // If the segment is only partly inside the clip, keep the words proportional to the overlap.
    const segDur = Math.max(seg.end - seg.start, 0.001);
    const firstWord = Math.floor(((start - seg.start) / segDur) * words.length);
    const lastWord = Math.ceil(((end - seg.start) / segDur) * words.length);
    const inside = words.slice(firstWord, Math.max(lastWord, firstWord + 1));
    const chunks: string[][] = [];
    for (let i = 0; i < inside.length; i += maxWords) chunks.push(inside.slice(i, i + maxWords));
    const per = (end - start) / chunks.length;
    chunks.forEach((chunk, k) => {
      const from = start - clipStart + k * per;
      const text = chunk.join(' ');
      cues.push({ start: from, end: from + per, text, words: spreadWords(text, from, from + per) });
    });
  }
  return cues;
}

const assTime = (t: number) => {
  const cs = Math.max(0, Math.round(t * 100));
  const h = Math.floor(cs / 360000);
  const m = Math.floor((cs % 360000) / 6000);
  const s = Math.floor((cs % 6000) / 100);
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs % 100).padStart(2, '0')}`;
};

/** ASS override tags start with "{" and "\" escapes; neutralise both so transcript text is shown literally. */
const assText = (text: string) =>
  text.replace(/[\r\n]+/g, ' ').replace(/\\/g, '⧵').replace(/\{/g, '(').replace(/\}/g, ')');

/** Caption fonts the user can pick (files in apps/web/public/fonts/captions, SIL OFL). `scale` evens out visual size. */
export const CAPTION_FONTS = {
  sans: { family: 'Noto Sans Arabic', bold: true, scale: 1 },
  ruqaa: { family: 'Aref Ruqaa', bold: false, scale: 1.25 },
  kufi: { family: 'Noto Kufi Arabic', bold: true, scale: 0.92 },
  amiri: { family: 'Amiri', bold: false, scale: 1.45 },
  bold: { family: 'Lalezar', bold: false, scale: 1.05 },
} as const;
export type CaptionFont = keyof typeof CAPTION_FONTS;
export type CaptionColor = 'white' | 'black';
/** plain: the line as it is; highlight: the word being said is coloured; single: one big word at a time. */
export const CAPTION_STYLES = ['plain', 'highlight', 'single'] as const;
export type CaptionStyle = (typeof CAPTION_STYLES)[number];

export function buildAssSubtitles(
  cues: CaptionCue[],
  width: number,
  height: number,
  opts: { hook?: string; durationSeconds?: number; font?: CaptionFont; color?: CaptionColor; style?: CaptionStyle; /** Language of the cues, when they were translated. */ language?: string; /** Words that stay lit and a little larger (the professional montage). */ key?: (cue: CaptionCue, word: number) => boolean } = {}
): string {
  const vertical = height > width;
  // Scripts the caption fonts don't have (Russian, Hindi, Chinese, …) use their own Noto family.
  const own = captionLanguage(opts.language)?.font;
  const font = own ? { family: own, bold: true, scale: 0.95 } : CAPTION_FONTS[opts.font ?? 'sans'] ?? CAPTION_FONTS.sans;
  // White text with a black outline, or black text with a white outline.
  const [textColour, edgeColour] = opts.color === 'black' ? ['&H00141414', '&H00FFFFFF'] : ['&H00FFFFFF', '&H00000000'];
  const fontSize = Math.round(Math.min(width, height) * (vertical ? 0.078 : 0.068) * font.scale);
  const marginV = Math.round(height * (vertical ? 0.2 : 0.08));
  const perLine = Math.max(6, Math.floor((width * 0.84) / fontSize));
  const cueText = (text: string) => wrapUnspaced(text, opts.language ?? '', perLine).map(assText).join('\\N');
  // Languages written without spaces have no separate words to light up.
  const style = captionLanguage(opts.language)?.unspaced ? 'plain' : opts.style ?? 'plain';
  const cueEvents = (c: CaptionCue): string[] => {
    const event = (from: number, to: number, text: string) => `Dialogue: 0,${assTime(from)},${assTime(to)},Default,,0,0,0,,${/[\u0590-\u08ff]/.test(c.text) ? '\u200f' : ''}${text}`;
    const words = wordsOf(c.text);
    if (style === 'plain' || !words.length) return [event(c.start, c.end, cueText(c.text))];
    const starts = c.words?.length === words.length ? c.words : spreadWords(c.text, c.start, c.end);
    const lit = opts.color === 'black' ? '&H6E760F&' : '&H3FD2FF&';
    const keys = words.map((_, k) => opts.key?.(c, k) === true);
    return words.flatMap((word, i) => {
      const from = i === 0 ? c.start : Math.max(c.start, starts[i]);
      const to = i === words.length - 1 ? c.end : Math.min(c.end, starts[i + 1]);
      if (to - from < 0.01) return [];
      if (style === 'single') return [event(from, to, `{\\fs${Math.round(fontSize * 1.35)}\\fscx75\\fscy75\\t(0,90,\\fscx100\\fscy100)}${assText(word)}`)];
      return [event(from, to, words.map((w, k) => {
        const size = keys[k] ? `\\fs${Math.round(fontSize * 1.22)}` : '', on = k === i || (keys[k] && k < i);
        return on || size ? `{${on ? `\\1c${lit}` : ''}${size}}${assText(w)}{${on ? `\\1c${textColour}&` : ''}${size ? `\\fs${fontSize}` : ''}}` : assText(w);
      }).join(' '))];
    });
  };
  const outline = Math.max(3, Math.round(fontSize * 0.11));
  const hookSize = Math.round(Math.min(width, height) * (vertical ? 0.07 : 0.052));
  const hookMarginV = Math.round(height * (vertical ? 0.1 : 0.06));
  const side = Math.round(width * 0.07);
  const hookEvent =
    opts.hook && opts.durationSeconds
      ? [`Dialogue: 1,${assTime(0)},${assTime(opts.durationSeconds)},Hook,,0,0,0,,${assText(opts.hook)}`]
      : [];
  return [
    '[Script Info]',
    'ScriptType: v4.00+',
    `PlayResX: ${width}`,
    `PlayResY: ${height}`,
    'WrapStyle: 0',
    'ScaledBorderAndShadow: yes',
    '',
    // Encoding -1: the reading direction comes from the text, so Arabic words and punctuation keep their order.
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    `Style: Default,${font.family},${fontSize},${textColour},${textColour},${edgeColour},&H78000000,${font.bold ? -1 : 0},0,0,0,100,100,0,0,1,${outline},${opts.color === 'black' ? 0 : 2},2,${side},${side},${marginV},-1`,
    // Hook headline: dark text on a white box, top centre (BorderStyle 3 draws the box in OutlineColour).
    `Style: Hook,Noto Sans Arabic,${hookSize},&H00141414,&H00141414,&H00FFFFFF,&H00000000,-1,0,0,0,100,100,0,0,3,${Math.round(hookSize * 0.35)},0,8,${side},${side},${hookMarginV},-1`,
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    ...hookEvent,
    ...cues.flatMap(cueEvents),
    '',
  ].join('\n');
}
