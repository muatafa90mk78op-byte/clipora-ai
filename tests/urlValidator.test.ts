import { describe, it, expect } from 'vitest';
import { isPrivateOrReservedIp, validateAndResolveMediaUrl } from '../packages/shared-types/urlValidator';

const publicDns = async () => [{ address: '142.250.74.46' }];

describe('isPrivateOrReservedIp', () => {
  it.each([
    '10.1.2.3', '127.0.0.1', '169.254.169.254', '172.16.0.1', '172.31.255.255', '192.168.1.1',
    '100.64.0.1', '0.0.0.0', '224.0.0.1', '255.255.255.255', '198.18.0.1',
    '::1', '::', 'fc00::1', 'fd12::1', 'fe80::1', 'febf::1', 'ff02::1',
    '::ffff:127.0.0.1', '::ffff:169.254.169.254', '64:ff9b::10.0.0.1', '::ffff:7f00:1', 'not-an-ip',
  ])('blocks %s', (ip) => expect(isPrivateOrReservedIp(ip)).toBe(true));

  it.each(['8.8.8.8', '142.250.74.46', '172.32.0.1', '2607:f8b0:4004:c07::64', '::ffff:8.8.8.8'])(
    'allows %s',
    (ip) => expect(isPrivateOrReservedIp(ip)).toBe(false)
  );
});

describe('validateAndResolveMediaUrl', () => {
  it('accepts supported providers and returns a canonical URL', async () => {
    await expect(validateAndResolveMediaUrl('https://youtu.be/dQw4w9WgXcQ', publicDns)).resolves.toMatchObject({
      provider: 'youtube', videoId: 'dQw4w9WgXcQ', canonicalUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    });
    await expect(validateAndResolveMediaUrl('https://www.youtube.com/shorts/dQw4w9WgXcQ', publicDns)).resolves.toMatchObject({ videoId: 'dQw4w9WgXcQ' });
    await expect(validateAndResolveMediaUrl('https://www.instagram.com/reel/C1a2B3c4D5e/', publicDns)).resolves.toMatchObject({ provider: 'instagram' });
    await expect(validateAndResolveMediaUrl('https://www.facebook.com/reel/1234567890', publicDns)).resolves.toMatchObject({ provider: 'facebook' });
  });

  it('canonical URLs validate again (the worker re-validates them)', async () => {
    for (const url of ['https://www.facebook.com/watch/?v=123', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', 'https://www.instagram.com/reel/abc/']) {
      const first = await validateAndResolveMediaUrl(url, publicDns);
      await expect(validateAndResolveMediaUrl(first.canonicalUrl, publicDns)).resolves.toEqual(first);
    }
  });

  it('blocks hosts that resolve to internal addresses (DNS rebinding / poisoned records)', async () => {
    await expect(
      validateAndResolveMediaUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ', async () => [{ address: '::ffff:10.0.0.5' }])
    ).rejects.toThrow('BLOCKED_INTERNAL_IP');
    await expect(
      validateAndResolveMediaUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ', async () => [{ address: '8.8.8.8' }, { address: '127.0.0.1' }])
    ).rejects.toThrow('BLOCKED_INTERNAL_IP');
  });

  it('rejects tricky inputs', async () => {
    await expect(validateAndResolveMediaUrl('https://user:pw@youtube.com/watch?v=dQw4w9WgXcQ', publicDns)).rejects.toThrow('USERINFO_NOT_ALLOWED');
    await expect(validateAndResolveMediaUrl('https://youtube.com:8443/watch?v=dQw4w9WgXcQ', publicDns)).rejects.toThrow('UNEXPECTED_PORT');
    await expect(validateAndResolveMediaUrl('https://youtube.com.evil.com/watch?v=dQw4w9WgXcQ', publicDns)).rejects.toThrow('UNSUPPORTED_PROVIDER');
    await expect(validateAndResolveMediaUrl('https://www.youtube.com/watch?v=short', publicDns)).rejects.toThrow('UNSUPPORTED_URL_PATTERN');
    await expect(validateAndResolveMediaUrl('not a url', publicDns)).rejects.toThrow('MALFORMED_URL');
    await expect(validateAndResolveMediaUrl('https://youtube.com/' + 'a'.repeat(3000), publicDns)).rejects.toThrow('INVALID_URL_LENGTH');
  });
});
