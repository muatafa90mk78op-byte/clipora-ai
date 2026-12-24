import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { SessionUser } from '../sessions';
import type { Queryable } from '../jobsService';
import { HttpError } from '../projectAccess';

const MAX_BYTES = 600_000;
const MAX_SIDE = 1024;
const PNG_START = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** Only a real, small PNG passes (the browser turns whatever the user picks into one). */
export function readLogoPng(base64: string): Buffer {
  const png = Buffer.from(base64, 'base64');
  if (png.length < 60 || png.length > MAX_BYTES || !png.subarray(0, 8).equals(PNG_START) || png.toString('latin1', 12, 16) !== 'IHDR') throw new HttpError(400, 'LOGO_INVALID');
  const w = png.readUInt32BE(16), h = png.readUInt32BE(20);
  if (w < 8 || h < 8 || w > MAX_SIDE || h > MAX_SIDE) throw new HttpError(400, 'LOGO_INVALID');
  return png;
}

/** The user's own logo, for their reels. */
export function registerLogoRoutes(app: FastifyInstance, { db, requireUser }: { db: Queryable; requireUser: (req: FastifyRequest) => SessionUser }) {
  app.put('/api/me/logo', { bodyLimit: MAX_BYTES * 2, config: { rateLimit: { max: 20, timeWindow: '1 hour' } } }, async (req) => {
    const user = requireUser(req);
    const { png } = z.object({ png: z.string().max(MAX_BYTES * 1.4).regex(/^[A-Za-z0-9+/=]+$/) }).parse(req.body);
    await db.query(
      `INSERT INTO brand_logos (user_id, png) VALUES ($1, $2) ON CONFLICT (user_id) DO UPDATE SET png = EXCLUDED.png, updated_at = NOW()`,
      [user.id, readLogoPng(png)]
    );
    return { ok: true };
  });

  app.get('/api/me/logo', async (req, reply) => {
    const row = (await db.query(`SELECT png FROM brand_logos WHERE user_id = $1`, [requireUser(req).id])).rows[0];
    if (!row) throw new HttpError(404, 'NOT_FOUND');
    return reply.type('image/png').header('Cache-Control', 'private, no-store').send(row.png);
  });

  app.delete('/api/me/logo', async (req) => {
    await db.query(`DELETE FROM brand_logos WHERE user_id = $1`, [requireUser(req).id]);
    return { ok: true };
  });
}
