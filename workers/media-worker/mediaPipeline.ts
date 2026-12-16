import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs/promises';
import path from 'node:path';

const execFileAsync = promisify(execFile);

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
    ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', filePath],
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
  /** Builds ASS subtitle text for the output size; when given, captions are burned into the video. */
  captions?: (width: number, height: number) => string | null;
}): Promise<void> {
  const duration = params.endSeconds - params.startSeconds;
  if (duration <= 0 || duration > 600) throw new Error('INVALID_CLIP_DURATION');

  const dims =
    params.aspectRatio === '9:16'
      ? { w: 1080, h: 1920 }
      : params.aspectRatio === '16:9'
      ? { w: 1920, h: 1080 }
      : params.aspectRatio === '1:1'
      ? { w: 1080, h: 1080 }
      : { w: 1080, h: 1350 };

  let vfFilter = `scale=${dims.w}:${dims.h}:force_original_aspect_ratio=decrease,pad=${dims.w}:${dims.h}:(ow-iw)/2:(oh-ih)/2:black,setsar=1`;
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
        '-i', params.inputPath,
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
  args.push('-i', params.inputPath, '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'libmp3lame', '-b:a', '32k', params.outputPath);
  await execFileAsync('ffmpeg', args, { timeout: 30 * 60_000, maxBuffer: 10 * 1024 * 1024 });
}

export async function sha256File(filePath: string): Promise<string> {
  const { createHash } = await import('node:crypto');
  const { createReadStream } = await import('node:fs');
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(filePath)) hash.update(chunk as Buffer);
  return hash.digest('hex');
}
