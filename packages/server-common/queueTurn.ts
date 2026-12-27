/**
 * Whose turn it is when several people wait. One number per job (a moment in time, the earliest goes first), so nobody
 * waits for ever: the order of arrival, plus ten minutes for each other job the same person already has in line,
 * less half an hour for a subscriber. Needs analysis_jobs j, projects p and users u in the query.
 * The worker picks by it and the project page counts by it, so the number a person sees is the real one.
 */
export const QUEUE_JOIN = 'JOIN projects p ON p.id = j.project_id JOIN users u ON u.id = p.owner_user_id';
export const QUEUE_TURN = `(j.run_after
  + 10 * INTERVAL '1 minute' * (SELECT COUNT(*) FROM analysis_jobs o JOIN projects op ON op.id = o.project_id
      WHERE op.owner_user_id = p.owner_user_id AND o.id <> j.id AND (o.status = 'running' OR (o.status = 'queued' AND o.run_after < j.run_after)))
  - CASE WHEN NOT u.is_guest AND (u.access_until IS NULL OR (u.plan_tier IS NOT NULL AND u.access_until > NOW())) THEN INTERVAL '30 minutes' ELSE INTERVAL '0' END)`;
