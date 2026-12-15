import { describe, it, expect, vi } from 'vitest';
import { enqueueProjectJob } from '../apps/api/jobsService';

function fakeDb(opts: { owner: string; conflict?: boolean }) {
  const calls: string[] = [];
  return {
    calls,
    query: vi.fn(async (sql: string) => {
      calls.push(sql.trim().split(/\s+/).slice(0, 2).join(' '));
      if (sql.includes('FROM projects')) return { rows: [{ id: 'p1', owner_user_id: opts.owner, status: 'draft' }] };
      if (sql.includes('INSERT INTO analysis_jobs'))
        return { rows: opts.conflict ? [] : [{ id: 'job-1', project_id: 'p1', job_type: 'ingest', status: 'queued', progress: 0 }] };
      if (sql.includes('FROM analysis_jobs')) return { rows: [{ id: 'job-0', status: 'running', progress: 40 }] };
      return { rows: [] };
    }),
  };
}

const input = { projectId: 'p1', actorUserId: 'u1', actorRole: 'user' as const, jobType: 'ingest' as const, idempotencyKey: 'key-12345' };

describe('enqueueProjectJob', () => {
  it('enqueues and audits a new job', async () => {
    const db = fakeDb({ owner: 'u1' });
    const queue = { add: vi.fn(async () => ({})) };
    const res = await enqueueProjectJob(db, queue, input);
    expect(res.deduplicated).toBe(false);
    expect(queue.add).toHaveBeenCalledWith('ingest', expect.objectContaining({ jobId: 'job-1' }), expect.objectContaining({ jobId: 'job-1' }));
    expect(db.calls.at(-1)).toBe('INSERT INTO');
  });

  it('returns the existing job for a repeated key, without enqueueing', async () => {
    const db = fakeDb({ owner: 'u1', conflict: true });
    const queue = { add: vi.fn() };
    const res = await enqueueProjectJob(db, queue, input);
    expect(res).toEqual({ job: { id: 'job-0', status: 'running', progress: 40 }, deduplicated: true });
    expect(queue.add).not.toHaveBeenCalled();
  });

  it('checks ownership before looking at idempotency keys', async () => {
    const db = fakeDb({ owner: 'someone-else' });
    await expect(enqueueProjectJob(db, { add: vi.fn() }, input)).rejects.toThrow('FORBIDDEN_RESOURCE_ACCESS');
    expect(db.query).toHaveBeenCalledTimes(1);
  });

  it('allows admins and rejects malformed idempotency keys', async () => {
    await expect(enqueueProjectJob(fakeDb({ owner: 'x' }), { add: vi.fn(async () => ({})) }, { ...input, actorRole: 'admin' })).resolves.toBeTruthy();
    await expect(enqueueProjectJob(fakeDb({ owner: 'u1' }), { add: vi.fn() }, { ...input, idempotencyKey: 'bad key!' })).rejects.toThrow('INVALID_IDEMPOTENCY_KEY');
  });

  it('marks the job failed if the queue is down', async () => {
    const db = fakeDb({ owner: 'u1' });
    await expect(enqueueProjectJob(db, { add: vi.fn(async () => { throw new Error('ECONNREFUSED'); }) }, input)).rejects.toThrow('QUEUE_UNAVAILABLE');
    expect(db.query.mock.calls.some(([sql]) => String(sql).includes("status = 'failed'"))).toBe(true);
  });
});
