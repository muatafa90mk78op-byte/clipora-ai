/**
 * Campaign Mode: rules shared by the API and the media worker.
 * - which sources a campaign accepts (videos or whole channels);
 * - forbidden words in a clip's text;
 * - the ready-to-paste description for each platform, built from the campaign's template.
 */

export const PLATFORMS = ['instagram', 'tiktok', 'youtube', 'x', 'facebook'] as const;
export type Platform = (typeof PLATFORMS)[number];

export interface AllowedSource {
  url: string;
  label?: string;
}

export interface CampaignLike {
  allowed_sources: AllowedSource[];
  forbidden_words: string[];
  caption_first_line: string;
  caption_template: string;
  hashtags: string;
  account_tags: Partial<Record<Platform, string>>;
}

// ---------------------------------------------------------------- sources

export type SourceRef =
  | { kind: 'video'; provider: 'youtube' | 'instagram' | 'facebook'; id: string }
  | { kind: 'channel'; handle?: string; channelId?: string; name?: string }
  | { kind: 'url'; url: string };

const YT_HOSTS = /^(www\.|m\.|music\.)?youtube\.com$/i;

/** Reads what an allowed-source entry points at: one video, a YouTube channel, or another page. */
export function parseSourceRef(raw: string): SourceRef | null {
  let u: URL;
  try {
    u = new URL(raw.trim().replace(/^(?!https?:\/\/)/i, 'https://'));
  } catch {
    return null;
  }
  const host = u.hostname.toLowerCase();
  const parts = u.pathname.split('/').filter(Boolean);
  if (host === 'youtu.be' && /^[\w-]{11}$/.test(parts[0] ?? '')) return { kind: 'video', provider: 'youtube', id: parts[0] };
  if (YT_HOSTS.test(host)) {
    const v = u.searchParams.get('v');
    if (parts[0] === 'watch' && v && /^[\w-]{11}$/.test(v)) return { kind: 'video', provider: 'youtube', id: v };
    if (['shorts', 'live', 'embed'].includes(parts[0] ?? '') && /^[\w-]{11}$/.test(parts[1] ?? '')) return { kind: 'video', provider: 'youtube', id: parts[1] };
    if (parts[0]?.startsWith('@')) return { kind: 'channel', handle: parts[0].toLowerCase() };
    if (parts[0] === 'channel' && parts[1]) return { kind: 'channel', channelId: parts[1] };
    if ((parts[0] === 'c' || parts[0] === 'user') && parts[1]) return { kind: 'channel', name: parts[1].toLowerCase() };
  }
  if (/(^|\.)instagram\.com$/.test(host) && ['reel', 'reels', 'p', 'tv'].includes(parts[0] ?? '') && parts[1]) {
    return { kind: 'video', provider: 'instagram', id: parts[1] };
  }
  return { kind: 'url', url: `${host.replace(/^www\./, '')}${u.pathname.replace(/\/+$/, '')}` };
}

export interface SourceFacts {
  provider: string;
  videoId?: string | null;
  url?: string | null;
  channelId?: string | null;
  channelHandle?: string | null;
}

export interface SourceCheck {
  /** allowed: matches an entry; not_allowed: checked and matches none; unknown: cannot tell yet (e.g. channel not known). */
  status: 'allowed' | 'not_allowed' | 'unknown';
  matched?: string;
}

/** Checks a project's source against the campaign's allowed list. An empty list accepts anything. */
export function checkSource(allowed: AllowedSource[], src: SourceFacts): SourceCheck {
  if (!allowed.length) return { status: 'allowed' };
  if (src.provider === 'upload') return { status: 'unknown' };
  const handle = src.channelHandle?.toLowerCase().replace(/^(?!@)/, '@');
  let channelUnknown = false;
  for (const entry of allowed) {
    const ref = parseSourceRef(entry.url);
    if (!ref) continue;
    const hit = { status: 'allowed' as const, matched: entry.label || entry.url };
    if (ref.kind === 'video' && src.videoId && ref.id === src.videoId) return hit;
    if (ref.kind === 'channel') {
      if (!src.channelId && !handle) { channelUnknown = true; continue; }
      if ((ref.handle && ref.handle === handle) || (ref.channelId && ref.channelId === src.channelId) || (ref.name && handle === `@${ref.name}`)) return hit;
    }
    if (ref.kind === 'url' && src.url) {
      const mine = parseSourceRef(src.url);
      if (mine?.kind === 'url' && mine.url === ref.url) return hit;
    }
  }
  // Campaigns often share a folder; whether this file came from it cannot be seen from the link.
  if (src.provider === 'drive' || src.provider === 'dropbox') return { status: 'unknown' };
  return channelUnknown ? { status: 'unknown' } : { status: 'not_allowed' };
}

/** Whether a link is a YouTube Shorts link (campaigns usually forbid Shorts as a source). */
export function isShortsLink(url: string): boolean {
  try {
    const u = new URL(url.trim());
    return YT_HOSTS.test(u.hostname) && /^\/shorts\//i.test(u.pathname);
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------- forbidden words

/** Arabic-aware folding: diacritics and tatweel removed, alef forms unified, ة→ه. ى stays (اليمنى ≠ يمني). */
export function foldText(text: string): string {
  return text
    .toLowerCase()
    .replace(/[\u064B-\u0652\u0670\u0640]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه');
}

const wordsOf = (text: string) => foldText(text).split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/** A word with its common Arabic prefixes (و ف ب ل ال …) removed, so "واليمن" still matches "اليمن"/"يمن". */
function forms(word: string): string[] {
  const out = new Set([word]);
  for (const p of ['وال', 'فال', 'بال', 'كال', 'لل', 'ال', 'و', 'ف', 'ب', 'ل']) if (word.startsWith(p) && word.length - p.length >= 2) out.add(word.slice(p.length));
  for (const f of [...out]) if (f.startsWith('ال') && f.length > 3) out.add(f.slice(2));
  return [...out];
}

/** Forbidden words/phrases that appear in the text (as whole words, any common Arabic prefix). */
export function findForbiddenWords(text: string, forbidden: string[]): string[] {
  const tokens = wordsOf(text);
  const tokenForms = tokens.map(forms);
  const found: string[] = [];
  for (const entry of forbidden) {
    const want = wordsOf(entry);
    if (!want.length) continue;
    const wantForms = want.map((w) => new Set(forms(w)));
    const matchAt = (i: number) => want.every((_, k) => tokenForms[i + k]?.some((f) => wantForms[k].has(f)));
    if (tokens.some((_, i) => matchAt(i))) found.push(entry.trim());
  }
  return found;
}

/** Splits a textarea (one entry per line or comma) into a clean list. */
export function splitList(text: string, max = 200): string[] {
  return [...new Set(text.split(/[\n,،]+/).map((s) => s.trim()).filter(Boolean))].slice(0, max);
}

// ---------------------------------------------------------------- captions

/** The body between the required first line and the required hashtags: hook, short explanation, call to action. */
export const DEFAULT_CAPTION_TEMPLATE = '{hook}\n{description}\n\n{cta}';

/** "Save, share, follow" lines per language, without emoji. Reels of one video take turns; regenerating a caption moves to the next one. */
export const CTA_LINES: Record<string, string[]> = {
  ar: ['احفظ المقطع وشاركه مع أصحابك، وتابع الحساب ليوصلك الجديد', 'شاركه مع شخص لازم يسمعه، واحفظه لترجعله، وتابعنا للمزيد', 'إذا عجبك احفظه وشاركه، وتابع الحساب لتشوف المقاطع الجاية'],
  en: ['Save this, share it with a friend, and follow for more', 'Share it with someone who needs to hear it, save it, and follow for more', 'Liked it? Save it, share it and follow so you don’t miss the next one'],
  es: ['Guárdalo, compártelo con un amigo y síguenos para más', 'Compártelo con alguien que deba oírlo, guárdalo y síguenos', '¿Te gustó? Guarda, comparte y sigue la cuenta para no perderte el próximo'],
  fr: ['Enregistre, partage avec un ami et abonne-toi pour la suite', 'Partage-le à quelqu’un qui doit l’entendre, enregistre-le et abonne-toi', 'Ça t’a plu ? Enregistre, partage et abonne-toi pour ne rien rater'],
  de: ['Speichern, mit Freunden teilen und folgen für mehr', 'Teil es mit jemandem, der es hören muss, speichere es und folge uns', 'Gefällt dir? Speichern, teilen und folgen, um nichts zu verpassen'],
  tr: ['Kaydet, arkadaşınla paylaş ve daha fazlası için takip et', 'Duyması gereken biriyle paylaş, kaydet ve takip et', 'Beğendin mi? Kaydet, paylaş ve takip et, sonrakini kaçırma'],
};
export function ctaLine(lang: string | undefined, variant = 0): string {
  const list = CTA_LINES[lang ?? 'ar'] ?? CTA_LINES.en;
  return list[((variant % list.length) + list.length) % list.length];
}

interface PlatformRules {
  maxChars: number;
  maxHashtags: number;
  /** Strip links (X charges far more for a post with a link). */
  noLinks?: boolean;
  /** Count characters the way X does (most scripts 1, emoji and CJK 2). */
  weighted?: boolean;
}

export const PLATFORM_RULES: Record<Platform, PlatformRules> = {
  instagram: { maxChars: 2200, maxHashtags: 5 },
  tiktok: { maxChars: 2200, maxHashtags: 8 },
  youtube: { maxChars: 4900, maxHashtags: 8 },
  x: { maxChars: 280, maxHashtags: 2, noLinks: true, weighted: true },
  facebook: { maxChars: 5000, maxHashtags: 10 },
};

/** Character length as X counts it. */
export function weightedLength(text: string): number {
  let n = 0;
  for (const ch of Array.from(text)) {
    const c = ch.codePointAt(0)!;
    const light = c <= 4351 || (c >= 8192 && c <= 8205) || (c >= 8208 && c <= 8223) || (c >= 8242 && c <= 8247);
    n += light ? 1 : 2;
  }
  return n;
}

const lengthFor = (rules: PlatformRules, s: string) => (rules.weighted ? weightedLength(s) : Array.from(s).length);

function cut(rules: PlatformRules, s: string, max: number): string {
  if (lengthFor(rules, s) <= max) return s;
  const chars = Array.from(s);
  while (chars.length && lengthFor(rules, chars.join('') + '…') > max) chars.pop();
  return chars.join('').trimEnd() + '…';
}

export function hashtagList(text: string): string[] {
  return [
    ...new Set(
      text
        .split(/[\s,،]+/)
        .map((h) => h.trim().replace(/^#+/, ''))
        .filter(Boolean)
        .map((h) => `#${h.replace(/[^\p{L}\p{N}_]/gu, '')}`)
        .filter((h) => h.length > 1)
    ),
  ];
}

/** The campaign's required hashtags exactly as written (only the outer blank space is trimmed). */
export function requiredHashtags(text: string | null | undefined): string {
  return (text ?? '').replace(/\r\n?/g, '\n').trim();
}

/** The official account for a platform: its own tag, else the campaign's main tag, else any other platform's. */
export function tagFor(tags: Partial<Record<Platform | 'default', string>>, platform: Platform): string {
  const pick = tags[platform] || tags.default || tags.instagram || tags.tiktok || Object.values(tags).find(Boolean) || '';
  const t = pick.trim();
  return t && !t.startsWith('@') && !/^https?:/i.test(t) ? `@${t}` : t;
}

/** The first line every caption starts with: the campaign's line with {tag} filled (the tag is added if missing). */
export function firstLineFor(campaign: CaptionCampaign, platform: Platform): string {
  const tag = tagFor(campaign.account_tags ?? {}, platform);
  const line = (campaign.caption_first_line ?? '').replace(/\{tag\}/g, tag).replace(/[ \t]{2,}/g, ' ').trim();
  if (!tag || line.includes(tag)) return line;
  return line ? `${line} ${tag}` : tag;
}

export type CaptionCampaign = Partial<Pick<CampaignLike, 'caption_first_line' | 'caption_template' | 'hashtags' | 'forbidden_words'>> & {
  account_tags?: Partial<Record<Platform | 'default', string>>;
};
export interface CaptionClip {
  title?: string | null;
  description?: string | null;
  hook_text?: string | null;
  /** A rewritten hook / explanation (from "regenerate"), used in place of the analysis ones. */
  caption_hook?: string | null;
  caption_body?: string | null;
}

/**
 * The ready-to-paste description for one platform, always in this order:
 * 1. the required first line with the official account tag,
 * 2. the template body: a hook, a short explanation and a call to save / share / follow ({hook} {description} {cta}, also {title}),
 * 3. the required hashtags, exactly as written, last.
 * Only the body is shortened when a platform's length limit is tight; the first line and hashtags are never cut.
 */
export function buildCaption(campaign: CaptionCampaign, clip: CaptionClip, platform: Platform, opts: { lang?: string; variant?: number } = {}): string {
  const rules = PLATFORM_RULES[platform];
  const head = firstLineFor(campaign, platform);
  const tail = requiredHashtags(campaign.hashtags);
  const template = ((campaign.caption_template ?? '').trim() || DEFAULT_CAPTION_TEMPLATE)
    .replace(/\r\n?/g, '\n')
    .replace(/\{(first_line|hashtags|tag)\}/g, '');
  const hook = (clip.caption_hook ?? clip.hook_text ?? clip.title ?? '').trim();
  const title = (clip.title ?? '').trim();
  const description = (clip.caption_body ?? clip.description ?? '').trim();
  const cta = ctaLine(opts.lang, opts.variant ?? 0);
  const fill = (values: Record<string, string>) =>
    template
      .replace(/\{(hook|title|description|cta)\}/g, (_, k) => values[k] ?? '')
      .replace(rules.noLinks ? /https?:\/\/\S+/gi : /$^/, '')
      .split('\n')
      .map((l) => l.replace(/[ \t]{2,}/g, ' ').trim())
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  const join = (body: string) => [head, body, tail].filter(Boolean).join('\n\n');

  let out = join(fill({ hook, title, description, cta }));
  if (lengthFor(rules, out) <= rules.maxChars) return out;
  // Too long: shorten the explanation, then drop it, then shorten the hook; the required parts stay whole.
  const withoutDesc = join(fill({ hook, title, description: '', cta }));
  if (lengthFor(rules, withoutDesc) <= rules.maxChars) {
    const room = rules.maxChars - lengthFor(rules, withoutDesc) - 1;
    return join(fill({ hook, title, description: room > 10 ? cut(rules, description, room) : '', cta }));
  }
  const bare = join(fill({ hook: '', title: '', description: '', cta: '' }));
  const room = rules.maxChars - lengthFor(rules, bare) - 2;
  out = join(fill({ hook: room > 10 ? cut(rules, hook, room) : '', title: '', description: '', cta: '' }));
  return out;
}

export interface CaptionIssues {
  forbidden: string[];
  tooLong: boolean;
  tooManyHashtags: boolean;
  missingFirstLine: boolean;
  missingHashtags: boolean;
}

/** Checks a final caption (generated or edited) against the campaign: forbidden words, length, and the required parts. */
export function captionIssues(campaign: CaptionCampaign, text: string, platform: Platform): CaptionIssues {
  const rules = PLATFORM_RULES[platform];
  const head = firstLineFor(campaign, platform);
  const tail = requiredHashtags(campaign.hashtags);
  const squash = (s: string) => s.replace(/\s+/g, ' ').trim();
  return {
    forbidden: findForbiddenWords(text, campaign.forbidden_words ?? []),
    tooLong: lengthFor(rules, text) > rules.maxChars,
    tooManyHashtags: (text.match(/#[\p{L}\p{N}_]+/gu) ?? []).length > rules.maxHashtags,
    missingFirstLine: Boolean(head) && !squash(text).startsWith(squash(head)),
    missingHashtags: Boolean(tail) && !squash(text).endsWith(squash(tail)),
  };
}

/** YouTube needs its own title (max 100 characters, no angle brackets), marked as a Short. */
export function youtubeTitle(title: string): string {
  const clean = title.replace(/[<>]/g, '').replace(/\s+/g, ' ').trim() || 'Short';
  const withTag = `${clean} #Shorts`;
  return Array.from(withTag).length <= 100 ? withTag : Array.from(clean).slice(0, 99).join('') + '…';
}

export interface ClipCaptionRow extends CaptionClip {
  /** Place in the video's list: neighbours get different closing lines. */
  rank?: number | null;
  caption_variant?: number | null;
  caption_overrides?: Partial<Record<Platform, string>> | null;
}

/** Every platform's final caption for one reel (the user's edit when there is one) with its check results. */
export function clipCaptions(campaign: CaptionCampaign | null, clip: ClipCaptionRow, lang?: string) {
  const c = campaign ?? {};
  const captions = {} as Record<Platform, string>;
  const issues = {} as Record<Platform, CaptionIssues>;
  const edited = {} as Record<Platform, boolean>;
  for (const p of PLATFORMS) {
    const own = clip.caption_overrides?.[p];
    edited[p] = typeof own === 'string' && own.trim().length > 0;
    captions[p] = edited[p] ? own!.trim() : buildCaption(c, clip, p, { lang, variant: (clip.caption_variant ?? 0) + Math.max(0, (clip.rank ?? 1) - 1) });
    issues[p] = captionIssues(c, captions[p], p);
  }
  return { captions, issues, edited, hashtags: requiredHashtags(c.hashtags) };
}

/** A download file name from a reel title (the same rule the storage links use), without extension. */
export function clipFileBase(title: string | null | undefined): string {
  return (title || 'clip').replace(/[^\p{L}\p{N}_.-]+/gu, '_').replace(/^[_.]+|[_.]+$/g, '').slice(0, 110) || 'clip';
}
