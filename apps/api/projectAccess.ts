import type { Queryable } from './jobsService';
import type { SessionUser } from './sessions';

export class HttpError extends Error {
  constructor(public readonly statusCode: number, code: string) {
    super(code);
  }
}

/**
 * Loads a project only if the actor may access it. Non-owners get 404 rather than 403,
 * so project ids cannot be probed for existence.
 */
export async function loadOwnedProject(db: Queryable, projectId: string, actor: SessionUser) {
  if (!/^[0-9a-f-]{36}$/i.test(projectId)) throw new HttpError(404, 'PROJECT_NOT_FOUND');
  const res = await db.query(
    `SELECT id, owner_user_id, title, status, settings_json, created_at, updated_at
       FROM projects WHERE id = $1 AND deleted_at IS NULL`,
    [projectId]
  );
  const project = res.rows[0];
  if (!project) throw new HttpError(404, 'PROJECT_NOT_FOUND');
  if (project.owner_user_id !== actor.id && actor.role !== 'admin') throw new HttpError(404, 'PROJECT_NOT_FOUND');
  return project;
}
