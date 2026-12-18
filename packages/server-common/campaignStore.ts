import { ALI_CAMPAIGN, ALI_PRESET } from '../shared-types/campaigns';
import type { AllowedSource, Platform } from '../shared-types/campaignKit';
import { CAMPAIGN_WATERMARK_SECRET, deleteSecret, saveSecret, type SecretsDb } from './secrets';

export interface CampaignRow {
  id: string;
  owner_user_id: string;
  name: string;
  allowed_sources: AllowedSource[];
  rules_text: string;
  forbidden_words: string[];
  block_shorts: boolean;
  min_duration: number | null;
  max_duration: number | null;
  caption_first_line: string;
  caption_template: string;
  hashtags: string;
  account_tags: Partial<Record<Platform, string>>;
  preset: string | null;
  created_at: string;
  updated_at: string;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isCampaignId = (v: unknown): v is string => typeof v === 'string' && UUID_RE.test(v);

/** A campaign that belongs to the given user, or null. */
export async function loadCampaign(db: SecretsDb, id: unknown, ownerUserId: string): Promise<CampaignRow | null> {
  if (!isCampaignId(id)) return null;
  const res = await db.query(`SELECT * FROM campaigns WHERE id = $1 AND owner_user_id = $2`, [id, ownerUserId]);
  return (res.rows[0] as CampaignRow) ?? null;
}

const MIGRATED_MARK = 'legacy_campaign_migrated';

/**
 * One-time move from the first, owner-only Ali Al-Hamed campaign (a project flag) to Campaign Mode: the owner gets
 * it as a saved campaign and the projects that used it point at it. Campaign Mode has no watermark, so the old
 * uploaded one is removed.
 */
export async function migrateLegacyCampaign(db: SecretsDb, opts: { ownerEmail: string; masterSecret: string }): Promise<void> {
  if ((await db.query(`SELECT 1 FROM app_secrets WHERE name = $1`, [MIGRATED_MARK])).rows[0]) return;

  const users = new Set<string>(
    (await db.query(`SELECT DISTINCT owner_user_id FROM projects WHERE settings_json->>'campaign' = $1`, [ALI_CAMPAIGN])).rows.map(
      (r) => r.owner_user_id
    )
  );
  const owner = (await db.query(`SELECT id FROM users WHERE email = $1`, [opts.ownerEmail])).rows[0];
  if (owner) users.add(owner.id);
  if (!users.size) return; // nobody to give it to yet; try again on the next start

  for (const userId of users) {
    const p = ALI_PRESET;
    const created = await db.query(
      `INSERT INTO campaigns (owner_user_id, name, allowed_sources, rules_text, forbidden_words, block_shorts, min_duration, max_duration,
         caption_first_line, caption_template, hashtags, account_tags, preset)
       VALUES ($1, $2, $3::jsonb, $4, $5::jsonb, $6, $7, $8, $9, $10, $11, $12::jsonb, $13)
       RETURNING id`,
      [userId, p.name, JSON.stringify(p.allowed_sources), p.rules_text, JSON.stringify(p.forbidden_words), p.block_shorts, p.min_duration,
       p.max_duration, p.caption_first_line, p.caption_template, p.hashtags, JSON.stringify(p.account_tags), p.preset]
    );
    const id = created.rows[0].id;
    await db.query(
      `UPDATE projects SET settings_json = (settings_json - 'osoulyWatermark') || jsonb_build_object('campaign', $2::text)
        WHERE owner_user_id = $1 AND settings_json->>'campaign' = $3`,
      [userId, id, ALI_CAMPAIGN]
    );
  }
  await deleteSecret(db, CAMPAIGN_WATERMARK_SECRET);
  await saveSecret(db, opts.masterSecret, MIGRATED_MARK, new Date().toISOString());
}
