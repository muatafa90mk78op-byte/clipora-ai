import type { JobQueue } from '../../apps/api/jobsService';
import { getConfig } from './config';

/** Returns the queue adapter for the configured driver (Redis is only loaded for bullmq). */
export async function getJobQueue(): Promise<JobQueue & { close?: () => Promise<void> }> {
  if (getConfig().QUEUE_DRIVER === 'bullmq') {
    const { getMediaQueue } = await import('./queue');
    return getMediaQueue();
  }
  const { postgresQueue } = await import('../../workers/media-worker/pgWorker');
  return postgresQueue;
}
