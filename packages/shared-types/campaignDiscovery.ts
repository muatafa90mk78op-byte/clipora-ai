import { PLATFORMS, parseSourceRef, type Platform } from './campaignKit';

/**
 * What a campaign needs, worked out from its sources and terms alone (the user only pastes or uploads those).
 * Hashtags and @accounts are only ever taken word for word from the terms, never invented.
 */
export interface Discovery {
  firstLine: string;
  mainTag: string;
  platformTags: Partial<Record<Platform, string>>;
  /** Required hashtags, exactly as written in the terms, space separated. */
  hashtags: string;
  forbiddenWords: string[];
  minDuration: number | null;
  maxDuration: number | null;
  blockShorts: boolean;
  /** Short plain-language points the user sees ("what I understood"). */
  notes: string[];
  /** Video or channel links found inside the terms. */
  links: string[];
}

const MEDIA_HOST = /(^|\.)(youtube\.com|youtu\.be|instagram\.com|tiktok\.com|facebook\.com|fb\.watch|x\.com|twitter\.com)$/i;

/** Video/channel links in free text (terms, a pasted list, a file), in order, without repeats. */
export function extractLinks(text: string): string[] {
  const found = new Set<string>();
  const re = /(?:https?:\/\/)?(?:www\.|m\.)?(?:youtube\.com|youtu\.be|instagram\.com|tiktok\.com|facebook\.com|fb\.watch|x\.com|twitter\.com)\/[^\s<>"'()\[\]{}،,]+/gi;
  for (const m of (text ?? '').matchAll(re)) {
    let raw = m[0].slice(0, 500).replace(/[.;:!?،)\]]+$/u, '');
    if (!/^https?:\/\//i.test(raw)) raw = `https://${raw}`;
    try {
      const u = new URL(raw);
      if (!MEDIA_HOST.test(u.hostname)) continue;
      if (!parseSourceRef(raw)) continue;
      found.add(u.toString());
    } catch { /* not a link */ }
    if (found.size >= 60) break;
  }
  return [...found];
}

const HASHTAG_RE = /#[\p{L}\p{N}_]+/gu;
const MENTION_RE = /(?<![\p{L}\p{N}_.@/])@[A-Za-z0-9_.]{2,40}/gu;

/** Hashtags in the order they appear, without repeats. */
export const hashtagsIn = (text: string) => [...new Set((text ?? '').match(HASHTAG_RE) ?? [])];
/** @accounts in the order they appear, without repeats (not e-mail addresses). */
export const mentionsIn = (text: string) => [...new Set(((text ?? '').match(MENTION_RE) ?? []).map((m) => m.replace(/\.+$/, '')))];

/** "30-60 seconds", "بين 30 و 60 ثانية", "minimum 30 sec … maximum 50 sec", "1 minute". */
export function durationsIn(text: string): { min: number | null; max: number | null } {
  const t = (text ?? '').replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));
  const SEC = '(?:s|sec|secs|seconds?|ث|ثانية|ثواني|ثوان|segundos?|secondes?|sekunden?|saniye)';
  const range = t.match(new RegExp(`(\\d{1,3})\\s*(?:-|–|—|to|إلى|الى|ل|و|a|à|bis)\\s*(\\d{1,3})\\s*${SEC}`, 'i'));
  if (range) {
    const [a, b] = [Number(range[1]), Number(range[2])].sort((x, y) => x - y);
    if (a >= 5 && b <= 300 && b > a) return { min: a, max: b };
  }
  const pick = (words: string) => {
    const m = t.match(new RegExp(`(?:${words})[^\\d\\n]{0,25}(\\d{1,3})\\s*${SEC}`, 'i'));
    return m ? Number(m[1]) : null;
  };
  const min = pick('min|minimum|at least|أقل|الحد الأدنى|لا يقل|على الأقل|mínimo|minimum|mindestens|en az');
  const max = pick('max|maximum|up to|no longer|أقصى|الحد الأقصى|لا يزيد|لا تتجاوز|ما يزيد|máximo|maximal|höchstens|en fazla');
  return { min: min && min >= 5 && min <= 180 ? min : null, max: max && max >= 10 && max <= 300 && (!min || max > min) ? max : null };
}

/** Words listed after "Forbidden words:" / «الكلمات الممنوعة:», up to the end of that line. */
export function forbiddenIn(text: string): string[] {
  const line = /(?:الكلمات الممنوعة|كلمات ممنوعة|(?:forbidden|banned|prohibited) words|palabras prohibidas|mots interdits|verbotene wörter|yasaklı kelimeler)\s*[:：]\s*([^\n]+)/giu;
  const words = [...(text ?? '').matchAll(line)].flatMap((m) => (m[1] ?? '').split(/[،,;؛|/]/)).map((w) => w.replace(/["“”«».]/g, '').trim());
  return [...new Set(words.filter((w) => w && w.length <= 60))].slice(0, 100);
}

/** What can be read from the text without the assistant (also the safety net when it is unavailable). */
export function basicDiscovery(terms: string): Discovery {
  const tags = mentionsIn(terms);
  const { min, max } = durationsIn(terms);
  return {
    firstLine: '',
    mainTag: tags[0] ?? '',
    platformTags: {},
    hashtags: hashtagsIn(terms).join(' '),
    forbiddenWords: forbiddenIn(terms),
    minDuration: min,
    maxDuration: max,
    blockShorts: true,
    notes: [],
    links: extractLinks(terms),
  };
}

const cleanTag = (v: unknown) => {
  const s = typeof v === 'string' ? v.trim() : '';
  if (!s) return '';
  const tag = s.startsWith('@') ? s : `@${s}`;
  return /^@[\p{L}\p{N}._-]{1,60}$/u.test(tag) ? tag : '';
};

/**
 * Combines the assistant's reading with what is literally in the text. The assistant may choose which hashtags and
 * accounts are required, but only ones that really appear in the terms are kept, exactly as written there.
 */
export function mergeDiscovery(terms: string, basic: Discovery, ai: Partial<Record<string, unknown>> | null): Discovery {
  if (!ai) return basic;
  const textTags = hashtagsIn(terms);
  const lower = new Map(textTags.map((t) => [t.toLowerCase(), t]));
  const aiTags = Array.isArray(ai.hashtags) ? ai.hashtags : typeof ai.hashtags === 'string' ? ai.hashtags.split(/\s+/) : [];
  const keptTags = [...new Set(aiTags.map((t) => lower.get(String(t).trim().toLowerCase())).filter((t): t is string => !!t))];
  const textMentions = new Set(mentionsIn(terms).map((m) => m.toLowerCase()));
  const inText = (tag: string) => !!tag && textMentions.has(tag.toLowerCase());
  const mainTag = cleanTag(ai.mainTag);
  const platformTags: Partial<Record<Platform, string>> = {};
  const rawPlatform = (ai.platformTags && typeof ai.platformTags === 'object' ? ai.platformTags : {}) as Record<string, unknown>;
  for (const p of PLATFORMS) {
    const tag = cleanTag(rawPlatform[p]);
    if (inText(tag)) platformTags[p] = tag;
  }
  const num = (v: unknown, lo: number, hi: number) => (typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi ? v : null);
  let minDuration = num(ai.minDuration, 5, 180) ?? basic.minDuration;
  let maxDuration = num(ai.maxDuration, 10, 300) ?? basic.maxDuration;
  if (minDuration && maxDuration && maxDuration <= minDuration) [minDuration, maxDuration] = [basic.minDuration, basic.maxDuration];
  const words = Array.isArray(ai.forbiddenWords) ? ai.forbiddenWords : [];
  const notes = Array.isArray(ai.notes) ? ai.notes : [];
  const firstLine = typeof ai.firstLine === 'string' ? ai.firstLine.replace(/\s+/g, ' ').trim().slice(0, 300) : '';
  return {
    firstLine,
    mainTag: inText(mainTag) ? mainTag : basic.mainTag,
    platformTags,
    hashtags: keptTags.length ? keptTags.join(' ') : basic.hashtags,
    forbiddenWords: [...new Set([...basic.forbiddenWords, ...words].map((w) => String(w).trim()).filter((w) => w && w.length <= 100))].slice(0, 300),
    minDuration,
    maxDuration,
    blockShorts: typeof ai.blockShorts === 'boolean' ? ai.blockShorts : basic.blockShorts,
    notes: notes.map((n) => String(n).replace(/\s+/g, ' ').trim().slice(0, 240)).filter(Boolean).slice(0, 8),
    links: basic.links,
  };
}

/** A video found in the campaign's sources, ready to be picked. */
export interface SourceVideo {
  url: string;
  id: string;
  title: string;
  duration: number | null;
  /** Which source (link or channel) it came from. */
  from: string;
}
