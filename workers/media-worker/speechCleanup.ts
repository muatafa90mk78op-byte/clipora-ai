import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { childEnv } from '../../packages/server-common/childEnv';
import { safeInput } from './mediaPipeline';
import { mapCue, type CaptionCue } from './captions';

const execFileAsync = promisify(execFile);

/** A stretch of the clip (seconds from its start) that is taken out. */
export interface Cut { from: number; to: number }

/** Shorter pauses are how people talk; only dead air is removed, and a short breath is always left. */
const MIN_PAUSE = 0.7;
const BREATH = 0.15;
const MAX_CUTS = 25;
/** The pause a montage takes out. */
export const MONTAGE_PAUSE = 0.38;

/** Finds the silent stretches inside a clip with ffmpeg's silence detector. */
export async function findPauses(inputPath: string, startSeconds: number, durationSeconds: number, minPause = MIN_PAUSE): Promise<Cut[]> {
  const { stderr } = await execFileAsync(
    'ffmpeg',
    ['-hide_banner', '-nostats', '-ss', startSeconds.toFixed(3), '-t', durationSeconds.toFixed(3), ...safeInput(inputPath), '-vn', '-af', `silencedetect=noise=-35dB:d=${minPause}`, '-f', 'null', '-'],
    { env: childEnv(), timeout: 2 * 60_000, maxBuffer: 4 * 1024 * 1024 }
  );
  return parsePauses(stderr);
}

export function parsePauses(log: string): Cut[] {
  const out: Cut[] = [];
  let from: number | null = null;
  for (const m of log.matchAll(/silence_(start|end):\s*(-?[\d.]+)/g)) {
    if (m[1] === 'start') from = Math.max(0, Number(m[2]));
    else if (from !== null) { out.push({ from, to: Number(m[2]) }); from = null; }
  }
  return out; // a silence still open at the end is the clip's own ending and stays
}

/**
 * Speech can be quieter than the detector's limit: a pause that holds a whole spoken word is somebody talking softly.
 * `spoken` are the times of the words (or of the lines, where words have none), in the same seconds as the pauses.
 */
export const realPauses = (pauses: Cut[], spoken: Cut[]): Cut[] =>
  pauses.filter((p) => !spoken.some((w) => w.to - w.from > 0.08 && w.from >= p.from - 0.05 && w.to <= p.to + 0.05));

/** The spoken words of a stretch of the video, timed from its start. */
export const spokenTimes = (segments: { start: number; end: number; times?: number[] }[], start: number, end: number): Cut[] =>
  segments.filter((s) => s.end > start && s.start < end).flatMap((s) => (s.times?.length
    ? Array.from({ length: s.times.length / 2 }, (_, i) => ({ from: s.times![i * 2] - start, to: s.times![i * 2 + 1] - start }))
    : [{ from: s.start - start, to: s.end - start }]));

/** What to take out: the middle of each pause, longest first, never making the reel shorter than `shortest` seconds. */
export function planCuts(pauses: Cut[], duration: number, shortest: number, tight = false): Cut[] {
  // Montage: quicker talk. A shorter breath is left, and more pauses may go.
  const breath = tight ? 0.09 : BREATH, least = tight ? 0.2 : 0.3, most = tight ? 90 : MAX_CUTS;
  let spare = duration - shortest;
  const chosen: Cut[] = [];
  const candidates = pauses
    .map((p) => ({ from: p.from + breath, to: Math.min(duration, p.to) - breath }))
    .filter((c) => c.to - c.from >= least)
    .sort((a, b) => b.to - b.from - (a.to - a.from));
  for (const c of candidates) {
    if (chosen.length >= most) break;
    if (c.to - c.from > spare) continue;
    spare -= c.to - c.from;
    chosen.push(c);
  }
  return chosen.sort((a, b) => a.from - b.from);
}

export const cutTotal = (cuts: Cut[]) => cuts.reduce((n, c) => n + c.to - c.from, 0);

/** Where a moment of the original clip lands after the cuts. */
export const shiftTime = (t: number, cuts: Cut[]) => t - cuts.reduce((n, c) => n + Math.max(0, Math.min(t, c.to) - c.from), 0);

export const shiftCues = (cues: CaptionCue[], cuts: Cut[]): CaptionCue[] =>
  cues.map((c) => mapCue(c, (t) => shiftTime(t, cuts))).filter((c) => c.end - c.start > 0.05);

/** ffmpeg filters that drop the cuts and close the gaps, keeping picture and sound together. */
export function cutFilters(cuts: Cut[]): { video: string; audio: string } {
  const n = (v: number) => v.toFixed(3);
  const drop = cuts.map((c) => `gte(t,${n(c.from)})*lt(t,${n(c.to)})`).join('+');
  // Time is read from PTS*TB: the shorthand T is not the same moment in every ffmpeg version.
  const gone = cuts.map((c) => `gte(PTS*TB,${n(c.to)})*${n(c.to - c.from)}`).join('+');
  // Sound is cut to the sample and joined, so it never depends on where an audio frame happens to start.
  const kept = [0, ...cuts.map((c) => c.to)].map((from, i) => ({ from, to: cuts[i]?.from })).filter((k) => k.to === undefined || k.to > k.from);
  const parts = kept.map((k, i) => `[cs${i}]atrim=start=${n(k.from)}${k.to === undefined ? '' : `:end=${n(k.to)}`},asetpts=PTS-STARTPTS[ck${i}]`);
  return {
    video: `select='not(${drop})',setpts='PTS-(${gone})/TB'`,
    audio: kept.length === 1
      ? `atrim=start=${n(kept[0].from)},asetpts=PTS-STARTPTS`
      : `asplit=${kept.length}${kept.map((_, i) => `[cs${i}]`).join('')};${parts.join(';')};${kept.map((_, i) => `[ck${i}]`).join('')}concat=n=${kept.length}:v=0:a=1`,
  };
}
