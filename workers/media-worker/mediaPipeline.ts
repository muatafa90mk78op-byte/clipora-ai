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
}): Promise<void> {
  const duration = params.endSeconds - params.startSeconds;
  if (duration <= 0 || duration > 600) throw new Error('INVALID_CLIP_DURATION');

  const dims = outputDimensions(params.aspectRatio, params.maxSide);
  let vfFilter = framingFilter(params.framing ?? 'blur', dims.w, dims.h);
  const ass = params.captions?.(dims.w, dims.h);
  if (ass) {
    const assPath = path.join(params.workDir, 'captions.ass');
    if (!/^[A-Za-z0-9_\/.-]+$/.test(assPath)) throw new Error('UNSAFE_WORKDIR_PATH');
    await fs.writeFile(assPath, ass, 'utf8');
    vfFilter += `,ass=${assPath}`;
  }

  try {
    await execFileAsync(
      'ffmpeg',
      [
        '-y',
        '-ss', params.startSeconds.toFixed(3),
        '-t', duration.toFixed(3),
        ...safeInput(params.inputPath),
        '-vf', vfFilter,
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

/** Output size for an aspect ratio, scaled so the longest side is at most maxSide (default 1920). */
export function outputDimensions(aspectRatio: '9:16' | '16:9' | '1:1' | '4:5', maxSide = 1920): { w: number; h: number } {
  const base =
    aspectRatio === '9:16' ? { w: 1080, h: 1920 } : aspectRatio === '16:9' ? { w: 1920, h: 1080 } : aspectRatio === '1:1' ? { w: 1080, h: 1080 } : { w: 1080, h: 1350 };
  const scale = Math.min(1, Math.max(240, maxSide) / Math.max(base.w, base.h));
  return { w: even(base.w * scale), h: even(base.h * scale) };
}

/** ffmpeg video filter that places any input into a w×h frame. */
export function framingFilter(framing: 'blur' | 'fill' | 'fit', w: number, h: number): string {
  if (framing === 'fill') return `scale=${w}:${h}:force_original_aspect_ratio=increase,crop=${w}:${h},setsar=1`;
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
