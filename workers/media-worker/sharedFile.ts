import { createWriteStream } from 'node:fs';
import { lookup } from 'node:dns/promises';
import path from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { isPrivateOrReservedIp, type DnsLookup, type ValidatedMediaSource } from '../../packages/shared-types/urlValidator';

/**
 * Fetches a video somebody shared with "anyone with the link" on Google Drive or Dropbox: a plain download, no
 * sign-in and no cookies. Redirects are followed by hand, and only to those two companies' own hosts.
 */
const HOSTS: Record<'drive' | 'dropbox', RegExp> = {
  drive: /^(drive\.google\.com|drive\.usercontent\.google\.com|[a-z0-9-]+\.googleusercontent\.com)$/,
  dropbox: /^(www\.dropbox\.com|([a-z0-9-]+\.)+dropboxusercontent\.com)$/,
};

export interface SharedFileDeps {
  fetch?: typeof fetch;
  dns?: DnsLookup;
}

export async function downloadSharedFile(
  source: ValidatedMediaSource, workDir: string, maxMb: number, deps: SharedFileDeps = {}
): Promise<{ filePath: string; name: string | null }> {
  if (source.provider !== 'drive' && source.provider !== 'dropbox') throw new Error('UNSUPPORTED_PROVIDER');
  const signal = AbortSignal.timeout(30 * 60_000);
  let res = await open(startUrl(source), source.provider, signal, deps);
  if (source.provider === 'drive' && isPage(res)) {
    // Files too big for Drive's virus scan come with a "download anyway" page that carries a one-time code.
    const uuid = (await smallText(res)).match(/name="uuid"\s+value="([\w-]{8,64})"/)?.[1];
    if (!uuid) throw new Error('LINK_NOT_PUBLIC');
    const again = startUrl(source);
    again.searchParams.set('uuid', uuid);
    res = await open(again, 'drive', signal, deps);
  }
  if (isPage(res)) {
    await res.body?.cancel().catch(() => undefined);
    throw new Error('LINK_NOT_PUBLIC');
  }
  const max = maxMb * 1024 * 1024;
  if (Number(res.headers.get('content-length')) > max) {
    await res.body?.cancel().catch(() => undefined);
    throw new Error('FILE_TOO_LARGE');
  }
  const filePath = path.join(workDir, 'source.bin');
  let got = 0;
  const limit = new Transform({
    transform(chunk: Buffer, _enc, done) {
      got += chunk.length;
      done(got > max ? new Error('FILE_TOO_LARGE') : null, chunk);
    },
  });
  await pipeline(Readable.fromWeb(res.body as never), limit, createWriteStream(filePath), { signal });
  return { filePath, name: fileName(res.headers.get('content-disposition')) };
}

function startUrl(source: ValidatedMediaSource): URL {
  const link = new URL(source.canonicalUrl);
  if (source.provider === 'dropbox') {
    link.searchParams.set('dl', '1');
    return link;
  }
  const url = new URL('https://drive.usercontent.google.com/download?export=download&confirm=t');
  url.searchParams.set('id', source.videoId);
  const key = link.searchParams.get('resourcekey');
  if (key) url.searchParams.set('resourcekey', key);
  return url;
}

async function open(start: URL, provider: 'drive' | 'dropbox', signal: AbortSignal, deps: SharedFileDeps): Promise<Response> {
  const dns = deps.dns ?? ((host: string) => lookup(host, { all: true }));
  let url = start;
  for (let hop = 0; hop < 6; hop++) {
    if (url.protocol !== 'https:' || url.port || url.username || url.password || !HOSTS[provider].test(url.hostname)) {
      throw new Error('LINK_NOT_PUBLIC'); // a sign-in page, usually: the file is not shared with everyone
    }
    const ips = await dns(url.hostname);
    if (!ips.length || ips.some((r) => isPrivateOrReservedIp(r.address))) throw new Error('BLOCKED_INTERNAL_IP');
    const res = await (deps.fetch ?? fetch)(url, { redirect: 'manual', signal, headers: { 'user-agent': 'Mozilla/5.0' } });
    if (res.status >= 300 && res.status < 400) {
      await res.body?.cancel().catch(() => undefined);
      url = new URL(res.headers.get('location') ?? '', url);
      continue;
    }
    if (res.ok) return res;
    await res.body?.cancel().catch(() => undefined);
    if ([401, 403, 404, 410].includes(res.status)) throw new Error('LINK_NOT_PUBLIC');
    throw new Error(`SHARED_FILE_HTTP_${res.status}`);
  }
  throw new Error('SHARED_FILE_REDIRECTS');
}

const isPage = (res: Response) => /^text\/html/i.test(res.headers.get('content-type') ?? '');

async function smallText(res: Response): Promise<string> {
  let text = '';
  for await (const chunk of Readable.fromWeb(res.body as never)) {
    text += String(chunk);
    if (text.length > 300_000) break;
  }
  return text;
}

function fileName(header: string | null): string | null {
  const m = header?.match(/filename\*=UTF-8''([^;]+)/i)?.[1] ?? header?.match(/filename="([^"]+)"/i)?.[1];
  if (!m) return null;
  let name = m;
  try { name = decodeURIComponent(m); } catch { /* keep as sent */ }
  return name.replace(/[\u0000-\u001f]/g, '').slice(0, 200) || null;
}
