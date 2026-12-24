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
    await p.setContent(`<body style="margin:0;background:${s === 180 ? '#06211e' : 'transparent'}"><img src="${BASE}/favicon.svg" width=${s} height=${s} style="display:block">`, { waitUntil: 'load' });
    await p.screenshot({ path: path.join(out, `icon-${s}.png`), omitBackground: true });
  }
  await p.setViewportSize({ width: 1200, height: 630 });
  const { dictionary } = await (await p.request.get(BASE + '/api/i18n')).json();
  for (const l of ['ar', 'en']) {
    const t = dictionary[l];
    const [a, z] = t.tagline.split(t.taglineMark);
    await p.setContent(`<!doctype html><html dir="${l === 'ar' ? 'rtl' : 'ltr'}" lang="${l}"><style>
@font-face{font-family:Readex;src:url(${BASE}/fonts/readex-arabic.woff2);font-weight:160 700}@font-face{font-family:Readex;src:url(${BASE}/fonts/readex-latin.woff2);font-weight:160 700;unicode-range:U+0000-00FF}
body{margin:0;width:1200px;height:630px;overflow:hidden;color:#fff;font:400 30px/1.7 Readex;background:radial-gradient(70% 90% at 80% 0,#12978b,transparent 70%),radial-gradient(70% 90% at 0 80%,#0f4e8a,transparent 70%),#04110f}
.c{position:absolute;inset-block:72px;inset-inline-start:72px;width:640px;display:flex;flex-direction:column;justify-content:space-between}.b{display:flex;gap:20px;align-items:center;font-weight:700;font-size:34px}
h1{max-width:${l === 'ar' ? 640 : 560}px;font-size:${l === 'ar' ? 62 : 54}px;line-height:1.45;margin:0;font-weight:700}mark{background:none;color:#ffd28a}p{margin:0;color:#d6ebe7}
.r{position:absolute;width:250px;height:444px;border-radius:26px;object-fit:cover;box-shadow:0 0 0 2px #ffffff55,0 50px 70px -30px #000}</style>
<img class=r src="${BASE}/media/scenes/city.jpg" style="inset-inline-end:230px;top:120px;transform:rotate(-7deg);opacity:.75"><img class=r src="${BASE}/media/scenes/podcast.jpg" style="inset-inline-end:78px;top:84px;transform:rotate(5deg)">
<div class=c><div class=b><img src="${BASE}/favicon.svg" width=72 height=72>${l === 'ar' ? wordmark : '<span style="font-size:46px">Qasreel</span>'}</div><h1>${a}<mark>${t.taglineMark}</mark>${z}</h1><p>${t.heroKicker}</p></div>`, { waitUntil: 'load' });
    await p.evaluate(() => document.fonts.ready);
    await p.screenshot({ path: path.join(out, `share-${l}.jpg`), type: 'jpeg', quality: 86 });
  }
  await b.close();
})();
