import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs/promises';
import path from 'node:path';

const execFileAsync = promisify(execFile);

/**
 * Container formats ffmpeg/ffprobe may open from user files. Playlist-style demuxers (hls, concat, …) are excluded:
 * a crafted "video" that is really a playlist could otherwise make ffmpeg read local files or fetch URLs.
 */
export const INPUT_FORMAT_WHITELIST = 'mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,avi,mpeg,mpegts,flv,asf,mp3,wav';
const safeInput = (filePath: string) => ['-format_whitelist', INPUT_FORMAT_WHITELIST, '-i', filePath];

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
    { timeout: 15_000, maxBuffer: 5 * 1024 * 1024 }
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
  /** A PNG shown in the top-right corner for the whole clip (campaign watermark). */
  watermarkPath?: string;
}): Promise<void> {
  const duration = params.endSeconds - params.startSeconds;
  if (duration <= 0 || duration > 600) throw new Error('INVALID_CLIP_DURATION');

  const dims = outputDimensions(params.aspectRatio, params.maxSide);
  const framing = params.framing ?? 'fill';
  // For crop-to-fill, follow the speaker: find where the picture moves most and centre the crop there.
  const focusX =
    framing === 'fill'
      ? await detectSubjectCenter(params.inputPath, params.startSeconds, duration, dims.w / dims.h).catch(() => 0.5)
      : 0.5;
  let vfFilter = framingFilter(framing, dims.w, dims.h, focusX);
  const ass = params.captions?.(dims.w, dims.h);
  if (ass) {
    const assPath = path.join(params.workDir, 'captions.ass');
    if (!/^[A-Za-z0-9_\/.-]+$/.test(assPath)) throw new Error('UNSAFE_WORKDIR_PATH');
    await fs.writeFile(assPath, ass, 'utf8');
    vfFilter += `,ass=${assPath}`;
  }

  // With a watermark: frame the video, overlay the logo top-right, then burn captions on top of both.
  const wm = params.watermarkPath;
  const filterArgs = wm
    ? (() => {
        const [frame, subs] = splitAss(vfFilter);
        const wmW = even(dims.w * 0.22);
        const margin = Math.round(dims.w * 0.04);
        return [
          '-filter_complex',
          `[0:v]${frame}[base];[1:v]scale=${wmW}:-1,format=rgba[wm];[base][wm]overlay=W-w-${margin}:${margin}:eof_action=repeat${subs ? ',' + subs : ''}[v]`,
          '-map', '[v]', '-map', '0:a?',
        ];
      })()
    : ['-vf', vfFilter];

  try {
    await execFileAsync(
      'ffmpeg',
      [
        '-y',
        '-ss', params.startSeconds.toFixed(3),
        '-t', duration.toFixed(3),
        ...safeInput(params.inputPath),
        // Our own validated PNG (owner upload): image2 demuxer, looped for the whole clip.
        ...(wm ? ['-loop', '1', '-f', 'image2', '-i', wm] : []),
        ...filterArgs,
        ...(wm ? ['-shortest'] : []),
        '-c:v', 'libx264',
        '-preset', params.preset ?? 'medium',
        '-threads', '2',
        '-crf', '22',
        '-c:a', 'aac',
        '-b:a', '128k',
        '-movflags', '+faststart',
        params.outputPath,
      ],
      { timeout: 15 * 60_000, maxBuffer: 10 * 1024 * 1024 }
    );
  } finally {
    await fs.rm(path.join(params.workDir, 'tmp'), { recursive: true, force: true }).catch(() => {});
  }
}

const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);

/** Separates a trailing ",ass=…" captions filter from the framing chain. */
function splitAss(vf: string): [string, string | undefined] {
  const i = vf.lastIndexOf(',ass=');
  return i < 0 ? [vf, undefined] : [vf.slice(0, i), vf.slice(i + 1)];
}

/** Output size for an aspect ratio, scaled so the longest side is at most maxSide (default 1920). */
export function outputDimensions(aspectRatio: '9:16' | '16:9' | '1:1' | '4:5', maxSide = 1920): { w: number; h: number } {
  const base =
    aspectRatio === '9:16' ? { w: 1080, h: 1920 } : aspectRatio === '16:9' ? { w: 1920, h: 1080 } : aspectRatio === '1:1' ? { w: 1080, h: 1080 } : { w: 1080, h: 1350 };
  const scale = Math.min(1, Math.max(240, maxSide) / Math.max(base.w, base.h));
  return { w: even(base.w * scale), h: even(base.h * scale) };
}

/** ffmpeg video filter that places any input into a w×h frame. */
export function framingFilter(framing: 'blur' | 'fill' | 'fit', w: number, h: number, focusX = 0.5): string {
  if (framing === 'fill') {
    const f = Math.min(1, Math.max(0, Number.isFinite(focusX) ? focusX : 0.5)).toFixed(4);
    // Centre the crop on focusX (0 = left edge, 1 = right edge), kept inside the frame.
    return `scale=${w}:${h}:force_original_aspect_ratio=increase,crop=${w}:${h}:'max(0,min(iw-ow,iw*${f}-ow/2))':'(ih-oh)/2',setsar=1`;
  }
  if (framing === 'fit') return `scale=${w}:${h}:force_original_aspect_ratio=decrease,pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2:black,setsar=1`;
  // Blurred background: blur a tiny copy (cheap) and scale it up behind the full, uncropped video.
  const sw = even(w / 8), sh = even(h / 8);
  return (
    `split=2[bgsrc][fgsrc];` +
    `[bgsrc]scale=${sw}:${sh}:force_original_aspect_ratio=increase,crop=${sw}:${sh},boxblur=6:2,scale=${w}:${h},eq=brightness=-0.12:saturation=1.15[bg];` +
    `[fgsrc]scale=${w}:${h}:force_original_aspect_ratio=decrease[fg];` +
    `[bg][fg]overlay=(W-w)/2:(H-h)/2,setsar=1`
  );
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
  await execFileAsync('ffmpeg', args, { timeout: 30 * 60_000, maxBuffer: 10 * 1024 * 1024 });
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

/**
 * Where the speaker is, as a horizontal position from 0 (left) to 1 (right). Samples ~40 small grey frames of the
 * clip and finds the crop-width strip where the picture changes most (a talking, gesturing person), ignoring
 * camera cuts. Falls back to the centre when nothing moves. Free and fast: no face-detection model needed.
 */
export async function detectSubjectCenter(inputPath: string, startSeconds: number, durationSeconds: number, outAspect: number): Promise<number> {
  const fps = Math.min(4, Math.max(0.2, 40 / Math.max(1, durationSeconds)));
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
    { encoding: 'buffer', timeout: 120_000, maxBuffer: 64 * 1024 * 1024 }
  );
  const probe = await probeMediaFile(inputPath).catch(() => null);
  const srcAspect = probe && probe.width > 0 && probe.height > 0 ? probe.width / probe.height : 16 / 9;
  return subjectCenterFromFrames(stdout as Buffer, SAMPLE_W, SAMPLE_H, Math.min(1, outAspect / srcAspect));
}

/** Pure part of detectSubjectCenter, separated for testing. cropFraction is the share of the width the crop keeps. */
export function subjectCenterFromFrames(raw: Buffer, w: number, h: number, cropFraction: number): number {
  const frameSize = w * h;
  const frames = Math.floor(raw.length / frameSize);
  if (frames < 2 || cropFraction >= 0.999) return 0.5;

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
  let sum = 0;
  for (let x = 0; x < win; x++) sum += energy[x];
  let best = sum;
  let bestStart = 0;
  let overall = sum;
  for (let x = win; x < w; x++) {
    sum += energy[x] - energy[x - win];
    overall += energy[x];
    if (sum > best) { best = sum; bestStart = x - win + 1; }
  }
  if (overall <= 0) return 0.5;
  // Centre on the motion's centre of mass inside the best strip, so the speaker sits mid-frame.
  let mass = 0;
  let moment = 0;
  for (let x = bestStart; x < bestStart + win; x++) { mass += energy[x]; moment += energy[x] * (x + 0.5); }
  return mass > 0 ? moment / mass / w : (bestStart + win / 2) / w;
}
