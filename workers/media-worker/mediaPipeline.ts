import { childEnv } from '../../packages/server-common/childEnv';
import { quietExec } from '../../packages/server-common/quietExec';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';


/**
 * Container formats ffmpeg/ffprobe may open from user files. Playlist-style demuxers (hls, concat, …) are excluded:
 * a crafted "video" that is really a playlist could otherwise make ffmpeg read local files or fetch URLs.
 */
export const INPUT_FORMAT_WHITELIST = 'mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,avi,mpeg,mpegts,flv,asf,mp3,wav,ogg,flac,aac';
export const safeInput = (filePath: string) => ['-format_whitelist', INPUT_FORMAT_WHITELIST, '-i', filePath];

export interface ProbeResult {
  durationSeconds: number;
  width: number;
  height: number;
  /** The largest picture inside the file, in dots: a file can hold several, and any of them may be the one that is opened. */
  dots: number;
  /** Pictures a second (0 when the file does not say). */
  fps: number;
  hasAudio: boolean;
  videoCodec: string;
}

const rate = (r: unknown) => { const [a, b] = String(r ?? '').split('/').map(Number); return a > 0 && b > 0 ? a / b : 0; };

/** `audioOk`: a sound file without a picture is fine (width 0). */
export async function probeMediaFile(filePath: string, audioOk = false): Promise<ProbeResult> {
  const { stdout } = await quietExec(
    'ffprobe',
    ['-v', 'error', '-format_whitelist', INPUT_FORMAT_WHITELIST, '-print_format', 'json', '-show_format', '-show_streams', filePath],
    { env: childEnv(), timeout: 15_000, maxBuffer: 5 * 1024 * 1024 }
  );

  const parsed = JSON.parse(stdout);
  const streams: any[] = parsed.streams ?? [];
  const videoStream = streams.find((s) => s.codec_type === 'video' && !s.disposition?.attached_pic); // a song's cover picture is not a video
  const audioStream = streams.find((s) => s.codec_type === 'audio');
  const duration = Number(parsed.format?.duration ?? 0);

  if (!(videoStream || (audioOk && audioStream)) || !Number.isFinite(duration) || duration <= 0) {
    throw new Error('INVALID_OR_CORRUPT_VIDEO');
  }

  return {
    durationSeconds: duration,
    width: Number(videoStream?.width ?? 0),
    height: Number(videoStream?.height ?? 0),
    dots: Math.max(0, ...streams.filter((s) => s.codec_type === 'video').map((s) => Number(s.width ?? 0) * Number(s.height ?? 0))),
    fps: rate(videoStream?.avg_frame_rate),
    hasAudio: Boolean(audioStream),
    videoCodec: String(videoStream?.codec_name ?? 'unknown'),
  };
}

export async function renderClipMp4(params: {
  workDir: string;
  inputPath: string;
  outputPath: string;
  startSeconds: number;
  endSeconds: number;
  aspectRatio: '9:16' | '16:9' | '1:1' | '4:5';
  preset?: string;
  /** How a video of another shape fills the frame: blurred copy behind it (default), crop to fill,
   *  black bars, or two people one above the other (shots with one person are cropped to fill). */
  framing?: 'blur' | 'fill' | 'fit' | 'split';
  /** Longest output side in pixels (smaller renders much faster on small machines). */
  maxSide?: number;
  /** Builds ASS subtitle text for the output size; when given, captions are burned into the video. */
  captions?: (width: number, height: number) => string | null;
  /** Filters that take dead air out of the middle of the clip (see speechCleanup.ts). */
  cuts?: { video: string; audio: string };
  /** Montage: pushes toward the face, timed in the shortened clip (see montage.ts). Starts with a comma or is empty. */
  pushes?: (width: number, height: number) => string;
  /** Professional montage: colour filters (start with a comma) and what is done to the sound after the cuts. */
  colour?: string;
  sound?: string;
  /** The user's own logo (a PNG) in a top corner. */
  logo?: { path: string; corner: 'tr' | 'tl' };
  /** When given, a JPEG cover is written here: the most typical frame of the reel's opening, same framing, no captions. */
  coverPath?: string;
}): Promise<{ cover: boolean }> {
  const duration = params.endSeconds - params.startSeconds;
  if (duration <= 0 || duration > 600) throw new Error('INVALID_CLIP_DURATION');

  const dims = outputDimensions(params.aspectRatio, params.maxSide);
  // Two people one above the other only makes sense in a tall frame.
  const framing = params.framing === 'split' && dims.h <= dims.w ? 'fill' : params.framing ?? 'fill';
  // For crop-to-fill, follow the person on screen shot by shot: after every camera cut the crop moves to whoever is
  // in the new shot, so nobody is left half outside the frame.
  const focus =
    framing === 'fill' || framing === 'split'
      ? await detectCropTrack(params.inputPath, params.startSeconds, duration, dims.w / dims.h, framing === 'split').catch(() => 0.5)
      : 0.5;
  const source = await probeMediaFile(params.inputPath).catch(() => null);
  // A video smaller than the reel is sharpened before it is enlarged: the same look on far fewer pixels.
  const enlarging = framing === 'fill' && !!source && source.width > 0 && source.height > 0 && Math.max(dims.w / source.width, dims.h / source.height) > 1;
  let vfFilter = framingFilter(framing, dims.w, dims.h, focus, enlarging) + (params.colour ?? '');
  const framedOnly = vfFilter;
  // Phones often film 60 pictures a second. Reels are watched at 30, and half the pictures is half the work.
  if (source && source.fps > 31) vfFilter = `fps=30,${vfFilter}`;
  // After framing (which counts in the original time), before the captions (which count in the shortened time).
  if (params.cuts) vfFilter += `,${params.cuts.video}`;
  vfFilter += params.pushes?.(dims.w, dims.h) ?? '';
  const ass = params.captions?.(dims.w, dims.h);
  if (ass) {
    const assPath = path.join(params.workDir, 'captions.ass');
    if (!/^[A-Za-z0-9_\/.-]+$/.test(assPath)) throw new Error('UNSAFE_WORKDIR_PATH');
    await fs.writeFile(assPath, ass, 'utf8');
    // fontsdir: the caption fonts shipped with the app (Ruqaa, Amiri, Lalezar…); system fonts still work too.
    vfFilter += `,ass=${assPath}${/^[A-Za-z0-9_\/.-]+$/.test(CAPTION_FONTS_DIR) ? `:fontsdir=${CAPTION_FONTS_DIR}` : ''}`;
  }

  if (params.logo) vfFilter += logoFilter(params.logo, dims.w, dims.h);

  try {
    await quietExec(
      'ffmpeg',
      [
        '-y',
        '-ss', params.startSeconds.toFixed(3),
        '-t', duration.toFixed(3),
        '-threads', '1', // decoding: each extra thread holds more full frames in memory
        ...safeInput(params.inputPath),
        '-filter_threads', '1',
        '-vf', vfFilter,
        ...(params.cuts || params.sound ? ['-af', [params.cuts?.audio, params.sound].filter(Boolean).join(',')] : []),
        '-c:v', 'libx264',
        '-preset', params.preset ?? 'medium',
        '-pix_fmt', 'yuv420p',
        // One thread and a short look-ahead: Full HD in the memory 720p used to take.
        '-threads', '1',
        '-x264-params', 'rc-lookahead=5:sync-lookahead=0',
        '-crf', '20',
        '-c:a', 'aac',
        '-b:a', '192k',
        '-movflags', '+faststart',
        params.outputPath,
      ],
      // Small hosts give a fraction of a processor: the limit grows with the reel and its size.
      { env: childEnv(), timeout: Math.round((15 + (duration / 60) * 30 * ((dims.w * dims.h) / (1080 * 1920))) * 60_000), maxBuffer: 10 * 1024 * 1024 }
    );
  } finally {
    await fs.rm(path.join(params.workDir, 'tmp'), { recursive: true, force: true }).catch(() => {});
  }
  if (!params.coverPath) return { cover: false };
  // The cover never blocks the reel: if picking a frame fails, the reel is still delivered without one.
  const cover = await extractCoverJpeg({
    inputPath: params.inputPath, outputPath: params.coverPath, startSeconds: params.startSeconds, durationSeconds: duration, filter: framedOnly,
  }).then(() => true, (err) => { console.error(`cover frame failed: ${(err as Error).message}`); return false; });
  return { cover };
}

/**
 * Writes one JPEG cover from the clip itself. It looks at two frames a second over the first ten seconds (where the
 * strong line is) and keeps the most typical one, which skips blurry cut frames and black fades.
 */
export async function extractCoverJpeg(params: { inputPath: string; outputPath: string; startSeconds: number; durationSeconds: number; filter: string }): Promise<void> {
  const span = Math.max(1, Math.min(10, params.durationSeconds));
  const frames = Math.max(2, Math.round(span * 2));
  await quietExec(
    'ffmpeg',
    [
      '-y',
      '-ss', params.startSeconds.toFixed(3),
      '-t', span.toFixed(3),
      ...safeInput(params.inputPath),
      '-vf', `fps=2,${params.filter},thumbnail=${frames}`, // pick the frames first, then frame only those
      '-frames:v', '1',
      '-q:v', '3',
      '-an',
      params.outputPath,
    ],
    { env: childEnv(), timeout: 6 * 60_000, maxBuffer: 10 * 1024 * 1024 }
  );
  const st = await fs.stat(params.outputPath);
  if (st.size < 1000) throw new Error('COVER_EMPTY');
}

/** The caption fonts shipped with the web app (also used by the settings preview). */
const CAPTION_FONTS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../apps/web/public/fonts/captions');

const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);

/** Longest output side for a project's chosen quality, never above what the machine can make. */
export function qualitySide(quality: unknown, serverMax = 1920): number {
  return Math.min(serverMax, quality === '720' ? 1280 : quality === '2160' ? 3840 : 1920);
}

/** Output size for an aspect ratio, scaled so the longest side is at most maxSide (default 1920, up to 3840 for 4K). */
export function outputDimensions(aspectRatio: '9:16' | '16:9' | '1:1' | '4:5', maxSide = 1920): { w: number; h: number } {
  const base =
    aspectRatio === '9:16' ? { w: 1080, h: 1920 } : aspectRatio === '16:9' ? { w: 1920, h: 1080 } : aspectRatio === '1:1' ? { w: 1080, h: 1080 } : { w: 1080, h: 1350 };
  // 1:1 and 4:5 grow with the same factor as 9:16, so "4K" always means twice the Full HD width.
  const side = Math.max(240, maxSide);
  const scale = side > 1920 ? side / 1920 : Math.min(1, side / Math.max(base.w, base.h));
  return { w: even(base.w * scale), h: even(base.h * scale) };
}

/** Light sharpening of brightness only: gives back the edge that enlarging takes away, without halos. */
const SHARPEN = 'unsharp=5:5:0.4:5:5:0';

/** Puts a logo in a top corner, below the strip the apps cover with their own buttons. */
export function logoFilter(logo: { path: string; corner: 'tr' | 'tl' }, w: number, h: number): string {
  if (!/^[A-Za-z0-9_\/.-]+$/.test(logo.path)) throw new Error('UNSAFE_WORKDIR_PATH');
  const boxW = even(w * 0.22), boxH = even(Math.min(w, h) * 0.16), side = Math.round(w * 0.05), top = Math.round(h * (h > w * 1.5 ? 0.08 : 0.05));
  return `[vl];movie=filename=${logo.path}:f=png_pipe,format=rgba,scale=${boxW}:${boxH}:force_original_aspect_ratio=decrease:flags=lanczos[lg];[vl][lg]overlay=${logo.corner === 'tl' ? side : `W-w-${side}`}:${top}`;
}

/** Share of the picture's width that each person gets when two are shown one above the other. */
const PAIR_WIDTH = 0.48;

/** A value per camera shot, as an ffmpeg expression over t. */
function perShot(shots: CropShot[], value: (s: CropShot) => string): string {
  let x = value(shots[shots.length - 1]);
  for (let k = shots.length - 2; k >= 0; k--) x = `if(lt(t,${shots[k + 1].start.toFixed(3)}),${value(shots[k])},${x})`;
  return x;
}

/** ffmpeg video filter that places any input into a w×h frame. */
export function framingFilter(framing: 'blur' | 'fill' | 'fit' | 'split', w: number, h: number, focus: number | CropShot[] = 0.5, enlarging = false): string {
  if (framing === 'split') {
    const shots = Array.isArray(focus) ? focus : [];
    const fill = framingFilter('fill', w, h, focus);
    if (!shots.some((s) => s.pair)) return fill;
    const half = even(h / 2);
    const person = (i: 0 | 1) => {
      const x = perShot(shots, (s) => `max(0,min(iw-ow,iw*${(s.pair?.[i] ?? 0.5).toFixed(4)}-ow/2))`);
      return `crop=w='trunc(min(iw*${PAIR_WIDTH},ih*${w}/${half})/2)*2':h='trunc(ow*${half}/${w}/2)*2':x='${x}':y='(ih-oh)*0.3',scale=${w}:${half}:flags=lanczos,${SHARPEN},setsar=1`;
    };
    const stack = (from: string, out: string) => `[${from}]split=2[pa][pb];[pa]${person(0)}[pc];[pb]${person(1)}[pd];[pc][pd]vstack,scale=${w}:${h},setsar=1${out}`;
    if (shots.every((s) => s.pair)) return `null[pi];${stack('pi', '')}`;
    // Shots with one person fill the frame; the pair is laid over them only while two people are on screen.
    const on = shots.flatMap((s, i) => (s.pair ? [`gte(t,${s.start.toFixed(3)})*lt(t,${(shots[i + 1]?.start ?? 1e6).toFixed(3)})`] : [])).join('+');
    return `split=2[pi][pf];[pf]${fill}[base];${stack('pi', '[two]')};[base][two]overlay=0:0:enable='${on}',format=yuv420p`;
  }
  if (framing === 'fill') {
    const fx = (v: number) => Math.min(1, Math.max(0, Number.isFinite(v) ? v : 0.5)).toFixed(4);
    // Centre the crop on the focus (0 = left edge, 1 = right edge), kept inside the frame.
    const at = (v: number) => `max(0,min(iw-ow,iw*${fx(v)}-ow/2))`;
    let x: string;
    if (Array.isArray(focus) && focus.length > 1) {
      // One position per camera shot, switched at each cut (t = seconds into the clip).
      x = at(focus[focus.length - 1].focus);
      for (let k = focus.length - 2; k >= 0; k--) x = `if(lt(t,${focus[k + 1].start.toFixed(3)}),${at(focus[k].focus)},${x})`;
    } else {
      x = at(Array.isArray(focus) ? (focus[0]?.focus ?? 0.5) : focus);
    }
    // Cut out the part that stays first, then resize only that: nothing is enlarged just to be thrown away.
    const cut = `crop=w='min(iw,ih*${w}/${h})':h='min(ih,iw*${h}/${w})':x='${x}':y='(ih-oh)/2'`;
    const size = `scale=${w}:${h}:flags=lanczos`;
    return `${cut},${enlarging ? `${SHARPEN},${size}` : `${size},${SHARPEN}`},setsar=1`;
  }
  if (framing === 'fit') return `scale=${w}:${h}:force_original_aspect_ratio=decrease:flags=lanczos,${SHARPEN},pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2:black,setsar=1`;
  // Blurred background: blur a tiny copy (cheap) and scale it up behind the full, uncropped video.
  const sw = even(w / 8), sh = even(h / 8);
  return (
    `split=2[bgsrc][fgsrc];` +
    `[bgsrc]scale=${sw}:${sh}:force_original_aspect_ratio=increase,crop=${sw}:${sh},boxblur=6:2,scale=${w}:${h},eq=brightness=-0.12:saturation=1.15[bg];` +
    `[fgsrc]scale=${w}:${h}:force_original_aspect_ratio=decrease:flags=lanczos,${SHARPEN}[fg];` +
    `[bg][fg]overlay=(W-w)/2:(H-h)/2,setsar=1`
  );
}

/** Longest dead air removed from the front of a reel. */
const MAX_LEAD_SECONDS = 1.5;

/** Seconds of silence before the first word: a reel must open on speech, not on a breath. 0 when it already does. */
export async function leadingSilence(inputPath: string, startSeconds: number): Promise<number> {
  const { stderr } = await quietExec(
    'ffmpeg',
    ['-hide_banner', '-nostats', '-ss', startSeconds.toFixed(3), '-t', '3', ...safeInput(inputPath), '-vn', '-af', 'silencedetect=noise=-35dB:d=0.25', '-f', 'null', '-'],
    { env: childEnv(), timeout: 60_000, maxBuffer: 2 * 1024 * 1024 }
  );
  return parseLeadingSilence(stderr);
}

/** Reads ffmpeg's silencedetect lines; keeps a short breath so the first letter is never clipped. */
export function parseLeadingSilence(log: string): number {
  const from = Number(/silence_start:\s*(-?[\d.]+)/.exec(log)?.[1] ?? NaN);
  const to = Number(/silence_end:\s*([\d.]+)/.exec(log)?.[1] ?? NaN);
  if (!(from <= 0.05) || !Number.isFinite(to)) return 0; // speech from the start, or no speech in the first seconds at all
  return Math.min(MAX_LEAD_SECONDS, Math.max(0, to - 0.08));
}

/** Extracts mono 16 kHz low-bitrate MP3 audio, small enough for speech-to-text APIs. */
export async function extractAudioMp3(params: {
  inputPath: string;
  outputPath: string;
  startSeconds?: number;
  durationSeconds?: number;
}): Promise<void> {
  const args = ['-y'];
  if (params.startSeconds !== undefined) args.push('-ss', params.startSeconds.toFixed(3));
  if (params.durationSeconds !== undefined) args.push('-t', params.durationSeconds.toFixed(3));
  args.push(...safeInput(params.inputPath), '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'libmp3lame', '-b:a', '32k', params.outputPath);
  await quietExec('ffmpeg', args, { env: childEnv(), timeout: 30 * 60_000, maxBuffer: 10 * 1024 * 1024 });
}

export async function sha256File(filePath: string): Promise<string> {
  const { createHash } = await import('node:crypto');
  const { createReadStream } = await import('node:fs');
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(filePath)) hash.update(chunk as Buffer);
  return hash.digest('hex');
}

const SAMPLE_W = 192;
const SAMPLE_H = 108;

/** One camera shot inside a clip: from `start` seconds (clip time) the crop is centred on `focus` (0–1 of the width). */
export interface CropShot {
  start: number;
  focus: number;
  /** Where two people sit side by side in this shot (left one, right one), when asked for and seen. */
  pair?: [number, number];
}

/**
 * Crop positions for every camera shot of the clip. Samples small grey frames (up to 10 a second), splits them at
 * camera cuts and finds the person in each shot, so a cut to another speaker or angle moves the crop with it.
 */
export async function detectCropTrack(inputPath: string, startSeconds: number, durationSeconds: number, outAspect: number, pairs = false): Promise<CropShot[]> {
  const fps = Math.min(10, Math.max(0.5, 600 / Math.max(1, durationSeconds)));
  const { stdout } = await quietExec(
    'ffmpeg',
    [
      '-v', 'error',
      '-ss', startSeconds.toFixed(3),
      '-t', durationSeconds.toFixed(3),
      '-skip_loop_filter', 'all', // the picture is shrunk to a thumbnail: the smoothing pass would be wasted
      ...safeInput(inputPath),
      '-an',
      '-vf', `fps=${fps.toFixed(4)},scale=${SAMPLE_W}:${SAMPLE_H},format=gray`,
      '-f', 'rawvideo',
      'pipe:1',
    ],
    { env: childEnv(), encoding: 'buffer', timeout: 10 * 60_000, maxBuffer: 96 * 1024 * 1024 }
  );
  const probe = await probeMediaFile(inputPath).catch(() => null);
  const srcAspect = probe && probe.width > 0 && probe.height > 0 ? probe.width / probe.height : 16 / 9;
  return cropTrackFromFrames(stdout as Buffer, SAMPLE_W, SAMPLE_H, fps, Math.min(1, outAspect / srcAspect), pairs);
}

/** Shortest shot (seconds) that gets its own crop; shorter flashes keep the neighbouring shot's position. */
const MIN_SHOT_SECONDS = 0.6;
/** At most this many crop changes per clip (keeps the ffmpeg expression small). */
const MAX_SHOTS = 40;

/** Pure part of detectCropTrack, separated for testing. */
export function cropTrackFromFrames(raw: Buffer, w: number, h: number, fps: number, cropFraction: number, pairs = false): CropShot[] {
  const frameSize = w * h;
  const frames = Math.floor(raw.length / frameSize);
  if (frames < 2 || cropFraction >= 0.999) return [{ start: 0, focus: 0.5 }];

  // Mean picture change between consecutive frames; a camera cut changes most of the picture at once.
  const diff: number[] = [], changed: number[] = [];
  for (let k = 1; k < frames; k++) {
    const a = (k - 1) * frameSize, b = k * frameSize;
    let sum = 0, moved = 0;
    for (let i = 0; i < frameSize; i += 2) { const d = Math.abs(raw[b + i] - raw[a + i]); sum += d; if (d > 25) moved++; }
    diff.push(sum / (frameSize / 2));
    changed.push(moved / (frameSize / 2));
  }
  const sorted = [...diff].sort((x, y) => x - y);
  const median = sorted[Math.floor(sorted.length / 2)];
  // Second case: a cut inside one studio, where the wall behind both shots is the same. Less of the picture changes,
  // but it changes in one single step, with calm frames on both sides.
  const isCut = (i: number) => {
    const d = diff[i];
    if (d > Math.max(18, median * 3.5)) return true;
    return d > Math.max(7, median * 5) && changed[i] > 0.1 && d > 3 * Math.max(diff[i - 1] ?? 0, diff[i + 1] ?? 0);
  };

  // Shot boundaries as frame indexes; very short shots are merged into the previous one.
  const minFrames = Math.max(2, Math.round(MIN_SHOT_SECONDS * fps));
  const starts = [0];
  for (let k = 1; k < frames; k++) {
    if (isCut(k - 1) && k - starts[starts.length - 1] >= minFrames) starts.push(k);
  }
  if (starts.length > 1 && frames - starts[starts.length - 1] < minFrames) starts.pop();

  const whole = subjectCenterFromFrames(raw, w, h, cropFraction);
  if (starts.length === 1) return [{ start: 0, focus: whole, ...(pairs ? pairOf(raw, w, h) : {}) }];

  const shots: CropShot[] = starts.map((s, i) => {
    const end = i + 1 < starts.length ? starts[i + 1] : frames;
    const part = raw.subarray(s * frameSize, end * frameSize);
    const focus = end - s >= 2 ? subjectCenterFromFrames(part, w, h, cropFraction, whole) : whole;
    // Switch half a sample before the first frame of the new shot: the cut happened between the two samples.
    return { start: i === 0 ? 0 : Math.max(0, (s - 0.5) / fps), focus, ...(pairs ? pairOf(part, w, h) : {}) };
  });
  // Neighbouring shots that sit in the same place (e.g. a cut between two angles of one wide shot) need no jump.
  const merged: CropShot[] = [];
  for (const shot of shots) {
    const prev = merged[merged.length - 1];
    if (prev && Math.abs(prev.focus - shot.focus) < 0.03 && samePair(prev.pair, shot.pair)) continue;
    merged.push(shot);
  }
  return merged.slice(0, MAX_SHOTS);
}

const samePair = (a?: [number, number], b?: [number, number]) => (!a && !b) || Boolean(a && b && Math.abs(a[0] - b[0]) < 0.03 && Math.abs(a[1] - b[1]) < 0.03);

/**
 * Two people side by side? Looks at where the picture moves and where it has detail (someone listening barely moves).
 * Both sides must be busy and the middle quiet; a single person in the middle is never split in two.
 */
export function pairOf(raw: Buffer, w: number, h: number): { pair?: [number, number] } {
  const frameSize = w * h, frames = Math.floor(raw.length / frameSize);
  if (frames < 1) return {};
  const moves = new Float64Array(w), detail = new Float64Array(w);
  const step = Math.max(1, Math.floor(frames / 30));
  for (let k = 0; k < frames; k += step) {
    const a = k * frameSize, b = Math.min(frames - 1, k + 1) * frameSize;
    for (let y = 0; y < h; y += 2) for (let x = 1; x < w; x++) {
      const g = Math.abs(raw[a + y * w + x] - raw[a + y * w + x - 1]), d = Math.abs(raw[b + y * w + x] - raw[a + y * w + x]);
      if (g > 12) detail[x] += g;
      if (d > 12) moves[x] += d;
    }
  }
  const total = (v: Float64Array) => v.reduce((s, n) => s + n, 0);
  const mt = total(moves), dt = total(detail);
  if (dt <= 0) return {};
  const e = detail.map((v, x) => (2 * v) / dt + (mt > 0 ? moves[x] / mt : 0));
  const sum = (a: number, b: number) => { let s = 0; for (let x = Math.round(a * w); x < Math.round(b * w); x++) s += e[x]; return s; };
  // Something on each side must move, even a little: a plant or a shelf is not a second person.
  const still = (a: number, b: number) => { let s = 0; for (let x = Math.round(a * w); x < Math.round(b * w); x++) s += moves[x]; return s < 0.02 * mt; };
  if (mt <= 0 || still(0, 0.45) || still(0.55, 1)) return {};
  const left = sum(0, 0.45), right = sum(0.55, 1), middle = sum(0.45, 0.55);
  if (Math.min(left, right) < 0.35 * Math.max(left, right) || middle / 0.1 > 0.6 * ((left + right) / 0.9)) return {};
  const centre = (a: number, b: number) => { let s = 0, m = 0; for (let x = Math.round(a * w); x < Math.round(b * w); x++) { s += e[x]; m += e[x] * (x + 0.5); } return m / s / w; };
  return { pair: [centre(0, 0.45), centre(0.55, 1)] };
}

/**
 * Where the speaker is, 0 (left) to 1 (right), in a run of frames. cropFraction is the share of the width the crop
 * keeps; fallback is returned when nothing moves (e.g. a still shot). The crop strip is placed where the picture moves
 * most, avoiding strips whose edges cut through movement (half a face or a body at the border).
 */
export function subjectCenterFromFrames(raw: Buffer, w: number, h: number, cropFraction: number, fallback = 0.5): number {
  const frameSize = w * h;
  const frames = Math.floor(raw.length / frameSize);
  if (frames < 2 || cropFraction >= 0.999) return fallback;

  // Per-pair column motion, so camera cuts (whole picture changes) can be dropped.
  const pairs: { total: number; cols: Float64Array }[] = [];
  for (let k = 1; k < frames; k++) {
    const cols = new Float64Array(w);
    let total = 0;
    const a = (k - 1) * frameSize;
    const b = k * frameSize;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const d = Math.abs(raw[b + y * w + x] - raw[a + y * w + x]);
        if (d > 12) { cols[x] += d; total += d; } // ignore sensor noise and compression shimmer
      }
    }
    pairs.push({ total, cols });
  }
  const totals = pairs.map((p) => p.total).sort((x, y) => x - y);
  const median = totals[Math.floor(totals.length / 2)];
  const energy = new Float64Array(w);
  for (const p of pairs) {
    if (median > 0 && p.total > median * 4) continue; // a camera cut or flash, not the speaker
    for (let x = 0; x < w; x++) energy[x] += p.cols[x];
  }

  const win = Math.max(1, Math.round(w * cropFraction));
  let overall = energy.reduce((a, v) => a + v, 0);
  if (overall <= 0) {
    // A still shot (someone listening): use where the picture has detail, i.e. the person, not a flat background.
    const mid = Math.floor(frames / 2) * frameSize;
    for (let y = 0; y < h; y++) {
      for (let x = 1; x < w; x++) {
        const g = Math.abs(raw[mid + y * w + x] - raw[mid + y * w + x - 1]);
        if (g > 12) energy[x] += g;
      }
    }
    overall = energy.reduce((a, v) => a + v, 0);
    // Detail spread evenly over the whole width says nothing about where a person is.
    const peak = Math.max(...energy);
    if (overall <= 0 || peak < (overall / w) * 3) return fallback;
  }
  // Score every strip: movement inside it, minus movement right at its two edges (that would be a person cut in half).
  const edge = Math.max(2, Math.round(w * 0.02));
  const prefix = new Float64Array(w + 1);
  for (let x = 0; x < w; x++) prefix[x + 1] = prefix[x] + energy[x];
  const range = (a: number, b: number) => prefix[Math.min(w, Math.max(0, b))] - prefix[Math.min(w, Math.max(0, a))];
  let best = -Infinity;
  let bestStart = 0;
  for (let start = 0; start + win <= w; start++) {
    const inside = range(start, start + win);
    // A frame border is not a cut: only penalise edges that fall inside the picture.
    const leftCut = start > 0 ? range(start - edge, start + edge) : 0;
    const rightCut = start + win < w ? range(start + win - edge, start + win + edge) : 0;
    const score = inside - 1.5 * (leftCut + rightCut);
    if (score > best) { best = score; bestStart = start; }
  }
  // The speaker should sit mid-frame: among strips scoring (almost) as well, take the one centred closest to the
  // movement's centre of mass inside the best strip.
  let mass = 0;
  let moment = 0;
  for (let x = bestStart; x < bestStart + win; x++) { mass += energy[x]; moment += energy[x] * (x + 0.5); }
  const target = mass > 0 ? moment / mass : bestStart + win / 2;
  let chosen = bestStart;
  for (let start = 0; start + win <= w; start++) {
    const inside = range(start, start + win);
    const leftCut = start > 0 ? range(start - edge, start + edge) : 0;
    const rightCut = start + win < w ? range(start + win - edge, start + win + edge) : 0;
    if (inside - 1.5 * (leftCut + rightCut) < best - 0.03 * overall) continue;
    if (Math.abs(start + win / 2 - target) < Math.abs(chosen + win / 2 - target)) chosen = start;
  }
  // The crop is kept inside the picture by the filter; return the strip's centre as a share of the width.
  return (chosen + win / 2) / w;
}
