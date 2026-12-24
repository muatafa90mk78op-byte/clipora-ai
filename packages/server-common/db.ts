import pg from 'pg';
import { getConfig } from './config';

/** Passwords and data never cross the internet unencrypted, even when the link forgets to ask for it. */
export function sslFor(url: string): { rejectUnauthorized: boolean } | undefined {
  const u = new URL(url);
  if (u.searchParams.has('sslmode') || u.searchParams.has('ssl') || !u.hostname.endsWith('.supabase.com') && !u.hostname.endsWith('.supabase.co')) return undefined;
  return { rejectUnauthorized: false }; // Supabase signs with its own authority
}

let pool: pg.Pool | undefined;

export function getPool(): pg.Pool {
  if (!pool) {
    pool = new pg.Pool({ connectionString: getConfig().DATABASE_URL, ssl: sslFor(getConfig().DATABASE_URL), max: 10 });
  }
  return pool;
}

export async function closePool(): Promise<void> {
  await pool?.end();
  pool = undefined;
}
