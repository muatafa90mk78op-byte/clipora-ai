import { childEnv } from '../../packages/server-common/childEnv';
import { quietExec } from '../../packages/server-common/quietExec';
import { safeInput } from './mediaPipeline';

/** What the user is told about a finished reel. Each has a text under `note_…` in the dictionaries. */
export const VIDEO_NOTES = ['black', 'frozen', 'silent', 'quiet'] as const;
export type VideoNote = (typeof VIDEO_NOTES)[number];

/** Seconds of black, standing still and silence in a stretch of video, and how loud it is on average (dB). */
export interface VideoReading { black: number; frozen: number; silent: number; volume: number | null; picture: boolean; sound: boolean }

/** A scene that fills the screen lasts 3 seconds at most, so a picture that stands still longer than this is not ours. */
const LONG = { black: 1, frozen: 5, silent: 3 };
const QUIET_DB = -32;

/** Watches a file once, small and at five pictures a second, so it costs little next to making it. */
export async function readVideo(filePath: string, seconds: number, start = 0): Promise<VideoReading> {
  const { stderr } = await quietExec(
    'ffmpeg',
    ['-hide_banner', '-nostats', '-threads', '1', '-ss', start.toFixed(3), '-t', seconds.toFixed(3), ...safeInput(filePath),
      '-map', '0:V:0?', '-map', '0:a:0?', '-sn', '-dn',
      '-vf', `fps=5,scale=160:-2:flags=fast_bilinear,blackdetect=d=${LONG.black}:pix_th=0.08:pic_th=0.99,freezedetect=n=-55dB:d=${LONG.frozen}`,
      '-af', `silencedetect=noise=-45dB:d=${LONG.silent},volumedetect`, '-f', 'null', '-'],
    { env: childEnv(), timeout: 5 * 60_000, maxBuffer: 4 * 1024 * 1024 }
  );
  return parseReading(stderr, seconds);
}

/** Adds up `…_start` and `…_end` pairs; a stretch still open when the video ends runs to its end. */
function openStretches(log: string, name: string, seconds: number): number {
  let total = 0, from: number | null = null;
  for (const m of log.matchAll(new RegExp(`${name}_(start|end): *(-?[\\d.]+)`, 'g'))) {
    if (m[1] === 'start') from = Math.max(0, Number(m[2]));
    else if (from !== null) { total += Number(m[2]) - from; from = null; }
  }
  return total + (from === null ? 0 : Math.max(0, seconds - from));
}

export function parseReading(log: string, seconds: number): VideoReading {
  const volume = /mean_volume: (-?[\d.]+|-inf) dB/.exec(log)?.[1];
  const made = log.split(/^Output #0/m)[1] ?? '';
  return {
    black: [...log.matchAll(/black_duration:([\d.]+)/g)].reduce((n, m) => n + Number(m[1]), 0),
    frozen: openStretches(log, 'freeze', seconds),
    silent: openStretches(log, 'silence', seconds),
    volume: volume === undefined ? null : volume === '-inf' ? -91 : Number(volume),
    picture: /Stream #0:\d+.*: Video:/.test(made),
    sound: /Stream #0:\d+.*: Audio:/.test(made),
  };
}

const most = (part: number, seconds: number) => part >= seconds * 0.9;

/**
 * Looks at a reel before it is handed over.
 * Throws RENDER_BROKEN when the reel lost its picture or its sound while the original has them, so the job makes it again.
 * Anything the original already had is no fault of the reel: it is handed over with a note that says so.
 */
export async function checkVideo(output: string, seconds: number, source: { path: string; start: number; seconds: number }): Promise<VideoNote[]> {
  const got = await readVideo(output, seconds);
  if (!got.picture) throw new Error('RENDER_BROKEN');
  const dark = most(got.black, seconds), mute = !got.sound || most(got.silent, seconds) || (got.volume ?? -91) < -60;
  if (dark || mute) {
    const was = await readVideo(source.path, source.seconds, source.start);
    if (dark && was.picture && !most(was.black, source.seconds)) throw new Error('RENDER_BROKEN');
    if (mute && was.sound && !most(was.silent, source.seconds) && (was.volume ?? -91) >= -60) throw new Error('RENDER_BROKEN');
  }
  const notes: VideoNote[] = [];
  if (got.black) notes.push('black');
  if (got.frozen && !dark) notes.push('frozen');
  if (mute || got.silent) notes.push('silent');
  else if ((got.volume ?? 0) < QUIET_DB) notes.push('quiet');
  return notes;
}
