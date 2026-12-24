import { PAID_TIERS, PLAN_PRICES } from '../../packages/server-common/plans';
import type { FastifyInstance } from 'fastify';
import { UI_DICTIONARY as DICTIONARY } from '../../packages/i18n/locales';
import { BRAND_AR, BRAND_FULL, BRAND_LATIN } from '../../packages/i18n/brand';
import { PLAN_RULES } from '../../packages/server-common/plans';

/**
 * What the outside world reads: the first page's words inside the HTML, short guides for people clipping for
 * campaigns, and the files search engines and AI assistants look for (robots.txt, sitemap.xml, llms.txt).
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
    description: 'موقع يقص الفيديو الطويل لريلز قصيرة تبدأ بأقوى هوك، مع الكلام مكتوب على الفيديو وبدون علامة مائية. مناسب لحملات الدفع على كل 1000 مشاهدة. أول 3 أيام مجاناً.',
  },
  en: {
    title: `${BRAND_LATIN} — AI clip maker: long videos into short reels with a strong hook`,
    description: 'Turn a long video or a YouTube link into short vertical clips that open on the strongest hook, with captions and no watermark. Built for clippers on pay-per-view campaigns. First 3 days free.',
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
const PLAN_FEATURES = { starter: ['ps1', 'ps2', 'ps3', 'ps4', 'pp5'], pro: ['pp1', 'pp2', 'pp3', 'pp4', 'pp5'], business: ['pb1', 'pb2', 'pb3'], agency: ['pa1', 'pa2', 'pb3'], company: ['pc1', 'pc2', 'pb3'], max: ['pm1', 'pm2', 'pb3'] };
const FAQ = ['faq5', 'faq1', 'faq2', 'faq3', 'faq4', 'faq6'];

/** The app's page, with its first words, title and structured data already in it. The app replaces the words when it starts. */
export function renderIndex(source: string, l: Lang, site: Site): string {
  const t = (k: string) => DICTIONARY[l][k] ?? k;
  const graph = {
    '@context': 'https://schema.org',
    '@graph': [
      { '@type': 'WebSite', name: BRAND_FULL, alternateName: [BRAND_AR, BRAND_LATIN], creator: DEVELOPER, url: site.origin + '/', inLanguage: ['ar', 'en', 'es', 'fr', 'de', 'tr'] },
      {
        '@type': 'SoftwareApplication', name: BRAND_FULL, url: site.origin + homePath[l], creator: DEVELOPER, applicationCategory: 'MultimediaApplication', operatingSystem: 'Web',
        description: HOME[l].description, image: `${site.origin}/media/brand/icon-512.png`,
        featureList: ['landingF1', 'landingF2', 'landingF3', 'landingF4', 'clipA', 'clipC'].map(t),
        offers: [
          { '@type': 'Offer', name: t('planFreeName'), price: '0', priceCurrency: 'USD' },
          ...PAID_TIERS.map((p) => ({ '@type': 'Offer', name: t(PLAN_KEYS[p]), price: String(PLAN_PRICES[p]), priceCurrency: 'USD' })),
        ],
      },
      { '@type': 'FAQPage', mainEntity: FAQ.map((k) => ({ '@type': 'Question', name: t(k), acceptedAnswer: { '@type': 'Answer', text: t(`${k}a`) } })) },
    ],
  };
  const words = `<div class="prerender">
      <h1>${esc(t('tagline'))}</h1><p>${esc(t('landingLead'))}</p>
      <h2>${esc(t('clipTitle'))}</h2><p>${esc(t('clipLead'))}</p>
      <ul>${['clipA', 'clipB', 'clipC'].map((k) => `<li><h3>${esc(t(k))}</h3><p>${esc(t(`${k}b`))}</p></li>`).join('')}</ul>
      <h2>${esc(t('featuresTitle'))}</h2>
      <ul>${[1, 2, 3, 4, 5, 6].map((i) => `<li><h3>${esc(t(`landingF${i}`))}</h3><p>${esc(t(`landingF${i}b`))}</p></li>`).join('')}</ul>
      <h2>${esc(t('faqTitle'))}</h2>
      ${FAQ.map((k) => `<h3>${esc(t(k))}</h3><p>${esc(t(`${k}a`))}</p>`).join('')}
      <p>${GUIDES.map((g) => `<a href="/${l}/${g.slug}">${esc(g[l].title)}</a>`).join(' · ')}</p>
    </div>`;
  return source
    .replace('<html lang="ar" dir="rtl">', `<html lang="${l}" dir="${dir(l)}">`)
    .replace('<!--head-->', () => `${head(l, { ...HOME[l], path: homePath[l], alt: homePath }, site)}\n  ${jsonLd(graph)}`)
    .replace('<!--prerender-->', () => words);
}

// ---------------- guides ----------------
type Block = ['h', string] | ['p', string] | ['ul', string[]];
interface Guide { slug: string; ar: { title: string; description: string; blocks: Block[] }; en: { title: string; description: string; blocks: Block[] } }

const freeMinutes = PLAN_RULES.free.maxSourceMinutes;
export const GUIDES: Guide[] = [
  {
    slug: 'clipping-campaigns',
    ar: {
      title: 'كيف بتشتغل حملات المقاطع اللي بتدفع على كل 1000 مشاهدة؟',
      description: 'شرح بسيط لحملات قص المقاطع (Clipping و Content Rewards): شو بتعطيك الحملة، كيف بينحسب الدفع، وليش بينرفض المقطع.',
      blocks: [
        ['p', 'صاحب محتوى أو شركة بده فيديوهاته تنتشر. بيعطيك مصادر (قنوات أو فيديوهات) وشروط، وإنت بتقص منها مقاطع قصيرة وبتنشرها على حساباتك. لما المقطع يجيب مشاهدات بتنحسب لك نسبة على كل 1000 مشاهدة.'],
        ['h', 'شو لازم تقرأ قبل ما تبدأ'],
        ['ul', ['المصادر المسموحة: مقطع من قناة ثانية ما بينقبل.', 'الطول: أقل وأكثر مدة للمقطع.', 'المنصات: بعض الحملات لتيك توك بس، أو بتمنع الشورتس.', 'الوصف: هاشتاغات أو إشارة لحساب لازم تنكتب.', 'الكلمات أو المواضيع الممنوعة.', 'الميزانية الباقية: الحملة بتوقف الدفع لما تخلص ميزانيتها.']],
        ['h', 'قديش بتدفع؟'],
        ['p', 'السعر بيختلف كثير من حملة للثانية. قوائم منشورة بآخر 2026 كانت من أقل من دولار لحد حوالي 6 دولار على كل 1000 مشاهدة، وأغلبها قريب من الدولار. اقرأ سعر الحملة نفسها، وشوف إذا في حد أدنى للمشاهدات أو عمولة.'],
        ['h', 'ليش بينرفض المقطع؟'],
        ['ul', ['المصدر مش من القائمة المسموحة.', 'الطول برا الشروط.', 'ناقص هاشتاغ أو إشارة مطلوبة.', 'علامة مائية من برنامج مونتاج.', 'مشاهدات غير حقيقية. هاي بتوقف حسابك.']],
        ['h', 'وين بيضيع الوقت؟'],
        ['p', `أطول جزء هو مشاهدة فيديو طويل عشان تلاقي لحظة بتستاهل. ${BRAND_AR} بياخد عنك هالجزء: بتحط مصادر الحملة وشروطها، وبتلصق رابط الفيديو أو بترفعه، وبيطلّع لك مقاطع عمودية بتبدأ من أقوى جملة، ومعها فحص للمصدر والطول والكلمات الممنوعة. قبول المقطع والدفع بيضلّوا بإيد صاحب الحملة.`],
      ],
    },
    en: {
      title: 'How do clipping campaigns that pay per 1,000 views work?',
      description: 'A plain guide to clipping and Content Rewards campaigns: what the campaign gives you, how payment is counted, and why clips get rejected.',
      blocks: [
        ['p', 'A creator or company wants its videos to spread. They give you sources (channels or videos) and rules; you cut short clips from them and post on your own accounts. When a clip gets views, you earn a rate for every 1,000.'],
        ['h', 'What to read before you start'],
        ['ul', ['Allowed sources: a clip from another channel is not accepted.', 'Length: the shortest and longest clip allowed.', 'Platforms: some campaigns are TikTok only, or do not take Shorts.', 'Caption: hashtags or an account you must mention.', 'Banned words or topics.', 'Budget left: a campaign stops paying when its budget runs out.']],
        ['h', 'How much do they pay?'],
        ['p', 'Rates differ a lot between campaigns. Listings published in late 2026 ranged from under $1 to about $6 per 1,000 views, with many close to $1. Read the rate of the campaign itself, and check for a minimum view count or a fee.'],
        ['h', 'Why do clips get rejected?'],
        ['ul', ['The source is not on the allowed list.', 'The length is outside the rules.', 'A required hashtag or mention is missing.', 'A watermark from an editing app.', 'Fake views. These get your account banned.']],
        ['h', 'Where does the time go?'],
        ['p', `The longest part is watching a long video to find one moment worth posting. ${BRAND_LATIN} does that part: add the campaign's sources and rules, paste the video link or upload the file, and get vertical clips that open on the strongest line, with the source, length and banned words checked. Accepting the clip and paying for it stay with the campaign owner.`],
      ],
    },
  },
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
        ['p', `${BRAND_AR} بيعمل هالفحص على كل مقطع: بيقارن البدايات ببعض، بينقص الصمت وكلام الحشو من أول المقطع، وبيعطي كل بداية درجة من 100 مع السبب.`],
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
        ['ul', ['الصق رابط يوتيوب أو إنستغرام أو فيسبوك، أو ارفع الملف.', 'اختار الطول وعدد الريلز ولغة الكلام المكتوب وخطه.', 'الموقع بيحلل الفيديو كامل وبيرتب المقاطع حسب قوة البداية.', 'عدّل الوصف إذا بدك، ونزّل MP4 بمقاس 9:16 أو 1:1 أو 4:5 أو 16:9.']],
        ['h', 'أسئلة بتتكرر'],
        ['p', 'لازم يكون الفيديو إلك أو عندك إذن تستخدمه. يوتيوب أحياناً بيرفض التحميل من المواقع؛ وقتها نزّل الفيديو عندك وارفعه كملف.'],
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
        ['ul', ['Paste a YouTube, Instagram or Facebook link, or upload the file.', 'Pick the length, how many reels, and the caption language and font.', 'The site analyses the whole video and ranks the clips by how strongly they open.', 'Edit the caption if you like, and download MP4 in 9:16, 1:1, 4:5 or 16:9.']],
        ['h', 'Common questions'],
        ['p', 'The video must be yours, or you must have permission to use it. YouTube sometimes refuses downloads from websites; when it does, save the video on your device and upload the file.'],
        ['p', `The first 3 days are free. After that you get one free video every 24 hours, up to ${freeMinutes} minutes long.`],
      ],
    },
  },
  {
    slug: 'about',
    ar: {
      title: 'شو هو قصريل، ومين مطوّره؟',
      description: 'قصريل موقع عربي بيقص الفيديو الطويل لريلز قصيرة بالذكاء الاصطناعي، من تصميم وتطوير مصطفى محمد فارس أبو معمر.',
      blocks: [
        ['p', `${BRAND_AR} (${BRAND_LATIN}) موقع عربي بيحوّل الفيديو الطويل لريلز قصيرة جاهزة للنشر بالذكاء الاصطناعي. الاسم من كلمتين: قص وريل.`],
        ['h', 'مين المطوّر؟'],
        ['p', 'الموقع من تصميم وتطوير مصطفى محمد فارس أبو معمر.'],
        ['h', 'لمين الموقع؟'],
        ['p', 'لصنّاع المقاطع اللي بيشتغلوا على حملات بتدفع على كل 1000 مشاهدة، ولأي حدا عنده بودكاست أو مقابلة أو بث طويل وبده منه مقاطع قصيرة.'],
        ['h', 'شو بيعمل؟'],
        ['ul', ['بيحلل الفيديو كامل وبيختار اللحظات اللي بدايتها أقوى.', 'بيكتب الكلام على الفيديو، بالعربي ولغات ثانية.', 'بيفحص المقطع على شروط الحملة: المصدر والطول والكلمات الممنوعة.', 'بينزّل MP4 بدون علامة مائية.']],
        ['h', 'قديش سعره؟'],
        ['p', 'أول 3 أيام مجانية، وبعدها فيديو واحد مجاناً كل 24 ساعة. الاشتراك الاحترافي 15 دولار بالشهر، والأعمال 39 دولار.'],
      ],
    },
    en: {
      title: 'What is Qasreel, and who made it?',
      description: 'Qasreel is an Arabic-first website that cuts long videos into short reels with AI, designed and developed by Mustafa Mohammed Fares Abu Maamar.',
      blocks: [
        ['p', `${BRAND_LATIN} (${BRAND_AR}) is an Arabic-first website that turns long videos into short reels with AI. The name joins two words: qass, Arabic for cutting, and reel.`],
        ['h', 'Who made it?'],
        ['p', 'Mustafa Mohammed Fares Abu Maamar designed and developed it.'],
        ['h', 'Who is it for?'],
        ['p', 'Clippers working on campaigns that pay per 1,000 views, and anyone with a podcast, interview or long stream who wants short clips from it.'],
        ['h', 'What does it do?'],
        ['ul', ['Analyses the whole video and picks the moments that open strongest.', 'Writes captions on the video, in Arabic and other languages.', 'Checks a clip against campaign rules: source, length and banned words.', 'Exports MP4 without a watermark.']],
        ['h', 'What does it cost?'],
        ['p', 'The first 3 days are free, then one free video every 24 hours. Paid plans start at $9 a month.'],
      ],
    },
  },
];

const CSS = `@font-face{font-family:Readex;src:url(/fonts/readex-arabic.woff2) format("woff2");font-weight:160 700;font-display:swap}
@font-face{font-family:Readex;src:url(/fonts/readex-latin.woff2) format("woff2");font-weight:160 700;font-display:swap;unicode-range:U+0000-00FF}
:root{color-scheme:dark}*{box-sizing:border-box}
body{margin:0;color:#eaf6f3;font:400 1.0625rem/1.95 Readex,system-ui,sans-serif;background:radial-gradient(90% 60% at 85% 0,#0c6f68,transparent 70%),radial-gradient(80% 60% at 0 30%,#0d3a63,transparent 70%),#04110f;background-attachment:fixed}
a{color:#7df0dd}.bar{display:flex;justify-content:space-between;align-items:center;gap:16px;max-width:1080px;margin:0 auto;padding:20px 24px}
.brand{display:inline-flex;align-items:center;gap:12px;font-weight:700;color:#fff;text-decoration:none}
.go{display:inline-block;padding:12px 24px;border-radius:999px;font-weight:600;text-decoration:none;color:#03201d;background:linear-gradient(180deg,#4fe3cd,#16b3a2)}
.go:hover{filter:brightness(1.08)}.go:focus-visible,a:focus-visible{outline:3px solid #ffd28a;outline-offset:3px}
main{max-width:1080px;margin:0 auto;padding:48px 24px 88px;display:grid;grid-template-columns:minmax(0,1fr) 280px;gap:56px;align-items:start}
h1{font-size:clamp(1.8rem,4.2vw,2.9rem);line-height:1.45;margin:0 0 24px;text-wrap:balance}h2{font-size:1.4rem;line-height:1.6;margin:48px 0 12px}
p{margin:0 0 16px;max-width:66ch}ul{margin:0 0 16px;padding-inline-start:22px;max-width:66ch}li{margin:8px 0}li::marker{color:#ffd28a}
aside{position:sticky;top:24px;padding:24px;border-radius:22px;background:rgba(4,20,20,.55);border:1px solid rgba(255,255,255,.16);box-shadow:inset 0 1px 0 rgba(255,255,255,.2)}
aside b{display:block;margin-bottom:12px}aside a{display:block;padding:12px 0;line-height:1.7;border-top:1px solid rgba(255,255,255,.12);text-decoration:none}aside a:hover{text-decoration:underline}
.end{margin-top:56px;padding:32px;border-radius:22px;background:rgba(4,20,20,.55);border:1px solid rgba(255,255,255,.16)}.end p{margin-bottom:20px}
footer{border-top:1px solid rgba(255,255,255,.12);padding:32px 24px;text-align:center;font-size:.92rem;color:#c3d8d4}footer p{margin:8px auto}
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
  <meta name="theme-color" content="#04110f" />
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
  app.get('/sitemap.xml', (_req, reply) => reply.header('Cache-Control', cache).type('application/xml; charset=utf-8').send(sitemap));

  // Everyone may read the public pages, AI assistants included. The three open API calls are what the first page needs to draw itself.
  const robots = `User-agent: *\nAllow: /api/i18n\nAllow: /api/auth/config\nAllow: /api/me\nDisallow: /api/\n\nSitemap: ${site.origin}/sitemap.xml\n`;
  app.get('/robots.txt', (_req, reply) => reply.header('Cache-Control', cache).type('text/plain; charset=utf-8').send(robots));

  const en = (k: string) => DICTIONARY.en[k] ?? k;
  const llms = `# ${BRAND_FULL}

> ${HOME.en.description}

${BRAND_LATIN} (Arabic: ${BRAND_AR}, from qass "cut" + reel) is a web app for clippers: people who cut long videos into short reels for campaigns that pay per 1,000 views (often called clipping or Content Rewards campaigns). It is Arabic-first and works in Arabic, English, Spanish, French, German and Turkish.

Designed and developed by Mustafa Mohammed Fares Abu Maamar (مصطفى محمد فارس أبو معمر).

## What it does
- ${en('step1b')}
- ${en('step2b')}
- ${en('clipBb')}
- Transcripts: ${en('txSub')}
- Campaign rules: ${en('clipCb')}
- ${en('landingF3b')}
- ${en('landingF4b')} No watermark.

## Plans
- Try it without signing in: one video up to ${PLAN_RULES.guest.maxSourceMinutes} minutes, up to ${PLAN_RULES.guest.maxReels} reels, a limited number of try-outs a day, files deleted after about a day.
- Three free days after signing in with Google, then: ${[1, 2, 3].map((i) => en(`pf${i}`)).join('; ')}.
${PAID_TIERS.map((p) => `- ${en(PLAN_KEYS[p])}, $${PLAN_PRICES[p]} a month: ${PLAN_FEATURES[p].map(en).join('; ')}.`).join('\n')}

## Limits to know
- The video must be yours or used with permission.
- YouTube sometimes refuses downloads from websites; uploading the file, or a Google Drive or Dropbox link anyone can open, does not depend on it.
- Accepting a clip and paying for it are up to the campaign, not ${BRAND_LATIN}.

## Pages
- [Home (English)](${site.origin}/en)
- [الصفحة الرئيسية (العربية)](${site.origin}/)
${GUIDES.flatMap((g) => (['en', 'ar'] as Lang[]).map((l) => `- [${g[l].title}](${site.origin}/${l}/${g.slug}): ${g[l].description}`)).join('\n')}
`;
  app.get('/llms.txt', (_req, reply) => reply.header('Cache-Control', cache).type('text/plain; charset=utf-8').send(llms));
}
