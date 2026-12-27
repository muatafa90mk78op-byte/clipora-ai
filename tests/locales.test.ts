import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { UI_DICTIONARY } from '../packages/i18n/locales';

/** Words that really are the same in both languages, or names. */
const SAME = new Set(['qualityHd', 'appName', 'clips', 'fontRuqaa', 'fontKufi', 'fontAmiri', 'planMax', 'score', 'campSource', 'edPause', 'status', 'name', 'campOtherVideo', 'navText', 'txWords', 'pubPlatform', 'thName', 'thCode', 'thStatus']);

describe('interface languages', () => {
  const en = UI_DICTIONARY.en;
  for (const locale of ['ar', 'es', 'fr', 'de', 'tr'] as const) {
    it(`${locale}: every text is translated and keeps its placeholders`, () => {
      const own = UI_DICTIONARY[locale];
      // "Montage" is the French word itself.
      expect(Object.keys(en).filter((k) => !SAME.has(k) && !(locale === 'fr' && k === 'navMontage') && /[a-z]{3,}/i.test(en[k]) && (own[k] ?? en[k]) === en[k])).toEqual([]);
      const marks = (s: string) => [...new Set(s.match(/\{\w+\}/g) ?? [])].sort().join();
      expect(Object.keys(en).filter((k) => marks(own[k] ?? en[k]) !== marks(en[k]))).toEqual([]);
    });
  }

  it('every error a person can meet has a sentence, not a bare code', () => {
    // Owner-only or internal: they never reach a visitor's screen as they are.
    const INTERNAL = new Set(['OWNER_ONLY', 'USER_NOT_FOUND', 'NO_TRIAL', 'REQUEST_NOT_FOUND', 'COVER_NOT_FOUND', 'FORBIDDEN_RESOURCE_ACCESS', 'INVALID_IDEMPOTENCY_KEY', 'UNKNOWN_JOB_TYPE', 'INVALID_RENDER_PAYLOAD', 'ASSISTANT_EMPTY_REPLY', 'LLM_NOT_CONFIGURED', 'DOWNLOAD_PRODUCED_NO_FILE', 'ZIP_NOT_AVAILABLE', 'RANGE_OUTSIDE_FILE']);
    const files = ['apps/api', 'apps/api/routes', 'workers/media-worker'].flatMap((d) => readdirSync(d).filter((f) => f.endsWith('.ts')).map((f) => `${d}/${f}`));
    const codes = new Set(files.flatMap((f) => [...readFileSync(f, 'utf8').matchAll(/new (?:HttpError|PermanentJobError)\((?:\d+, )?'([A-Z][A-Z_]{4,})'/g)].map((m) => m[1])));
    expect(codes.size).toBeGreaterThan(30);
    expect([...codes].filter((c) => !INTERNAL.has(c) && !(`err_${c}` in UI_DICTIONARY.ar))).toEqual([]);
  });
});
