import { S3Client, GetObjectCommand, HeadBucketCommand, CreateBucketCommand } from '@aws-sdk/client-s3';
import { Upload } from '@aws-sdk/lib-storage';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { createWriteStream } from 'node:fs';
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

export async function uploadStream(key: string, body: Readable | Buffer, contentType: string): Promise<void> {
  await new Upload({
    client: getS3(),
    params: { Bucket: getConfig().S3_BUCKET_PRIVATE, Key: key, Body: body, ContentType: contentType },
  }).done();
}

export async function downloadToFile(key: string, filePath: string): Promise<void> {
  const res = await getS3().send(new GetObjectCommand({ Bucket: getConfig().S3_BUCKET_PRIVATE, Key: key }));
  if (!res.Body) throw new Error('STORAGE_OBJECT_EMPTY');
  await pipeline(res.Body as Readable, createWriteStream(filePath));
}

export async function presignDownload(key: string, filename: string, expiresInSeconds = 300): Promise<string> {
  const safeName = filename.replace(/[^\p{L}\p{N}_.-]+/gu, '_').slice(0, 120) || 'clip.mp4';
  return getSignedUrl(
    getS3(),
    new GetObjectCommand({
      Bucket: getConfig().S3_BUCKET_PRIVATE,
      Key: key,
      ResponseContentDisposition: `attachment; filename*=UTF-8''${encodeURIComponent(safeName)}`,
    }),
    { expiresIn: expiresInSeconds }
  );
}
