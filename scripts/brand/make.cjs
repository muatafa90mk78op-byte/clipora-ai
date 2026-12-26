// Makes the app icons and the share pictures (what WhatsApp, X and Google show for a link) from favicon.svg and the site's words.
// Run with the local site on :8080: node scripts/brand/make.cjs
const { chromium } = require('playwright');
const fs = require('fs'); const path = require('path');
const root = path.join(__dirname, '../..'); const out = path.join(root, 'apps/web/public/media/brand');
const wordmark = fs.readFileSync(path.join(root, 'apps/web/public/wordmark.svg'), 'utf8').replace('<svg', '<svg height=62');
const BASE = 'http://localhost:8080';
(async () => {
  const b = await chromium.launch();
  const p = await b.newPage();
  await p.goto(BASE + '/privacy');
  for (const s of [48, 180, 192, 512]) {
    await p.setViewportSize({ width: s, height: s });
    await p.setContent(`<body style="margin:0;background:${s === 180 ? '#0f4537' : 'transparent'}"><img src="${BASE}/favicon.svg" width=${s} height=${s} style="display:block">`, { waitUntil: 'load' });
    await p.screenshot({ path: path.join(out, `icon-${s}.png`), omitBackground: true });
  }
  await p.setViewportSize({ width: 1200, height: 630 });
  const { dictionary } = await (await p.request.get(BASE + '/api/i18n')).json();
  for (const l of ['ar', 'en']) {
    const t = dictionary[l];
    const [a, z] = t.tagline.split(t.taglineMark);
    const cap = t.lpCap;
    await p.setContent(`<!doctype html><html dir="${l === 'ar' ? 'rtl' : 'ltr'}" lang="${l}"><style>
@font-face{font-family:Alex;src:url(${BASE}/fonts/alexandria-arabic.woff2);font-weight:100 900;unicode-range:U+0600-06FF}@font-face{font-family:Alex;src:url(${BASE}/fonts/alexandria-latin.woff2);font-weight:100 900;unicode-range:U+0000-024F,U+2000-206F}
body{margin:0;width:1200px;height:630px;box-sizing:border-box;padding:28px;overflow:hidden;background:radial-gradient(60% 70% at 100% 0,#c9ecdc,transparent),radial-gradient(60% 80% at 0 100%,#e7dccd,transparent),#e2eee7;color:#10231d;font-family:Alex;display:grid;grid-template-columns:1.2fr 1fr;gap:20px}
.t{border-radius:34px;padding:44px;background:radial-gradient(70% 130% at 0 100%,#1c7a5f,transparent),linear-gradient(100deg,#0a2a22,#0f4537);color:#f2fbf7;display:flex;flex-direction:column;justify-content:space-between}h1{margin:0;font-size:${l === 'ar' ? 62 : 54}px;line-height:${l === 'ar' ? 1.42 : 1.2};font-weight:600}mark{display:block;background:none;color:#8fe3bf}
.b{display:flex;gap:14px;align-items:center;font-weight:700;font-size:38px;direction:ltr;align-self:flex-start}
.r{position:relative;border-radius:34px;padding:12px;background:#fdfffe}.r div{position:relative;height:100%;border-radius:24px;overflow:hidden;background:linear-gradient(transparent 50%,#000b),url(${BASE}/media/talk/r1.jpg) center 20%/cover}.r p{position:absolute;inset:auto 24px 34px;margin:0;text-align:center;color:#fff;font-weight:700;font-size:34px;line-height:1.45}.r i{position:absolute;top:18px;inset-inline-start:18px;background:#8fe3bf;color:#0a2a22;border-radius:14px;padding:4px 16px;font:600 30px Alex}</style>
<div class=t><h1>${a}<mark>${t.taglineMark}</mark>${z}</h1><div class=b><img src="${BASE}/favicon.svg" width=64 height=64>${l === 'ar' ? wordmark : 'Qasreel'}</div></div>
<div class=r><div><i>92</i><p>${cap}</p></div></div>`, { waitUntil: 'load' });
    await p.evaluate(() => document.fonts.ready);
    await p.screenshot({ path: path.join(out, `share-${l}.jpg`), type: 'jpeg', quality: 86 });
  }
  await b.close();
})();
