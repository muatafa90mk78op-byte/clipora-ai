// Draws the nine sample scenes used on the landing page (our own artwork, no stock photos).
//   node scripts/scenes/make.cjs   -> apps/web/public/media/scenes/*.jpg
const { chromium } = require('playwright');
const fs = require('fs'); const path = require('path');
const OUT = path.join(__dirname, '../../apps/web/public/media/scenes');
const W = 360, H = 620;
let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const range = (n, f) => Array.from({ length: n }, (_, i) => f(i)).join('');
const lin = (id, stops, x2 = 0, y2 = 1) => `<linearGradient id="${id}" x1="0" y1="0" x2="${x2}" y2="${y2}">${stops.map(([o, c, a = 1]) => `<stop offset="${o}" stop-color="${c}" stop-opacity="${a}"/>`).join('')}</linearGradient>`;
const rad = (id, stops, cx = .5, cy = .5, r = .5) => `<radialGradient id="${id}" cx="${cx}" cy="${cy}" r="${r}">${stops.map(([o, c, a = 1]) => `<stop offset="${o}" stop-color="${c}" stop-opacity="${a}"/>`).join('')}</radialGradient>`;
const full = (fill) => `<rect width="${W}" height="${H}" fill="${fill}"/>`;
const glow = (id, c, x, y, r, a = .9) => `<radialGradient id="${id}"><stop offset="0" stop-color="${c}" stop-opacity="${a}"/><stop offset=".35" stop-color="${c}" stop-opacity="${a * .38}"/><stop offset="1" stop-color="${c}" stop-opacity="0"/></radialGradient><circle cx="${x}" cy="${y}" r="${r}" fill="url(#${id})"/>`;
const ridge = (y, amp, f, ph, rough = 0) => { let d = `M0 ${H} L0 ${y}`; for (let x = 0; x <= W; x += 4) d += ` L${x} ${(y + amp * Math.sin(x * f + ph) + amp * .45 * Math.sin(x * f * 2.3 + ph * 1.7) + rough * (rnd() - .5)).toFixed(1)}`; return d + ` L${W} ${H} Z`; };

const scenes = {
  // a lone walker on the dunes at sunset
  dunes: () => `<defs>${lin('s', [[0, '#2b1b3d'], [.3, '#a8434a'], [.5, '#f08a4b'], [.62, '#ffd08a']])}${lin('d1', [[0, '#c4623f'], [1, '#5c2433']])}${lin('d2', [[0, '#8f3d38'], [1, '#2a1220']])}${lin('d3', [[0, '#4a1c2b'], [1, '#12080f']])}</defs>${full('url(#s)')}
    ${glow('g', '#fff1c9', 236, 262, 190)}<circle cx="236" cy="262" r="46" fill="#fff3d6"/>
    <path d="${ridge(330, 10, .012, 1)}" fill="url(#d1)"/>
    <path d="M0 372 C80 330 150 318 206 336 C190 372 130 420 0 470 Z" fill="#e48a55" opacity=".55"/>
    <path d="M0 400 C90 340 160 330 210 338 C270 350 320 392 360 384 L360 620 L0 620 Z" fill="url(#d2)"/>
    <path d="M210 338 C196 380 236 430 200 520 L360 620 L360 384 C320 392 270 350 210 338 Z" fill="#1d0c18" opacity=".45"/>
    <g fill="#1a0a14"><path d="M203 338 l3 -17 q-3 -12 3 -17 q7 -1 8 6 l2 13 l-1 16 l-4 0 l-2 -12 l-4 12 z"/><circle cx="210" cy="299" r="4.6"/><path d="M218 312 l9 26" stroke="#1a0a14" stroke-width="1.4"/></g>
    <path d="M206 339 L150 372 L160 374 L214 341 Z" fill="#1a0a14" opacity=".4"/>
    <path d="M0 520 C120 440 230 500 360 450 L360 620 L0 620 Z" fill="url(#d3)"/>`,
  // studio microphone against a warm lamp
  podcast: () => `<defs>${lin('s', [[0, '#1a0f0b'], [.5, '#3a1d10'], [1, '#0c0706']])}${lin('m', [[0, '#17110e'], [.55, '#5b4a3f'], [.78, '#ffd9a0'], [1, '#6b3d1c']], 1, 0)}<pattern id="mesh" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><path d="M0 0H6M0 0V6" stroke="#0b0705" stroke-width="2"/></pattern></defs>${full('url(#s)')}
    ${range(7, (i) => `<rect x="${i * 54 - 6}" y="0" width="50" height="620" fill="#000" opacity="${i % 2 ? .16 : .05}"/>`)}
    ${glow('g', '#ffae4d', 286, 150, 270)}<path d="M250 96 h72 l22 78 h-116 z" fill="#ffd996"/><path d="M250 96 h72 l22 78 h-116 z" fill="#ff9d3c" opacity=".35"/><rect x="283" y="174" width="6" height="150" fill="#1a0e08"/>
    <g transform="rotate(-14 150 230)"><rect x="98" y="118" width="104" height="176" rx="50" fill="url(#m)"/><rect x="98" y="118" width="104" height="176" rx="50" fill="url(#mesh)" opacity=".62"/><rect x="94" y="222" width="112" height="13" rx="4" fill="#0f0a08"/><rect x="94" y="222" width="112" height="3" fill="#ffc987" opacity=".7"/><path d="M106 292 h88 l-12 58 h-64 z" fill="url(#m)"/>
    <path d="M78 206 v78 q0 84 72 84 t72 -84 v-78" fill="none" stroke="#120b08" stroke-width="9"/><path d="M225 206 v78 q0 84 -72 87" fill="none" stroke="#ffc27a" stroke-width="1.6" opacity=".8"/><rect x="144" y="366" width="14" height="300" fill="#0e0807"/></g>`,
  // night match under the floodlights
  stadium: () => `<defs>${lin('s', [[0, '#050b14'], [.55, '#0d2a33'], [1, '#04100b']])}${lin('p', [[0, '#2f9e58'], [.5, '#12552f'], [1, '#04150c']])}${lin('b', [[0, '#dff6ff', .5], [1, '#dff6ff', 0]])}</defs>${full('url(#s)')}
    ${[[52, 74, 60], [308, 74, -60]].map(([x, y, k], i) => `<path d="M${x - 26} ${y} L${x + k * 3.4 - 110} 420 L${x + k * 3.4 + 110} 420 L${x + 26} ${y} Z" fill="url(#b)" opacity=".5"/>${glow('g' + i, '#e8fbff', x, y, 130)}<rect x="${x - 3}" y="${y}" width="6" height="250" fill="#030809"/>${range(12, (j) => `<circle cx="${x - 24 + (j % 4) * 16}" cy="${y - 16 + Math.floor(j / 4) * 14}" r="5" fill="#fff"/>`)}`).join('')}
    <path d="M0 296 Q180 252 360 296 V346 H0 Z" fill="#071217"/>${range(230, () => `<circle cx="${(rnd() * W).toFixed(0)}" cy="${(288 + rnd() * 50).toFixed(0)}" r="1.5" fill="${['#ffd27a', '#7fd0ff', '#ffffff', '#ff8d7a'][Math.floor(rnd() * 4)]}" opacity="${(.2 + rnd() * .55).toFixed(2)}"/>`)}
    <rect y="342" width="360" height="280" fill="url(#p)"/>${range(6, (i) => `<path d="M${180 + (i - 3) * 60} 342 L${180 + (i - 3) * 190} 620 L${180 + (i - 2.5) * 190} 620 L${180 + (i - 2.5) * 60} 342 Z" fill="#fff" opacity=".045"/>`)}
    <ellipse cx="180" cy="392" rx="120" ry="20" fill="none" stroke="#e9fff0" stroke-width="2" opacity=".5"/><path d="M0 392 H360" stroke="#e9fff0" stroke-width="2" opacity=".5"/>
    <ellipse cx="188" cy="424" rx="34" ry="6" fill="#000" opacity=".5"/><g transform="translate(184 386)"><circle r="36" fill="#f4f7f5"/><path d="M0 -13 L12.4 -4 L7.6 10.5 L-7.6 10.5 L-12.4 -4 Z M0 -36 L13 -33 L8 -24 L-8 -24 L-13 -33 Z M34 -11 L36 3 L27 4 L22 -9 Z M-34 -11 L-36 3 L-27 4 L-22 -9 Z M21 29 L12 34 L12 25 L20 19 Z M-21 29 L-12 34 L-12 25 L-20 19 Z" fill="#101a18"/><circle r="36" fill="none"/><path d="M-36 0 A36 36 0 0 0 36 0 A44 30 0 0 1 -36 0" fill="#03130b" opacity=".45"/></g>`,
  // coffee with the light behind the steam
  coffee: () => `<defs>${lin('s', [[0, '#1b0e08'], [.5, '#7a3f17'], [.66, '#2a130a'], [1, '#0c0604']])}${lin('c', [[0, '#d9cdbd'], [.35, '#fff6e6'], [1, '#5f3e2b']], 1, 0)}<filter id="bl" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="8"/></filter></defs>${full('url(#s)')}
    ${glow('g', '#ffc46b', 210, 190, 260)}${[[60, 90, 26], [118, 52, 18], [300, 84, 30], [332, 190, 20], [36, 206, 16], [264, 40, 14]].map(([x, y, r]) => `<circle cx="${x}" cy="${y}" r="${r}" fill="#ffd38a" opacity=".22"/>`).join('')}
    <rect y="402" width="360" height="220" fill="#1d0d07"/><rect y="402" width="360" height="3" fill="#ffbf73" opacity=".5"/>
    <g fill="none" stroke="#fff1d8" stroke-width="15" stroke-linecap="round" filter="url(#bl)" opacity=".55"><path d="M150 262 C120 210 188 178 152 112"/><path d="M196 262 C232 204 166 170 206 92"/></g>
    <ellipse cx="172" cy="414" rx="124" ry="17" fill="#d8c6b0"/><ellipse cx="172" cy="410" rx="124" ry="15" fill="#fff0dc"/><ellipse cx="172" cy="408" rx="64" ry="8" fill="#a8825f"/>
    <path d="M250 304 q62 -6 52 40 q-10 38 -68 34" fill="none" stroke="#f3e4cf" stroke-width="13"/><path d="M88 282 H256 Q254 398 206 408 H138 Q90 398 88 282 Z" fill="url(#c)"/>
    <ellipse cx="172" cy="282" rx="84" ry="19" fill="#fff8ec"/><ellipse cx="172" cy="284" rx="75" ry="15" fill="#4b2210"/><path d="M172 294 q-40 -2 -34 -12 q8 -9 34 0 q26 -9 34 0 q6 10 -34 12" fill="#e8b27a"/>`,
  // an old-city alley, an arch and a lantern
  alley: () => `<defs>${lin('s', [[0, '#071a2b'], [.6, '#1d5b6b'], [1, '#e8a85c']])}${lin('w', [[0, '#0b1216'], [1, '#1d140e']])}</defs>${full('#060b0e')}
    <path d="M92 430 V220 Q92 120 180 70 Q268 120 268 220 V430 Z" fill="url(#s)"/>${range(22, () => `<circle cx="${(110 + rnd() * 140).toFixed(0)}" cy="${(110 + rnd() * 120).toFixed(0)}" r="1" fill="#fff" opacity="${rnd().toFixed(2)}"/>`)}
    <path d="M222 148 a17 17 0 1 0 10 28 a14 14 0 1 1 -10 -28" fill="#fdf0cf"/>
    <g fill="#0a2230"><path d="M92 330 h44 v-30 h30 v130 h-74 z"/><path d="M268 340 h-40 v-24 h-26 v114 h66 z"/><rect x="190" y="212" width="17" height="220"/><path d="M186 214 h25 l-4 -9 h-17 z M190 205 q8.500 -26 17 0 z"/></g>${[[108, 344], [148, 316], [148, 350], [214, 332], [244, 356]].map(([x, y]) => `<path d="M${x} ${y + 14} v-9 q4.500 -8 9 0 v9 z" fill="#ffc66e"/>`).join('')}
    <path fill-rule="evenodd" d="M0 0 H360 V620 H0 Z M92 430 V220 Q92 120 180 70 Q268 120 268 220 V430 Z" fill="url(#w)"/><path d="M84 430 V218 Q84 114 180 58 Q276 114 276 218 V430" fill="none" stroke="#c98b4c" stroke-width="3" opacity=".65"/><path d="M74 430 V216 Q74 106 180 44 Q286 106 286 216 V430" fill="none" stroke="#c98b4c" stroke-width="1" opacity=".5"/>
    ${range(15, (i) => `<path d="M0 ${30 + i * 40} H${i > 1 && i < 10 ? 70 : 360}" stroke="#000" opacity=".3"/><path d="M${i > 1 && i < 10 ? 290 : 360} ${30 + i * 40} H360" stroke="#000" opacity=".3"/>`)}
    <path d="M92 430 L0 620 H360 L268 430 Z" fill="#2c1b11"/>${range(6, (i) => `<path d="M${92 - i * 16} ${430 + i * 32} H${268 + i * 16}" stroke="#d08d4a" opacity="${.35 - i * .05}"/>`)}
    ${glow('g', '#ffae4a', 322, 190, 150)}<path d="M322 0 V150" stroke="#000" stroke-width="2"/><path d="M308 166 L322 148 L336 166 L340 206 L322 224 L304 206 Z" fill="#ffd183" stroke="#3a1f0d" stroke-width="3"/><path d="M322 150 V222 M306 186 H338" stroke="#3a1f0d" stroke-width="2"/>`,
  // blue ridges in the morning mist
  peaks: () => `<defs>${lin('s', [[0, '#1c3557'], [.35, '#6f93bd'], [.55, '#f3cdb0']])}</defs>${full('url(#s)')}${glow('g', '#fff2dc', 120, 232, 170)}<circle cx="120" cy="232" r="24" fill="#fff8ea"/>
    ${[['#8ba7c7', 278, 26, .021, 0], ['#5f83aa', 316, 32, .017, 2.2], ['#3a5f88', 366, 34, .015, 4.1], ['#1f3f63', 424, 30, .019, 1.1], ['#0c1f36', 492, 24, .023, 3.2]].map(([c, y, a, f, p], i) => `<path d="${ridge(y, a, f, p, 7 - i)}" fill="${c}"/><rect y="${y + 14}" width="360" height="46" fill="#ffe9d6" opacity="${.13 - i * .024}"/>`).join('')}
    <g fill="none" stroke="#14263d" stroke-width="2" stroke-linecap="round"><path d="M224 150 q8 -9 14 0 q7 -9 15 0"/><path d="M262 176 q6 -7 10 0 q5 -7 11 0"/><path d="M204 186 q5 -6 9 0 q4 -6 9 0"/></g>
    <g fill="#081626">${range(24, (i) => { const x = i * 16 + rnd() * 8 - 8, h = 38 + rnd() * 42, y = 548 + rnd() * 10; return `<path d="M${x} ${y - h} l${h * .22} ${h} h-${h * .44} z"/>`; })}<rect y="540" width="360" height="80"/></g>`,
  // a pan and a tall flame
  kitchen: () => `<defs>${lin('s', [[0, '#0b0808'], [.6, '#2a0f0a'], [1, '#070404']])}<linearGradient id="f" x1="0" y1="1" x2="0" y2="0"><stop offset="0" stop-color="#fff3c4"/><stop offset=".25" stop-color="#ffc23d"/><stop offset=".6" stop-color="#ff6a1f"/><stop offset="1" stop-color="#b3200c" stop-opacity="0"/></linearGradient><filter id="bl" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="3"/></filter></defs>${full('url(#s)')}
    ${range(5, (i) => `<g opacity=".5"><rect x="${38 + i * 66}" y="0" width="3" height="${58 + (i % 3) * 18}" fill="#50352a"/><ellipse cx="${39 + i * 66}" cy="${72 + (i % 3) * 18}" rx="15" ry="19" fill="#3a231b"/></g>`)}
    ${glow('g', '#ff7a24', 170, 290, 270)}
    <g filter="url(#bl)"><path d="M66 372 C40 296 92 276 88 208 C132 250 120 190 152 116 C166 186 208 176 204 238 C226 222 226 200 224 186 C276 262 296 300 268 372 Z" fill="url(#f)"/><path d="M106 372 C96 316 132 306 140 246 C162 286 178 268 184 254 C214 306 232 330 224 372 Z" fill="#ffe9a0" opacity=".85"/></g>
    ${[[108, 214, '#d9e86a', 20], [236, 150, '#ff6b4a', -30], [176, 84, '#ffd36a', 50], [262, 224, '#9ad65a', 10], [82, 150, '#ff8a4a', 70], [206, 108, '#c8e06a', -12]].map(([x, y, c, r]) => `<rect x="${x}" y="${y}" width="19" height="11" rx="4" fill="${c}" transform="rotate(${r} ${x} ${y})"/>`).join('')}${range(40, () => `<circle cx="${(60 + rnd() * 240).toFixed(0)}" cy="${(40 + rnd() * 270).toFixed(0)}" r="${(.6 + rnd() * 1.6).toFixed(1)}" fill="#ffc46b" opacity="${rnd().toFixed(2)}"/>`)}
    <path d="M48 366 H286 L262 412 Q256 420 240 420 H94 Q80 420 74 412 Z" fill="#14100f"/><rect x="44" y="360" width="246" height="9" rx="4" fill="#3b302c"/><rect x="60" y="360" width="200" height="3" rx="1.500" fill="#ffb45c"/><path d="M284 370 L372 344 V360 L282 386 Z" fill="#1d1513"/>`,
  // a lighthouse over a dark sea
  sea: () => `<defs>${lin('s', [[0, '#04121f'], [.5, '#0f5560'], [.6, '#5fc0ad']])}${lin('w', [[0, '#2b8a86'], [.4, '#0b3a44'], [1, '#020d13']])}${lin('b', [[0, '#fff4c7', .85], [1, '#fff4c7', 0]], 1, 0)}</defs>${full('url(#s)')}${range(60, () => `<circle cx="${(rnd() * W).toFixed(0)}" cy="${(rnd() * 210).toFixed(0)}" r="${(.5 + rnd()).toFixed(1)}" fill="#fff" opacity="${rnd().toFixed(2)}"/>`)}
    <path d="M96 166 L380 84 V226 Z" fill="url(#b)" opacity=".75"/><path d="M96 166 L-60 130 V190 Z" fill="#fff4c7" opacity=".16"/>
    <rect y="362" width="360" height="260" fill="url(#w)"/>${range(60, () => { const y = 368 + rnd() * 180, w = 12 + rnd() * 70; return `<rect x="${(rnd() * W - 20).toFixed(0)}" y="${y.toFixed(0)}" width="${w.toFixed(0)}" height="1.600" rx="1" fill="#c9fff1" opacity="${(.05 + rnd() * .34).toFixed(2)}"/>`; })}
    <path d="M0 330 Q40 306 90 316 Q150 322 190 372 Q120 392 0 400 Z" fill="#03131a"/>${glow('g', '#fff0b3', 96, 166, 100)}
    <path d="M80 322 L86 186 H106 L112 322 Z" fill="#eef4ee"/><path d="M82.500 270 L84 238 H108 L109.500 270 Z M85.300 206 L86 186 H106 L106.700 206 Z" fill="#c4463a"/><path d="M96 186 H106 L112 322 H98 Z" fill="#000" opacity=".28"/><rect x="80" y="180" width="32" height="6" fill="#0b1c22"/><rect x="87" y="156" width="18" height="24" fill="#fff3bf"/><path d="M84 156 L96 140 L108 156 Z" fill="#0b1c22"/>
    <g transform="translate(262 372)" fill="#03131a"><path d="M-34 0 H36 L26 14 H-24 Z"/><path d="M0 -4 V-66 L30 -6 Z M-4 -4 V-54 L-26 -6 Z"/></g>`,
  // the city after dark, seen through rain on glass
  city: () => `<defs>${lin('s', [[0, '#0b0b24'], [.5, '#4a2560'], [.66, '#d85f86']])}<filter id="bl" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="1.200"/></filter></defs>${full('url(#s)')}<circle cx="262" cy="118" r="36" fill="#ffe3ea"/>${glow('g', '#ffc2d6', 262, 118, 150, .6)}
    ${[['#4b2a63', 250, 34, .16], ['#2a1a45', 300, 46, .3], ['#120d26', 356, 58, .62]].map(([c, base, w, lit]) => { let x = -10, o = ''; while (x < W) { const bw = w * (.7 + rnd() * .7), top = base - rnd() * 110; o += `<rect x="${x.toFixed(0)}" y="${top.toFixed(0)}" width="${bw.toFixed(0)}" height="${H}" fill="${c}"/>`; if (rnd() > .6) o += `<rect x="${(x + bw / 2).toFixed(0)}" y="${(top - 26).toFixed(0)}" width="2" height="26" fill="${c}"/>`; for (let yy = top + 10; yy < 520; yy += 12) for (let xx = x + 6; xx < x + bw - 6; xx += 9) if (rnd() < lit * .75) o += `<rect x="${xx.toFixed(0)}" y="${yy.toFixed(0)}" width="4" height="6" fill="${rnd() > .3 ? '#ffcf87' : '#8fd3ff'}" opacity="${(lit * (.4 + rnd() * .7)).toFixed(2)}"/>`; x += bw + 2; } return o; }).join('')}
    <g filter="url(#bl)">${range(26, () => `<circle cx="${(rnd() * W).toFixed(0)}" cy="${(440 + rnd() * 130).toFixed(0)}" r="${(6 + rnd() * 15).toFixed(0)}" fill="${['#ff7aa8', '#ffc36b', '#7cc8ff', '#ff5a5a'][Math.floor(rnd() * 4)]}" opacity="${(.14 + rnd() * .34).toFixed(2)}"/>`)}</g>`,
};

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const b = await chromium.launch(); const p = await (await b.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 1.5 })).newPage();
  for (const [name, draw] of Object.entries(scenes)) {
    await p.setContent(`<style>body{margin:0;background:#000}svg{display:block}</style><svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${draw()}
      <defs>${lin('fade', [[.5, '#000', 0], [1, '#000', .82]])}${rad('vig', [[.55, '#000', 0], [1, '#000', .5]], .5, .42, .8)}<filter id="grain"><feTurbulence type="fractalNoise" baseFrequency=".9" numOctaves="2"/><feColorMatrix values="0 0 0 0 .5 0 0 0 0 .5 0 0 0 0 .5 0 0 0 .9 0"/></filter></defs>
      ${full('url(#fade)')}${full('url(#vig)')}<rect width="${W}" height="${H}" filter="url(#grain)" opacity=".10"/></svg>`);
    await p.screenshot({ path: path.join(OUT, `${name}.jpg`), type: 'jpeg', quality: 80 });
  }
  if (process.argv[2]) { // contact sheet for a quick look
    await p.setViewportSize({ width: 1240, height: 480 });
    await p.setContent(`<body style="margin:0;background:#111;display:grid;grid-template-columns:repeat(9,1fr);gap:6px">${Object.keys(scenes).map((n) => `<img style="width:100%" src="data:image/jpeg;base64,${fs.readFileSync(path.join(OUT, n + '.jpg')).toString('base64')}">`).join('')}`);
    await p.setViewportSize({ width: 1800, height: 350 }); await p.screenshot({ path: process.argv[2] });
  }
  await b.close();
})();
