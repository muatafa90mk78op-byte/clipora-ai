import { execFile } from 'node:child_process';
import { childEnv } from '../../packages/server-common/childEnv';
import { promisify } from 'node:util';
import fs from 'node:fs/promises';
import path from 'node:path';
import { downloadSharedFile } from './sharedFile';
import { validateAndResolveMediaUrl } from '../../packages/shared-types/urlValidator';

const execFileAsync = promisify(execFile);

/**
 * Downloads a YouTube / Instagram / Facebook / Google Drive / Dropbox video the user has confirmed they hold rights to.
 * The URL is re-validated here (never trust the queue payload) and only the canonical URL
 * built from the extracted video id is handed to yt-dlp, with no shell involved.
 */
export async function downloadRemoteSource(params: {
  rawUrl: string;
  workDir: string;
  ytDlpPath: string;
  maxFilesizeMb: number;
  /** Tallest picture to fetch, while the picture file stays under hdMaxMb. */
  maxHeight?: number;
  hdMaxMb?: number;
  /** Netscape cookies.txt contents for YouTube, if the owner configured them. */
  youtubeCookies?: string | null;
}): Promise<DownloadedSource> {
  const source = await validateAndResolveMediaUrl(params.rawUrl);
  if (source.provider === 'drive' || source.provider === 'dropbox') {
    const file = await downloadSharedFile(source, params.workDir, params.maxFilesizeMb);
    return { filePath: file.filePath, info: { channelId: null, channelHandle: null, title: file.name } };
  }
  const outTemplate = path.join(params.workDir, 'source.%(ext)s');

  let cookiePath: string | null = null;
  if (params.youtubeCookies && source.provider === 'youtube') {
    // Private per-job copy: yt-dlp rewrites the file, and the work dir is deleted afterwards.
    cookiePath = path.join(params.workDir, 'cookies.txt');
    await fs.writeFile(cookiePath, params.youtubeCookies, { mode: 0o600 });
  }

  const base = [
    '--no-playlist',
    '--no-exec',
    '--ignore-config',
    '--no-cache-dir',
    '--restrict-filenames',
    // YouTube needs a JavaScript runtime for its player; Node is already in the image.
    '--js-runtimes', 'node',
    '--max-filesize', `${params.maxFilesizeMb}M`,
    '-f', sourceFormat(params.maxHeight, params.hdMaxMb),
    '--merge-output-format', 'mp4',
    '-o', outTemplate,
    // Who published it, for Campaign Mode's allowed-channel check (one tab-separated line).
    '--print-to-file', '%(channel_id)s\t%(uploader_id)s\t%(title).200s', path.join(params.workDir, 'source-info.txt'),
  ];

  // YouTube often refuses servers. Several ways in are tried before giving up, so one refusal is not the end.
  const failures: string[] = [];
  let deadCookies = false;
  for (const attempt of downloadAttempts(source.provider, Boolean(cookiePath))) {
    if (attempt.cookies && deadCookies) continue;
    const args = [...base, ...(attempt.cookies && cookiePath ? ['--cookies', cookiePath] : []), ...attempt.extra, '--', source.canonicalUrl];
    try {
      await execFileAsync(params.ytDlpPath, args, { env: childEnv(), timeout: 30 * 60_000, maxBuffer: 20 * 1024 * 1024 });
      failures.length = 0;
      break;
    } catch (err) {
      const e = err as { stderr?: string; message?: string };
      const msg = `${e.stderr || ''}\n${e.message || ''}`;
      failures.push(`[${attempt.name}] ${msg.slice(-1200)}`);
      await removePartial(params.workDir);
      // A video that is gone or private will not come back with another client.
      if (isVideoGone(msg)) break;
      if (cookiesExpired(msg)) deadCookies = true;
    }
  }
  if (failures.length) throw new Error(failures.join('\n').slice(-4000));

  const produced = (await fs.readdir(params.workDir)).find((f) => f.startsWith('source.') && !f.endsWith('.part'));
  if (!produced) throw new Error('DOWNLOAD_PRODUCED_NO_FILE');
  const info = await fs.readFile(path.join(params.workDir, 'source-info.txt'), 'utf8').catch(() => '');
  return { filePath: path.join(params.workDir, produced), info: parseSourceInfo(info) };
}

/**
 * A vertical reel is a narrow strip of a wide video, so every extra line of the source shows. Sharp copies are taken
 * when they are small enough for the host's disk and storage; long videos fall back to 720p.
 */
export function sourceFormat(maxHeight = 1080, hdMaxMb = 300): string {
  const sharp = maxHeight > 720 && hdMaxMb > 0
    ? [2160, 1440, 1080].filter((h) => h <= maxHeight).map((h) => (h > 1080 ? `bv*[height=${h}][filesize<${hdMaxMb}M]+ba[ext=m4a]` : `bv*[height=${h}][ext=mp4][vcodec^=avc1][filesize<${hdMaxMb}M]+ba[ext=m4a]`))
    : [];
  return [...sharp, 'bv*[height<=720][ext=mp4]+ba[ext=m4a]', 'b[height<=720][ext=mp4]', 'b[height<=720]', 'b'].join('/');
}

export interface DownloadAttempt {
  name: string;
  cookies: boolean;
  extra: string[];
}

/** The ways in, in order: the normal player first, then players YouTube checks less, then without the saved cookies (expired cookies make things worse). */
export function downloadAttempts(provider: string, hasCookies: boolean): DownloadAttempt[] {
  if (provider !== 'youtube') return [{ name: 'default', cookies: false, extra: [] }];
  const list: DownloadAttempt[] = [
    { name: 'default', cookies: hasCookies, extra: [] },
    { name: 'tv', cookies: hasCookies, extra: ['--extractor-args', 'youtube:player_client=tv_simply,tv,web_safari'] },
    { name: 'mobile', cookies: hasCookies, extra: ['--extractor-args', 'youtube:player_client=android_vr,web_embedded,mweb'] },
  ];
  if (hasCookies) list.push({ name: 'no-cookies', cookies: false, extra: ['--extractor-args', 'youtube:player_client=tv_simply,android_vr,web_embedded'] });
  return list;
}

export function isVideoGone(msg: string): boolean {
  return /video unavailable|private video|does not exist|has been removed|HTTP Error 404/i.test(msg);
}

/** The owner's saved YouTube cookies were rejected as expired or rotated. */
export function cookiesExpired(msg: string): boolean {
  return /cookies are no longer valid|cookies.*(expired|rotated)/i.test(msg);
}

async function removePartial(dir: string): Promise<void> {
  for (const f of await fs.readdir(dir).catch(() => [] as string[])) {
    if (f.startsWith('source.') || f === 'source-info.txt') await fs.rm(path.join(dir, f), { force: true }).catch(() => undefined);
  }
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
