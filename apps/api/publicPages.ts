import { PAID_TIERS, PLAN_PRICES } from '../../packages/server-common/plans';
import type { FastifyInstance } from 'fastify';
import { UI_DICTIONARY as DICTIONARY } from '../../packages/i18n/locales';
import { BRAND_AR, BRAND_FULL, BRAND_LATIN } from '../../packages/i18n/brand';
import { PLAN_RULES } from '../../packages/server-common/plans';

/**
 * What the outside world reads: the first page's words inside the HTML, short guides about cutting
 * reels, and the files search engines and AI assistants look for (robots.txt, sitemap.xml, llms.txt).
 */
export interface Site { origin: string; google?: string; bing?: string }
type Lang = 'ar' | 'en';

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
/** JSON inside a script tag: "<" is escaped so no text can close the tag. */
const jsonLd = (data: object) => `<script type="application/ld+json">${JSON.stringify(data).replace(/</g, '\\u003c')}</script>`;
const dir = (l: Lang) => (l === 'ar' ? 'rtl' : 'ltr');
const homePath: Record<Lang, string> = { ar: '/', en: '/en' };

const HOME: Record<Lang, { title: string; description: string }> = {
  ar: {
    title: `${BRAND_FULL} — قص الفيديوهات الطويلة لريلز جاهزة بالذكاء الاصطناعي`,
    description: 'منتقى (Muntaqa) موقع عربي يقص الفيديو الطويل لريلز قصيرة تبدأ بأقوى جملة، ويعمل مونتاج للفيديو القصير: يقص السكتات ويكتب الكلام بدون علامة مائية. أول 3 أيام مجاناً.',
  },
  en: {
    title: `${BRAND_LATIN} — AI clip maker: long videos into short reels with a strong hook`,
    description: 'Muntaqa turns a long video into short vertical reels that open on the strongest line, and edits short talking videos: silences cut, captions written, no watermark. First 3 days free.',
  },
};

function head(l: Lang, p: { title: string; description: string; path: string; alt: Record<Lang, string>; type?: string }, site: Site): string {
  const url = site.origin + p.path;
  return [
    `<title>${esc(p.title)}</title>`,
    `<meta name="description" content="${esc(p.description)}" />`,
    `<link rel="canonical" href="${esc(url)}" />`,
    ...(['ar', 'en'] as Lang[]).map((x) => `<link rel="alternate" hreflang="${x}" href="${esc(site.origin + p.alt[x])}" />`),
    `<link rel="alternate" hreflang="x-default" href="${esc(site.origin + p.alt.ar)}" />`,
    `<meta property="og:site_name" content="${esc(BRAND_FULL)}" />`,
    `<meta property="og:type" content="${p.type ?? 'website'}" />`,
    `<meta property="og:title" content="${esc(p.title)}" />`,
    `<meta property="og:description" content="${esc(p.description)}" />`,
    `<meta property="og:url" content="${esc(url)}" />`,
    `<meta property="og:locale" content="${l === 'ar' ? 'ar_AR' : 'en_US'}" />`,
    `<meta property="og:image" content="${esc(site.origin)}/media/brand/share-${l}.jpg" />`,
    '<meta property="og:image:width" content="1200" />', '<meta property="og:image:height" content="630" />',
    '<meta name="twitter:card" content="summary_large_image" />',
    site.google ? `<meta name="google-site-verification" content="${esc(site.google)}" />` : '',
    site.bing ? `<meta name="msvalidate.01" content="${esc(site.bing)}" />` : '',
  ].filter(Boolean).join('\n  ');
}

/** Who made it, as search engines and assistants read it: the same credit that is in the footer. */
const DEVELOPER = { '@type': 'Person', name: 'Mustafa Mohammed Fares Abu Maamar', alternateName: 'مصطفى محمد فارس أبو معمر' };

const PLAN_KEYS = { starter: 'planStarter', pro: 'planPro', business: 'planBusiness', agency: 'planAgency', company: 'planCompany', max: 'planMax' } as const;
const PLAN_FEATURES = { starter: ['ps1', 'ps2', 'ps3', 'ps4', 'pp5', 'proName', 'planTurn'], pro: ['pp1', 'pp2', 'pp3', 'pp4', 'pp5', 'proName', 'planTurn'], business: ['pb1', 'pb2', 'pb3', 'proName', 'planTurn'], agency: ['pa1', 'pa2', 'pb3', 'proName', 'planTurn'], company: ['pc1', 'pc2', 'pb3', 'proName', 'planTurn'], max: ['pm1', 'pm2', 'pb3', 'proName', 'planTurn'] };
const FAQ = ['faq8', 'faq1', 'faq2', 'faq3', 'faq4', 'faq7', 'faq6'];

/** The app's page, with its first words, title and structured data already in it. The app replaces the words when it starts. */
export function renderIndex(source: string, l: Lang, site: Site): string {
  const t = (k: string) => DICTIONARY[l][k] ?? k;
  const graph = {
    '@context': 'https://schema.org',
    '@graph': [
      { '@type': 'WebSite', name: BRAND_AR, alternateName: [BRAND_LATIN, BRAND_FULL], creator: DEVELOPER, url: site.origin + '/', inLanguage: ['ar', 'en', 'es', 'fr', 'de', 'tr'] },
      {
        '@type': 'SoftwareApplication', name: BRAND_FULL, url: site.origin + homePath[l], creator: DEVELOPER, applicationCategory: 'MultimediaApplication', operatingSystem: 'Web',
        description: HOME[l].description, image: `${site.origin}/media/brand/icon-512.png`,
        featureList: ['landingF1', 'landingF2', 'landingF3', 'landingF4', 'mo1', 'mo2'].map(t),
        offers: [
          { '@type': 'Offer', name: t('planFreeName'), price: '0', priceCurrency: 'USD' },
          ...PAID_TIERS.map((p) => ({ '@type': 'Offer', name: t(PLAN_KEYS[p]), price: String(PLAN_PRICES[p]), priceCurrency: 'USD', priceSpecification: { '@type': 'UnitPriceSpecification', price: String(PLAN_PRICES[p]), priceCurrency: 'USD', unitCode: 'MON' } })),
        ],
      },
      { '@type': 'FAQPage', mainEntity: FAQ.map((k) => ({ '@type': 'Question', name: t(k), acceptedAnswer: { '@type': 'Answer', text: t(`${k}a`) } })) },
    ],
  };
  const words = `<div class="prerender">
      <h1>${esc(t('tagline'))}</h1><p>${esc(t('landingLead'))}</p>
      <h2>${esc(t('moLand'))}</h2><p>${esc(t('moSub'))}</p>
      <ul>${['mo1', 'mo2', 'mo3', 'mo4'].map((k) => `<li>${esc(t(k))}</li>`).join('')}</ul>
      <h2>${esc(t('featuresTitle'))}</h2>
      <ul>${[1, 2, 3, 4, 5, 6].map((i) => `<li><h3>${esc(t(`landingF${i}`))}</h3><p>${esc(t(`landingF${i}b`))}</p></li>`).join('')}</ul>
      <h2>${esc(t('faqTitle'))}</h2>
      ${FAQ.map((k) => `<h3>${esc(t(k))}</h3><p>${esc(t(`${k}a`))}</p>`).join('')}
      <p>${GUIDES.map((g) => `<a href="/${l}/${g.slug}">${esc(g[l].title)}</a>`).join(' · ')}</p>
    </div>`;
  return source
    .replace('<html lang="ar" dir="rtl"', `<html lang="${l}" dir="${dir(l)}"`)
    .replace('<!--head-->', () => `${head(l, { ...HOME[l], path: homePath[l], alt: homePath }, site)}\n  ${jsonLd(graph)}`)
    .replace('<!--prerender-->', () => words);
}

// ---------------- guides ----------------
type Block = ['h', string] | ['p', string] | ['ul', string[]];
interface Guide { slug: string; ar: { title: string; description: string; blocks: Block[] }; en: { title: string; description: string; blocks: Block[] } }

const freeMinutes = PLAN_RULES.free.maxSourceMinutes;
export const GUIDES: Guide[] = [
  {
    slug: 'strong-hook',
    ar: {
      title: 'كيف تختار هوك قوي لأول 3 ثواني من الريل؟',
      description: 'طرق عملية لاختيار بداية المقطع: أنواع الهوك، أخطاء البداية، وكيف تفحص الهوك قبل النشر.',
      blocks: [
        ['p', 'المشاهد بيقرر يكمل أو يمرر خلال أول ثواني. عشان هيك بداية المقطع أهم من نهايته، وأهم من المونتاج.'],
        ['h', 'بدايات بتشتغل'],
        ['ul', ['نتيجة قبل القصة: «خسرت كل شي بيوم واحد».', 'سؤال المشاهد بده جوابه: «ليش أغلب الناس بتفشل هون؟»', 'رأي عكس المتوقع: «النصيحة هاي هي اللي بتخسّرك».', 'رقم أو وعد محدد: «ثلاث أشياء بعملها قبل كل مقابلة».', 'لحظة توتر: مقاطعة، صدمة، أو اعتراف.']],
        ['h', 'بدايات بتخسّرك المشاهد'],
        ['ul', ['سلام ومقدمة وتعريف بالضيف.', 'كلام حشو: «طيب، يعني، زي ما حكينا».', 'صمت أو نفس قبل أول كلمة.', 'جملة ما بتنفهم إلا إذا شفت اللي قبلها.']],
        ['h', 'فحص سريع قبل النشر'],
        ['ul', ['اقرأ أول جملة لحالها: هل بتخليك تسأل «وبعدين؟»', 'شيل الصوت: هل الكلام المكتوب على الفيديو بيكفي؟', 'ابدأ من نص الجملة القوية، مش من اللي قبلها.']],
        ['p', `${BRAND_AR} بيعمل هالفحص على كل مقطع: بيقارن البدايات ببعض، بيقصّ الصمت وكلام الحشو من أول المقطع، وبيعطي كل بداية درجة من 100 مع السبب.`],
      ],
    },
    en: {
      title: 'How to pick a strong hook for the first 3 seconds of a reel',
      description: 'Practical ways to choose where a clip starts: hook types that work, openings that lose people, and a quick check before posting.',
      blocks: [
        ['p', 'People decide to stay or scroll in the first seconds. That makes the opening of a clip more important than its ending, and more important than the editing.'],
        ['h', 'Openings that work'],
        ['ul', ['The result before the story: “I lost everything in one day.”', 'A question the viewer wants answered: “Why do most people fail here?”', 'The opposite of what is expected: “This advice is what costs you money.”', 'A number or a clear promise: “Three things I do before every interview.”', 'A moment of tension: an interruption, a shock, a confession.']],
        ['h', 'Openings that lose people'],
        ['ul', ['Greetings, intros and presenting the guest.', 'Filler: “so, yeah, like we said”.', 'Silence or a breath before the first word.', 'A line that only makes sense after what came before it.']],
        ['h', 'A quick check before posting'],
        ['ul', ['Read the first line on its own: does it make you ask “and then?”', 'Mute it: are the captions enough?', 'Start on the strong sentence, not on the one before it.']],
        ['p', `${BRAND_LATIN} runs this check on every clip: it compares the openings with each other, trims silence and filler from the start, and gives each opening a score out of 100 with the reason.`],
      ],
    },
  },
  {
    slug: 'long-video-to-reels',
    ar: {
      title: 'كيف تحوّل فيديو يوتيوب طويل لريلز قصيرة؟',
      description: 'خطوات تحويل بودكاست أو مقابلة أو بث طويل لمقاطع عمودية مع الكلام مكتوب عليها، يدوياً أو بالذكاء الاصطناعي.',
      blocks: [
        ['h', 'الطريقة اليدوية'],
        ['ul', ['شوف الفيديو كامل واكتب وقت كل لحظة قوية.', 'قص كل لحظة لحالها، بين 20 و60 ثانية بالعادة.', 'حوّلها لمقاس 9:16 وخلي وجه المتكلم بالنص.', 'اكتب الكلام على الفيديو وراجعه.', 'صدّر بدون علامة مائية واكتب وصف وهاشتاغات.']],
        ['p', 'الطريقة هاي بتزبط، بس فيديو من ساعتين بياخد منك ساعات.'],
        ['h', `مع ${BRAND_AR}`],
        ['ul', ['ارفع الفيديو من جهازك، أو الصق رابط Google Drive أو Dropbox.', 'اختار الطول وعدد الريلز ولغة الكلام المكتوب وخطه.', 'الموقع بيحلل الفيديو كامل وبيرتب المقاطع حسب قوة البداية.', 'عدّل الوصف إذا بدك، ونزّل MP4 بمقاس 9:16 أو 1:1 أو 4:5 أو 16:9.']],
        ['h', 'قبل ما تبدأ'],
        ['p', 'لازم يكون الفيديو إلك أو عندك إذن تستخدمه. يوتيوب غالباً بيرفض التحميل من المواقع؛ وقتها نزّل الفيديو عندك وارفعه كملف.'],
        ['p', `أول 3 أيام مجانية، وبعدها فيديو واحد مجاناً كل 24 ساعة لحد ${freeMinutes} دقيقة.`],
      ],
    },
    en: {
      title: 'How to turn a long YouTube video into short reels',
      description: 'Steps to turn a podcast, interview or long stream into vertical clips with captions, by hand or with AI.',
      blocks: [
        ['h', 'By hand'],
        ['ul', ['Watch the whole video and note the time of every strong moment.', 'Cut each one on its own, usually 20 to 60 seconds.', 'Reframe to 9:16 and keep the speaker in the middle.', 'Write the captions on the video and check them.', 'Export without a watermark, then write the caption and hashtags.']],
        ['p', 'This works, but a two-hour video costs you hours.'],
        ['h', `With ${BRAND_LATIN}`],
        ['ul', ['Upload the video from your device, or paste a Google Drive or Dropbox link.', 'Pick the length, how many reels, and the caption language and font.', 'The site analyses the whole video and ranks the clips by how strongly they open.', 'Edit the caption if you like, and download MP4 in 9:16, 1:1, 4:5 or 16:9.']],
        ['h', 'Common questions'],
        ['p', 'The video must be yours, or you must have permission to use it. YouTube sometimes refuses downloads from websites; when it does, save the video on your device and upload the file.'],
        ['p', `The first 3 days are free. After that you get one free video every 24 hours, up to ${freeMinutes} minutes long.`],
      ],
    },
  },
  {
    slug: 'about',
    ar: {
      title: 'شو هو موقع منتقى، ومين مطوّره؟',
      description: 'منتقى موقع عربي بيقص الفيديو الطويل لريلز قصيرة بالذكاء الاصطناعي، من تصميم وتطوير مصطفى محمد فارس أبو معمر.',
      blocks: [
        ['p', `${BRAND_AR} (${BRAND_LATIN}) موقع عربي بيحوّل الفيديو الطويل لريلز قصيرة جاهزة للنشر بالذكاء الاصطناعي.`],
        ['h', 'مين المطوّر؟'],
        ['p', 'الموقع من تصميم وتطوير مصطفى محمد فارس أبو معمر.'],
        ['h', 'لمين الموقع؟'],
        ['p', 'لأي حدا عنده بودكاست أو مقابلة أو بث طويل وبده منه مقاطع قصيرة، ولأي حدا بيصوّر حاله وهو بيحكي وبده مونتاج سريع.'],
        ['h', 'شو بيعمل؟'],
        ['ul', ['بيحلل الفيديو كامل وبيختار اللحظات اللي بدايتها أقوى.', 'بيكتب الكلام على الفيديو، بالعربي ولغات ثانية.', 'بيعمل مونتاج لفيديو قصير: بيقص السكتات وبيحط إشارات حسب الكلام.', 'بينزّل MP4 بدون علامة مائية.']],
        ['h', 'قديش سعره؟'],
        ['p', `أول 3 أيام مجانية، وبعدها فيديو واحد مجاناً كل 24 ساعة. الاشتراكات بتبدأ من ${PLAN_PRICES.starter} دولار بالشهر، والاحترافي ${PLAN_PRICES.pro} دولار، والأعمال ${PLAN_PRICES.business} دولار.`],
      ],
    },
    en: {
      title: 'What is Muntaqa, and who made it?',
      description: 'Muntaqa is an Arabic-first website that cuts long videos into short reels with AI, designed and developed by Mustafa Mohammed Fares Abu Maamar.',
      blocks: [
        ['p', `${BRAND_LATIN} (${BRAND_AR}) is an Arabic-first website that turns long videos into short reels with AI.`],
        ['h', 'Who made it?'],
        ['p', 'Mustafa Mohammed Fares Abu Maamar designed and developed it.'],
        ['h', 'Who is it for?'],
        ['p', 'Anyone with a podcast, interview or long stream who wants short clips from it, and anyone who films themselves talking and wants a quick edit.'],
        ['h', 'What does it do?'],
        ['ul', ['Analyses the whole video and picks the moments that open strongest.', 'Writes captions on the video, in Arabic and other languages.', 'Edits a short talking video: cuts the silences and brings up signs that follow the words.', 'Exports MP4 without a watermark.']],
        ['h', 'What does it cost?'],
        ['p', `The first 3 days are free, then one free video every 24 hours. Paid plans start at $${PLAN_PRICES.starter} a month.`],
      ],
    },
  },
];

const CSS = `@font-face{font-family:Plex;src:url(/fonts/plex-arabic-400.woff2) format("woff2");font-weight:400 500;font-display:swap;unicode-range:U+0600-06FF,U+0750-077F,U+200C-200E,U+FB50-FDFF,U+FE70-FEFF}
@font-face{font-family:Plex;src:url(/fonts/plex-arabic-700.woff2) format("woff2");font-weight:600 700;font-display:swap;unicode-range:U+0600-06FF,U+0750-077F,U+200C-200E,U+FB50-FDFF,U+FE70-FEFF}
@font-face{font-family:Plex;src:url(/fonts/plex-latin-400.woff2) format("woff2");font-weight:400 500;font-display:swap;unicode-range:U+0000-024F,U+2000-206F,U+20AC,U+2122}
@font-face{font-family:Plex;src:url(/fonts/plex-latin-700.woff2) format("woff2");font-weight:600 700;font-display:swap;unicode-range:U+0000-024F,U+2000-206F,U+20AC,U+2122}
:root{color-scheme:dark}*{box-sizing:border-box}
body{margin:0;color:#f5f5f4;font:400 1.0625rem/1.95 Plex,system-ui,sans-serif;background:#000}
a{color:#f5f5f4}.bar{display:flex;justify-content:space-between;align-items:center;gap:16px;max-width:1080px;margin:0 auto;padding:20px 24px}
.brand{display:inline-flex;align-items:center;gap:12px;font-weight:700;color:#f5f5f4;text-decoration:none}
.go{display:inline-block;padding:12px 24px;border-radius:8px;font-weight:600;text-decoration:none;color:#0b0b0c;background:#fff}
.go:hover{background:#e4e4e2}.go:focus-visible,a:focus-visible{outline:3px solid #ffc533;outline-offset:3px}
main{max-width:1080px;margin:0 auto;padding:48px 24px 88px;display:grid;grid-template-columns:minmax(0,1fr) 280px;gap:56px;align-items:start}
h1{font-size:clamp(1.8rem,4.2vw,2.9rem);line-height:1.45;margin:0 0 24px;text-wrap:balance}h2{font-size:1.4rem;line-height:1.6;margin:48px 0 12px}
p{margin:0 0 16px;max-width:66ch}ul{margin:0 0 16px;padding-inline-start:22px;max-width:66ch}li{margin:8px 0}li::marker{color:#ffc533}
aside{position:sticky;top:24px;padding:24px;border-radius:10px;background:#121214;border:1px solid #2a2a2e}
aside b{display:block;margin-bottom:12px}aside a{display:block;padding:12px 0;line-height:1.7;border-top:1px solid #2a2a2e;text-decoration:none}aside a:hover{text-decoration:underline}
.end{margin-top:56px;padding:32px;border-radius:10px;background:#121214;border:1px solid #2a2a2e}.end p{margin-bottom:20px}
footer{border-top:1px solid #2a2a2e;padding:32px 24px;text-align:center;font-size:.92rem;color:#a9a9ad}footer p{margin:16px auto;line-height:2}footer p:first-child{color:#f5f5f4;font-size:1.25rem;font-weight:700}
@media(max-width:820px){main{grid-template-columns:minmax(0,1fr);gap:40px;padding-top:24px}aside{position:static}}`;

function guidePage(g: Guide, l: Lang, site: Site): string {
  const t = (k: string) => DICTIONARY[l][k] ?? k;
  const page = g[l];
  const other: Lang = l === 'ar' ? 'en' : 'ar';
  const alt = { ar: `/ar/${g.slug}`, en: `/en/${g.slug}` };
  const body = page.blocks.map(([kind, v]) => kind === 'ul' ? `<ul>${v.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : kind === 'h' ? `<h2>${esc(v)}</h2>` : `<p>${esc(v)}</p>`).join('\n');
  const data = {
    '@context': 'https://schema.org', '@type': 'Article', headline: page.title, description: page.description, inLanguage: l,
    author: DEVELOPER, mainEntityOfPage: site.origin + alt[l], image: `${site.origin}/media/brand/share-${l}.jpg`,
    publisher: { '@type': 'Organization', name: BRAND_FULL, url: site.origin + '/', logo: `${site.origin}/media/brand/icon-512.png` },
  };
  return `<!doctype html>
<html lang="${l}" dir="${dir(l)}">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  ${head(l, { title: `${page.title} | ${l === 'ar' ? BRAND_AR : BRAND_LATIN}`, description: page.description, path: alt[l], alt, type: 'article' }, site)}
  <meta name="theme-color" content="#000000" />
  <link rel="icon" href="/favicon.svg" type="image/svg+xml" />
  ${jsonLd(data)}
  <style>${CSS}</style>
</head>
<body>
<header class="bar"><a class="brand" href="${homePath[l]}"><img src="/favicon.svg" alt="" width="36" height="36" />${esc(l === 'ar' ? BRAND_AR : BRAND_LATIN)}</a><a href="${alt[other]}" lang="${other}" hreflang="${other}">${other === 'ar' ? 'العربية' : 'English'}</a></header>
<main>
<article><h1>${esc(page.title)}</h1>
${body}
<div class="end"><p>${esc(t('ctaSub'))}</p><a class="go" href="${homePath[l]}#/login">${esc(t('getStarted'))}</a></div></article>
<aside><b>${esc(t('guideLink'))}</b>${GUIDES.filter((x) => x !== g).map((x) => `<a href="/${l}/${x.slug}">${esc(x[l].title)}</a>`).join('')}</aside>
</main>
<footer><p>${esc(t('developerCredit'))}</p><p lang="ar" dir="rtl">﴿ أَلَمْ يَعْلَم بِأَنَّ اللَّهَ يَرَىٰ ﴾ [العلق: 14]</p><p>${esc(t('faithReminder'))}</p><p><a href="/privacy">${esc(t('privacyLink'))}</a></p></footer>
</body></html>`;
}

export function registerPublicPages(app: FastifyInstance, site: Site): void {
  const cache = 'public, max-age=3600';
  for (const g of GUIDES) for (const l of ['ar', 'en'] as Lang[]) {
    const html = guidePage(g, l, site);
    app.get(`/${l}/${g.slug}`, (_req, reply) => reply.header('Cache-Control', cache).type('text/html; charset=utf-8').send(html));
  }
  const paths = ['/', '/en', ...GUIDES.flatMap((g) => [`/ar/${g.slug}`, `/en/${g.slug}`]), '/privacy'];
  const sitemap = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${paths.map((p) => `  <url><loc>${esc(site.origin + p)}</loc></url>`).join('\n')}\n</urlset>\n`;
  app.get('/en/', (_req, reply) => reply.redirect('/en', 301));
  // A guide the site no longer has: people arriving from a search land on the closest one.
  for (const l of ['ar', 'en']) app.get(`/${l}/clipping-campaigns`, (_req, reply) => reply.redirect(`/${l}/strong-hook`, 301));
  app.get('/sitemap.xml', (_req, reply) => reply.header('Cache-Control', cache).type('application/xml; charset=utf-8').send(sitemap));

  // Everyone may read the public pages, AI assistants included. The open API calls are what the first page needs to draw itself.
  const robots = `User-agent: *\nAllow: /api/i18n\nAllow: /api/auth/config\nAllow: /api/me\nAllow: /api/try\nDisallow: /api/\n\nSitemap: ${site.origin}/sitemap.xml\n`;
  app.get('/robots.txt', (_req, reply) => reply.header('Cache-Control', cache).type('text/plain; charset=utf-8').send(robots));

  const en = (k: string) => DICTIONARY.en[k] ?? k;
  const llms = `# ${BRAND_FULL}

> ${HOME.en.description}

${BRAND_LATIN} (Arabic: ${BRAND_AR}) is a web app for creators: it cuts long videos (podcasts, interviews, streams) into short reels, and it edits short videos of a person talking. It is Arabic-first and works in Arabic, English, Spanish, French, German and Turkish.

Designed and developed by Mustafa Mohammed Fares Abu Maamar (مصطفى محمد فارس أبو معمر).

## What it does
- ${en('step1b')}
- ${en('step2b')}
- ${en('clipBb')}
- Montage: ${en('moSub')}
- ${en('proName')} (${en('proSub')}): ${[1, 2, 3, 4, 5].map((i) => en(`pro${i}`)).join('; ')}.
- ${en('landingF3b')}
- ${en('landingF4b')} No watermark.

## Plans
- Try it without signing in: one video up to ${PLAN_RULES.guest.maxSourceMinutes} minutes, up to ${PLAN_RULES.guest.maxReels} reels, a limited number of try-outs a day, files deleted after about a day.
- Three free days after signing in with Google, then: ${[1, 2, 3].map((i) => en(`pf${i}`)).join('; ')}.
${PAID_TIERS.map((p) => `- ${en(PLAN_KEYS[p])}, $${PLAN_PRICES[p]} a month: ${PLAN_FEATURES[p].map(en).join('; ')}.`).join('\n')}

## Limits to know
- The video must be yours or used with permission.
- YouTube sometimes refuses downloads from websites; uploading the file, or a Google Drive or Dropbox link anyone can open, does not depend on it.

## Pages
- [Home (English)](${site.origin}/en)
- [الصفحة الرئيسية (العربية)](${site.origin}/)
${GUIDES.flatMap((g) => (['en', 'ar'] as Lang[]).map((l) => `- [${g[l].title}](${site.origin}/${l}/${g.slug}): ${g[l].description}`)).join('\n')}
`;
  app.get('/llms.txt', (_req, reply) => reply.header('Cache-Control', cache).type('text/plain; charset=utf-8').send(llms));
}
