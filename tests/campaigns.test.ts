import { describe, it, expect } from 'vitest';
import { campaignSafeText, isShortsUrl, mentionsForbiddenTopic } from '../packages/shared-types/campaigns';
import { generateAndRankClips, type RankedClip } from '../workers/media-worker/clipRanker';

describe('Ali Al-Hamed campaign rules', () => {
  it('flags origin and the forbidden stories, with Arabic prefixes, without false alarms', () => {
    for (const text of ['أنا أصلاً من اليمن', 'والدي يمني', 'قصة الشاب الفلسطيني', 'كان فيه واحد سوري', 'رحنا لسوريا', 'بالصنعاء']) expect(mentionsForbiddenTopic(text)).toBe(true);
    for (const text of ['يمنع عليك هذا', 'خذها باليمنى', 'هذا ضروري جداً', 'الاستثمار على مدى بعيد', 'ممنوع التداول بدون خطة']) expect(mentionsForbiddenTopic(text)).toBe(false);
  });

  it('never names him or calls him a millionaire/billionaire in generated text', () => {
    expect(campaignSafeText('علي الحامد يكشف سر الثروة')).toBe('المستثمر الإماراتي يكشف سر الثروة');
    expect(campaignSafeText('نصيحة من المليونير للشباب')).toBe('نصيحة من المستثمر للشباب');
    expect(campaignSafeText('كيف صار ملياردير؟')).toBe('كيف صار المستثمر؟');
    expect(campaignSafeText('Billionaire Ali Al-Hamed explains')).toBe('investor the investor explains');
    expect(campaignSafeText('الادخار أهم من الراتب')).toBe('الادخار أهم من الراتب');
  });

  it('rejects YouTube Shorts links only', () => {
    expect(isShortsUrl('https://www.youtube.com/shorts/abc123')).toBe(true);
    expect(isShortsUrl('https://youtube.com/watch?v=abc123')).toBe(false);
    expect(isShortsUrl('https://youtu.be/abc123')).toBe(false);
    expect(isShortsUrl('not a url')).toBe(false);
  });

  it('drops clips the hard filter rejects and rewrites the text of kept ones', async () => {
    const segs = Array.from({ length: 40 }, (_, i) => ({ start: i * 3, end: i * 3 + 3, text: i >= 20 ? `أنا من اليمن ${i}` : `كلام عن الاستثمار ${i}` }));
    const clip = (a: number, b: number): RankedClip => ({ startTime: a, endTime: b, score: 80, rationale: 'r', transcript: '', title: 'المليونير علي الحامد', description: 'd', hook: 'h' });
    let sentRules = '';
    const out = await generateAndRankClips({
      segments: segs, minDuration: 10, maxDuration: 60, targetCount: 5, outputLanguage: 'ar',
      llmProvider: { scoreAndEnrich: async (p) => { sentRules = JSON.parse(p).campaignRules; return [clip(0, 30), clip(60, 90)]; } },
      extraRules: 'RULES',
      acceptClip: (c) => !mentionsForbiddenTopic(c.transcript),
      rewriteClip: (c) => ({ ...c, title: campaignSafeText(c.title) ?? '' }),
    });
    expect(sentRules).toBe('RULES');
    expect(out.map((c) => c.startTime)).toEqual([0]);
    expect(out[0].title).toBe('المستثمر المستثمر الإماراتي');
  });
});
