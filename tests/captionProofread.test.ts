import { describe, it, expect } from 'vitest';
import { acceptCorrections } from '../workers/media-worker/captionTranslator';

describe('caption proofreading guard', () => {
  it('keeps small recognition fixes and rejects invented words, changed numbers and merged words', () => {
    const original = ['ميت الف درهم', 'براية الشخصي', 'وطلع منها في الشهر عشد تلاف', 'وطلع منها في الشهر عشد تلاف', 'باشرة بسير عندي عشرة مليون', 'أشوف أن الناص صار', 'طلع 12% في السنة'];
    const model = ['مئة ألف درهم', 'برأيي الشخصي', 'وطلع منها في الشهر عشرين ألف', 'وطلع منها في الشهر عشر آلاف', 'بصراحة عندي عشرة مليون', 'أشوف أن النسبة صار', 'طلع 15% في السنة'];
    expect(acceptCorrections(original, model)).toEqual([
      'مئة ألف درهم',
      'برأيي الشخصي',
      'وطلع منها في الشهر عشد تلاف',
      'وطلع منها في الشهر عشر آلاف',
      'باشرة بسير عندي عشرة مليون',
      'أشوف أن الناص صار',
      'طلع 12% في السنة',
    ]);
  });
  it('strips added diacritics and keeps the original when the model returns nothing', () => {
    expect(acceptCorrections(['انه هنا', 'سطر'], ['إنّه هنا', ''])).toEqual(['إنه هنا', 'سطر']);
  });
});
