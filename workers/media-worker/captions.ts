import type { TranscriptSegment } from './clipRanker';

export interface CaptionCue {
  start: number;
  end: number;
  text: string;
}

const MAX_WORDS_PER_CUE = 6;

/**
 * Cuts the transcript to the clip window and splits long segments into short cues
 * (a few words each, timed proportionally) so captions read well on short-form video.
 * Times are relative to the clip start.
 */
export function buildCaptionCues(segments: TranscriptSegment[], clipStart: number, clipEnd: number): CaptionCue[] {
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
    for (let i = 0; i < inside.length; i += MAX_WORDS_PER_CUE) chunks.push(inside.slice(i, i + MAX_WORDS_PER_CUE));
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

export function buildAssSubtitles(cues: CaptionCue[], width: number, height: number): string {
  const fontSize = Math.round(Math.min(width, height) * 0.072);
  const marginV = Math.round(height * (height > width ? 0.16 : 0.08));
  const outline = Math.max(2, Math.round(fontSize * 0.08));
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
    `Style: Default,Noto Sans Arabic,${fontSize},&H00FFFFFF,&H00FFFFFF,&H00000000,&H64000000,-1,0,0,0,100,100,0,0,1,${outline},1,2,${Math.round(width * 0.06)},${Math.round(width * 0.06)},${marginV},1`,
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    ...cues.map((c) => `Dialogue: 0,${assTime(c.start)},${assTime(c.end)},Default,,0,0,0,,${assText(c.text)}`),
    '',
  ].join('\n');
}
