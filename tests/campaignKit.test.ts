import { describe, it, expect } from 'vitest';
import {
  buildCaption, captionIssues, checkSource, clipCaptions, clipFileBase, ctaLine, findForbiddenWords, firstLineFor, isShortsLink, parseSourceRef,
  tagFor, weightedLength, youtubeTitle,
  type CampaignLike,
} from '../packages/shared-types/campaignKit';

describe('campaign sources', () => {
  it('reads videos, channels and other pages', () => {
    expect(parseSourceRef('https://youtu.be/vW-hzzYDNTA?si=abc')).toEqual({ kind: 'video', provider: 'youtube', id: 'vW-hzzYDNTA' });
    expect(parseSourceRef('youtube.com/watch?v=bxaCRsjbtw4')).toEqual({ kind: 'video', provider: 'youtube', id: 'bxaCRsjbtw4' });
    expect(parseSourceRef('https://youtube.com/@AliAlhamed.97?si=x')).toEqual({ kind: 'channel', handle: '@alialhamed.97' });
    expect(parseSourceRef('https://www.youtube.com/channel/UC123')).toEqual({ kind: 'channel', channelId: 'UC123' });
    expect(parseSourceRef('https://www.instagram.com/reel/AbC1/')).toEqual({ kind: 'video', provider: 'instagram', id: 'AbC1' });
    expect(parseSourceRef('not a url at all ::')).toBeNull();
  });

  const allowed = [
    { url: 'https://youtu.be/vW-hzzYDNTA', label: 'حلقة 1' },
    { url: 'https://youtube.com/@alialhamed.97', label: 'القناة' },
  ];

  it('matches a video by id and a channel by handle or id, and a channel by handle', () => {
    expect(checkSource(allowed, { provider: 'youtube', videoId: 'vW-hzzYDNTA' })).toEqual({ status: 'allowed', matched: 'حلقة 1' });
    expect(checkSource(allowed, { provider: 'youtube', videoId: 'zzzzzzzzzzz', channelHandle: '@AliAlhamed.97' })).toMatchObject({ status: 'allowed', matched: 'القناة' });
    expect(checkSource(allowed, { provider: 'youtube', videoId: 'zzzzzzzzzzz', channelHandle: '@someone' }).status).toBe('not_allowed');
    // Channel not known yet (before the video is imported): cannot tell.
    expect(checkSource(allowed, { provider: 'youtube', videoId: 'zzzzzzzzzzz' }).status).toBe('unknown');
    expect(checkSource(allowed, { provider: 'upload' }).status).toBe('unknown');
    expect(checkSource([], { provider: 'youtube', videoId: 'x' }).status).toBe('allowed');
  });

  it('spots Shorts links', () => {
    expect(isShortsLink('https://www.youtube.com/shorts/abc')).toBe(true);
    expect(isShortsLink('https://youtu.be/abc')).toBe(false);
  });
});

describe('forbidden words', () => {
  it('finds whole words with Arabic prefixes and diacritics, and phrases', () => {
    expect(findForbiddenWords('وصلنا إلى اليَمَن وبعدين', ['يمن', 'مليونير'])).toEqual(['يمن']);
    expect(findForbiddenWords('هو ملياردير معروف', ['الملياردير'])).toEqual(['الملياردير']);
    expect(findForbiddenWords('قصة الشاب الفلسطيني', ['الشاب الفلسطيني'])).toEqual(['الشاب الفلسطيني']);
    expect(findForbiddenWords('رفع يده اليمنى', ['يمن', 'يمني'])).toEqual([]);
    expect(findForbiddenWords('A self-made Millionaire', ['millionaire'])).toEqual(['millionaire']);
    expect(findForbiddenWords('millionaires club', ['millionaire'])).toEqual([]);
  });
});

describe('captions', () => {
  const campaign: CampaignLike = {
    allowed_sources: [],
    forbidden_words: [],
    caption_first_line: 'تابع الحساب الرسمي ل {tag}',
    caption_template: '',
    hashtags: 'استثمار, #ريادة  نجاح #مال #بزنس #تحفيز #اقتصاد',
    account_tags: { instagram: 'alialhamed_97', tiktok: '@alialhamed.97' },
  };
  const clip = { title: 'سر النجاح في أول مشروع', description: 'كيف تبدأ صح https://example.com' };

  it('puts the mandatory first line first, with the right tag per platform', () => {
    const ig = buildCaption(campaign, clip, 'instagram');
    expect(ig.split('\n')[0]).toBe('تابع الحساب الرسمي ل @alialhamed_97');
    expect(buildCaption(campaign, clip, 'tiktok').split('\n')[0]).toBe('تابع الحساب الرسمي ل @alialhamed.97');
    // A platform without its own tag uses another one rather than leaving the line broken.
    expect(buildCaption(campaign, clip, 'facebook').split('\n')[0]).toBe('تابع الحساب الرسمي ل @alialhamed_97');
    expect(ig).toContain('سر النجاح في أول مشروع'); // no hook: the title leads
  });

  it('follows the order: first line + tag, hook, short explanation, call to action, then the required hashtags unchanged', () => {
    const reel = { title: 'سر النجاح', hook_text: 'هالغلطة بتخسرك نص أرباحك', description: 'بيشرح كيف تبدأ صح.' };
    const ig = buildCaption(campaign, reel, 'instagram', { lang: 'ar' });
    const parts = ig.split('\n\n');
    expect(parts[0]).toBe('تابع الحساب الرسمي ل @alialhamed_97');
    expect(parts[1]).toBe('هالغلطة بتخسرك نص أرباحك\nبيشرح كيف تبدأ صح.');
    expect(parts[2]).toBe(ctaLine('ar', 0));
    // Required hashtags come last, exactly as written (none dropped, none added, even on X or YouTube).
    expect(parts.at(-1)).toBe('استثمار, #ريادة  نجاح #مال #بزنس #تحفيز #اقتصاد');
    expect(buildCaption(campaign, reel, 'youtube').endsWith('استثمار, #ريادة  نجاح #مال #بزنس #تحفيز #اقتصاد')).toBe(true);
    expect(buildCaption(campaign, reel, 'x').endsWith('استثمار, #ريادة  نجاح #مال #بزنس #تحفيز #اقتصاد')).toBe(true);
    // Line breaks inside the required hashtags stay too.
    expect(buildCaption({ ...campaign, hashtags: '#a #b\n#c' }, reel, 'tiktok').endsWith('#a #b\n#c')).toBe(true);
    // Regenerating moves to another call to action.
    expect(buildCaption(campaign, reel, 'instagram', { lang: 'ar', variant: 1 })).toContain(ctaLine('ar', 1));
    expect(buildCaption(campaign, reel, 'instagram', { lang: 'en' })).toContain('follow');
  });

  it('keeps X under 280 and without links, shortening only the middle', () => {
    const long = { title: 'جملة طويلة '.repeat(60), hook_text: 'خطاف '.repeat(80), description: 'رابط https://example.com/x' };
    const x = buildCaption({ ...campaign, hashtags: '#مال #بزنس' }, long, 'x');
    expect(weightedLength(x)).toBeLessThanOrEqual(280);
    expect(x).not.toMatch(/https?:/);
    expect(x.startsWith('تابع الحساب الرسمي ل @alialhamed_97')).toBe(true);
    expect(x.endsWith('#مال #بزنس')).toBe(true);
    expect(x).toContain('…');
  });

  it('never repeats the tag, adds it when the first line has no slot, and uses the main tag', () => {
    const c = buildCaption({ ...campaign, caption_first_line: 'تابعونا', caption_template: '{title} — {tag} {hashtags}' }, clip, 'instagram');
    expect(c.startsWith('تابعونا @alialhamed_97\n\n')).toBe(true);
    expect(c.match(/@alialhamed_97/g)).toHaveLength(1);
    expect(firstLineFor({ caption_first_line: 'تابع {tag}', account_tags: { default: 'main', x: 'onx' } }, 'tiktok')).toBe('تابع @main');
    expect(firstLineFor({ caption_first_line: 'تابع {tag}', account_tags: { default: 'main', x: 'onx' } }, 'x')).toBe('تابع @onx');
  });

  it('checks the final caption: forbidden words, missing required parts, length, hashtag count', () => {
    const c = { ...campaign, forbidden_words: ['اليمن'] };
    const good = buildCaption(c, clip, 'instagram');
    expect(captionIssues(c, good, 'instagram')).toMatchObject({ forbidden: [], missingFirstLine: false, missingHashtags: false, tooLong: false });
    expect(captionIssues(c, good, 'instagram').tooManyHashtags).toBe(false); // 5 hashtags: Instagram's limit
    expect(captionIssues(c, buildCaption(c, clip, 'x'), 'x').tooManyHashtags).toBe(true); // X suggests 2
    const edited = good.replace('سر النجاح', 'سر النجاح في اليمن').replace('#اقتصاد', '');
    expect(captionIssues(c, edited, 'instagram')).toMatchObject({ forbidden: ['اليمن'], missingHashtags: true });
    expect(captionIssues(c, 'نص بدون السطر الأول', 'tiktok').missingFirstLine).toBe(true);
    expect(captionIssues(c, 'x'.repeat(281), 'x').tooLong).toBe(true);
  });

  it('uses edits per platform and names files like the reel', () => {
    const out = clipCaptions(campaign, { ...clip, caption_overrides: { tiktok: 'نصي الخاص' } }, 'ar');
    expect(out.captions.tiktok).toBe('نصي الخاص');
    expect(out.edited).toMatchObject({ tiktok: true, instagram: false });
    expect(out.issues.tiktok.missingFirstLine).toBe(true);
    expect(out.hashtags).toBe('استثمار, #ريادة  نجاح #مال #بزنس #تحفيز #اقتصاد');
    expect(clipFileBase('سر النجاح: الجزء 1/2')).toBe('سر_النجاح_الجزء_1_2');
    expect(clipFileBase('')).toBe('clip');
  });

  it('builds tags and YouTube titles safely', () => {
    expect(tagFor({ x: 'name' }, 'x')).toBe('@name');
    expect(tagFor({}, 'x')).toBe('');
    expect(youtubeTitle('<b>Big</b> idea')).toBe('bBig/b idea #Shorts');
    expect(Array.from(youtubeTitle('أ'.repeat(150))).length).toBe(100);
  });

  it('gives neighbouring reels different closing lines, with no emoji in any language', () => {
    const at = (rank: number, variant = 0) => clipCaptions(null, { hook_text: 'بداية', title: 'عنوان', rank, caption_variant: variant }, 'ar').captions.instagram;
    expect(at(1)).toContain(ctaLine('ar', 0));
    expect(at(2)).toContain(ctaLine('ar', 1));
    expect(at(1, 1)).toContain(ctaLine('ar', 1)); // "write it again" still moves on
    for (const lang of ['ar', 'en', 'es', 'fr', 'de', 'tr']) for (const v of [0, 1, 2]) expect(ctaLine(lang, v)).not.toMatch(/\p{Extended_Pictographic}/u);
  });
});
