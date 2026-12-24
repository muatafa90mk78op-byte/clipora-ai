import { execFile } from 'node:child_process';
import { childEnv } from '../../packages/server-common/childEnv';
import { access } from 'node:fs/promises';

/**
 * YouTube changes often and yt-dlp follows within days. The image only gets a new yt-dlp when the site is
 * rebuilt, so the running container refreshes it itself: at start, then once a day. Failure changes nothing.
 */
export function startYtDlpUpdater(log: (msg: string) => void, pip = '/opt/yt/bin/pip'): () => void {
  const run = async () => {
    if (!(await access(pip).then(() => true, () => false))) return;
    execFile(pip, ['install', '-q', '--no-cache-dir', '-U', '--pre', 'yt-dlp[default]'], { env: childEnv(), timeout: 5 * 60_000 }, (err) => {
      log(err ? `yt-dlp update skipped: ${String(err.message).slice(0, 200)}` : 'yt-dlp is up to date');
    });
  };
  const first = setTimeout(run, 30_000);
  const daily = setInterval(run, 24 * 60 * 60_000);
  first.unref?.(); daily.unref?.();
  return () => { clearTimeout(first); clearInterval(daily); };
}
