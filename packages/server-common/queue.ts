import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import { getConfig } from './config';

export const MEDIA_QUEUE_NAME = 'clipora-media';

export function createRedisConnection(): Redis {
  // BullMQ workers require maxRetriesPerRequest: null.
  return new Redis(getConfig().REDIS_URL, { maxRetriesPerRequest: null });
}

let queue: Queue | undefined;

export function getMediaQueue(): Queue {
  if (!queue) queue = new Queue(MEDIA_QUEUE_NAME, { connection: createRedisConnection() });
  return queue;
}
