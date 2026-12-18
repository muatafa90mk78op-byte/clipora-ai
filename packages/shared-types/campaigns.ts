/**
 * Clipping-campaign rules the owner can switch on per project. Each campaign has rules the editor model must follow,
 * hard filters applied after it (so a rule never depends on the model alone), and fixed caption lines.
 *
 * Ali Al-Hamed campaign (TikTok + Instagram), from the campaign's terms:
 * - clips at least 10 seconds, Ali Al-Hamed the main person, no frame/odd background, no added music;
 * - never show him negatively, never mention personal matters, his origin or Yemen, never call him a
 *   millionaire/billionaire (refer to him only as "المستثمر" or "المستثمر الإماراتي");
 * - never use parts where he tells the story of the Palestinian or Syrian young man;
 * - caption starts with the follow line and tags his official account;
 * - sources: campaign files or his official YouTube channel, never Shorts.
 */
export const CAMPAIGNS = ['none', 'ali-alhamed'] as const;
export type CampaignId = (typeof CAMPAIGNS)[number];

export const ALI_CAMPAIGN: CampaignId = 'ali-alhamed';
export const CAMPAIGN_MIN_CLIP_SECONDS = 10;

/** Extra editor rules sent with every analysis request for the campaign. */
export const ALI_CAMPAIGN_RULES = [
  'This reel is for an official clipping campaign for the investor Ali Al-Hamed. These rules override everything else:',
  '- Ali Al-Hamed must be the main speaker of every clip. Pick moments where he (the guest/investor) is talking, not mostly the host or another person.',
  '- Never pick a moment that shows him negatively in any way (mocking, embarrassing, angry, failing, controversial).',
  '- Never pick a moment about his personal or private life (family, marriage, home, personal relationships).',
  '- Never pick a moment where he talks about his origin, roots, nationality or Yemen, or where Yemen is mentioned at all.',
  '- Never pick a moment where he tells the story of the Palestinian or Syrian young man (or a similar story).',
  '- In hook, title, description and rationale: refer to him only as "المستثمر" or "المستثمر الإماراتي" (or "the investor"); never use his name, never call him a millionaire or billionaire (مليونير / ملياردير) or anything similar, never mention personal matters or origin.',
  '- Each clip must be at least 10 seconds long.',
].join('\n');

/** Official account tags: the caption's first line is "تابع الحساب الرسمي ل <tag>" (built in the web app). */
export const ALI_CAMPAIGN_TAGS = { tiktok: '@alialhamed.97', instagram: '@alialhamed_97' };

/** ى is kept as is, so "اليمنى" (the right hand) is never read as "يمني" (Yemeni). */
const stripArabic = (w: string) =>
  w
    .replace(/[\u064B-\u0652\u0670\u0640]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/[^\p{L}\p{N}]/gu, '');

/** Words (after removing و/ف/ب/ل/ال prefixes) that make a clip unusable for the campaign. */
const FORBIDDEN_TOPIC_WORDS = new Set(
  ['يمن', 'يمني', 'يمنيه', 'يمنيين', 'يمنيون', 'صنعاء', 'حضرموت', 'حضرمي', 'فلسطيني', 'فلسطينيه', 'فلسطينيين', 'سوري', 'سوريه', 'سوريا', 'سوريين'].map(stripArabic)
);

function bareForms(token: string): string[] {
  const t = stripArabic(token);
  const forms = new Set([t]);
  for (const p of ['و', 'ف', 'ب', 'ل', 'وال', 'فال', 'بال', 'لل', 'ال']) if (t.startsWith(p) && t.length - p.length >= 3) forms.add(t.slice(p.length));
  for (const f of [...forms]) if (f.startsWith('ال') && f.length > 4) forms.add(f.slice(2));
  return [...forms];
}

/** True when the spoken text touches a topic the campaign forbids (origin/Yemen, Palestinian/Syrian story). */
export function mentionsForbiddenTopic(text: string): boolean {
  return text.split(/\s+/).some((w) => bareForms(w).some((f) => FORBIDDEN_TOPIC_WORDS.has(f)));
}

const TITLE_WORDS: [RegExp, string][] = [
  [/علي\s*ال?حامد/g, 'المستثمر الإماراتي'],
  [/(ال)?(مليونير|ملياردير)(يه|ية|ون|ين|يون)?/g, 'المستثمر'],
  [/\b(multi-?)?(millionaire|billionaire)s?\b/gi, 'investor'],
  [/\bAli\s+Al[- ]?Hamed\b/gi, 'the investor'],
];

/** Rewrites generated hook/title/description text so it never names him or calls him a millionaire/billionaire. */
export function campaignSafeText(text: string | undefined): string | undefined {
  if (!text) return text;
  let out = text;
  for (const [re, by] of TITLE_WORDS) out = out.replace(re, by);
  return out.replace(/\s{2,}/g, ' ').trim();
}

/** Campaign sources must be full videos: YouTube Shorts links are not allowed. */
export function isShortsUrl(url: string): boolean {
  try {
    const u = new URL(url.trim());
    return /(^|\.)youtube\.com$/i.test(u.hostname) && /^\/shorts\//i.test(u.pathname);
  } catch {
    return false;
  }
}

/** The Ali Al-Hamed campaign as a saved campaign (Campaign Mode), from its terms and sources files. */
export const ALI_PRESET = {
  name: 'حملة علي الحامد',
  preset: ALI_CAMPAIGN,
  allowed_sources: [
    ...['vW-hzzYDNTA', 'bxaCRsjbtw4', 'yckICXJvsM4', 'SCLkLjQ62H0', 'SEA19bwzbfA', '4wNOHzoSycA'].map((id, i) => ({
      url: `https://youtu.be/${id}`,
      label: `بودكاست ${i + 1}`,
    })),
    { url: 'https://www.youtube.com/@alialhamed.97', label: 'القناة الرسمية' },
  ],
  rules_text: [
    'علي الحامد هو الشخص الرئيسي في كل مقطع.',
    'ممنوع إظهاره بصورة سلبية أو ذكر أموره الشخصية.',
    'ممنوع ذكر أصله أو اليمن نهائياً.',
    'ممنوع مقاطع قصة الشاب الفلسطيني أو السوري.',
    'يُذكر فقط بـ «المستثمر» أو «المستثمر الإماراتي»، وممنوع وصفه بمليونير أو ملياردير.',
    'بدون موسيقى (إلا الأناشيد الإسلامية)، وبدون إطار أو خلفية غريبة.',
    'المقطع 10 ثواني على الأقل.',
  ].join('\n'),
  forbidden_words: ['اليمن', 'يمني', 'صنعاء', 'حضرموت', 'الشاب الفلسطيني', 'الشاب السوري'],
  block_shorts: true,
  min_duration: 30,
  max_duration: 50,
  caption_first_line: 'تابع الحساب الرسمي ل {tag}',
  caption_template: '',
  hashtags: '',
  account_tags: { tiktok: ALI_CAMPAIGN_TAGS.tiktok, instagram: ALI_CAMPAIGN_TAGS.instagram },
};
