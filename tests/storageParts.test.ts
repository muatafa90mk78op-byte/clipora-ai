import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { PARTS_MANIFEST_TYPE, getFromParts, putInParts, type PartStore } from '../packages/server-common/storage';

function memoryStore() {
  const objects = new Map<string, { body: Buffer; contentType: string }>();
  const store: PartStore = {
    async put(key, body, contentType) { objects.set(key, { body: Buffer.from(body), contentType }); },
    async get(key) {
      const o = objects.get(key);
      if (!o) throw new Error(`missing ${key}`);
      return { body: Readable.from([o.body]), contentType: o.contentType };
    },
  };
  return { store, objects };
}

/** Streams `data` in uneven chunks to exercise part boundaries. */
const chunked = (data: Buffer) => Readable.from((function* () {
  let i = 0, n = 1;
  while (i < data.length) { yield data.subarray(i, i + n * 7); i += n * 7; n = (n % 13) + 1; }
})());

async function roundTrip(size: number, partSize: number) {
  const data = crypto.randomBytes(size);
  const { store, objects } = memoryStore();
  await putInParts(store, 'k/source', chunked(data), 'video/mp4', partSize);
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'parts-'));
  try {
    await getFromParts(store, 'k/source', path.join(dir, 'out'));
    expect((await fs.readFile(path.join(dir, 'out'))).equals(data)).toBe(true);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
  for (const o of objects.values()) expect(o.body.length).toBeLessThanOrEqual(Math.max(partSize, 200));
  return objects;
}

describe('storage parts', () => {
  it('stores a small file as one object with its content type', async () => {
    const objects = await roundTrip(500, 1000);
    expect([...objects.keys()]).toEqual(['k/source']);
    expect(objects.get('k/source')!.contentType).toBe('video/mp4');
  });

  it('stores an exact single part as one object', async () => {
    const objects = await roundTrip(1000, 1000);
    expect([...objects.keys()]).toEqual(['k/source']);
  });

  it('splits a large file into parts under the limit plus a manifest, and reassembles it', async () => {
    const objects = await roundTrip(10_500, 1000);
    expect(objects.get('k/source')!.contentType).toBe(PARTS_MANIFEST_TYPE);
    expect(JSON.parse(objects.get('k/source')!.body.toString())).toMatchObject({ parts: 11, size: 10_500, contentType: 'video/mp4' });
    expect(objects.has('k/source.part0010')).toBe(true);
  });

  it('handles a size that is an exact multiple of the part size', async () => {
    const objects = await roundTrip(3000, 1000);
    expect(JSON.parse(objects.get('k/source')!.body.toString()).parts).toBe(3);
  });

  it('accepts a Buffer body', async () => {
    const { store } = memoryStore();
    await putInParts(store, 'b', Buffer.from('hello'), 'text/plain', 1000);
    expect((await store.get('b')).contentType).toBe('text/plain');
  });
});
