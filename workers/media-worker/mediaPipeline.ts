import { execFile } from 'node:child_process';
import { childEnv } from '../../packages/server-common/childEnv';
import { promisify } from 'node:util';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const execFileAsync = promisify(execFile);

/**
 * Container formats ffmpeg/ffprobe may open from user files. Playlist-style demuxers (hls, concat, …) are excluded:
 * a crafted "video" that is really a playlist could otherwise make ffmpeg read local files or fetch URLs.
 */
export const INPUT_FORMAT_WHITELIST = 'mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,avi,mpeg,mpegts,flv,asf,mp3,wav';
export const safeInput = (filePath: string) => ['-format_whitelist', INPUT_FORMAT_WHITELIST, '-i', filePath];

export interface ProbeResult {
  durationSeconds: number;
  width: number;
  height: number;
  hasAudio: boolean;
  videoCodec: string;
}

export async function probeMediaFile(filePath: string): Promise<ProbeResult> {
  const { stdout } = await execFileAsync(
    'ffprobe',
    ['-v', 'error', '-format_whitelist', INPUT_FORMAT_WHITELIST, '-print_format', 'json', '-show_format', '-show_streams', filePath],
    { env: childEnv(), timeout: 15_000, maxBuffer: 5 * 1024 * 1024 }
  );

  const parsed = JSON.parse(stdout);
  const streams: any[] = parsed.streams ?? [];
  const videoStream = streams.find((s) => s.codec_type === 'video');
  const audioStream = streams.find((s) => s.codec_type === 'audio');
  const duration = Number(parsed.format?.duration ?? 0);

  if (!videoStream || !Number.isFinite(duration) || duration <= 0) {
    throw new Error('INVALID_OR_CORRUPT_VIDEO');
  }

  return {
    durationSeconds: duration,
    width: Number(videoStream.width ?? 0),
    height: Number(videoStream.height ?? 0),
    hasAudio: Boolean(audioStream),
    videoCodec: String(videoStream.codec_name ?? 'unknown'),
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
  /** How a video of another shape fills the frame: blurred copy behind it (default), crop to fill, or black bars. */
  framing?: 'blur' | 'fill' | 'fit';
  /** Longest output side in pixels (smaller renders much faster on small machines). */
  maxSide?: number;
  /** Builds ASS subtitle text for the output size; when given, captions are burned into the video. */
  captions?: (width: number, height: number) => string | null;
  /** Filters that take dead air out of the middle of the clip (see speechCleanup.ts). */
  cuts?: { video: string; audio: string };
  /** When given, a JPEG cover is written here: the most typical frame of the reel's opening, same framing, no captions. */
  coverPath?: string;
}): Promise<{ cover: boolean }> {
  const duration = params.endSeconds - params.startSeconds;
  if (duration <= 0 || duration > 600) throw new Error('INVALID_CLIP_DURATION');

  const dims = outputDimensions(params.aspectRatio, params.maxSide);
  const framing = params.framing ?? 'fill';
  // For crop-to-fill, follow the person on screen shot by shot: after every camera cut the crop moves to whoever is
  // in the new shot, so nobody is left half outside the frame.
  const focus =
    framing === 'fill'
      ? await detectCropTrack(params.inputPath, params.startSeconds, duration, dims.w / dims.h).catch(() => 0.5)
      : 0.5;
  let vfFilter = framingFilter(framing, dims.w, dims.h, focus);
  const framedOnly = vfFilter;
  // After framing (which counts in the original time), before the captions (which count in the shortened time).
  if (params.cuts) vfFilter += `,${params.cuts.video}`;
  const ass = params.captions?.(dims.w, dims.h);
  if (ass) {
    const assPath = path.join(params.workDir, 'captions.ass');
    if (!/^[A-Za-z0-9_\/.-]+$/.test(assPath)) throw new Error('UNSAFE_WORKDIR_PATH');
    await fs.writeFile(assPath, ass, 'utf8');
    // fontsdir: the caption fonts shipped with the app (Ruqaa, Amiri, Lalezar…); system fonts still work too.
    vfFilter += `,ass=${assPath}${/^[A-Za-z0-9_\/.-]+$/.test(CAPTION_FONTS_DIR) ? `:fontsdir=${CAPTION_FONTS_DIR}` : ''}`;
  }

  try {
    await execFileAsync(
      'ffmpeg',
      [
        '-y',
        '-ss', params.startSeconds.toFixed(3),
        '-t', duration.toFixed(3),
        '-threads', '1', // decoding: each extra thread holds more full frames in memory
        ...safeInput(params.inputPath),
        '-filter_threads', '1',
        '-vf', vfFilter,
        ...(params.cuts ? ['-af', params.cuts.audio] : []),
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
  await execFileAsync(
    'ffmpeg',
    [
      '-y',
      '-ss', params.startSeconds.toFixed(3),
      '-t', span.toFixed(3),
      ...safeInput(params.inputPath),
      '-vf', `${params.filter},fps=2,thumbnail=${frames}`,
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

/** ffmpeg video filter that places any input into a w×h frame. */
export function framingFilter(framing: 'blur' | 'fill' | 'fit', w: number, h: number, focus: number | CropShot[] = 0.5): string {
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
    return `scale=${w}:${h}:force_original_aspect_ratio=increase:flags=lanczos,crop=${w}:${h}:'${x}':'(ih-oh)/2',${SHARPEN},setsar=1`;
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
  const { stderr } = await execFileAsync(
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
  await execFileAsync('ffmpeg', args, { env: childEnv(), timeout: 30 * 60_000, maxBuffer: 10 * 1024 * 1024 });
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
}

/**
 * Crop positions for every camera shot of the clip. Samples small grey frames (up to 10 a second), splits them at
 * camera cuts and finds the person in each shot, so a cut to another speaker or angle moves the crop with it.
 */
export async function detectCropTrack(inputPath: string, startSeconds: number, durationSeconds: number, outAspect: number): Promise<CropShot[]> {
  const fps = Math.min(10, Math.max(0.5, 600 / Math.max(1, durationSeconds)));
  const { stdout } = await execFileAsync(
    'ffmpeg',
    [
      '-v', 'error',
      '-ss', startSeconds.toFixed(3),
      '-t', durationSeconds.toFixed(3),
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
  return cropTrackFromFrames(stdout as Buffer, SAMPLE_W, SAMPLE_H, fps, Math.min(1, outAspect / srcAspect));
}

/** Shortest shot (seconds) that gets its own crop; shorter flashes keep the neighbouring shot's position. */
const MIN_SHOT_SECONDS = 0.6;
/** At most this many crop changes per clip (keeps the ffmpeg expression small). */
const MAX_SHOTS = 40;

/** Pure part of detectCropTrack, separated for testing. */
export function cropTrackFromFrames(raw: Buffer, w: number, h: number, fps: number, cropFraction: number): CropShot[] {
  const frameSize = w * h;
  const frames = Math.floor(raw.length / frameSize);
  if (frames < 2 || cropFraction >= 0.999) return [{ start: 0, focus: 0.5 }];

  // Mean picture change between consecutive frames; a camera cut changes most of the picture at once.
  const diff: number[] = [];
  for (let k = 1; k < frames; k++) {
    const a = (k - 1) * frameSize, b = k * frameSize;
    let sum = 0;
    for (let i = 0; i < frameSize; i += 2) sum += Math.abs(raw[b + i] - raw[a + i]);
    diff.push(sum / (frameSize / 2));
  }
  const sorted = [...diff].sort((x, y) => x - y);
  const median = sorted[Math.floor(sorted.length / 2)];
  const isCut = (d: number) => d > Math.max(18, median * 3.5);

  // Shot boundaries as frame indexes; very short shots are merged into the previous one.
  const minFrames = Math.max(2, Math.round(MIN_SHOT_SECONDS * fps));
  const starts = [0];
  for (let k = 1; k < frames; k++) {
    if (isCut(diff[k - 1]) && k - starts[starts.length - 1] >= minFrames) starts.push(k);
  }
  if (starts.length > 1 && frames - starts[starts.length - 1] < minFrames) starts.pop();

  const whole = subjectCenterFromFrames(raw, w, h, cropFraction);
  if (starts.length === 1) return [{ start: 0, focus: whole }];

  const shots: CropShot[] = starts.map((s, i) => {
    const end = i + 1 < starts.length ? starts[i + 1] : frames;
    const part = raw.subarray(s * frameSize, end * frameSize);
    const focus = end - s >= 2 ? subjectCenterFromFrames(part, w, h, cropFraction, whole) : whole;
    // Switch half a sample before the first frame of the new shot: the cut happened between the two samples.
    return { start: i === 0 ? 0 : Math.max(0, (s - 0.5) / fps), focus };
  });
  // Neighbouring shots that sit in the same place (e.g. a cut between two angles of one wide shot) need no jump.
  const merged: CropShot[] = [];
  for (const shot of shots) {
    const prev = merged[merged.length - 1];
    if (prev && Math.abs(prev.focus - shot.focus) < 0.03) continue;
    merged.push(shot);
  }
  return merged.slice(0, MAX_SHOTS);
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
