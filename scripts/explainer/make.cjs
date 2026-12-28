// Rebuilds the landing-page explainer video from the site's current screens.
//   1. Start the site locally with DEV_AUTH=true and demo data (one draft and one completed project for owner@clipora.local).
//   2. node scripts/explainer/make.cjs            (or BASE_URL=http://host:port node scripts/explainer/make.cjs)
// Writes apps/web/public/media/explainer.mp4 and explainer.jpg. Needs Playwright (Chromium) and ffmpeg.
const { chromium } = require('playwright');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const BASE = (process.env.BASE_URL || 'http://localhost:8080').replace(/\/$/, '');
const HERE = __dirname;
const WORK = path.join(HERE, '.work');
const OUT = path.resolve(HERE, '../../apps/web/public/media');

const box = (page, sel, nth = 0) => page.evaluate(([s, n]) => {
  const e = document.querySelectorAll(s)[n];
  if (!e) throw new Error('missing element: ' + s);
  const b = e.getBoundingClientRect();
  return [b.x, b.y + scrollY, b.width, b.height].map(Math.round);
}, [sel, nth]);

async function captureScreens(browser) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  const p = await ctx.newPage();
  const open = async (hash) => { await p.goto(BASE + '/' + hash); await p.reload(); await p.waitForTimeout(1500); };
  await p.goto(BASE + '/');
  await p.evaluate(() => localStorage.setItem('clipora.locale', 'ar'));
  await open('#/login');
  const shots = {};
  const shoot = async (name, file, sel, nth, crop = (r) => r) => {
    shots[name] = { src: '.work/' + file, rect: crop(await box(p, sel, nth)) };
  };
  // The local-only test sign-in box never appears on the live site: hide it so the video shows the real card.
  await p.evaluate(() => {
    const d = [...document.querySelectorAll('.signin-card .divider')].find((x) => x.textContent === 'dev');
    if (d) { d.nextElementSibling?.remove(); d.remove(); }
  });
  await shoot('signin', 'signin.png', '.signin-card', 0);
  await p.screenshot({ path: path.join(WORK, 'signin.png'), fullPage: true });

  const login = await p.evaluate(async () => (await fetch('/api/auth/dev', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'owner@clipora.local', name: 'Owner' }) })).status);
  if (login !== 200 && login !== 201) throw new Error('dev sign-in failed (' + login + '): start the site with DEV_AUTH=true');
  const list = await p.evaluate(async () => (await (await fetch('/api/projects?limit=50')).json()).projects);
  const draft = list.find((x) => x.status === 'draft' && x.purpose !== 'text'), done = list.find((x) => x.status === 'completed' && x.clip_count > 0);
  if (!draft || !done) throw new Error('need one draft and one completed project for owner@clipora.local');

  await open('#/p/' + draft.id);
  await shoot('project', 'project.png', '.setup-card', 0, ([x, y, w]) => [x, y, w, 400]);
  // The colored room is a fixed layer: a window as tall as the page lets it light all of it.
  await p.setViewportSize({ width: 1440, height: await p.evaluate(() => document.documentElement.scrollHeight) }); await p.waitForTimeout(700);
  await p.screenshot({ path: path.join(WORK, 'project.png'), fullPage: true });
  await p.setViewportSize({ width: 1440, height: 900 });

  await open('#/p/' + done.id);
  await shoot('analysis', 'done.png', '.project-center > .card', 0);
  await shoot('ranked', 'done.png', '.project-center > .card', 1, ([x, y]) => [x + 8, y + 271, 640, 180]);
  await shoot('download', 'done.png', '.project-center > .card', 1, ([x, y]) => [x + 8, y + 516, 640, 412]);
  // The colored room is a fixed layer: a window as tall as the page lets it light all of it.
  await p.setViewportSize({ width: 1440, height: await p.evaluate(() => document.documentElement.scrollHeight) }); await p.waitForTimeout(700);
  await p.screenshot({ path: path.join(WORK, 'done.png'), fullPage: true });
  await p.setViewportSize({ width: 1440, height: 900 });
  await ctx.close();
  return shots;
}

async function record(browser, shots) {
  const rec = path.join(WORK, 'rec');
  fs.rmSync(rec, { recursive: true, force: true });
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, recordVideo: { dir: rec, size: { width: 1280, height: 720 } } });
  const p = await ctx.newPage();
  await p.goto('file://' + path.join(HERE, 'explainer.html'));
  await p.evaluate((s) => window.setup(s), shots);
  await p.waitForTimeout(800);
  await p.evaluate(() => window.play());
  const video = p.video();
  await ctx.close();
  return video.path();
}

(async () => {
  fs.mkdirSync(WORK, { recursive: true });
  const browser = await chromium.launch();
  try {
    const shots = await captureScreens(browser);
    const webm = await record(browser, shots);
    const mp4 = path.join(OUT, 'explainer.mp4'), jpg = path.join(OUT, 'explainer.jpg');
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-ss', '0.9', '-i', webm, '-c:v', 'libx264', '-preset', 'slow', '-crf', '24',
      '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-an', mp4]);
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-ss', '22', '-i', mp4, '-frames:v', '1', '-q:v', '3', jpg]);
    console.log('wrote', mp4, (fs.statSync(mp4).size / 1e6).toFixed(1) + ' MB', 'and', jpg);
  } finally { await browser.close(); }
})().catch((e) => { console.error(e.message); process.exit(1); });
