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
}): Promise<string> {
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
      '--', source.canonicalUrl,
    ],
    { timeout: 30 * 60_000, maxBuffer: 20 * 1024 * 1024 }
  );

  const produced = (await fs.readdir(params.workDir)).find((f) => f.startsWith('source.') && !f.endsWith('.part'));
  if (!produced) throw new Error('DOWNLOAD_PRODUCED_NO_FILE');
  return path.join(params.workDir, produced);
}
