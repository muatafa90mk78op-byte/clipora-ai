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
    await p.setContent(`<body style="margin:0;background:${s === 180 ? '#145c46' : 'transparent'}"><img src="${BASE}/favicon.svg" width=${s} height=${s} style="display:block">`, { waitUntil: 'load' });
    await p.screenshot({ path: path.join(out, `icon-${s}.png`), omitBackground: true });
  }
  await p.setViewportSize({ width: 1200, height: 630 });
  const { dictionary } = await (await p.request.get(BASE + '/api/i18n')).json();
  for (const l of ['ar', 'en']) {
    const t = dictionary[l];
    const [a, z] = t.tagline.split(t.taglineMark);
    // The same cut as the first page: the piece is exactly what the wide picture is missing.
    const pic = `background:url(${BASE}/media/talk/wide.jpg) no-repeat;background-size:1250px auto;`;
    const cap = t.lpCap;
    await p.setContent(`<!doctype html><html dir="${l === 'ar' ? 'rtl' : 'ltr'}" lang="${l}"><style>
@font-face{font-family:Alex;src:url(${BASE}/fonts/alexandria-arabic.woff2);font-weight:100 900;unicode-range:U+0600-06FF}@font-face{font-family:Alex;src:url(${BASE}/fonts/alexandria-latin.woff2);font-weight:100 900;unicode-range:U+0000-024F,U+2000-206F}
body{margin:0;width:1200px;height:630px;overflow:hidden;background:#f6f7f5;color:#17201b;font-family:Alex;position:relative}
.w,.c{position:absolute;top:0;height:390px}.w{left:0;right:0;${pic}background-position:0 -40px}.h{position:absolute;top:0;left:400px;width:220px;height:390px;background:#145c46}
.c{left:400px;width:220px;${pic}background-position:-400px -40px;transform:translateY(104px)}.c p{position:absolute;inset:auto 10px 16px;margin:0;text-align:center;color:#fff;font-weight:800;font-size:22px;line-height:1.45;text-shadow:0 2px 0 #0008,0 0 14px #0008}
.t{position:absolute;left:652px;right:48px;top:408px}h1{margin:0;font-size:${l === 'ar' ? 50 : 38}px;line-height:${l === 'ar' ? 1.42 : 1.22};font-weight:700}mark{display:block;background:none;color:#145c46}
.b{position:absolute;left:48px;bottom:48px;display:flex;gap:14px;align-items:center;font-weight:700;font-size:38px;direction:ltr}</style>
<div class=w></div><div class=h></div><div class=c><p>${cap}</p></div><div class=t><h1>${a}<mark>${t.taglineMark}</mark>${z}</h1></div>
<div class=b><img src="${BASE}/favicon.svg" width=64 height=64>${l === 'ar' ? wordmark : 'Qasreel'}</div>`, { waitUntil: 'load' });
    await p.evaluate(() => document.fonts.ready);
    await p.screenshot({ path: path.join(out, `share-${l}.jpg`), type: 'jpeg', quality: 86 });
  }
  await b.close();
})();
