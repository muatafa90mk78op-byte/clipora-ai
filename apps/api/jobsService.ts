export type ActorRole = 'user' | 'support' | 'moderator' | 'admin';
export type JobType = 'ingest' | 'analyze' | 'render' | 'render_batch' | 'write';

export interface CreateJobInput {
  projectId: string;
  actorUserId: string;
  actorRole: ActorRole;
  jobType: JobType;
  idempotencyKey: string;
  /** Extra job payload (e.g. clipId + aspectRatio for render jobs). Must be JSON-serialisable. */
  payload?: Record<string, unknown>;
}

export interface Queryable {
  query: (text: string, params?: unknown[]) => Promise<{ rows: any[] }>;
}

export interface JobQueue {
  add: (name: string, data: any, opts?: any) => Promise<unknown>;
}

const IDEMPOTENCY_KEY_PATTERN = /^[A-Za-z0-9_.:-]{8,128}$/;

export async function enqueueProjectJob(db: Queryable, queue: JobQueue, input: CreateJobInput) {
  const projectRes = await db.query(
    `SELECT id, owner_user_id, status
     FROM projects
     WHERE id = $1 AND deleted_at IS NULL`,
    [input.projectId]
  );

  const project = projectRes.rows[0];
  if (!project) throw new Error('PROJECT_NOT_FOUND');

  // Authorization runs before anything else so a non-owner learns nothing about the project's jobs.
  const isOwner = project.owner_user_id === input.actorUserId;
  const isPrivileged = input.actorRole === 'admin';
  if (!isOwner && !isPrivileged) throw new Error('FORBIDDEN_RESOURCE_ACCESS');

  if (!IDEMPOTENCY_KEY_PATTERN.test(input.idempotencyKey)) throw new Error('INVALID_IDEMPOTENCY_KEY');

  // Idempotency keys are scoped to the project, so one user's key can never return another user's job.
  const inserted = await db.query(
    `INSERT INTO analysis_jobs (project_id, idempotency_key, job_type, status, progress, payload)
     VALUES ($1, $2, $3, 'queued', 0, $4::jsonb)
     ON CONFLICT (project_id, idempotency_key) DO NOTHING
     RETURNING id, project_id, job_type, status, progress`,
    [input.projectId, input.idempotencyKey, input.jobType, JSON.stringify(input.payload ?? {})]
  );

  if (!inserted.rows[0]) {
    const existingRes = await db.query(
      `SELECT id, project_id, job_type, status, progress
       FROM analysis_jobs
       WHERE project_id = $1 AND idempotency_key = $2`,
      [input.projectId, input.idempotencyKey]
    );
    if (!existingRes.rows[0]) throw new Error('IDEMPOTENCY_CONFLICT');
    return { job: existingRes.rows[0], deduplicated: true };
  }

  const job = inserted.rows[0];

  try {
    await queue.add(
      input.jobType,
      { jobId: job.id, projectId: input.projectId, jobType: input.jobType, ...(input.payload ?? {}) },
      {
        jobId: job.id,
        attempts: 3,
        backoff: { type: 'exponential', delay: 2000 },
        removeOnComplete: true,
        removeOnFail: 100,
      }
    );
  } catch (err) {
    // Don't leave a "queued" row that no worker will ever pick up.
    await db.query(
      `UPDATE analysis_jobs SET status = 'failed', error_code = 'QUEUE_UNAVAILABLE', updated_at = NOW() WHERE id = $1`,
      [job.id]
    );
    throw new Error('QUEUE_UNAVAILABLE');
  }

  await db.query(
    `INSERT INTO audit_events (actor_id, action, resource_type, resource_id, redacted_metadata)
     VALUES ($1, 'JOB_ENQUEUED', 'analysis_job', $2, $3::jsonb)`,
    [input.actorUserId, job.id, JSON.stringify({ jobType: input.jobType })]
  );

  return { job, deduplicated: false };
}
