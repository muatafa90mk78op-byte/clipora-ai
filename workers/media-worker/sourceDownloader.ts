import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs/promises';
import path from 'node:path';
import { validateAndResolveMediaUrl } from '../../packages/shared-types/urlValidator';

const execFileAsync = promisify(execFile);

/**
 * Downloads a YouTube / Instagram / Facebook video the user has confirmed they hold rights to.
 * The URL is re-validated here (never trust the queue payload) and only the canonical URL
 * built from the extracted video id is handed to yt-dlp, with no shell involved.
 */
export async function downloadRemoteSource(params: {
  rawUrl: string;
  workDir: string;
  ytDlpPath: string;
  maxFilesizeMb: number;
  /** Netscape cookies.txt contents for YouTube, if the owner configured them. */
  youtubeCookies?: string | null;
}): Promise<DownloadedSource> {
  const source = await validateAndResolveMediaUrl(params.rawUrl);
  const outTemplate = path.join(params.workDir, 'source.%(ext)s');

  const cookieArgs: string[] = [];
  if (params.youtubeCookies && source.provider === 'youtube') {
    // Private per-job copy: yt-dlp rewrites the file, and the work dir is deleted afterwards.
    const cookiePath = path.join(params.workDir, 'cookies.txt');
    await fs.writeFile(cookiePath, params.youtubeCookies, { mode: 0o600 });
    cookieArgs.push('--cookies', cookiePath);
  }

  await execFileAsync(
    params.ytDlpPath,
    [
      '--no-playlist',
      '--no-exec',
      '--ignore-config',
      '--no-cache-dir',
      '--restrict-filenames',
      // YouTube needs a JavaScript runtime for its player; Node is already in the image.
      '--js-runtimes', 'node',
      ...cookieArgs,
      '--max-filesize', `${params.maxFilesizeMb}M`,
      // 720p keeps long sources small enough for the free host's disk and memory; clips are rendered at 1080p.
      '-f', 'bv*[height<=720][ext=mp4]+ba[ext=m4a]/b[height<=720][ext=mp4]/b[height<=720]/b',
      '--merge-output-format', 'mp4',
      '-o', outTemplate,
      // Who published it, for Campaign Mode's allowed-channel check (one tab-separated line).
      '--print-to-file', '%(channel_id)s\t%(uploader_id)s\t%(title).200s', path.join(params.workDir, 'source-info.txt'),
      '--', source.canonicalUrl,
    ],
    { timeout: 30 * 60_000, maxBuffer: 20 * 1024 * 1024 }
  );

  const produced = (await fs.readdir(params.workDir)).find((f) => f.startsWith('source.') && !f.endsWith('.part'));
  if (!produced) throw new Error('DOWNLOAD_PRODUCED_NO_FILE');
  const info = await fs.readFile(path.join(params.workDir, 'source-info.txt'), 'utf8').catch(() => '');
  return { filePath: path.join(params.workDir, produced), info: parseSourceInfo(info) };
}

export interface SourceInfo {
  channelId: string | null;
  channelHandle: string | null;
  title: string | null;
}
export interface DownloadedSource {
  filePath: string;
  info: SourceInfo;
}

/** Reads yt-dlp's "channel_id<TAB>uploader_id<TAB>title" line ("NA" when a field is unknown). */
export function parseSourceInfo(line: string): SourceInfo {
  const [channelId, uploaderId, ...title] = line.split('\n')[0].split('\t');
  const clean = (v?: string) => (v && v !== 'NA' ? v.trim().slice(0, 200) : null);
  const handle = clean(uploaderId);
  return { channelId: clean(channelId), channelHandle: handle && handle.startsWith('@') ? handle : null, title: clean(title.join('\t')) };
}
