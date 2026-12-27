import { S3Client, GetObjectCommand, HeadBucketCommand, CreateBucketCommand, PutObjectCommand, DeleteObjectsCommand, ListObjectsV2Command } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { createWriteStream } from 'node:fs';
import { once } from 'node:events';
import { pipeline } from 'node:stream/promises';
import type { Readable } from 'node:stream';
import { getConfig } from './config';

let client: S3Client | undefined;

export function getS3(): S3Client {
  if (!client) {
    const cfg = getConfig();
    client = new S3Client({
      region: cfg.S3_REGION,
      endpoint: cfg.S3_ENDPOINT,
      forcePathStyle: cfg.S3_FORCE_PATH_STYLE || Boolean(cfg.S3_ENDPOINT),
      credentials:
        cfg.S3_ACCESS_KEY && cfg.S3_SECRET_KEY
          ? { accessKeyId: cfg.S3_ACCESS_KEY, secretAccessKey: cfg.S3_SECRET_KEY }
          : undefined,
    });
  }
  return client;
}

export async function ensureBucket(): Promise<void> {
  const Bucket = getConfig().S3_BUCKET_PRIVATE;
  try {
    await getS3().send(new HeadBucketCommand({ Bucket }));
  } catch {
    await getS3().send(new CreateBucketCommand({ Bucket }));
  }
}

/** Content type of a manifest object that lists the parts of a large file. */
export const PARTS_MANIFEST_TYPE = 'application/vnd.clipora.parts+json';

export interface PartStore {
  put(key: string, body: Buffer, contentType: string): Promise<void>;
  get(key: string, range?: string): Promise<{ body: Readable; contentType?: string }>;
}

/**
 * Hosted storage (e.g. Supabase free tier, 50 MB) caps the size of one object. Files that fit
 * are stored as-is; larger ones are split into numbered parts plus a small JSON manifest at the
 * original key. The stream is consumed part by part, so memory use stays at one part.
 */
export async function putInParts(store: PartStore, key: string, body: Readable | Buffer, contentType: string, partSize: number): Promise<void> {
  const source: AsyncIterable<Buffer> | Iterable<Buffer> = Buffer.isBuffer(body) ? [body] : (body as AsyncIterable<Buffer>);
  let pending: Buffer[] = [];
  let pendingSize = 0;
  let parts = 0;
  let total = 0;
  let held: Buffer | null = null; // the first full part, held back until we know a second exists

  const flushPart = async (buf: Buffer) => {
    if (parts === 0 && held === null) {
      held = buf;
      return;
    }
    if (held) {
      await store.put(`${key}.part${String(parts).padStart(4, '0')}`, held, 'application/octet-stream');
      parts++;
      held = null;
    }
    await store.put(`${key}.part${String(parts).padStart(4, '0')}`, buf, 'application/octet-stream');
    parts++;
  };

  for await (const raw of source) {
    let chunk = Buffer.isBuffer(raw) ? raw : Buffer.from(raw);
    total += chunk.length;
    while (pendingSize + chunk.length >= partSize) {
      const take = partSize - pendingSize;
      pending.push(chunk.subarray(0, take));
      await flushPart(Buffer.concat(pending));
      pending = [];
      pendingSize = 0;
      chunk = chunk.subarray(take);
    }
    if (chunk.length) {
      pending.push(chunk);
      pendingSize += chunk.length;
    }
  }
  const tail = pendingSize ? Buffer.concat(pending) : null;

  if (parts === 0 && (held === null || tail === null)) {
    // Fits in a single object.
    await store.put(key, held ?? tail ?? Buffer.alloc(0), contentType);
    return;
  }
  if (tail) await flushPart(tail);
  await store.put(key, Buffer.from(JSON.stringify({ parts, size: total, contentType, partSize })), PARTS_MANIFEST_TYPE);
}

export async function getFromParts(store: PartStore, key: string, filePath: string): Promise<void> {
  const head = await store.get(key);
  if (head.contentType !== PARTS_MANIFEST_TYPE) {
    await pipeline(head.body, createWriteStream(filePath));
    return;
  }
  const chunks: Buffer[] = [];
  for await (const c of head.body) chunks.push(Buffer.from(c));
  const manifest = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { parts: number };
  if (!Number.isInteger(manifest.parts) || manifest.parts < 1 || manifest.parts > 10_000) throw new Error('STORAGE_MANIFEST_INVALID');
  const out = createWriteStream(filePath);
  try {
    for (let i = 0; i < manifest.parts; i++) {
      const part = await store.get(`${key}.part${String(i).padStart(4, '0')}`);
      for await (const c of part.body) {
        if (!out.write(c)) await once(out, 'drain');
      }
    }
  } finally {
    out.end();
    await once(out, 'close');
  }
}

const s3PartStore = (): PartStore => ({
  async put(key, body, contentType) {
    await getS3().send(new PutObjectCommand({ Bucket: getConfig().S3_BUCKET_PRIVATE, Key: key, Body: body, ContentType: contentType }));
  },
  async get(key, range) {
    const res = await getS3().send(new GetObjectCommand({ Bucket: getConfig().S3_BUCKET_PRIVATE, Key: key, Range: range }));
    if (!res.Body) throw new Error('STORAGE_OBJECT_EMPTY');
    return { body: res.Body as Readable, contentType: res.ContentType };
  },
});

export async function uploadStream(key: string, body: Readable | Buffer, contentType: string): Promise<void> {
  await putInParts(s3PartStore(), key, body, contentType, getConfig().S3_MAX_OBJECT_MB * 1024 * 1024);
}

/** A file arriving from a visitor: small pieces, so several people can send at once without filling the memory. */
export async function receiveStream(key: string, body: Readable | Buffer, contentType: string): Promise<void> {
  await putInParts(s3PartStore(), key, body, contentType, Math.min(8, getConfig().S3_MAX_OBJECT_MB) * 1024 * 1024);
}

export async function downloadToFile(key: string, filePath: string): Promise<void> {
  await getFromParts(s3PartStore(), key, filePath);
}

export async function presignDownload(key: string, filename: string, expiresInSeconds = 300, inline = false, contentType = 'video/mp4'): Promise<string> {
  const safeName = filename.replace(/[^\p{L}\p{N}_.-]+/gu, '_').slice(0, 120) || 'clip.mp4';
  return getSignedUrl(
    getS3(),
    new GetObjectCommand({
      Bucket: getConfig().S3_BUCKET_PRIVATE,
      Key: key,
      ResponseContentDisposition: `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(safeName)}`,
      ResponseContentType: contentType,
    }),
    { expiresIn: expiresInSeconds }
  );
}

/** Streams a stored file, joining its parts when it was stored in pieces. */
export async function openObjectStream(key: string): Promise<Readable> {
  const { Readable: R } = await import('node:stream');
  const store = s3PartStore();
  const head = await store.get(key);
  if (head.contentType !== PARTS_MANIFEST_TYPE) return head.body;
  const chunks: Buffer[] = [];
  for await (const c of head.body) chunks.push(Buffer.from(c));
  const manifest = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { parts: number };
  if (!Number.isInteger(manifest.parts) || manifest.parts < 1 || manifest.parts > 10_000) throw new Error('STORAGE_MANIFEST_INVALID');
  return R.from(
    (async function* () {
      for (let i = 0; i < manifest.parts; i++) {
        const part = await store.get(`${key}.part${String(i).padStart(4, '0')}`);
        for await (const c of part.body) yield c;
      }
    })()
  );
}

/** The most sent in one answer of a video that is stored in pieces; the player asks for the next stretch by itself. */
const STRETCH = 4 * 1024 * 1024;

/** A stretch of a file stored in pieces, for a video player. Null when the file is one object: a signed link serves that. */
export async function openStretch(key: string, range: string | undefined, store: PartStore = s3PartStore()): Promise<{ body: Readable; start: number; end: number; size: number; contentType: string } | null> {
  const { Readable: R } = await import('node:stream');
  const head = await store.get(key);
  if (head.contentType !== PARTS_MANIFEST_TYPE) { head.body.destroy(); return null; }
  const chunks: Buffer[] = [];
  for await (const c of head.body) chunks.push(Buffer.from(c));
  const m = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { parts: number; size: number; contentType: string; partSize?: number };
  const step = m.partSize ?? getConfig().S3_MAX_OBJECT_MB * 1024 * 1024; // files stored before the size was written down
  const [, from, to] = /^bytes=(\d*)-(\d*)$/.exec(range ?? '') ?? [];
  const start = from ? Number(from) : to ? Math.max(0, m.size - Number(to)) : 0;
  if (start >= m.size) throw new RangeError('range outside the file');
  const end = Math.min(m.size - 1, start + STRETCH - 1, from && to ? Math.max(start, Number(to)) : Infinity);
  const body = R.from((async function* () {
    for (let i = Math.floor(start / step); i * step <= end; i++) {
      const a = Math.max(0, start - i * step), b = Math.min(step - 1, end - i * step);
      for await (const c of (await store.get(`${key}.part${String(i).padStart(4, '0')}`, `bytes=${a}-${b}`)).body) yield c;
    }
  })());
  return { body, start, end, size: m.size, contentType: m.contentType };
}

/** Deletes a stored file together with its parts (if it was stored in pieces). Missing files are ignored. */
export async function deleteStored(key: string): Promise<void> {
  const s3 = getS3();
  const Bucket = getConfig().S3_BUCKET_PRIVATE;
  const keys = [key];
  let token: string | undefined;
  do {
    const page = await s3.send(new ListObjectsV2Command({ Bucket, Prefix: `${key}.part`, ContinuationToken: token }));
    for (const o of page.Contents ?? []) if (o.Key) keys.push(o.Key);
    token = page.IsTruncated ? page.NextContinuationToken : undefined;
  } while (token);
  for (let i = 0; i < keys.length; i += 1000) {
    await s3.send(new DeleteObjectsCommand({ Bucket, Delete: { Objects: keys.slice(i, i + 1000).map((Key) => ({ Key })), Quiet: true } }));
  }
}
