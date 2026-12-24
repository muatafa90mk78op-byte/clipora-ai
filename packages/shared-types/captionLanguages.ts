/**
 * Languages the words on a reel can be translated into. `label` is the language's own name (shown in the picker),
 * `name` is what the translator is told, and `font` is the Noto family for scripts the Arabic caption fonts lack.
 */
export interface CaptionLanguage { label: string; name: string; font?: string; /** Written without spaces between words. */ unspaced?: boolean }

export const CAPTION_LANGUAGES = {
  ar: { label: 'العربية', name: 'Arabic' },
  en: { label: 'English', name: 'English' },
  es: { label: 'Español', name: 'Spanish' },
  fr: { label: 'Français', name: 'French' },
  de: { label: 'Deutsch', name: 'German' },
  tr: { label: 'Türkçe', name: 'Turkish' },
  pt: { label: 'Português', name: 'Brazilian Portuguese', font: 'Noto Sans' },
  it: { label: 'Italiano', name: 'Italian', font: 'Noto Sans' },
  nl: { label: 'Nederlands', name: 'Dutch', font: 'Noto Sans' },
  pl: { label: 'Polski', name: 'Polish', font: 'Noto Sans' },
  ru: { label: 'Русский', name: 'Russian', font: 'Noto Sans' },
  uk: { label: 'Українська', name: 'Ukrainian', font: 'Noto Sans' },
  ro: { label: 'Română', name: 'Romanian', font: 'Noto Sans' },
  cs: { label: 'Čeština', name: 'Czech', font: 'Noto Sans' },
  sk: { label: 'Slovenčina', name: 'Slovak', font: 'Noto Sans' },
  hu: { label: 'Magyar', name: 'Hungarian', font: 'Noto Sans' },
  el: { label: 'Ελληνικά', name: 'Greek', font: 'Noto Sans' },
  bg: { label: 'Български', name: 'Bulgarian', font: 'Noto Sans' },
  sr: { label: 'Српски', name: 'Serbian (Cyrillic script)', font: 'Noto Sans' },
  hr: { label: 'Hrvatski', name: 'Croatian', font: 'Noto Sans' },
  sv: { label: 'Svenska', name: 'Swedish', font: 'Noto Sans' },
  da: { label: 'Dansk', name: 'Danish', font: 'Noto Sans' },
  no: { label: 'Norsk', name: 'Norwegian', font: 'Noto Sans' },
  fi: { label: 'Suomi', name: 'Finnish', font: 'Noto Sans' },
  fa: { label: 'فارسی', name: 'Persian' },
  ur: { label: 'اردو', name: 'Urdu' },
  ku: { label: 'کوردی', name: 'Central Kurdish (Sorani, Arabic script)', font: 'Noto Sans Arabic' },
  hi: { label: 'हिन्दी', name: 'Hindi', font: 'Noto Sans Devanagari' },
  bn: { label: 'বাংলা', name: 'Bengali', font: 'Noto Sans Bengali' },
  ta: { label: 'தமிழ்', name: 'Tamil', font: 'Noto Sans Tamil' },
  te: { label: 'తెలుగు', name: 'Telugu', font: 'Noto Sans Telugu' },
  id: { label: 'Bahasa Indonesia', name: 'Indonesian', font: 'Noto Sans' },
  ms: { label: 'Bahasa Melayu', name: 'Malay', font: 'Noto Sans' },
  vi: { label: 'Tiếng Việt', name: 'Vietnamese', font: 'Noto Sans' },
  th: { label: 'ไทย', name: 'Thai', font: 'Noto Sans Thai', unspaced: true },
  tl: { label: 'Filipino', name: 'Filipino (Tagalog)', font: 'Noto Sans' },
  zh: { label: '中文', name: 'Simplified Chinese', font: 'Noto Sans CJK SC', unspaced: true },
  ja: { label: '日本語', name: 'Japanese', font: 'Noto Sans CJK JP', unspaced: true },
  ko: { label: '한국어', name: 'Korean', font: 'Noto Sans CJK KR' },
  sw: { label: 'Kiswahili', name: 'Swahili', font: 'Noto Sans' },
} as const satisfies Record<string, CaptionLanguage>;

export type CaptionLanguageCode = keyof typeof CAPTION_LANGUAGES;
export const CAPTION_LANGUAGE_CODES = Object.keys(CAPTION_LANGUAGES) as [CaptionLanguageCode, ...CaptionLanguageCode[]];
export const captionLanguage = (code: unknown): CaptionLanguage | undefined =>
  typeof code === 'string' && Object.hasOwn(CAPTION_LANGUAGES, code) ? CAPTION_LANGUAGES[code as CaptionLanguageCode] : undefined;

/** Characters that take room: marks above and below a letter don't. */
const width = (s: string) => [...s.replace(/\p{M}/gu, '')].length;

/** Breaks a line of a language without spaces between whole words, so nothing runs off the picture. */
export function wrapUnspaced(text: string, code: string, max: number): string[] {
  if (!captionLanguage(code)?.unspaced) return [text];
  const lines: string[] = [];
  let line = '';
  for (const { segment } of new Intl.Segmenter(code, { granularity: 'word' }).segment(text)) {
    // Punctuation never starts a line.
    if (line && width(line) + width(segment) > max && !/^[\p{P}\s]+$/u.test(segment)) { lines.push(line.trim()); line = ''; }
    line += segment;
  }
  if (line.trim()) lines.push(line.trim());
  return lines.length ? lines : [text];
}
