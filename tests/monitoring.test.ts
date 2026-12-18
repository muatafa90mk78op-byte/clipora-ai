import { describe, expect, it } from 'vitest';
import { scrubText, scrubValue } from '../packages/server-common/monitoring';

describe('monitoring scrubber', () => {
  it('masks secrets and personal data in text', () => {
    const out = scrubText(
      'GET /api/auth/google/callback?code=4/0AbCdEf&state=xyz user ali@example.com code CLP-AB12-CD34-EF56 ' +
        'key gsk_abcdefghijklmnop1234 Bearer abc.def.ghi postgres://u:p@db.host:5432/x ' +
        'https://s3/obj?X-Amz-Signature=deadbeef&X-Amz-Credential=AKIA123&ok=1'
    );
    for (const leaked of ['4/0AbCdEf', 'xyz', 'ali@example.com', 'CLP-AB12', 'gsk_abc', 'abc.def.ghi', 'u:p@', 'deadbeef', 'AKIA123']) {
      expect(out).not.toContain(leaked);
    }
    expect(out).toContain('ok=1');
    expect(out).toContain('/api/auth/google/callback');
  });

  it('drops secret-named fields deep inside objects', () => {
    const out = scrubValue({ a: { cookie: 'session=1', apiKey: 'x', nested: [{ password: 'p', note: 'mail me at a@b.co' }] }, keep: 'fine' });
    expect(out).toEqual({ a: { cookie: '[redacted]', apiKey: '[redacted]', nested: [{ password: '[redacted]', note: 'mail me at [email]' }] }, keep: 'fine' });
  });
});
