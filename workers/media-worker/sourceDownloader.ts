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
}): Promise<string> {
  const source = await validateAndResolveMediaUrl(params.rawUrl);
  const outTemplate = path.join(params.workDir, 'source.%(ext)s');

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
      '--max-filesize', `${params.maxFilesizeMb}M`,
      '-f', 'bv*[height<=1080][ext=mp4]+ba[ext=m4a]/b[height<=1080][ext=mp4]/b[height<=1080]/b',
      '--merge-output-format', 'mp4',
      '-o', outTemplate,
      '--', source.canonicalUrl,
    ],
    { timeout: 30 * 60_000, maxBuffer: 20 * 1024 * 1024 }
  );

  const produced = (await fs.readdir(params.workDir)).find((f) => f.startsWith('source.'));
  if (!produced) throw new Error('DOWNLOAD_PRODUCED_NO_FILE');
  return path.join(params.workDir, produced);
}
