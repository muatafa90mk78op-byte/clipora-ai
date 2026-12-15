import { getConfig } from '../../packages/server-common/config';
import { getPool, closePool } from '../../packages/server-common/db';
import { getMediaQueue } from '../../packages/server-common/queue';
import { ensureBucket, presignDownload, uploadStream } from '../../packages/server-common/storage';
import { verifyGoogleIdToken } from './authGoogle';
import { buildApp } from './app';

const config = getConfig();
await ensureBucket();

const app = await buildApp({
  config,
  db: getPool(),
  queue: getMediaQueue(),
  storage: { uploadStream, presignDownload },
  verifyGoogleIdToken,
});

await app.listen({ host: '0.0.0.0', port: config.PORT });

async function shutdown() {
  await app.close();
  await getMediaQueue().close();
  await closePool();
  process.exit(0);
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
