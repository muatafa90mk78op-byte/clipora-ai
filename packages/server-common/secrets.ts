import crypto from 'node:crypto';

export interface SecretsDb {
  query(sql: string, params?: unknown[]): Promise<{ rows: any[] }>;
}

export const YOUTUBE_COOKIES_SECRET = 'youtube_cookies';
/** Campaign watermark PNG (base64), uploaded once by the owner. */
export const CAMPAIGN_WATERMARK_SECRET = 'campaign_watermark_ali';

/** Accepts a base64 PNG up to 1.5 MB with sane dimensions; returns the raw bytes. */
export function parseWatermarkPng(base64: string): Buffer {
  const png = Buffer.from(base64.replace(/^data:image\/png;base64,/, ''), 'base64');
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  if (png.length < 33 || png.length > 1.5 * 1024 * 1024 || !png.subarray(0, 8).equals(signature)) throw new Error('WATERMARK_INVALID');
  if (png.subarray(12, 16).toString('latin1') !== 'IHDR') throw new Error('WATERMARK_INVALID');
  const width = png.readUInt32BE(16);
  const height = png.readUInt32BE(20);
  if (width < 16 || height < 16 || width > 4000 || height > 4000) throw new Error('WATERMARK_INVALID');
  return png;
}

const keyFrom = (masterSecret: string) => crypto.createHash('sha256').update(`clipora-app-secrets:${masterSecret}`).digest();

export function encryptSecret(masterSecret: string, plaintext: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', keyFrom(masterSecret), iv);
  const body = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return ['v1', iv.toString('base64'), cipher.getAuthTag().toString('base64'), body.toString('base64')].join('.');
}

export function decryptSecret(masterSecret: string, stored: string): string {
  const [version, iv, tag, body] = stored.split('.');
  if (version !== 'v1' || !iv || !tag || !body) throw new Error('SECRET_FORMAT_INVALID');
  const decipher = crypto.createDecipheriv('aes-256-gcm', keyFrom(masterSecret), Buffer.from(iv, 'base64'));
  decipher.setAuthTag(Buffer.from(tag, 'base64'));
  return Buffer.concat([decipher.update(Buffer.from(body, 'base64')), decipher.final()]).toString('utf8');
}

export async function saveSecret(db: SecretsDb, masterSecret: string, name: string, plaintext: string): Promise<void> {
  await db.query(
    `INSERT INTO app_secrets (name, ciphertext, updated_at) VALUES ($1, $2, NOW())
     ON CONFLICT (name) DO UPDATE SET ciphertext = EXCLUDED.ciphertext, updated_at = NOW()`,
    [name, encryptSecret(masterSecret, plaintext)]
  );
}

export async function loadSecret(db: SecretsDb, masterSecret: string, name: string): Promise<string | null> {
  const res = await db.query(`SELECT ciphertext FROM app_secrets WHERE name = $1`, [name]);
  if (!res.rows[0]) return null;
  try {
    return decryptSecret(masterSecret, res.rows[0].ciphertext);
  } catch {
    return null;
  }
}

export async function secretStatus(db: SecretsDb, name: string): Promise<{ configured: boolean; updatedAt: string | null }> {
  const res = await db.query(`SELECT updated_at FROM app_secrets WHERE name = $1`, [name]);
  return { configured: Boolean(res.rows[0]), updatedAt: res.rows[0]?.updated_at ? new Date(res.rows[0].updated_at).toISOString() : null };
}

export async function deleteSecret(db: SecretsDb, name: string): Promise<void> {
  await db.query(`DELETE FROM app_secrets WHERE name = $1`, [name]);
}

/** Accepts a Netscape-format cookies.txt export and keeps only YouTube/Google cookie lines. */
export function normalizeYoutubeCookies(raw: string): string {
  const lines = raw.replace(/\r\n?/g, '\n').split('\n');
  const kept = lines.filter((line) => {
    const cols = line.replace(/^#HttpOnly_/, '').split('\t');
    if (cols.length < 7) return false;
    const domain = cols[0].toLowerCase();
    return /(^|\.)youtube\.com$/.test(domain) || /(^|\.)google\.com$/.test(domain);
  });
  if (!kept.some((l) => /youtube\.com\t/i.test(l))) throw new Error('COOKIES_INVALID');
  return ['# Netscape HTTP Cookie File', ...kept, ''].join('\n');
}
