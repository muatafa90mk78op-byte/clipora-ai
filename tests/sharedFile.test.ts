import { afterAll, beforeAll, describe, it, expect } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { validateAndResolveMediaUrl } from '../packages/shared-types/urlValidator';
import { checkSource } from '../packages/shared-types/campaignKit';
import { downloadSharedFile } from '../workers/media-worker/sharedFile';

const dns = async () => [{ address: '142.250.74.46' }];
const ID = '1AbCdEfGhIjKlMnOpQrStUvWxYz012345';
const drive = `https://drive.google.com/file/d/${ID}/view`;
const video = (body = 'video-bytes', headers: Record<string, string> = {}) => new Response(body, { headers: { 'content-type': 'video/mp4', ...headers } });
const page = (html: string) => new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8' } });

describe('Google Drive and Dropbox links', () => {
  let dir: string;
  beforeAll(async () => { dir = await fs.mkdtemp(path.join(os.tmpdir(), 'shared-')); });
  afterAll(async () => fs.rm(dir, { recursive: true, force: true }));
  const get = async (url: string, answers: Response[], maxMb = 1) => {
    const asked: string[] = [];
    const fake = (async (u: URL) => { asked.push(String(u)); return answers.shift()!; }) as unknown as typeof fetch;
    const source = await validateAndResolveMediaUrl(url, dns);
    return { asked, run: downloadSharedFile(source, dir, maxMb, { fetch: fake, dns }) };
  };

  it('reads every usual shape of link, and the result validates again', async () => {
    for (const [url, provider, canonical] of [
      [`${drive}?usp=sharing`, 'drive', drive],
      [`https://drive.google.com/open?id=${ID}&usp=drive_copy`, 'drive', drive],
      [`https://drive.google.com/uc?export=download&id=${ID}`, 'drive', drive],
      [`https://drive.google.com/file/u/1/d/${ID}/view?resourcekey=0-abc_D`, 'drive', `${drive}?resourcekey=0-abc_D`],
      ['https://www.dropbox.com/scl/fi/abcdefgh1234/My%20talk.mp4?rlkey=k3y&st=x&dl=0', 'dropbox', 'https://www.dropbox.com/scl/fi/abcdefgh1234/My%20talk.mp4?rlkey=k3y'],
      ['https://www.dropbox.com/s/abcdefgh1234/talk.mp4?dl=0', 'dropbox', 'https://www.dropbox.com/s/abcdefgh1234/talk.mp4'],
    ]) {
      const first = await validateAndResolveMediaUrl(url, dns);
      expect(first).toMatchObject({ provider, canonicalUrl: canonical });
      await expect(validateAndResolveMediaUrl(first.canonicalUrl, dns)).resolves.toEqual(first);
    }
  });

  it('names folders, and refuses other addresses', async () => {
    for (const url of [`https://drive.google.com/drive/folders/${ID}`, `https://drive.google.com/drive/u/0/folders/${ID}`, 'https://www.dropbox.com/scl/fo/abcdefgh/x?rlkey=1', 'https://www.dropbox.com/sh/abcdefgh/x']) {
      await expect(validateAndResolveMediaUrl(url, dns)).rejects.toThrow('LINK_IS_FOLDER');
    }
    await expect(validateAndResolveMediaUrl('https://drive.google.com.evil.com/file/d/x/view', dns)).rejects.toThrow('UNSUPPORTED_PROVIDER');
    await expect(validateAndResolveMediaUrl('https://drive.google.com/file/d/short/view', dns)).rejects.toThrow('UNSUPPORTED_URL_PATTERN');
  });

  it('downloads a shared file and keeps its name', async () => {
    const { asked, run } = await get(drive, [video('abc', { 'content-disposition': `attachment; filename="x.mp4"; filename*=UTF-8''%D9%84%D9%82%D8%A7%D8%A1.mp4` })]);
    const got = await run;
    expect(got.name).toBe('لقاء.mp4');
    expect(await fs.readFile(got.filePath, 'utf8')).toBe('abc');
    expect(asked[0]).toContain(`id=${ID}`);
  });

  it("passes Drive's page for big files", async () => {
    const { asked, run } = await get(drive, [page('<form><input type="hidden" name="uuid" value="0f3c-1234-abcd"></form>'), video()]);
    await run;
    expect(asked[1]).toContain('uuid=0f3c-1234-abcd');
  });

  it('follows Dropbox to its own file host only', async () => {
    const hop = (to: string) => new Response(null, { status: 302, headers: { location: to } });
    const url = 'https://www.dropbox.com/scl/fi/abcdefgh1234/a.mp4?rlkey=k&dl=0';
    const ok = await get(url, [hop('https://uc123.dl.dropboxusercontent.com/cd/0/get/x'), video()]);
    await ok.run;
    expect(ok.asked[0]).toContain('dl=1');
    for (const bad of ['http://uc1.dl.dropboxusercontent.com/x', 'https://169.254.169.254/latest', 'https://evil.com/x', 'https://dropboxusercontent.com.evil.com/x', 'https://uc1.dl.dropboxusercontent.com:8443/x']) {
      const { asked, run } = await get(url, [hop(bad), video()]);
      await expect(run).rejects.toThrow('LINK_NOT_PUBLIC');
      expect(asked).toHaveLength(1);
    }
  });

  it('refuses a host that resolves inside our network', async () => {
    const source = await validateAndResolveMediaUrl(drive, dns);
    await expect(downloadSharedFile(source, dir, 1, { fetch: (async () => video()) as never, dns: async () => [{ address: '10.0.0.1' }] })).rejects.toThrow('BLOCKED_INTERNAL_IP');
  });

  it('says when a file is private or too big, whether or not the size was announced', async () => {
    await expect((await get(drive, [page('<title>Sign in</title>')])).run).rejects.toThrow('LINK_NOT_PUBLIC');
    await expect((await get(drive, [new Response('', { status: 404 })])).run).rejects.toThrow('LINK_NOT_PUBLIC');
    await expect((await get(drive, [video('x', { 'content-length': '9999999' })])).run).rejects.toThrow('FILE_TOO_LARGE');
    await expect((await get(drive, [video('x'.repeat(1_200_000))])).run).rejects.toThrow('FILE_TOO_LARGE');
  });

  it('does not call a Drive file forbidden when the campaign only lists a folder', () => {
    const allowed = [{ url: `https://drive.google.com/drive/folders/${ID}`, label: '' }] as never;
    expect(checkSource(allowed, { provider: 'drive', videoId: ID, url: drive })).toEqual({ status: 'unknown' });
  });
});
