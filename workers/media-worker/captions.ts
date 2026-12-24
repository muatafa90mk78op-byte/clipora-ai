import type { TranscriptSegment } from './clipRanker';
import { captionLanguage, wrapUnspaced } from '../../packages/shared-types/captionLanguages';

export interface CaptionCue {
  start: number;
  end: number;
  text: string;
}

const MAX_WORDS_PER_CUE = 4;

/**
 * Cuts the transcript to the clip window and splits long segments into short cues
 * (a few words each, timed proportionally) so captions read well on short-form video.
 * Times are relative to the clip start.
 */
export function buildCaptionCues(segments: TranscriptSegment[], clipStart: number, clipEnd: number, maxWords = MAX_WORDS_PER_CUE): CaptionCue[] {
  const cues: CaptionCue[] = [];
  for (const seg of segments) {
    const start = Math.max(seg.start, clipStart);
    const end = Math.min(seg.end, clipEnd);
    if (end - start < 0.2) continue;
    const words = seg.text.trim().split(/\s+/).filter(Boolean);
    if (!words.length) continue;
    // If the segment is only partly inside the clip, keep the words proportional to the overlap.
    const segDur = Math.max(seg.end - seg.start, 0.001);
    const firstWord = Math.floor(((start - seg.start) / segDur) * words.length);
    const lastWord = Math.ceil(((end - seg.start) / segDur) * words.length);
    const inside = words.slice(firstWord, Math.max(lastWord, firstWord + 1));
    const chunks: string[][] = [];
    for (let i = 0; i < inside.length; i += maxWords) chunks.push(inside.slice(i, i + maxWords));
    const per = (end - start) / chunks.length;
    chunks.forEach((chunk, k) => {
      cues.push({
        start: start - clipStart + k * per,
        end: start - clipStart + (k + 1) * per,
        text: chunk.join(' '),
      });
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

export function buildAssSubtitles(
  cues: CaptionCue[],
  width: number,
  height: number,
  opts: { hook?: string; durationSeconds?: number; font?: CaptionFont; color?: CaptionColor; /** Language of the cues, when they were translated. */ language?: string } = {}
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
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    `Style: Default,${font.family},${fontSize},${textColour},${textColour},${edgeColour},&H78000000,${font.bold ? -1 : 0},0,0,0,100,100,0,0,1,${outline},${opts.color === 'black' ? 0 : 2},2,${side},${side},${marginV},1`,
    // Hook headline: dark text on a white box, top centre (BorderStyle 3 draws the box in OutlineColour).
    `Style: Hook,Noto Sans Arabic,${hookSize},&H00141414,&H00141414,&H00FFFFFF,&H00000000,-1,0,0,0,100,100,0,0,3,${Math.round(hookSize * 0.35)},0,8,${side},${side},${hookMarginV},1`,
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    ...hookEvent,
    ...cues.map((c) => `Dialogue: 0,${assTime(c.start)},${assTime(c.end)},Default,,0,0,0,,${cueText(c.text)}`),
    '',
  ].join('\n');
}
