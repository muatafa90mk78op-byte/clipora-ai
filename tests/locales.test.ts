import { describe, expect, it } from 'vitest';
import { UI_DICTIONARY } from '../packages/i18n/locales';

/** Words that really are the same in both languages, or names. */
const SAME = new Set(['appName', 'clips', 'fontRuqaa', 'fontKufi', 'fontAmiri', 'planMax', 'score', 'campSource', 'edPause', 'status', 'name', 'campOtherVideo', 'navText', 'txWords', 'pubPlatform', 'thName', 'thCode', 'thStatus']);

describe('interface languages', () => {
  const en = UI_DICTIONARY.en;
  for (const locale of ['ar', 'es', 'fr', 'de', 'tr'] as const) {
    it(`${locale}: every text is translated and keeps its placeholders`, () => {
      const own = UI_DICTIONARY[locale];
      expect(Object.keys(en).filter((k) => !SAME.has(k) && /[a-z]{3,}/i.test(en[k]) && (own[k] ?? en[k]) === en[k])).toEqual([]);
      const marks = (s: string) => [...new Set(s.match(/\{\w+\}/g) ?? [])].sort().join();
      expect(Object.keys(en).filter((k) => marks(own[k] ?? en[k]) !== marks(en[k]))).toEqual([]);
    });
  }
});
