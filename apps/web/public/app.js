// Qasreel web client. Vanilla JS, no build step. All user/model text is rendered with textContent.
const state = { i18n: null, locale: localStorage.getItem('clipora.locale') || document.documentElement.lang || 'ar', user: null, pollTimer: null };
const IN_FLIGHT = ['queued', 'validating', 'importing', 'transcribing', 'analyzing', 'rendering', 'quality_checking'];
const ASPECTS = ['9:16', '16:9', '1:1', '4:5'];

const $app = document.getElementById('app');
const t = (key) => state.i18n?.dictionary[state.locale]?.[key] ?? state.i18n?.dictionary.en?.[key] ?? key;
/** Fills {n} / {mb} in limit messages with the user's own plan numbers. */
const untilNext = () => {
  const min = Math.max(1, Math.ceil((new Date(state.user?.limits?.nextAt ?? Date.now() + 86_400_000) - Date.now()) / 60_000));
  const [n, unit] = min >= 60 ? [Math.round(min / 60), 'hour'] : [min, 'minute'];
  return new Intl.NumberFormat(state.locale === 'ar' ? 'ar-u-nu-latn' : state.locale, { style: 'unit', unit, unitDisplay: 'long' }).format(n);
};
const withLimits = (text) => text.replace('{h}', untilNext).replace('{n}', state.user?.limits?.dailyProcessing ?? '').replace('{mb}', state.user?.limits?.maxUploadMb ?? state.trial?.maxUploadMb ?? '');
const errorText = (code) => { const k = 'err_' + code; const v = t(k); return v === k ? t('err_INTERNAL_ERROR') : withLimits(v); }; // never a bare code

// Line icons (24px grid, one stroke weight) used in place of emoji. Built with createElementNS: no innerHTML.
const ICONS = {
  home: ['p:M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z'],
  film: ['r:2,4,20,16,2', 'p:M7 4v16M17 4v16M2 9h5M2 15h5M17 9h5M17 15h5'],
  dots: ['c:5,12,1.2', 'c:12,12,1.2', 'c:19,12,1.2'],
  settings: ['c:12,12,3', 'p:M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z'],
  gem: ['p:M6 3h12l4 6-10 12L2 9z', 'p:M2 9h20M12 21 8 9l2-6M12 21l4-12-2-6'],
  shield: ['p:M12 3l8 3v6c0 4.5-3.4 8.3-8 9-4.6-.7-8-4.5-8-9V6z'],
  inbox: ['p:M22 12h-6l-2 3h-4l-2-3H2', 'p:M5.5 5h13L22 12v6a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2v-6z'],
  search: ['c:11,11,7', 'p:M21 21l-4.3-4.3'],
  chart: ['p:M3 3v18h18M8 16v-5M13 16V8M18 16v-8'],
  message: ['p:M21 12a8 8 0 0 1-11.8 7L3 21l2-6.2A8 8 0 1 1 21 12z'],
  messagePlus: ['p:M21 12a8 8 0 0 1-11.8 7L3 21l2-6.2A8 8 0 1 1 21 12z', 'p:M12 9v6M9 12h6'],
  globe: ['c:12,12,9', 'p:M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18'],
  link: ['p:M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1', 'p:M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1'],
  play: ['f:M8 5v14l11-7z'], pause: ['f:M7 5h4v14H7zM13 5h4v14h-4z'],
  upload: ['p:M12 16V4M6 10l6-6 6 6M4 20h16'], download: ['p:M12 4v12M6 10l6 6 6-6M4 20h16'],
  pencil: ['p:M4 20l1-4L16 5l3 3L8 19z'], info: ['c:12,12,9', 'p:M12 11v5M12 8v.01'],
  clock: ['c:12,12,9', 'p:M12 7v5l3 2'],
  alert: ['p:M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z', 'p:M12 9v4M12 17h.01'],
  folder: ['p:M3 6a2 2 0 0 1 2-2h4l2 3h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z'],
  plus: ['p:M12 5v14M5 12h14'], back: ['p:M9 5l7 7-7 7'],
  scissors: ['c:6,6,3', 'c:6,18,3', 'p:M20 4 8.1 15.9M14.5 14.5 20 20M8.1 8.1 12 12'],
  check: ['p:M20 6 9 17l-5-5'],
  checkCircle: ['c:12,12,9', 'p:M8 12l3 3 5-6'],
  bulb: ['p:M9 18h6M10 21h4', 'p:M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2.1h5c0-.9.4-1.6 1-2.1A6 6 0 0 0 12 3z'],
  refresh: ['p:M20 11a8 8 0 0 0-14.9-3.5L3 10M3 4v6h6', 'p:M4 13a8 8 0 0 0 14.9 3.5L21 14M21 20v-6h-6'],
  zap: ['p:M13 2 4 14h7l-1 8 9-12h-7z'],
  ticket: ['p:M3 7h18v3a2 2 0 0 0 0 4v3H3v-3a2 2 0 0 0 0-4z', 'p:M14 7v10'],
  users: ['c:9,8,4', 'p:M2 21a7 7 0 0 1 14 0M16 4a4 4 0 0 1 0 8M18 14.5a6 6 0 0 1 4 6.5'],
  send: ['p:M22 2 11 13M22 2l-7 20-4-9-9-4z'],
  x: ['p:M18 6 6 18M6 6l12 12'],
  bell: ['p:M6 16V11a6 6 0 1 1 12 0v5l2 2H4z', 'p:M10 20a2 2 0 0 0 4 0'],
  image: ['r:3,4,18,16,2', 'c:9,10,2', 'p:M21 16l-5-5-9 9'],
  camera: ['p:M4 7h3l2-3h6l2 3h3a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1z', 'c:12,13,4'],
  paperclip: ['p:M21 11.5 12.5 20a5 5 0 0 1-7-7l8.5-8.5a3.5 3.5 0 0 1 5 5L10.4 18a2 2 0 0 1-2.8-2.8L15 7.8'],
  flag: ['p:M4 21V4M4 4h12l-2 4 2 4H4'],
  expand: ['p:M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7'],
  user: ['c:12,8,4', 'p:M4 21a8 8 0 0 1 16 0'],
  palette: ['p:M12 3a9 9 0 0 0 0 18c1.1 0 1.5-.8 1.5-1.5 0-.9-.6-1.2-.6-2 0-.8.6-1.5 1.5-1.5H17a4 4 0 0 0 4-4c0-5-4-9-9-9z', 'c:7.5,11,1', 'c:10,7,1', 'c:15,7,1'],
  moon: ['p:M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z'],
  sun: ['c:12,12,4', 'p:M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4'],
  contrast: ['c:12,12,9', 'f:M12 3a9 9 0 0 1 0 18z'],
  instagram: ['r:3,3,18,18,5', 'c:12,12,4', 'p:M17.5 6.5h.01'],
  text: ['p:M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z', 'p:M14 2v6h6M8 13h8M8 17h5'],
  target: ['c:12,12,9', 'c:12,12,5', 'c:12,12,1'],
  copy: ['r:8,8,13,13,2', 'p:M4 16V5a2 2 0 0 1 2-2h11'],
  calendar: ['r:3,5,18,16,2', 'p:M3 10h18M8 3v4M16 3v4'],
  tiktok: ['p:M14 3v11.5a3.5 3.5 0 1 1-3.5-3.5', 'p:M14 3c.4 2.6 2.4 4.6 5 5'],
  youtube: ['r:2,5,20,14,4', 'f:M10 9v6l5-3z'],
  facebook: ['p:M15 3h-2.5A3.5 3.5 0 0 0 9 6.5V10H6.5v3.5H9V21h3.5v-7.5H15l.5-3.5h-3V7a1 1 0 0 1 1-1H15z'],
};
const EMOJI_ICON = {
  '🏠': 'home', '🎬': 'film', '🎞': 'film', '🎥': 'film', '✨': 'message', '⚙': 'settings', '💎': 'gem', '🛡': 'shield',
  '📨': 'inbox', '🔎': 'search', '📊': 'chart', '💬': 'message', '🌍': 'globe', '🔗': 'link', '▶': 'play', '⬆': 'upload',
  '⏳': 'clock', '⏱': 'clock', '⚠': 'alert', '📁': 'folder', '＋': 'plus', '✂': 'scissors', '✅': 'checkCircle', '✓': 'check',
  '💡': 'bulb', '↻': 'refresh', '🎣': 'zap', '🎟': 'ticket', '👥': 'users', '➤': 'send', '✕': 'x', '📸': 'camera',
  '📎': 'paperclip', '🚩': 'flag', '🧹': 'messagePlus', '⤢': 'expand', '👤': 'user', '🎨': 'palette', '🌙': 'moon',
  '⬇': 'download', '✏': 'pencil', 'ℹ': 'info', '☀': 'sun', '🎉': 'checkCircle', '🌓': 'contrast', '🎯': 'target', '📝': 'text', '📋': 'copy', '📅': 'calendar', '🖼': 'image', '🔔': 'bell', '➜': 'back',
};
const SVG_NS = 'http://www.w3.org/2000/svg';
function icon(name) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', name === 'back' ? 'i back' : 'i');
  svg.setAttribute('aria-hidden', 'true');
  for (const spec of ICONS[name] || []) {
    const [kind, d] = [spec[0], spec.slice(2)];
    let el;
    if (kind === 'c') { const [cx, cy, r] = d.split(','); el = document.createElementNS(SVG_NS, 'circle'); el.setAttribute('cx', cx); el.setAttribute('cy', cy); el.setAttribute('r', r); }
    else if (kind === 'r') { const [x, y, w, hh, rx] = d.split(','); el = document.createElementNS(SVG_NS, 'rect'); Object.entries({ x, y, width: w, height: hh, rx }).forEach(([k, v]) => el.setAttribute(k, v)); }
    else { el = document.createElementNS(SVG_NS, 'path'); el.setAttribute('d', d); if (kind === 'f') el.setAttribute('class', 'fill'); }
    svg.append(el);
  }
  return svg;
}
// Renders text, turning a leading (or trailing) emoji into a line icon. Words are left untouched.
const EMOJI_RE = /^([\u{1F300}-\u{1FAFF}\u2600-\u27BF\u25B6\u2B06\u2B07\u2139\u23F3\u23F1\u2934\u21BB\u2922\uFF0B])\uFE0F?\s*/u;
const EMOJI_END_RE = /\s*([\u2713\u2705])\uFE0F?$/u;
function setText(el, v) {
  const str = String(v);
  const m = str.match(EMOJI_RE);
  const end = !m && str.match(EMOJI_END_RE);
  if (m && EMOJI_ICON[m[1]]) {
    el.replaceChildren(icon(EMOJI_ICON[m[1]]));
    const rest = str.slice(m[0].length);
    if (rest) { el.append(document.createTextNode(rest)); el.classList.add('has-i'); }
  } else if (end && EMOJI_ICON[end[1]]) {
    el.replaceChildren(document.createTextNode(str.slice(0, end.index)), icon(EMOJI_ICON[end[1]]));
    el.classList.add('has-i');
  } else el.textContent = str;
}

// Empty required field: mark it (red border, announced to screen readers) instead of failing silently.
function flagEmpty(input) {
  input.setAttribute('aria-invalid', 'true');
  input.addEventListener('input', () => input.removeAttribute('aria-invalid'), { once: true });
  input.focus();
}

// ---- say what is missing, at the place where it is missing ----
const backText = () => `➜ ${t('back')}`; // the icon turns with the reading direction (styles)
/** Arabic counts days and reels in its own way: يوم، يومين، 3 أيام، 30 يوم. Other languages carry the noun in the sentence. */
const counted = (n, one, two, few, many) => (state.locale !== 'ar' ? String(n) : n === 1 ? one : n === 2 ? two : `${n} ${n <= 10 ? few : many}`);
const daysText = (n) => counted(n, 'يوم', 'يومين', 'أيام', 'يوم');
const retentionText = () => t('retentionNote').replace('{v}', daysText(state.user.limits?.keepVideoDays)).replace('{r}', daysText(state.user.limits?.keepReelDays));

/** The ownership box was not ticked: say so beside it and bring it into view. */
function askRights(box) {
  const label = box.closest('label');
  let note = label.nextElementSibling;
  if (!note?.classList.contains('field-error')) label.after(note = h('p', { class: 'field-error', role: 'alert' }));
  note.textContent = t('needRights');
  box.setAttribute('aria-invalid', 'true');
  box.addEventListener('change', () => { box.removeAttribute('aria-invalid'); note.remove(); }, { once: true });
  label.scrollIntoView({ block: 'center', behavior: CALM.matches ? 'auto' : 'smooth' });
  box.focus({ preventScroll: true });
}

/** The reel lengths and count: names the wrong field and its limits. True when all are fine. */
function numbersOk(minD, maxD, count) {
  for (const [el, key] of [[minD, 'minDuration'], [maxD, 'maxDuration'], [count, 'targetCount']]) {
    if (el.value !== '' && el.validity.valid) continue;
    toast(t('badNumber').replace('{field}', t(key)).replace('{min}', el.min).replace('{max}', el.max), true);
    flagEmpty(el); return false;
  }
  if (Number(minD.value) < Number(maxD.value)) return true;
  toast(t('badRange'), true); flagEmpty(minD); return false;
}

const MEDIA_SITES = /^https:\/\/((www\.|m\.)?youtube\.com|youtu\.be|(www\.)?instagram\.com|(www\.|m\.)?facebook\.com|fb\.watch|drive\.google\.com|(www\.)?dropbox\.com)\//i;
/** The link inside whatever was pasted: shared text around it is dropped, and a missing https:// is added. */
function cleanLink(text) {
  const v = text.trim(), inside = v.match(/https?:\/\/\S+/i)?.[0] ?? v.match(/(?:[\w-]+\.)+[a-z]{2,}\/\S+/i)?.[0];
  return inside ? inside.replace(/^(https?:\/\/)?/i, 'https://').replace(/[.,;!?،؛؟)»"']+$/, '') : v;
}
/** Tidies the pasted link; returns null, with the reason on screen, when it cannot be a video link. */
function readLink(input) {
  const url = cleanLink(input.value);
  const wrong = !url ? 'txNeedSource' : !/^https:\/\//.test(url) ? 'err_MALFORMED_URL' : url.length > 2048 ? 'err_INVALID_URL_LENGTH' : !MEDIA_SITES.test(url) ? 'err_UNSUPPORTED_PROVIDER' : null;
  if (wrong) { toast(t(wrong), true); flagEmpty(input); return null; }
  input.value = url;
  return url;
}
/** A pasted link survives a refresh or a trip to another page, in this tab only. */
function keepLink(input, key) {
  try {
    const name = `clipora.link.${key}`;
    if (!input.value) input.value = sessionStorage.getItem(name) ?? '';
    input.addEventListener('input', () => { if (input.value) sessionStorage.setItem(name, input.value); else sessionStorage.removeItem(name); });
  } catch { /* storage is off: the field simply starts empty */ }
}

/** Tells screen readers about something that changed without a page change. */
function announce(text) {
  let live = document.getElementById('live');
  if (!live) document.body.append(live = h('div', { id: 'live', class: 'sr-only', role: 'status', 'aria-live': 'polite' }));
  if (live.textContent !== text) live.textContent = text;
}

// The words come from the server, so these few are kept here for when it cannot be reached at all.
const OFF_WORDS = {
  ar: ['ما قدرنا نوصل للموقع', 'شكله النت قطع أو الموقع عم يرجع يشتغل. مشاريعك مكانها.', 'جرّب مرة ثانية'],
  en: ['We could not reach the site', 'Your connection may have dropped, or the site is starting up. Your projects are safe.', 'Try again'],
  es: ['No pudimos conectar con el sitio', 'Puede que se haya cortado tu conexión. Tus proyectos siguen ahí.', 'Reintentar'],
  fr: ['Impossible de joindre le site', 'Votre connexion a peut-être été coupée. Vos projets sont toujours là.', 'Réessayer'],
  de: ['Die Seite ist gerade nicht erreichbar', 'Vielleicht ist deine Verbindung abgebrochen. Deine Projekte sind noch da.', 'Noch einmal versuchen'],
  tr: ['Siteye ulaşamadık', 'Bağlantın kopmuş olabilir. Projelerin yerinde duruyor.', 'Tekrar dene'],
};
let offAgain = null; // what to do when the connection comes back; null when the page is fine
function showOffline(again, e) {
  const words = OFF_WORDS[state.locale] ?? OFF_WORDS.ar;
  const said = state.i18n && e && e.message !== 'NETWORK' && !(e.status >= 500) ? errorText(e.message) : null;
  offAgain = again;
  window.scrollTo(0, 0);
  show(h('div', { class: 'card trial-ended off-card', role: 'alert' }, h('div', { class: 'big' }, icon('alert')),
    h('h1', { text: said ?? words[0] }), said ? null : h('p', { class: 'muted', text: words[1] }),
    h('button', { class: 'btn lg', type: 'button', text: words[2], onclick: () => { offAgain = null; again(); } })));
}
window.addEventListener('online', () => { const again = offAgain; offAgain = null; again?.(); });

/** Puts a page on the screen. Parts that do not apply are null, and the browser would print them as the word "null". */
const show = (...parts) => $app.replaceChildren(...parts.filter(Boolean));

function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k === 'text') setText(el, v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) if (c != null && c !== false) el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  return el;
}

async function api(path, opts = {}) {
  const res = await fetch(path, {
    credentials: 'same-origin',
    ...opts,
    headers: {
      ...(opts.body && !(opts.body instanceof FormData) ? { 'Content-Type': 'application/json' } : {}),
      ...(opts.headers || {}),
    },
    body: opts.body && !(opts.body instanceof FormData) ? JSON.stringify(opts.body) : opts.body,
  }).catch(() => { throw new Error('NETWORK'); });
  const data = res.headers.get('content-type')?.includes('json') ? await res.json() : null;
  if (!res.ok) {
    const code = res.status === 429 && !/^[A-Z_]+$/.test(data?.error ?? '') ? 'RATE_LIMITED' : data?.error;
    const err = new Error(code || `HTTP_${res.status}`);
    err.status = res.status;
    throw err;
  }
  return data;
}

/** Upload progress in words: how much went up and, once the speed is known, how long is really left. */
function uploadText(f, secondsLeft) {
  const left = secondsLeft == null || f >= 1 ? '' : ' · ' + (secondsLeft < 60 ? t('leftSoon') : t('leftMinutes').replace('{n}', Math.ceil(secondsLeft / 60)));
  return `${t('uploading')} ${Math.round(f * 100)}%${left}`;
}
/** Sends a file with its true progress (fetch cannot report it), and a button under `drop` that stops it. Errors look like api()'s. */
function uploadForm(path, body, onProgress, drop) {
  let stop;
  const leaving = (e) => { e.preventDefault(); e.returnValue = ''; };
  window.addEventListener('beforeunload', leaving);
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest(), began = performance.now();
    state.upload = { hash: location.hash, stop: () => x.abort() };
    stop = h('button', { class: 'btn secondary upload-stop', type: 'button', text: t('upStop'), onclick: () => x.abort() });
    drop.after(stop);
    x.onabort = () => reject(new Error('UPLOAD_STOPPED'));
    x.open('POST', path); x.responseType = 'json';
    x.upload.onprogress = (e) => { 
      if (!e.lengthComputable) return;
      const f = e.loaded / e.total, spent = (performance.now() - began) / 1000;
      onProgress(f, spent > 3 && f > 0.01 ? spent * (1 - f) / f : null);
    };
    x.onload = () => {
      if (x.status < 400) return resolve(x.response);
      const said = x.response?.error;
      reject(Object.assign(new Error(x.status === 429 && !/^[A-Z_]+$/.test(said ?? '') ? 'RATE_LIMITED' : said || `HTTP_${x.status}`), { status: x.status }));
    };
    x.onerror = () => reject(new Error('NETWORK'));
    x.send(body);
  }).finally(() => { stop.remove(); state.upload = null; window.removeEventListener('beforeunload', leaving); });
}

function toast(msg, isError = false) {
  const el = document.getElementById('toast');
  setText(el, msg);
  el.classList.toggle('error', isError);
  el.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => (el.hidden = true), 4500);
}
const fail = (e) => { const k = 'err_' + e.message; const v = t(k); if (!state.i18n) return toast(state.locale === 'ar' ? 'ما قدرنا نحمّل الصفحة. استنى دقيقة وحدّثها.' : 'The page could not load. Wait a minute and refresh.', true); if (v === k) console.warn(e.message); toast(errorText(e.message), e.message !== 'UPLOAD_STOPPED'); };

function applyLocale() {
  const cfg = state.i18n.locales[state.locale] || state.i18n.locales.ar;
  document.documentElement.lang = state.locale;
  document.documentElement.dir = cfg.dir;
  document.querySelectorAll('[data-i18n]').forEach((el) => (el.textContent = t(el.dataset.i18n)));
  const ar = state.locale === 'ar';
  document.querySelector('.footer-link[data-i18n=guideLink]')?.setAttribute('href', `/${ar ? 'ar' : 'en'}/clipping-campaigns`);
  document.querySelector('.footer-link[data-i18n=privacyLink]')?.setAttribute('href', ar ? '/privacy' : '/privacy#en');
  document.getElementById('locale-select').setAttribute('aria-label', t('interfaceLanguage'));
  skinPicker();
}

function statusBadge(status) {
  const cls = status === 'completed' ? 'completed' : status === 'failed' ? 'failed' : IN_FLIGHT.includes(status) ? 'busy' : '';
  return h('span', { class: `badge ${cls}`, text: t(`status_${status}`) });
}

const fmtTime = (s) => {
  s = Math.max(0, Math.floor(Number(s)));
  const hh = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  return (hh ? `${hh}:${String(m).padStart(2, '0')}` : `${m}`) + `:${String(sec).padStart(2, '0')}`;
};
const fmtDate = (d) => (d ? new Date(d).toLocaleDateString(state.locale, { year: 'numeric', month: 'short', day: 'numeric' }) : '—');
/** «Show more» under a list: loads the next 20 and appends them; hides itself when nothing is left. */
function moreButton(loadNext, hasMore) {
  const btn = h('button', { class: 'btn secondary more-btn', type: 'button', text: t('loadMore'), hidden: !hasMore });
  btn.onclick = async () => {
    btn.disabled = true;
    try { btn.hidden = !(await loadNext()); } catch (e) { fail(e); } finally { btn.disabled = false; }
  };
  return h('div', { class: 'more-wrap' }, btn);
}
const scrollToId = (id) => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'center' });

const NAV = [
  ['#/', '🏠', 'navHome'],
  ['#/projects', '🎬', 'navProjects'],
  ['#/text', '📝', 'navText'],
  ['#/campaigns', '🎯', 'navCampaigns'],
  // The assistant opens from its floating button on every page.
  ['#/settings', '⚙️', 'navSettings'],
  ['#/plans', '💎', 'navPlans'],
];
// User reports open from the control panel (its "reports" card); their count shows on this item.
const OWNER_NAV = [
  ['#/admin', '🛡️', 'adminPanel'],
];
const isCodeAccount = (u) => /@codes\.clipora\.local$/i.test(u?.email || '');

function navActive(href) {
  const here = location.hash || '#/';
  if (href === '#/') return here === '#/' || here === '';
  if (href === '#/projects') return here.startsWith('#/projects') || here.startsWith('#/p/') || here.startsWith('#/clips');
  if (href === '#/text') return here === '#/text' || here.startsWith('#/t/');
  if (href === '#/admin') return here === '#/admin' || here === '#/admin/reports';
  return here.startsWith(href);
}

const CALM = matchMedia('(prefers-reduced-motion: reduce)');

const PAID_PLANS = { starter: 'planStarter', pro: 'planPro', business: 'planBusiness', agency: 'planAgency', company: 'planCompany', max: 'planMax' };
const planName = (plan = state.user?.limits?.plan) => t({ owner: 'planOwner', trial: 'planTrialNow', free: 'planFreeName', ...PAID_PLANS }[plan] ?? 'trialUnlimited');

/** Signed in for real: a visitor trying the site has a session too, but sees the public pages. */
const member = () => !!state.user && !state.user.guest;

function renderNav() {
  const signedIn = member();
  document.body.classList.toggle('app-mode', signedIn);
  const front = !signedIn && !LOST && !['#/login', '#/try'].includes(location.hash);
  document.getElementById('nav').replaceChildren(...(front ? [['how', 'howItWorks'], ['prices', 'plansTitle'], ['questions', 'faqTitle']].map(([id, key]) =>
    h('button', { class: 'nav-jump', type: 'button', text: t(key), onclick: () => document.getElementById(id)?.scrollIntoView({ behavior: CALM.matches ? 'auto' : 'smooth', block: 'start' }) })) : []),
  ...(signedIn || location.hash === '#/login' ? [] : [h('a', { class: 'btn secondary sm nav-login', href: '#/login', text: t('loginNav') })]));
  const chip = document.getElementById('user-chip');
  chip.hidden = !signedIn;
  document.getElementById('user-name').textContent = state.user?.displayName ?? '';
  document.getElementById('user-role').textContent = !signedIn ? '' : planName();
  const find = document.getElementById('top-search');
  find.hidden = !signedIn;
  const q = document.getElementById('top-q');
  q.placeholder = t('searchProjects'); q.setAttribute('aria-label', t('searchProjects'));
  if (document.activeElement !== q) q.value = projectQuery().q;
  const ask = document.getElementById('assistant-top');
  ask.hidden = !signedIn; ask.title = t('assistantName'); ask.setAttribute('aria-label', t('assistantName'));
  document.getElementById('user-avatar').textContent = (state.user?.displayName || '?').trim().charAt(0).toUpperCase();
  document.getElementById('logout-btn').hidden = !signedIn;

  const side = document.getElementById('sidebar');
  side.hidden = !signedIn;
  side.classList.remove('open');
  const fab = document.getElementById('assistant-fab');
  fab.setAttribute('aria-label', t('assistantName'));
  fab.hidden = !signedIn || (location.hash || '').startsWith('#/assistant');
  if (!signedIn) { closeAssistant(); return side.replaceChildren(); }
  const was = side.querySelector('.side-pill')?.getBoundingClientRect();
  // On a phone the bar shows home, projects, a new video, campaigns, and "more" that opens the rest above it.
  const DOCKED = ['#/', '#/projects', '#/campaigns'];
  const item = ([href, icon, key], badge) => h('a', { href, class: `side-link${navActive(href) ? ' active' : ''}${DOCKED.includes(href) ? '' : ' tucked'}` },
    navActive(href) ? h('i', { class: 'side-pill', 'aria-hidden': 'true' }) : null,
    h('span', { class: 'side-icon', text: icon }), h('span', { class: 'side-text', text: t(key) }),
    badge ? h('span', { class: 'side-badge', text: badge }) : null);
  const limited = state.user.access?.limited && !state.user.access.ended;
  side.replaceChildren(
    h('a', { class: 'side-brand', href: '#/', 'aria-label': 'قصريل Qasreel' }, document.querySelector('.brand .logo').cloneNode(true), document.querySelector('.brand .wordmark').cloneNode(true)),
    h('div', { class: 'side-group' },
      h('div', { class: 'side-label', text: t('navMain') }),
      NAV.map((n) => item(n)),
      h('a', { class: 'side-link dock-new', href: '#/new' }, h('span', { class: 'side-icon' }, icon('plus')), h('span', { class: 'side-text', text: t('dockNew') })),
      h('button', { class: `side-link dock-more${NAV.some(([href]) => !DOCKED.includes(href) && navActive(href)) || navActive('#/admin') ? ' active' : ''}`, type: 'button', 'aria-expanded': 'false',
        onclick: (ev) => { const open = side.classList.toggle('open'); ev.currentTarget.setAttribute('aria-expanded', String(open)); } },
        h('span', { class: 'side-icon' }, icon('dots')), h('span', { class: 'side-text', text: t('dockMore') }))),
    ...(state.user.isOwner ? [h('div', { class: 'side-group' },
      h('div', { class: 'side-label', text: t('navOwner') }),
      OWNER_NAV.map((n) => item(n, n[0] === '#/admin' && ((state.openReports || 0) + (state.pendingExt || 0)) ? String((state.openReports || 0) + (state.pendingExt || 0)) : null)))] : []),
    h('div', { class: 'side-plan' },
      h('div', { class: 'side-plan-head' }, h('b', { text: planName() }),
        h('span', { class: 'badge completed', text: t('codeActive') })),
      h('p', { text: state.user.isOwner ? t('planOwnerSub')
        : state.user.access?.limited ? (state.user.access.ended ? t('trialEndedShort') : t('trialDaysLeft').replace('{n}', String(state.user.access.daysLeft)))
        : retentionText() }),
      limited ? h('div', { class: 'side-meter', 'aria-hidden': 'true' }, h('i', { style: `--v:${Math.min(100, Math.max(6, state.user.access.daysLeft / (state.user.limits?.monthlyMinutes == null ? 3 : 30) * 100))}%` })) : null,
      h('a', { class: 'btn secondary sm', href: '#/plans', text: t('viewPlans') })));
  // The lit pill slides from the page you left to the one you opened.
  const pill = side.querySelector('.side-pill');
  const now = pill?.getBoundingClientRect();
  if (was?.width && now?.width && CALM.matches === false && (was.top !== now.top || was.left !== now.left)) {
    pill.animate([{ transform: `translate(${was.left - now.left}px, ${was.top - now.top}px)` }, { transform: 'none' }], { duration: 380, easing: 'cubic-bezier(.3,1.25,.4,1)' });
  }
}

// ---------------- landing + sign-in ----------------
// One soft entrance per section as it scrolls into view (once). Skipped entirely under prefers-reduced-motion.
// Shown at the top of the sign-in card so people can reach the developer (for a code or any problem).
const DEVELOPER = { name: 'مصطفى محمد فارس أبو معمر', email: 'muatafa90mk.78.op@gmail.com' };

// The server loads this file as app.js?v=<hash of the site files>; reuse it so a rebuilt video reaches visitors at once.
const ASSET_V = new URL(import.meta.url).search;

// The six designs. Each one is a whole look (room, materials, layout), not only a color; skins.css holds them.
const SKINS = ['black', 'blue', 'beige', 'wine', 'glass', 'night'];
const currentSkin = () => document.documentElement.dataset.skin;
function setSkin(key) {
  if (!SKINS.includes(key)) return;
  Object.assign(document.documentElement.dataset, { skin: key, theme: key === 'night' || key === 'black' ? 'dark' : 'light' });
  localStorage.setItem('clipora.skin', key);
  document.querySelectorAll('[data-pick-skin]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.pickSkin === key)));
  tintBrowser();
}
/** The browser's own bar takes the color of the room. */
const tintBrowser = () => { document.querySelector('meta[name=theme-color]').content = getComputedStyle(document.documentElement).getPropertyValue('--bg0').trim(); };
const skinChoices = () => h('div', { class: 'skins' }, SKINS.map((key) => h('button', { type: 'button', 'data-pick-skin': key, 'aria-pressed': String(key === currentSkin()), onclick: () => setSkin(key) },
  h('span', { class: `sw sw-${key}`, 'aria-hidden': 'true' }, h('i'), h('i'), h('i')), h('span', { text: t(`skin_${key}`) }))));
/** The palette button in the top bar opens the six designs. */
function skinPicker(open = false) {
  const btn = document.getElementById('skin-btn'), box = document.getElementById('skin-picker');
  btn.title = t('skinLabel'); btn.setAttribute('aria-label', t('skinLabel')); btn.setAttribute('aria-expanded', String(open));
  box.hidden = !open; box.setAttribute('aria-label', t('skinLabel'));
  box.replaceChildren(...(open ? [h('h2', { text: t('skinLabel') }), skinChoices()] : []));
  if (open) box.querySelector('[aria-pressed=true]')?.focus();
}

/** The headline with one phrase marked like a highlighter stroke (the phrase comes from the dictionary, per language). */
/** The explainer: plays silently by itself once it scrolls into view (unless the visitor prefers less motion). */
function explainerVideo() {
  const v = h('video', { class: 'explainer', src: '/media/explainer.mp4' + ASSET_V, poster: '/media/explainer.jpg' + ASSET_V, controls: true, muted: true,
    playsinline: true, preload: 'metadata', 'aria-label': t('explainerLabel') });
  v.muted = true;
  if (!matchMedia('(prefers-reduced-motion: reduce)').matches && 'IntersectionObserver' in window) {
    const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) { v.play().catch(() => {}); io.disconnect(); } }, { threshold: 0.4 });
    io.observe(v);
  }
  return v;
}

/** The sign-in card: Google first, the access code folded under it. Used in the first screen and on its own page. */
async function signinCard() {
  const cfg = await api('/api/auth/config');
  state.prices = cfg.planPrices;
  state.planHours = cfg.planHours;
  const signin = h('div', { class: 'card signin-card', id: 'signin' });
  signin.append(h('div', { class: 'signin-head' },
    h('h2', { text: t('signInTitle') }), h('p', { class: 'muted', text: cfg.googleClientId ? t('signInSubGoogle') : t('signInSub') })));
  const googleSlot = h('div', { class: 'google-slot' });
  signin.append(googleSlot);
  signin.append(h('div', { class: 'dev-contact' },
    h('span', { class: 'faint', text: t('devContact') }),
    h('b', { lang: 'ar', text: DEVELOPER.name }),
    DEVELOPER.email ? h('a', { class: 'ltr', href: `mailto:${DEVELOPER.email}`, text: DEVELOPER.email }) : null));

  if (cfg.googleClientId) {
    const host = h('div', { class: 'google-host' });
    googleSlot.append(h('div', { class: 'google-box' }, host));
    loadScript('https://accounts.google.com/gsi/client').then(async () => {
      // The card may not be on the page yet when Google's script comes from the cache: wait for it, or the width reads 0.
      for (let i = 0; i < 20 && !host.isConnected; i++) await new Promise((r) => setTimeout(r, 50));
      window.google.accounts.id.initialize({
        client_id: cfg.googleClientId, nonce: cfg.nonce,
        callback: async ({ credential }) => { try { await api('/api/auth/google', { method: 'POST', body: { credential } }); await boot(); } catch (e) { fail(e); } },
      });
      // As wide as the card allows (Google caps it at 400px), so it is the first thing people see.
      const width = Math.max(200, Math.min(400, Math.floor(host.getBoundingClientRect().width || Math.min(320, innerWidth - 90))));
      window.google.accounts.id.renderButton(host, { theme: 'filled_blue', size: 'large', shape: 'pill', width, text: 'continue_with', logo_alignment: 'left', locale: state.locale });
    }).catch(() => googleSlot.replaceChildren(h('p', { class: 'muted google-off', role: 'status', text: t('googleBlocked') }),
      h('button', { class: 'btn ghost', type: 'button', text: t('offRetry'), onclick: () => location.reload() })));
  }

  if (cfg.passwordAuth || cfg.codeAuth) {
    // With Google on, the code entry folds away under one line, so the card stays calm and Google comes first.
    const codeHost = cfg.googleClientId ? h('details', { class: 'code-fold' }, h('summary', { text: t('orHaveCode') })) : signin;
    if (cfg.googleClientId) signin.append(codeHost);
    const input = h('input', { type: 'password', placeholder: t('codeOrPassword'), 'aria-label': t('codeOrPassword'), class: 'ltr', autocomplete: 'current-password', id: 'signin-input' });
    const submit = async () => {
      const v = input.value.trim();
      if (!v) return flagEmpty(input);
      btn.disabled = true;
      try {
        const isCode = /^\s*clp[\s-]*[a-z0-9]/i.test(v);
        await api(isCode ? '/api/auth/code' : '/api/auth/password', { method: 'POST', body: isCode ? { code: v } : { password: v } });
        await boot();
      } catch (e) { fail(e); btn.disabled = false; }
    };
    const btn = h('button', { class: 'btn lg', style: 'width:100%', text: t('signIn'), onclick: submit });
    input.addEventListener('keydown', (ev) => ev.key === 'Enter' && submit());
    codeHost.append(h('div', { class: 'stack' }, h('label', { class: 'field' }, h('span', { text: t('codeOrPassword') }), input), btn),
      h('p', { class: 'muted', style: 'margin-top:16px;font-size:.85rem', text: t('noCodeYet') }));
  }

  if (cfg.devAuth) {
    const name = h('input', { placeholder: t('name'), value: 'Dev User' });
    const email = h('input', { placeholder: t('email'), type: 'email', value: 'dev@example.com', class: 'ltr' });
    signin.append(h('div', { class: 'divider', text: 'dev' }), h('div', { class: 'stack' }, name, email,
      h('button', { class: 'btn ghost', text: t('devSignIn'), onclick: async () => {
        try { await api('/api/auth/dev', { method: 'POST', body: { name: name.value, email: email.value } }); await boot(); } catch (e) { fail(e); }
      } })));
  }

  return signin;
}

/** The sign-in page: one reel on a solid panel, and the card beside it. */
async function renderLogin() {
  const card = await signinCard();
  show(h('div', { class: 'login' },
    h('div', { class: 'login-art' },
      h('a', { class: 'login-back', href: '#/', text: t('loginBack') }),
      h('div', { class: 'login-reel', 'aria-hidden': 'true' }, h('img', { class: 'scene', src: `/media/talk/r2.jpg${ASSET_V}`, alt: '' }), litCaption(t('lpCap'))),
      h('div', { class: 'login-copy' }, h('h1', { text: t('tagline') }), h('p', { text: t('loginLead') }))),
    h('div', { class: 'login-side' }, card)));
}

// ---- The first page: the working table of a cut talk, laid out by the chosen design ----

/** Pick the video right here; the trial page opens with the file already in place. */
function heroTry(withDrop = false) {
  if (state.trial?.projectId) return h('div', { class: 'fp-try' }, h('a', { class: 'btn lg', href: '#/try', text: t('tryOpen') }));
  if (!state.trial?.open) return h('div', { class: 'fp-try' }, h('a', { class: 'btn lg', href: '#/login', text: t('getStarted') }));
  const file = h('input', { type: 'file', accept: 'video/*', class: 'hidden', tabindex: '-1', 'aria-hidden': 'true' });
  const go = (f) => { if (f) { state.tryFile = f; location.hash = '#/try'; } };
  file.addEventListener('change', () => go(file.files[0]));
  const drop = !withDrop ? null : h('div', { class: 'fp-drop', onclick: () => file.click(), ondragover: (ev) => { ev.preventDefault(); drop.classList.add('drag'); },
    ondragleave: () => drop.classList.remove('drag'), ondrop: (ev) => { ev.preventDefault(); drop.classList.remove('drag'); go(ev.dataTransfer.files[0]); } },
    icon('film'), h('span', { text: t('fpDrop') }));
  return h('div', { class: 'fp-try' },
    h('div', { class: 'fp-row' }, h('button', { class: 'btn lg', type: 'button', onclick: () => file.click() }, icon('upload'), h('span', { text: t('lpTry') })), file,
      h('a', { class: 'btn lg ghost', href: '#/try' }, icon('link'), h('span', { text: t('fpLink') }))),
    h('p', { class: 'fp-note', text: trialText('lpNote') }), drop);
}

/** A caption as the site writes it: the word being said is lit. */
const litCaption = (text) => h('p', { class: 'cap' }, text.split(' ').flatMap((w, i) => [i ? ' ' : '', h('span', { style: `--i:${i}`, text: w })]));

/** Small drawings made of numbers only (never of text someone typed). */
function draw(markup) {
  const box = document.createElement('template');
  box.innerHTML = markup;
  return box.content.firstElementChild;
}
/** One value, drawn as a ring, a metal dial or a row of bars: each design shows the one that suits it. */
function gauge(part, big, small) {
  const v = Math.max(0, Math.min(1, Number(part) || 0)), at = (deg, r) => [100 + r * Math.cos(deg * Math.PI / 180), 100 + r * Math.sin(deg * Math.PI / 180)].map((n) => n.toFixed(1));
  const marks = Array.from({ length: 41 }, (_, i) => { const deg = 135 + i * 6.75, [x1, y1] = at(deg, i % 5 ? 79 : 73), [x2, y2] = at(deg, 84); return `<line ${i % 5 ? '' : 'class="M"'} x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"/>`; }).join('');
  return h('div', { class: 'gz' },
    h('div', { class: 'hring', style: `--v:${(v * 100).toFixed(1)}` }, h('div', {}, h('b', { class: 'ltr', text: big }), h('small', { text: small }))),
    draw(`<svg class="dial" viewBox="0 0 200 200" aria-hidden="true"><circle class="rim" cx="100" cy="100" r="96"/><circle class="face" cx="100" cy="100" r="89"/>${marks}<g transform="rotate(${(135 + v * 270).toFixed(1)} 100 100)"><path class="nd" d="M84 100l72-1.600a1.600 1.600 0 0 1 0 3.200z"/></g><circle class="hub" cx="100" cy="100" r="7"/></svg>`),
    h('div', { class: 'segs', 'aria-hidden': 'true' }, Array.from({ length: 30 }, (_, i) => h('i', { class: i < Math.round(v * 30) ? 'on' : '' }))),
    h('p', { class: 'dial-read' }, h('b', { class: 'ltr', text: big }), ' ', h('span', { text: small })));
}

const EXAMPLE_SCORES = [92, 88, 84]; // of the sample talk only; the page labels it as an example

/** The sample talk: its sound, the three pieces cut from it, and why the chosen one was picked. */
function sampleTalk() {
  const lines = t('lpTalk').split('|'), picks = lines.filter((l) => l.startsWith('*')).map((l) => l.slice(1));
  const why = h('p', { role: 'status' }), meter = h('div'), reels = [], bars = [], said = [];
  const choose = (n) => {
    [reels, said].forEach((set) => set.forEach((el, i) => { el.classList.toggle('on', i === n); el.setAttribute('aria-pressed', String(i === n)); }));
    bars.forEach((el) => el.classList.toggle('on', Number(el.dataset.n) === n));
    why.textContent = t(`lpWhy${n + 1}`);
    meter.replaceChildren(gauge(EXAMPLE_SCORES[n] / 100, String(EXAMPLE_SCORES[n]), t('hookPower')));
  };
  const spots = [14, 42, 70];
  const wave = h('div', { class: 'wave', 'aria-hidden': 'true' }, Array.from({ length: 96 }, (_, i) => {
    const n = spots.findIndex((a) => i >= a && i < a + 11), tall = Math.abs(Math.sin(i * 1.7) * .55 + Math.sin(i * .43) * .45);
    const bar = h('i', { style: `height:${Math.round(n < 0 ? 14 + tall * 46 : 56 + tall * 44)}%`, ...(n < 0 ? {} : { class: 'cut', 'data-n': String(n) }) });
    if (n >= 0) bars.push(bar);
    return bar;
  }));
  picks.forEach((text, n) => reels.push(h('button', { class: 'fp-reel', type: 'button', onclick: () => choose(n) },
    h('span', { class: 'ph' }, h('img', { src: `/media/talk/r${n + 1}.jpg${ASSET_V}`, alt: '', width: 600, height: 1067, decoding: 'async' }), h('span', { class: 'sc ltr', text: String(EXAMPLE_SCORES[n]) }), litCaption(text)))));
  let k = 0;
  const speech = h('p', { class: 'fp-speech' }, lines.flatMap((line) => {
    if (!line.startsWith('*')) return [line, ' '];
    const n = k++, el = h('span', { class: 'fp-pick', role: 'button', tabindex: '0', text: line.slice(1), onclick: () => choose(n), onkeydown: (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); choose(n); } } });
    said.push(el);
    return [el, ' '];
  }));
  choose(0);
  return {
    sound: h('section', { class: 'card fp-ep' }, h('header', {}, h('img', { src: `/media/talk/thumb.jpg${ASSET_V}`, alt: '', width: 120, height: 68 }), h('h2', { text: t('lpTalkTitle') }), h('span', { class: 'chip', text: t('lpExample') })), wave),
    reels: h('div', { class: 'fp-reels' }, reels),
    why: h('section', { class: 'card fp-why' }, meter, why),
    speech,
  };
}

async function renderLanding() {
  const [signin] = await Promise.all([signinCard(), loadTrial().catch(() => {})]);
  const [before, mark] = [t('tagline').replace(t('taglineMark'), '').trim(), t('taglineMark')];
  const talk = sampleTalk();
  const step = (n, ...more) => h('li', { class: `card fp-step s${n}${n === 2 ? ' jewel' : ''}` }, h('span', { class: 'num', text: String(n) }), h('h3', { text: t(`step${n}`) }), h('p', { text: t(`step${n}b`) }), ...more);
  show(h('div', { class: 'fp' },
    h('div', { class: 'fp-hero' },
      h('section', { class: 'card fp-say' }, h('h1', {}, h('span', { text: before }), ' ', h('em', { text: mark })), h('p', { class: 'fp-lead', text: t('landingLead') }), heroTry(true)),
      talk.sound, talk.reels, talk.why),
    h('section', { class: 'fp-sec', id: 'how' }, h('h2', { text: t('howItWorks') }),
      h('ol', { class: 'fp-how' }, step(1, h('div', { class: 'fp-file', 'aria-hidden': 'true' }, h('img', { src: `/media/talk/thumb.jpg${ASSET_V}`, alt: '', loading: 'lazy' }), h('span', { class: 'segs' }, Array.from({ length: 12 }, (_, i) => h('i', { class: i < 8 ? 'on' : '' }))))),
        step(2, talk.speech, h('p', { class: 'fp-hint', text: t('lpHint') })),
        step(3, h('div', { class: 'fp-fan', 'aria-hidden': 'true' }, [2, 3, 1].map((n) => h('img', { src: `/media/talk/r${n}.jpg${ASSET_V}`, alt: '', loading: 'lazy' }))))),
      h('div', { class: 'fp-two' },
        h('div', { class: 'card fp-watch', id: 'watch' }, explainerVideo(), h('p', { text: t('lpFacts') })),
        h('div', { class: 'card fp-camp', id: 'clippers' }, h('h3', { text: t('clipTitle') }), h('p', { text: t('clipLead') }),
          h('ul', { class: 'rules' }, ['clipOkSource', 'clipOkLength', 'clipOkWords', 'clipOkTags'].map((k) => h('li', {}, icon('check'), h('span', { text: t(k) })))),
          h('a', { class: 'fp-more', href: `/${state.locale === 'ar' ? 'ar' : 'en'}/clipping-campaigns`, text: t('clipGuide') })))),
    priceList(),
    h('section', { class: 'fp-sec', id: 'questions' }, h('h2', { text: t('faqTitle') }),
      h('div', { class: 'fp-faq' }, ['faq7', 'faq1', 'faq2', 'faq3', 'faq5', 'faq4'].map((k) => h('details', { class: 'card' }, h('summary', {}, h('span', { text: t(k) }), icon('plus')), h('p', { text: t(k + 'a') }))))),
    h('section', { class: 'fp-end' }, h('div', { class: 'card jewel fp-last' }, h('h2', { text: t('lpEnd') }), h('p', { text: t('lpEndSub') }), heroTry()), signin)));
}

// ---- Trying the site without signing in: one real video, up to two reels ----
async function loadTrial() { state.trial = await api('/api/try'); }
const trialText = (k) => t(k).replace('{m}', state.trial?.minutes).replace('{r}', counted(state.trial?.reels, 'ريل', 'ريلين', 'ريلز', 'ريل')).replace('{h}', state.trial?.hours);

async function renderTry() {
  await loadTrial();
  const id = state.trial?.projectId;
  const data = id ? await api(`/api/projects/${id}`).catch((e) => { if (e.status === 404) return null; throw e; }) : null;
  if (location.hash !== '#/try') return;
  const status = data?.project.status ?? 'draft';
  const busy = IN_FLIGHT.includes(status);
  const reels = data?.clips ?? [];
  const failed = data?.jobs[0]?.status === 'failed' ? data.jobs[0].error_code : null;
  const made = status === 'completed' || reels.some((c) => c.renders.length);

  const save = h('aside', { class: 'try-save' },
    h('div', {}, h('h2', { text: t('trySave') }), h('p', { text: t('trySaveSub') })),
    h('a', { class: 'btn lg glow', href: '#/login', text: t('trySaveBtn') }));
  const head = (title, sub) => h('header', { class: 'try-head' }, h('h1', { text: title }), h('p', { class: 'lead', text: sub }));
  let body;
  if (busy && !reels.some((c) => c.renders.length)) {
    body = [head(t('tryWork'), t('tryBack')), h('div', { class: 'try-pane' }, stepper(status, data.jobs[0]?.progress, data.queue))];
  } else if (made) {
    const url = (c, a, end) => `/api/projects/${id}/clips/${c.id}/download?aspectRatio=${encodeURIComponent(a)}${end}`;
    body = [head(t('tryReady'), reels.length ? t('disclaimer') : t('tryNoReels')),
      busy ? h('div', { class: 'try-pane' }, stepper(status, data.jobs[0]?.progress, data.queue)) : null,
      h('div', { class: 'try-reels' }, reels.map((c) => {
        const r = c.renders[0];
        return h('article', { class: 'try-reel' },
          h('div', { class: 'reel-media r-9x16' }, r ? h('video', { src: url(c, r.aspectRatio, '&inline=1'), controls: true, playsinline: true, preload: 'metadata', poster: r.cover ? coverUrl(id, c.id, r.aspectRatio) : null })
            : h('div', { class: 'ph-state' }, h('span', { class: 'spinner' }), h('span', { text: t('reelPreparing') }))),
          h('div', { class: 'try-info' }, scoreRing(c.score), h('h2', { text: c.hook_text || c.title || '' }),
            c.rationale ? h('p', { class: 'muted', text: c.rationale }) : null,
            c.score_breakdown ? scoreBars(c.score_breakdown) : null,
            r ? h('a', { class: 'btn', href: url(c, r.aspectRatio, ''), text: `⬇ ${t('downloadReel')}` }) : null));
      })), save];
  } else if (!id && !state.trial?.open) {
    body = [head(t('tryTitle'), errorText('TRY_FULL')), save];
  } else {
    body = [head(t('tryTitle'), t('trySub')), failed ? h('div', { class: 'alert soft-fail', role: 'alert' }, icon('info'), h('span', { text: errorText(failed) })) : null, tryForm(data?.source, failed === 'SOURCE_BLOCKED_BY_PLATFORM')];
  }
  const watching = [...$app.querySelectorAll('video')].some((v) => !v.paused);
  if (!(watching && state.pollTimer)) {
    show(h('div', { class: 'landing try' }, body));
  }
  clearTimeout(state.pollTimer);
  state.pollTimer = busy ? setTimeout(() => location.hash === '#/try' && renderTry().catch(fail), 4000) : null;
}

/** YouTube, Instagram and Facebook usually refuse our server: say so while the link is typed, not after a failed try. */
function platformWarning(input, toFile) {
  const box = h('div', { class: 'alert soft-fail', role: 'status', hidden: true }, icon('info'),
    h('div', { class: 'stack' }, h('span', { text: t('linkWarn') }), h('button', { class: 'btn sm', type: 'button', text: `⬆ ${t('uploadInstead')}`, onclick: toFile })));
  const check = () => { box.hidden = !/^\s*(https?:\/\/)?([\w-]+\.)?(youtube\.com|youtu\.be|instagram\.com|facebook\.com|fb\.watch)\//i.test(input.value); };
  input.addEventListener('input', check); check();
  return box;
}

function tryForm(source, refused) {
  const link = h('input', { id: 'try-link', class: 'ltr', type: 'url', inputmode: 'url', placeholder: t('tryPh'), value: state.tryLink || (refused ? '' : source?.source_url) || '', 'aria-describedby': 'try-link-hint' });
  state.tryLink = '';
  if (!refused) keepLink(link, 'try');
  const file = h('input', { type: 'file', accept: 'video/*', class: 'hidden', tabindex: '-1' });
  const rights = h('input', { type: 'checkbox', id: 'try-rights' });
  const hint = h('small', { text: t('txDropHint') });
  let picked = null, projectId = null; // one project for the whole form: stopping and starting again must not use up the visitor's tries
  const take = (f) => { if (!f) return; picked = f; hint.textContent = `${f.name} · ${Math.max(1, Math.round(f.size / 1048576))} MB`; drop.classList.add('picked'); link.value = ''; };
  const drop = h('div', { class: 'dropzone', role: 'button', tabindex: '0', onclick: () => file.click(), onkeydown: (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); file.click(); } } },
    h('div', { class: 'drop-art', 'aria-hidden': 'true' }, h('i'), h('i'), h('span', {}, icon('upload'))),
    h('strong', { class: 'drop-idle', text: t('dropTitle') }), h('strong', { class: 'drop-now', text: t('dropRelease') }), hint,
    h('div', { class: 'drop-bar', 'aria-hidden': 'true' }, h('b')));
  file.addEventListener('change', () => take(file.files[0]));
  drop.addEventListener('dragover', (ev) => { ev.preventDefault(); drop.classList.add('drag'); });
  drop.addEventListener('dragleave', (ev) => { if (!drop.contains(ev.relatedTarget)) drop.classList.remove('drag'); });
  drop.addEventListener('drop', (ev) => { ev.preventDefault(); drop.classList.remove('drag'); take(ev.dataTransfer.files[0]); });
  link.addEventListener('input', () => { if (link.value) { picked = null; file.value = ''; drop.classList.remove('picked'); hint.textContent = t('txDropHint'); } });
  if (state.tryFile) { take(state.tryFile); state.tryFile = null; } // picked on the first page
  const note = h('p', { class: 'try-note', role: 'status', text: trialText('tryNote') });
  const go = h('button', { class: 'btn lg glow', type: 'submit', text: t('tryGo') });
  return h('form', { class: 'try-pane', novalidate: true, onsubmit: async (ev) => {
    ev.preventDefault();
    let url = null;
    if (!picked && !(url = readLink(link))) return;
    if (!rights.checked) return askRights(rights);
    if (picked && picked.size > state.trial.maxUploadMb * 1048576) return toast(errorText('FILE_TOO_LARGE'), true);
    go.disabled = true;
    try {
      projectId ??= (await api('/api/try', { method: 'POST', body: { locale: state.locale } })).projectId;
      if (!state.user) state.user = (await api('/api/me')).user;
      if (picked) {
        const fd = new FormData();
        fd.append('rightsConfirmed', 'true'); // must precede the file part
        fd.append('file', picked);
        await uploadForm(`/api/projects/${projectId}/source/upload`, fd, (f, left) => { drop.classList.add('sending'); drop.style.setProperty('--p', `${Math.round(f * 100)}%`); note.textContent = uploadText(f, left); }, drop);
      } else await api(`/api/projects/${projectId}/source/url`, { method: 'POST', body: { url, rightsConfirmed: true } });
      await api(`/api/projects/${projectId}/process`, { method: 'POST', headers: { 'Idempotency-Key': `process-${crypto.randomUUID()}` } });
      if (location.hash === '#/try') await renderTry();
    } catch (e) { fail(e); go.disabled = false; drop.classList.remove('sending'); note.textContent = e.message === 'UPLOAD_STOPPED' ? trialText('tryNote') : errorText(e.message); }
  } },
    drop, file, h('small', { class: 'faint', text: t('fastTip') }),
    h('label', { class: 'field', for: 'try-link' }, h('span', { text: t('tryLink') }), link, h('small', { class: 'faint', id: 'try-link-hint', text: t('sourceUrlHint') })), platformWarning(link, () => file.click()),
    h('label', { class: 'check', for: 'try-rights' }, rights, h('span', { text: t('rightsConfirm') })),
    go, note);
}

const PRICE_HOURS = [5, 10, 15, 20, 25, 35, 45, 60, 80, 100, 150, 200, 300, 400];

/** Every price and its main limits, before anyone signs in: say how much video you have, or press a plan. */
function priceList() {
  if (!state.prices) return null;
  const paid = [['starter', 'ps'], ['pro', 'pp'], ['business', 'pb'], ['agency', 'pa'], ['company', 'pc'], ['max', 'pm']].map(([tier, k]) => ({ tier, k, el: null }));
  const price = (n) => h('span', { class: 'price' }, h('b', { class: 'ltr', text: `$${n}` }), h('span', { text: t('perMonth') }));
  const words = (k) => [h('strong', { text: k.name }), ...k.limits.map((l) => h('span', { text: t(l) }))];
  const find = state.planHours ? planFinder(paid) : null;
  paid.forEach((p) => { p.el = h('button', { class: 'card fp-plan', type: 'button', onclick: () => find?.go(p.tier) }, ...words({ name: t(PAID_PLANS[p.tier]), limits: [`${p.k}1`, `${p.k}2`] }), price(state.prices[p.tier])); });
  find?.draw();
  return h('section', { id: 'prices', class: 'fp-sec' }, h('h2', { text: t('plansTitle') }), h('p', { class: 'fp-sub', text: t('plansSub') }),
    h('div', { class: 'fp-prices' }, find?.el, h('div', { class: 'fp-plans' }, h('div', { class: 'card fp-plan free' }, ...words({ name: t('planFreeName'), limits: ['pf1', 'pf2'] }), price(0)), paid.map((p) => p.el))), h('p', { class: 'fp-sub fp-pay', text: t('plansPay') }));
}

/** The slider: the smallest plan that covers the hours picked lights up in the list. */
function planFinder(paid) {
  const hours = h('output', { class: 'ltr', for: 'plan-hours' }), name = h('h3'), price = h('b', { class: 'ltr' });
  const slider = h('input', { id: 'plan-hours', type: 'range', min: 0, max: PRICE_HOURS.length - 1, step: 1, value: 2 });
  const draw = () => {
    const need = PRICE_HOURS[Number(slider.value)];
    const fit = paid.find((p) => state.planHours[p.tier] >= need) ?? paid.at(-1);
    hours.textContent = String(need);
    name.textContent = t(PAID_PLANS[fit.tier]);
    price.textContent = `$${state.prices[fit.tier]}`;
    slider.style.setProperty('--at', `${(Number(slider.value) / (PRICE_HOURS.length - 1)) * 100}%`);
    slider.setAttribute('aria-valuetext', `${need}, ${name.textContent}, ${price.textContent}`);
    paid.forEach((p) => { p.el.classList.toggle('fit', p === fit); p.el.setAttribute('aria-pressed', String(p === fit)); });
  };
  slider.addEventListener('input', draw);
  const go = (tier) => { const i = PRICE_HOURS.findLastIndex((n) => n <= state.planHours[tier]); slider.value = String(i); draw(); };
  return { draw, go, el: h('div', { class: 'card jewel fp-pickplan' }, h('label', { for: 'plan-hours', text: t('planFind') }), hours, slider,
    h('p', { text: t('planFits') }), name, h('div', { class: 'price' }, price, h('span', { text: t('perMonth') })), h('a', { class: 'btn lg', href: '#/login', text: t('getStarted') })) };
}

function loadScript(src) {
  return new Promise((resolve, reject) => {
    if (document.querySelector(`script[src="${src}"]`)) return resolve();
    const s = document.createElement('script');
    s.src = src; s.async = true; s.onload = resolve; s.onerror = reject;
    document.head.append(s);
  });
}

// Caption look: five fonts (files in /fonts/captions, same ones the video renderer uses) and white or black text.
const CAPTION_FONT_KEYS = [['sans', 'fontSans'], ['ruqaa', 'fontRuqaa'], ['kufi', 'fontKufi'], ['amiri', 'fontAmiri'], ['bold', 'fontBold']];
let captionPickerSeq = 0;
function captionStylePicker(font = 'sans', color = 'white', look = 'plain') {
  const id = ++captionPickerSeq;
  const preview = h('div', { class: 'cap-preview', 'aria-hidden': 'true' },
    h('span', {}, t('captionSample').split(' ').flatMap((w, i) => [i ? ' ' : null, h('span', { class: i === 1 ? 'lit' : '', text: w })])));
  const paint = () => {
    const f = el.querySelector(`input[name="cf${id}"]:checked`)?.value || 'sans';
    const c = el.querySelector(`input[name="cc${id}"]:checked`)?.value || 'white';
    preview.dataset.font = f; preview.dataset.color = c;
    preview.dataset.look = el.querySelector(`input[name="cl${id}"]:checked`)?.value || 'plain';
  };
  const radio = (name, value, checked, label, extra = {}) =>
    h('label', { class: 'choice-opt' }, h('input', { type: 'radio', name, value, checked, onchange: paint }), h('span', { ...extra, text: label }));
  const el = h('div', { class: 'cap-style span-all' },
    h('fieldset', { class: 'choice' }, h('legend', { text: t('captionStyleLabel') }),
      h('div', { class: 'choice-row' }, [['highlight', 'styleHighlight'], ['single', 'styleSingle'], ['plain', 'stylePlain']].map(([v, k]) => radio(`cl${id}`, v, v === look, t(k))))),
    h('fieldset', { class: 'choice' }, h('legend', { text: t('captionFontLabel') }),
      h('div', { class: 'choice-row' }, CAPTION_FONT_KEYS.map(([v, k]) => radio(`cf${id}`, v, v === font, t(k), { class: `cap-font-${v}` })))),
    h('fieldset', { class: 'choice' }, h('legend', { text: t('captionColorLabel') }),
      h('div', { class: 'choice-row' }, radio(`cc${id}`, 'white', color !== 'black', t('colorWhite')), radio(`cc${id}`, 'black', color === 'black', t('colorBlack')))),
    preview);
  paint();
  return { el, value: () => ({ captionFont: preview.dataset.font, captionColor: preview.dataset.color, captionStyle: preview.dataset.look }) };
}

function framingSelect(value) {
  return h('select', {}, [['fill', 'framingFill'], ['blur', 'framingBlur'], ['split', 'framingSplit'], ['fit', 'framingFit']]
    .map(([v, k]) => h('option', { value: v, text: t(k), selected: (value || 'fill') === v })));
}

const logoSelect = (value) => h('select', {}, [['tr', 'logoTR'], ['tl', 'logoTL'], ['off', 'logoOff']].map(([v, k]) => h('option', { value: v, text: t(k), selected: v === value })));

/** Any picture the user picks, as a small PNG (empty edges trimmed, see-through parts kept). */
async function logoPng(file) {
  const img = await createImageBitmap(file).catch(() => { throw new Error('LOGO_INVALID'); });
  const canvas = document.createElement('canvas'), ctx = canvas.getContext('2d', { willReadFrequently: true });
  const draw = (sx, sy, sw, sh, side) => {
    const k = Math.min(1, side / Math.max(sw, sh));
    canvas.width = Math.max(8, Math.round(sw * k)); canvas.height = Math.max(8, Math.round(sh * k));
    ctx.drawImage(img, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
  };
  draw(0, 0, img.width, img.height, 400);
  const { data, width, height } = ctx.getImageData(0, 0, canvas.width, canvas.height);
  let x0 = width, y0 = height, x1 = -1, y1 = -1;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (data[(y * width + x) * 4 + 3] > 8) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  if (x1 < 0) throw new Error('LOGO_INVALID');
  const k = img.width / width;
  for (const side of [600, 400, 240]) {
    draw(x0 * k, y0 * k, (x1 - x0 + 1) * k, (y1 - y0 + 1) * k, side);
    const png = canvas.toDataURL('image/png').split(',')[1];
    if (png.length < 780_000) return png;
  }
  throw new Error('LOGO_INVALID');
}

/** The user's own logo for their reels. */
function logoCard() {
  const has = state.user.hasLogo;
  const pick = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', class: 'sr-only', id: 'logo-file', onchange: async () => {
    if (!pick.files[0]) return;
    try { await api('/api/me/logo', { method: 'PUT', body: { png: await logoPng(pick.files[0]) } }); state.user.hasLogo = true; toast(`✓ ${t('saved')}`); renderSettings(); } catch (e) { fail(e); }
  } });
  return h('div', { class: 'card span-2 logo-card' },
    h('div', { class: 'logo-view' }, has ? h('img', { src: `/api/me/logo?${Date.now()}`, alt: t('logoTitle') }) : icon('image')),
    h('div', { class: 'logo-copy' }, h('h2', { text: t('logoTitle') }), h('p', { class: 'muted', text: t('logoSub') }),
      h('div', { class: 'row' }, pick, h('label', { class: `btn sm${has ? ' secondary' : ''}`, for: 'logo-file', text: t(has ? 'logoChange' : 'logoPick') }),
        has ? h('button', { class: 'btn ghost sm', type: 'button', text: t('logoRemove'), onclick: async () => {
          try { await api('/api/me/logo', { method: 'DELETE' }); state.user.hasLogo = false; renderSettings(); } catch (e) { fail(e); }
        } }) : null)));
}

/** Export quality, up to what the server can make (4K appears by itself on a stronger server). */
function qualitySelect(value) {
  const max = state.user?.limits?.maxQuality || 1080;
  const chosen = Math.min(Number(value) || 1080, max);
  return h('select', {}, [['2160', 'quality4k'], ['1080', 'qualityHd'], ['720', 'qualityFast']].filter(([v]) => Number(v) <= max)
    .map(([v, k]) => h('option', { value: v, text: t(k), selected: Number(v) === chosen })));
}

// ---------------- home + projects ----------------
const loadDefaults = () => { try { return JSON.parse(localStorage.getItem('clipora.defaults') || '{}'); } catch { return {}; } };

/** A reel's cover image: one frame from the reel itself (shown as the video's poster, or downloaded as a JPEG). */
const coverUrl = (projectId, clipId, aspect, download) =>
  `/api/projects/${projectId}/clips/${clipId}/cover?aspectRatio=${encodeURIComponent(aspect)}${download ? '&download=1' : ''}`;
const coverBtn = (projectId, clipId, aspect) =>
  h('a', { class: 'btn ghost sm', href: coverUrl(projectId, clipId, aspect, true), text: `🖼 ${t('downloadCover')}` });

function projectCard(p) {
  const st = p.status === 'completed' ? 'done' : p.status === 'failed' ? 'failed' : IN_FLIGHT.includes(p.status) ? 'busy' : 'draft';
  return h('a', { class: `project-card st-${st}`, href: p.purpose === 'text' && !p.clip_count ? `#/t/${p.id}` : `#/p/${p.id}` },
    h('div', { class: `project-thumb${p.cover ? ' has-cover' : ''}` },
      p.cover ? h('img', { class: 'cover-img', src: coverUrl(p.id, p.cover.clipId, p.cover.aspectRatio), alt: '', loading: 'lazy', decoding: 'async',
        onerror: (ev) => { ev.target.closest('.project-thumb')?.classList.remove('has-cover'); ev.target.remove(); } }) : null,
      statusBadge(p.status), h('span', { text: p.status === 'completed' ? (p.purpose === 'text' && !p.clip_count ? '📝' : '🎬') : IN_FLIGHT.includes(p.status) ? '⏳' : p.status === 'failed' ? '⚠️' : '📁' })),
    h('div', { class: 'project-body' },
      h('h3', { text: p.title }),
      h('div', { class: 'meta' }, h('span', { text: p.purpose === 'text' && !p.clip_count ? t('navText') : t('reelsN').replace('{n}', p.clip_count) }), h('span', { text: fmtDate(p.updated_at || p.created_at) })),
      h('span', { class: 'card-open', text: t('openProject') })));
}

/** A project with the user's own default settings; returns its id. */
async function createProject(title) {
  const d = loadDefaults();
  const settings = { outputLanguage: state.locale };
  // Impossible numbers saved by an older version are left out, so the server's own defaults apply.
  const within = (k, lo, hi) => Number.isInteger(d[k]) && d[k] >= lo && d[k] <= hi;
  if (within('minDuration', 5, 180) && within('maxDuration', 10, 300) && d.minDuration < d.maxDuration) Object.assign(settings, { minDuration: d.minDuration, maxDuration: d.maxDuration });
  if (within('targetCount', 1, 20)) settings.targetCount = d.targetCount;
  for (const k of ['aspectRatio', 'captionLanguage', 'captionFont', 'captionColor', 'framing', 'quality']) if (typeof d[k] === 'string') settings[k] = d[k];
  for (const k of ['captions', 'autoExport']) if (typeof d[k] === 'boolean') settings[k] = d[k];
  settings.tighten = d.tighten !== false;
  settings.captionStyle = d.captionStyle ?? 'highlight';
  settings.logo = d.logo ?? (state.user?.hasLogo ? 'tr' : 'off');
  return (await api('/api/projects', { method: 'POST', body: { title, settings } })).project.id;
}

function newProjectCard() {
  const title = h('input', { placeholder: t('projectTitle'), 'aria-label': t('projectTitle'), maxlength: '200' });
  const create = async () => {
    if (!title.value.trim()) { toast(t('needName'), true); return flagEmpty(title); }
    try {
      location.hash = `#/p/${await createProject(title.value.trim())}`;
    } catch (e) { fail(e); }
  };
  title.addEventListener('keydown', (ev) => ev.key === 'Enter' && create());
  return h('div', { class: 'card create-card' },
    h('div', { class: 'card-title' }, h('div', { class: 'row' }, h('div', { class: 'section-icon', text: '＋' }),
      h('div', {}, h('h2', { text: t('createProject') }), h('div', { class: 'sub', text: t('createSub') })))),
    h('div', { class: 'new-project' }, title, h('button', { class: 'btn', text: `＋ ${t('createProject')}`, onclick: create })));
}

// The home page is one set of cards; each design places them in its own order (--areas in skins.css).
const cardHead = (title, href, more) => h('header', {}, h('h2', { text: title }), href ? h('a', { href, text: more }) : null);
const smallEmpty = (text, href, label) => h('div', { class: 'small-empty' }, h('p', { text }), href ? h('a', { class: 'btn secondary sm', href, text: label }) : null);

/** Give a video from the home page: it opens a project with the file or the link already in place. */
function newVideoCard() {
  const file = h('input', { type: 'file', accept: 'video/*', class: 'hidden', tabindex: '-1', 'aria-hidden': 'true' });
  const link = h('input', { type: 'url', class: 'ltr', placeholder: t('fpLink'), 'aria-label': t('sourceUrl') });
  let going = false;
  const start = async (given) => {
    if (going) return;
    going = true;
    try {
      const id = await createProject((given.file?.name.replace(/\.[^.]+$/, '') || `${t('dockNew')} ${fmtDate(Date.now())}`).slice(0, 200));
      state.incoming = { id, ...given };
      location.hash = `#/p/${id}`;
    } catch (e) { going = false; fail(e); }
  };
  file.addEventListener('change', () => file.files[0] && start({ file: file.files[0] }));
  const drop = h('div', { class: 'dropzone', role: 'button', tabindex: '0', onclick: () => file.click(), onkeydown: (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); file.click(); } },
    ondragover: (ev) => { ev.preventDefault(); drop.classList.add('drag'); }, ondragleave: (ev) => { if (!drop.contains(ev.relatedTarget)) drop.classList.remove('drag'); },
    ondrop: (ev) => { ev.preventDefault(); drop.classList.remove('drag'); if (ev.dataTransfer.files[0]) start({ file: ev.dataTransfer.files[0] }); } },
    h('span', { class: 'round big', 'aria-hidden': 'true' }, icon('upload')), h('strong', { text: t('dropTitle') }), h('small', { text: t('dropHint') }));
  return h('section', { class: 'card new' }, cardHead(t('dockNew')), drop, file,
    h('form', { class: 'paste', novalidate: true, onsubmit: (ev) => { ev.preventDefault(); const url = readLink(link); if (url) start({ link: url }); } },
      icon('link'), link, h('button', { class: 'btn sm', type: 'submit', text: t('pasteGo') })), platformWarning(link, () => file.click()));
}

/** The project that matters now: the one being worked on, else the one with the strongest opening, else the last touched. */
function leadCard(p, best) {
  if (!p) return h('section', { class: 'card jewel lead' }, h('div', { class: 'lt' }, h('h2', { text: t('noProjects') }), h('ol', { class: 'lead-how' }, [1, 2, 3].map((n) => h('li', {}, h('i', { text: String(n) }), h('span', { text: t(`step${n}`) })))),
    h('div', { class: 'acts' }, h('a', { class: 'btn', href: '#/new', text: t('dockNew') }))));
  const at = p.status === 'completed' ? STAGES.length : STAGES.findIndex(([, list]) => list.includes(p.status));
  const top = best?.project_id === p.id ? best : null;
  const power = top && (top.hook_score ?? top.score) != null ? Math.round(Number(top.hook_score ?? top.score)) : null;
  return h('section', { class: 'card jewel lead' }, h('div', { class: 'lt' },
    h('span', { class: 'chip' }, h('i', { 'aria-hidden': 'true' }), t(`status_${p.status}`)),
    h('h2', { dir: 'auto', text: p.title }),
    h('p', { class: 'facts' }, p.duration ? h('span', { title: t('duration') === 'duration' ? '' : t('duration') }, icon('clock'), h('span', { class: 'ltr', text: fmtTime(p.duration) })) : null,
      p.clip_count ? h('span', {}, icon('film'), t('reelsN').replace('{n}', p.clip_count)) : null),
    top ? h('p', { class: 'said' }, h('span', { text: `${t('bestHook')}: ` }), h('b', { dir: 'auto', text: top.hook_text || top.title || '' })) : null,
    at < 0 ? h('p', { class: 'said', text: p.status === 'draft' ? t('draftHint') : '' })
      : h('ol', { class: 'stages' }, STAGES.map(([key], i) => h('li', { class: i < at ? 'd' : i === at ? 'c' : '' }, h('i', {}, i < at ? icon('check') : null), h('span', { text: t(`stage_${key}`) })))),
    h('div', { class: 'acts' }, h('a', { class: 'btn', href: `#/p/${p.id}`, text: t('openProject') }), h('a', { class: 'btn ghost', href: '#/projects', text: t('viewAll') }))),
  power == null ? null : gauge(power / 100, String(power), t('hookPower')));
}

/** A line through real counts; nothing is drawn when there is not enough to show. */
function spark(values) {
  const max = Math.max(...values), min = Math.min(...values);
  if (values.length < 3 || max === min) return null;
  return draw(`<svg class="spark" viewBox="0 0 80 27" preserveAspectRatio="none" aria-hidden="true"><polyline points="${values.map((v, i) => `${(i * 78 / (values.length - 1) + 1).toFixed(1)},${(25 - 22 * (v - min) / (max - min)).toFixed(1)}`).join(' ')}"/></svg>`);
}

/** What is left of the plan; an account without limits sees how many of its reels are ready. */
function usageCard(ready, total) {
  const l = state.user.limits ?? {}, one = (n) => String(Math.round(n * 10) / 10);
  const [title, used, of, note] = state.user.isOwner || (l.monthlyMinutes == null && l.dailyProcessing == null) ? [t('useReels'), ready, total, t('useReady')]
    : l.monthlyMinutes != null ? [t('useHours'), l.minutesUsed / 60, l.monthlyMinutes / 60, t('monthLeft').replace('{m}', String(Math.max(0, l.monthlyMinutes - l.minutesUsed)))]
    : [t('useToday'), l.usedToday, l.dailyProcessing, allowance()?.querySelector('span')?.textContent ?? ''];
  return h('section', { class: 'card use' }, cardHead(title, '#/plans', t('navPlans')), gauge(of ? used / of : 0, one(used), t('ofN').replace('{n}', one(of))), h('p', { class: 'use-note', text: note }));
}

/** The last seven days: how many projects moved on each. */
function weekCard(projects) {
  const key = (d) => new Date(d).toDateString();
  const perDay = projects.reduce((m, p) => m.set(key(p.updated_at || p.created_at), (m.get(key(p.updated_at || p.created_at)) || 0) + 1), new Map());
  const days = Array.from({ length: 7 }, (_, i) => { const d = new Date(); d.setDate(d.getDate() - 6 + i); return [d, perDay.get(d.toDateString()) || 0]; });
  const top = Math.max(1, ...days.map(([, n]) => n));
  return h('section', { class: 'card wk' }, h('header', {}, h('h2', { text: t('yourWeek') }), h('span', { class: 'chip', text: `${days.reduce((n, d) => n + d[1], 0)} ${t('kpiProjects')}` })),
    h('ol', { class: 'week' }, days.map(([d, n], i) => h('li', { class: i === 6 ? 'now' : '' }, h('span', { class: 'bar' }, h('i', { style: `height:${n ? Math.max(14, n / top * 100) : 5}%` })), h('b', { text: String(n) }),
      h('small', { text: d.toLocaleDateString(state.locale, { weekday: 'short' }).replace(/^ال/, '') })))));
}

function readyReels(clips) {
  return h('section', { class: 'card rl' }, cardHead(t('reelsTitle'), clips.length ? '#/clips' : null, t('viewAll')),
    clips.length ? h('div', { class: 'reel-row' }, clips.slice(0, 4).map((c) => {
      const cover = c.renders.find((r) => r.cover && r.aspectRatio === '9:16') ?? c.renders.find((r) => r.cover), file = c.renders[0], words = c.hook_text || c.title || '';
      return h('article', {}, h('a', { class: `ph${cover ? '' : ' plain'}`, href: `#/p/${c.project_id}`, 'aria-label': words },
        cover ? h('img', { src: coverUrl(c.project_id, c.id, cover.aspectRatio), alt: '', loading: 'lazy', decoding: 'async', onerror: (ev) => { ev.target.parentElement.classList.add('plain'); ev.target.remove(); } }) : null,
        c.score == null ? null : h('span', { class: 'sc ltr', text: String(Math.round(Number(c.score))) }), h('span', { class: 'cap', dir: 'auto', text: words })),
      h('p', {}, h('span', { class: 'ltr', text: fmtTime(Number(c.end_time) - Number(c.start_time)) }),
        file ? h('a', { class: 'round', href: `/api/projects/${c.project_id}/clips/${c.id}/download?aspectRatio=${encodeURIComponent(file.aspectRatio)}`, 'aria-label': `${t('downloadReel')}: ${words}` }, icon('download')) : null));
    })) : smallEmpty(t('noClipsYet')));
}

async function renderHome() {
  const none = (k) => () => ({ [k]: [] });
  const [{ projects: recent, counts, totalClips }, { clips, best, ready }, { campaigns }, { projects: texts }] = await Promise.all([
    api('/api/projects?limit=20'), api('/api/clips?limit=4'), api('/api/campaigns?limit=3').catch(none('campaigns')), api('/api/projects?limit=2&purpose=text').catch(none('projects'))]);
  const [busy, failed] = await Promise.all([
    counts.busy ? api('/api/projects?status=busy&limit=10').then((r) => r.projects) : [],
    counts.failed ? api('/api/projects?status=failed&limit=1').then((r) => r.projects) : [],
  ]);
  const reelProjects = recent.filter((p) => p.purpose !== 'text');
  const lead = busy[0] ?? reelProjects.find((p) => p.id === best?.project_id) ?? reelProjects[0];
  const made = reelProjects.slice(0, 8).reverse();

  show(
    h('div', { class: 'hello' },
      h('div', {}, h('h1', { text: t('homeTitle') }), h('p', { text: t('homeSub') })),
      allowance(), h('a', { class: 'btn', href: '#/new' }, icon('plus'), h('span', { text: t('dockNew') }))),
    failed.length ? h('div', { class: 'alert' },
      h('span', { text: `⚠️ ${t('someFailed')} ` }),
      h('button', { class: 'btn ghost sm', type: 'button', text: t('askWhy'), onclick: () => openAssistant(t('whyFailedPrompt').replace('{title}', failed[0].title)) })) : null,
    h('div', { class: 'home' },
      leadCard(lead, best), newVideoCard(),
      h('div', { class: 'kpis' }, [[totalClips, 'kpiClips', '#/clips', 'film', made.map((p) => p.clip_count)], [counts.all, 'kpiProjects', '#/projects', 'folder', []], [counts.busy, 'kpiBusy', '#/projects?f=busy', 'clock', []], [counts.completed, 'kpiDone', '#/projects?f=completed', 'check', []]].map(([n, k, href, ic, line], i) =>
        h('a', { class: `card kpi k${i}`, href }, h('span', { class: 'lb' }, icon(ic), h('span', { text: t(k) })), h('b', { text: n }), spark(line)))),
      readyReels(clips), weekCard(recent), usageCard(ready, totalClips),
      h('section', { class: 'card cm' }, cardHead(t('navCampaigns'), campaigns.length ? '#/campaigns' : null, t('viewAll')),
        campaigns.length ? h('ul', { class: 'lines' }, campaigns.map((c) => h('li', {}, icon('target'), h('a', { href: `#/campaigns/${c.id}` }, h('b', { dir: 'auto', text: c.name }), h('small', { text: `${c.project_count} ${t('campProjects')}` })))))
          : smallEmpty(t('campaignsEmpty'), '#/campaigns/new', t('campNew'))),
      h('section', { class: 'card tx' }, cardHead(t('navText'), texts.length ? '#/text' : null, t('viewAll')),
        texts.length ? h('ul', { class: 'lines' }, texts.map((p) => h('li', {}, icon('text'), h('a', { href: `#/t/${p.id}` }, h('b', { dir: 'auto', text: p.title }), h('small', { text: t(`status_${p.status}`) })))))
          : smallEmpty(t('txHomeSub'), '#/text', t('txStart')))),
    h('section', { class: 'home-block' },
      h('div', { class: 'card-title' }, h('h2', { text: t('recentProjects') }), h('a', { class: 'btn ghost sm', href: '#/projects', text: t('viewAll') })),
      recent.length ? h('div', { class: 'projects' }, recent.slice(0, 4).map(projectCard)) : h('div', { class: 'empty' }, h('p', { text: t('noProjects') }))),
    h('section', { class: 'home-block' },
      h('div', { class: 'card-title' }, h('h2', { text: t('tipsTitle') })),
      h('ul', { class: 'tips' }, ['tip1', 'tip2', 'tip3', 'tip4'].map((k) => h('li', { text: t(k) })))));
}

async function renderAllClips() {
  const first = await api('/api/clips?limit=20');
  const { clips } = first;
  const url = (c, a, inline) => `/api/projects/${c.project_id}/clips/${c.id}/download?aspectRatio=${encodeURIComponent(a)}${inline ? '&inline=1' : ''}`;
  const ready = first.ready;
  const clipCard = (c) => {
    const shown = c.renders.find((r) => r.aspectRatio === '9:16')?.aspectRatio ?? c.renders[0]?.aspectRatio;
    const ratioClass = `r-${(shown || '9:16').replace(':', 'x')}`;
    const durationSec = Math.round(Number(c.end_time) - Number(c.start_time));
    return h('article', { class: 'reel' },
      shown
        ? h('div', { class: `reel-media ${ratioClass}` }, h('video', { src: url(c, shown, true), controls: true, preload: 'metadata', playsinline: true,
            poster: c.renders.find((r) => r.aspectRatio === shown)?.cover ? coverUrl(c.project_id, c.id, shown) : null }))
        : h('div', { class: `reel-media placeholder ${ratioClass}` }, h('div', { class: 'ph-hook', text: c.hook_text || c.title || '' }),
            h('div', { class: 'ph-state' }, h('span', { text: t('reelNotExported') }))),
      h('div', { class: 'reel-info' },
        h('div', { class: 'reel-top' },
          h('div', { class: 'grow' },
            c.hook_text ? h('div', { class: 'hook-line' }, h('span', { class: 'hook-tag', text: `🎣 ${t('hookLabel')}` }), h('b', { text: c.hook_text })) : null,
            h('h3', { text: c.title || '' }),
            h('div', { class: 'chips' },
              h('a', { class: 'chip', href: `#/p/${c.project_id}`, text: `📁 ${c.project_title}` }),
              h('span', { class: 'chip', text: `${durationSec} ${t('seconds')}` }))),
          scoreRing(c.score)),
        h('div', { class: 'clip-actions' },
          shown ? h('a', { class: 'btn sm', href: url(c, shown), text: `⬇ ${t('downloadReel')} ${shown}` }) : null,
          shown && c.renders.find((r) => r.aspectRatio === shown)?.cover ? coverBtn(c.project_id, c.id, shown) : null,
          h('span', { class: 'grow' }),
          h('a', { class: 'btn ghost sm', href: `#/p/${c.project_id}`, text: t('openProject') }))));
  };
  const list = h('div', { class: 'reels slim' }, clips.map(clipCard));
  let offset = clips.length;
  const more = moreButton(async () => {
    const next = await api(`/api/clips?limit=20&offset=${offset}`);
    offset += next.clips.length;
    list.append(...next.clips.map(clipCard));
    return next.hasMore;
  }, first.hasMore);
  show(
    h('div', { class: 'page-head slim' },
      h('h1', { text: t('allClipsTitle') }),
      h('a', { href: '#/', class: 'btn ghost sm', text: backText() })),
    h('div', { class: 'card' },
      h('div', { class: 'card-title' },
        h('div', { class: 'row' }, h('div', { class: 'section-icon', text: '🎬' }),
          h('div', {}, h('h2', { text: `${t('kpiClips')} · ${first.total}` }), h('div', { class: 'sub', text: `${ready}/${first.total} ${t('reelsReady')}` })))),
      clips.length ? h('div', {}, list, more)
        : h('div', { class: 'empty' }, h('div', { class: 'big', text: '🎬' }), h('p', { text: t('noClipsYet') }),
            h('a', { class: 'btn', href: '#/projects', text: t('navProjects') }))));
}

/** Filter and search words carried by the projects address, e.g. #/projects?f=busy or #/projects?q=podcast */
function projectQuery() {
  const m = (location.hash || '').match(/^#\/projects\?(.*)$/);
  const p = new URLSearchParams(m ? m[1] : '');
  return { f: p.get('f') || 'all', q: (p.get('q') || '').slice(0, 200) };
}

async function renderProjectList({ f: initialFilter = 'all', q: words = '' } = {}) {
  const groups = ['all', 'busy', 'completed', 'failed', 'draft'];
  let filter = groups.includes(initialFilter) ? initialFilter : 'all';
  const search = h('input', { type: 'search', placeholder: t('searchProjects'), 'aria-label': t('searchProjects'), value: words });
  const grid = h('div');
  const chips = h('div', { class: 'chips' });
  let counts = null;
  let seq = 0;
  const query = (extra) => `/api/projects?limit=20&status=${filter}&q=${encodeURIComponent(search.value.trim())}${extra}`;
  const draw = async () => {
    const mine = ++seq;
    const page = await api(query(''));
    if (mine !== seq) return; // a newer search already answered
    counts = page.counts;
    chips.replaceChildren(...groups.map((g) => h('button', { type: 'button', class: `chip${filter === g ? ' on' : ''}`, 'aria-pressed': String(filter === g),
      onclick: () => { filter = g; draw().catch(fail); } }, h('span', { text: t('filter_' + g) }), h('span', { class: 'count', text: String(counts[g] ?? 0) }))));
    if (!page.projects.length) {
      grid.replaceChildren(h('div', { class: 'empty' }, h('div', { class: 'big', text: '🔎' }), h('p', { text: counts.all ? t('noMatches') : t('noProjects') })));
      return;
    }
    const list = h('div', { class: 'projects' }, page.projects.map(projectCard));
    const seen = new Set(page.projects.map((p) => p.id));
    let cursor = page.nextCursor;
    grid.replaceChildren(list, moreButton(async () => {
      const next = await api(query(`&cursor=${encodeURIComponent(cursor)}`));
      cursor = next.nextCursor;
      list.append(...next.projects.filter((p) => !seen.has(p.id) && seen.add(p.id)).map(projectCard));
      return next.hasMore;
    }, page.hasMore));
  };
  let timer;
  search.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(() => draw().catch(fail), 300); });
  await draw();
  show(
    h('div', { class: 'page-head' }, h('div', {}, h('h1', { text: t('navProjects') }), h('p', { text: t('projectsSub') }))),
    newProjectCard(),
    h('div', { class: 'card' }, h('div', { class: 'toolbar' }, chips, h('div', { class: 'grow-search' }, search)), grid));
}

// ---------------- project ----------------
const STAGES = [
  ['importing', ['queued', 'importing', 'validating']],
  ['transcribing', ['transcribing']],
  ['analyzing', ['analyzing']],
  ['exporting', ['rendering', 'quality_checking']],
  ['completed', ['completed']],
];

function stepper(status, progress, queue) {
  announce(t(`status_${status}`));
  const idx = STAGES.findIndex(([, list]) => list.includes(status));
  return h('div', {},
    h('div', { class: 'stepper' }, STAGES.map(([key], i) => {
      const cls = status === 'completed' || i < idx ? 'done' : i === idx ? 'current' : '';
      const fill = cls === 'done' ? 100 : cls === 'current' ? Math.max(8, Number(progress) || 0) : 0;
      return h('div', { class: `s ${cls}` }, h('i', {}, h('b', { style: `width:${fill}%` })), h('span', { text: t(`stage_${key}`) }));
    })),
    IN_FLIGHT.includes(status) ? h('div', { class: 'progress-line' },
      h('span', { text: status === 'queued' && queue ? `${t('status_queued')} — ${queue.ahead ? t('queueAhead').replace('{n}', queue.ahead) : t('queueNext')}` : t(`status_${status}`) }),
      h('span', { class: 'ltr', text: `${Number(progress) || 0}%` })) : null);
}

function scoreRing(score) {
  if (score == null) return h('span', { class: 'chip', text: t('handPicked') }); // cut by the user: the site did not judge it
  const v = Math.max(0, Math.min(100, Math.round(Number(score) || 0)));
  return h('div', { class: 'ring', style: `--v:${v}` }, h('div', {}, h('b', { text: v }), h('small', { text: t('score') })));
}

function scoreBars(b) {
  return h('div', { class: 'bars' }, ['hook', 'completeness', 'clarity', 'standalone'].map((k) => {
    const v = Math.max(0, Math.min(100, Math.round(Number(b[k]) || 0)));
    return h('div', { class: 'bar-row' },
      h('span', { text: t('bd_' + k) }),
      h('div', { class: 'bar' }, h('div', { class: 'bar-fill', style: `width:${v}%` })),
      h('span', { class: 'bar-value', text: String(v) }));
  }));
}

/** The saved settings the API accepts (optionally only some keys), so a partial save never drops the others. */
const SETTING_KEYS = ['minDuration', 'maxDuration', 'targetCount', 'outputLanguage', 'aspectRatio', 'captions', 'captionLanguage', 'captionFont', 'captionColor', 'captionStyle', 'framing', 'quality', 'autoExport', 'tighten', 'logo', 'campaign'];
const settingsFrom = (s, keys = SETTING_KEYS) => Object.fromEntries(keys.filter((k) => s[k] !== undefined && s[k] !== null).map((k) => [k, s[k]]));

// ---------------- Campaign Mode ----------------
/** Captions shown and downloaded use one general version (Facebook's rules are the loosest). */
const CAPTION_PLATFORM = 'facebook';
const PLATFORM_LIST = ['instagram', 'tiktok', 'youtube', 'x', 'facebook'];
const PLATFORM_NAME = { instagram: 'Instagram', tiktok: 'TikTok', youtube: 'YouTube Shorts', x: 'X', facebook: 'Facebook' };
const PLATFORM_MAX = { instagram: 2200, tiktok: 2200, youtube: 4900, x: 280, facebook: 5000 };
const platformLabel = (p) => h('span', { class: `plat plat-${p}` }, icon(p), h('span', { text: PLATFORM_NAME[p] }));
// X counts most non-Latin characters (and every link) as two.
const captionLength = (p, s) => p === 'x'
  ? Array.from(s.replace(/https?:\/\/\S+/g, 'x'.repeat(23))).reduce((n, ch) => n + (/[\u0000-\u10FF\u2000-\u200D\u2010-\u201F\u2032-\u2037]/.test(ch) ? 1 : 2), 0)
  : Array.from(s).length;
const youtubeVideoId = (url) => (String(url).match(/(?:youtu\.be\/|[?&]v=|\/shorts\/|\/live\/|\/embed\/)([\w-]{11})/) || [])[1] || null;
const postStatusBadge = (p) => h('span', { class: `badge ${p.status === 'published' ? 'completed' : p.status === 'failed' ? 'failed' : p.status === 'cancelled' ? 'expired' : 'busy'}`, text: t(`post_${p.status}`) });

/** Shows a caption with @accounts kept left-to-right inside Arabic text (display only; copying uses the raw text). */
const displayCaption = (s) => String(s || '').replace(/@[\p{L}\p{N}._-]+/gu, (m) => `\u2066${m}\u2069`);

/** Warnings for a caption: forbidden words, length, hashtag count, missing required parts. */
function issueLines(iss) {
  if (!iss) return [];
  const out = [];
  if (iss.forbidden?.length) out.push(h('div', { class: 'cap-issue bad', text: `⚠ ${t('capForbidden')}: ${iss.forbidden.join('، ')}` }));
  if (iss.missingFirstLine) out.push(h('div', { class: 'cap-issue bad', text: `⚠ ${t('capMissingFirstLine')}` }));
  if (iss.missingHashtags) out.push(h('div', { class: 'cap-issue bad', text: `⚠ ${t('capMissingHashtags')}` }));
  if (iss.tooLong) out.push(h('div', { class: 'cap-issue bad', text: `⚠ ${t('err_CAPTION_TOO_LONG')}` }));
  if (iss.tooManyHashtags) out.push(h('div', { class: 'cap-issue warn', text: t('capTooManyHashtags') }));
  return out;
}

/** One post: platform, account, when, status, and its link or what to do next. */
function postRow(p, after) {
  const when = p.scheduled_at ? new Date(p.scheduled_at).toLocaleString(state.locale, { dateStyle: 'medium', timeStyle: 'short' }) : '';
  const act = async (path) => { try { await api(`/api/posts/${p.id}/${path}`, { method: 'POST' }); after(); } catch (e) { fail(e); } };
  return h('div', { class: 'post-row' },
    platformLabel(p.platform),
    h('bdi', { class: 'muted', text: p.account_name || '—' }),
    postStatusBadge(p),
    p.status === 'scheduled' || p.status === 'publishing' ? h('small', { class: 'faint', text: `📅 ${when}` }) : null,
    p.error_code ? h('small', { class: p.status === 'failed' ? 'campaign-warn' : 'faint', text: errorText(p.error_code) }) : null,
    h('span', { class: 'grow' }),
    p.external_url ? h('a', { class: 'btn ghost sm', href: p.external_url, target: '_blank', rel: 'noopener', text: `🔗 ${t('postOpen')}` }) : null,
    p.status === 'scheduled' ? h('button', { class: 'btn ghost sm', type: 'button', text: t('postCancel'), onclick: () => act('cancel') }) : null,
    p.status === 'failed' && p.error_code !== 'ACCOUNT_REMOVED' ? h('button', { class: 'btn secondary sm', type: 'button', text: `↻ ${t('retry')}`, onclick: () => act('retry') }) : null);
}

async function renderCampaigns() {
  const first = await api('/api/campaigns?limit=20');
  const { campaigns } = first;
  const remove = async (c) => {
    if (!confirm(t('campConfirmDelete'))) return;
    try { await api(`/api/campaigns/${c.id}`, { method: 'DELETE' }); toast(`✓ ${t('campDeleted')}`); route(); } catch (e) { fail(e); }
  };
  show(
    h('div', { class: 'page-head' },
      h('div', {}, h('h1', { text: t('campaignsTitle') }), h('p', { text: t('campaignsSub') })),
      h('a', { class: 'btn', href: '#/campaigns/new', text: `＋ ${t('campNew')}` })),
    campaigns.length
      ? campaignGrid(campaigns, first.hasMore, remove)
      : h('div', { class: 'card' }, h('div', { class: 'empty' }, h('div', { class: 'big', text: '🎯' }), h('p', { text: t('campaignsEmpty') }),
          h('a', { class: 'btn', href: '#/campaigns/new', text: `＋ ${t('campNew')}` }))));
}

function campaignGrid(campaigns, hasMore, remove) {
  const card = (c) => h('div', { class: 'card camp-card' },
          h('div', { class: 'row between' }, h('h2', { text: c.name }), h('span', { class: 'badge campaign', text: `${c.project_count} ${t('campProjects')}` })),
          h('div', { class: 'chips' },
            h('span', { class: 'chip', text: `${(c.source_videos || []).length} ${t('campVideosFound')}` }),
            h('span', { class: 'chip', text: `${(c.allowed_sources || []).length} ${t('campSources')}` }),
            c.analysis_status === 'running' ? h('span', { class: 'chip', text: `⏳ ${t('campAnalyzing')}` }) : null),
          h('div', { class: 'row', style: 'margin-top:auto' },
            h('a', { class: 'btn sm', href: `#/campaigns/${c.id}`, text: `▶ ${t('campOpen')}` }),
            h('a', { class: 'btn secondary sm', href: `#/campaigns/${c.id}/edit`, text: t('campEdit') }),
            h('span', { class: 'grow' }),
            h('button', { class: 'btn danger sm', type: 'button', text: t('campDelete'), onclick: () => remove(c) })));
  const grid = h('div', { class: 'camp-grid' }, campaigns.map(card));
  let offset = campaigns.length;
  return h('div', {}, grid, moreButton(async () => {
    const next = await api(`/api/campaigns?limit=20&offset=${offset}`);
    offset += next.campaigns.length;
    grid.append(...next.campaigns.map(card));
    return next.hasMore;
  }, hasMore));
}

/** "📎 Add a file" next to a box: PDF, Word or text; its text (and links) come back from the server. */
function docButton(onText) {
  const input = h('input', { type: 'file', accept: '.pdf,.docx,.txt,.md,.csv,application/pdf,text/plain', class: 'hidden' });
  const label = `📎 ${t('campAddFile')}`;
  const btn = h('button', { class: 'btn secondary sm', type: 'button', text: label, onclick: () => input.click() });
  input.addEventListener('change', async () => {
    const f = input.files[0];
    if (!f) return;
    btn.disabled = true;
    setText(btn, `⏳ ${t('campReadingFile')}`);
    try {
      const fd = new FormData();
      fd.append('file', f);
      const res = await api('/api/campaigns/extract-text', { method: 'POST', body: fd });
      onText(res);
      toast(`✓ ${f.name}`);
    } catch (e) { fail(e); } finally { btn.disabled = false; btn.textContent = label; input.value = ''; }
  });
  return h('span', {}, btn, input);
}

const MEDIA_LINK_RE = /^https?:\/\/(www\.|m\.)?(youtube\.com|youtu\.be|instagram\.com|tiktok\.com|facebook\.com|fb\.watch|x\.com|twitter\.com)\//i;

async function renderCampaignEditor(id) {
  const c = id ? (await api(`/api/campaigns/${encodeURIComponent(id)}`)).campaign : { allowed_sources: [] };
  const name = h('input', { dir: 'auto', value: c.name || '', maxlength: '120', placeholder: t('campNamePh'), 'aria-label': t('campName') });
  const sources = h('textarea', { class: 'ltr', rows: '5', placeholder: 'https://www.youtube.com/@…\nhttps://youtu.be/…', 'aria-label': t('campAllowedSources'), spellcheck: 'false' });
  sources.value = (c.allowed_sources || []).map((s) => s.url).join('\n');
  const addLinks = (links) => {
    const have = new Set(sources.value.split(/\s+/).filter(Boolean));
    const fresh = (links || []).filter((l) => !have.has(l));
    if (fresh.length) sources.value = [sources.value.trim(), ...fresh].filter(Boolean).join('\n');
    return fresh.length;
  };
  const terms = h('textarea', { dir: 'auto', rows: '10', class: 'prose', placeholder: t('campRulesPh'), 'aria-label': t('campRules') });
  terms.value = c.rules_text || '';

  const save = h('button', { class: 'btn lg', type: 'button', text: t('campSaveAnalyze'), onclick: async () => {
    if (!name.value.trim()) return flagEmpty(name);
    const links = [...new Set(sources.value.split(/\s+/).map((l) => l.trim()).filter(Boolean))];
    const bad = links.filter((l) => !MEDIA_LINK_RE.test(l));
    if (bad.length) { toast(`${t('campSourceInvalid')} ${bad[0].slice(0, 60)}`, true); return flagEmpty(sources); }
    if (!links.length && !terms.value.trim()) { toast(t('campNeedSomething'), true); return flagEmpty(sources); }
    save.disabled = true;
    try {
      const body = { name: name.value.trim(), allowedSources: links.slice(0, 60).map((url) => ({ url, label: '' })), rulesText: terms.value };
      const res = await api(id ? `/api/campaigns/${id}` : '/api/campaigns', { method: id ? 'PATCH' : 'POST', body });
      await api(`/api/campaigns/${res.campaign.id}/analyze`, { method: 'POST', body: { lang: state.locale } }).catch(() => {});
      location.hash = `#/campaigns/${res.campaign.id}`;
    } catch (e) { fail(e); save.disabled = false; }
  } });

  const step = (n, title, sub, ...body) => h('div', { class: 'card' },
    h('div', { class: 'card-title' }, h('div', { class: 'row' }, h('div', { class: 'section-icon step-num', text: String(n) }),
      h('div', {}, h('h2', { text: title }), sub ? h('div', { class: 'sub', text: sub }) : null))),
    ...body);
  show(h('div', { class: 'narrow-page' },
    h('div', { class: 'page-head' },
      h('div', {}, h('a', { href: id ? `#/campaigns/${id}` : '#/campaigns', class: 'btn ghost sm', text: backText() }),
        h('h1', { style: 'margin-top:8px', text: id ? t('campEditTitle') : t('campNew') }), h('p', { text: t('campSimpleSub') }))),
    step(1, t('campName'), null, name),
    step(2, t('campAllowedSources'), t('campSourcesHelp'),
      sources,
      h('div', { class: 'row' }, docButton((r) => { const n = addLinks(r.links); if (!n) toast(t('campNoLinksInFile'), true); }))),
    step(3, t('campTerms'), t('campTermsHelp'),
      terms,
      h('div', { class: 'row' }, docButton((r) => { terms.value = [terms.value.trim(), r.text].filter(Boolean).join('\n\n'); addLinks(r.links); }))),
    h('div', { class: 'card ai-note' }, h('span', { text: 'ℹ️' }), h('p', { text: t('campAiNote') })),
    h('div', { class: 'row', style: 'justify-content:center' }, save)));
}

/** Creates a project for one source link under the campaign, imports it and starts it. Deletes the project if the link is refused. */
async function startCampaignSource(campaign, url, title, count) {
  const settings = {
    minDuration: campaign.min_duration ?? 20, maxDuration: campaign.max_duration ?? 60, targetCount: count, aspectRatio: '9:16',
    captions: true, captionLanguage: 'original', framing: 'fill', autoExport: true, campaign: campaign.id,
  };
  const { project } = await api('/api/projects', { method: 'POST', body: { title, settings } });
  let res;
  try {
    res = await api(`/api/projects/${project.id}/source/url`, { method: 'POST', body: { url, rightsConfirmed: true } });
  } catch (e) { await api(`/api/projects/${project.id}`, { method: 'DELETE' }).catch(() => {}); throw e; }
  await api(`/api/projects/${project.id}/process`, { method: 'POST', headers: { 'Idempotency-Key': `process-${crypto.randomUUID()}` } });
  return res;
}

/** Live "is this link allowed?" line under a link input. */
function sourceCheckLine(campaignId, input) {
  const line = h('small', { class: 'src-check', 'aria-live': 'polite' });
  let timer;
  line.result = null;
  const run = () => {
    clearTimeout(timer);
    line.result = null;
    const url = input.value.trim();
    const cid = typeof campaignId === 'function' ? campaignId() : campaignId;
    if (!url || !cid || cid === 'none') { line.textContent = ''; line.className = 'src-check'; return; }
    timer = setTimeout(async () => {
      try {
        const r = await api(`/api/campaigns/${cid}/check-source`, { method: 'POST', body: { url } });
        line.result = r;
        const [cls, msg] = r.shortsBlocked ? ['bad', `⚠ ${t('err_CAMPAIGN_SHORTS_NOT_ALLOWED')}`]
          : r.status === 'allowed' ? ['ok', `✓ ${t('srcAllowed')}${r.matched ? ` · ${r.matched}` : ''}`]
          : r.status === 'not_allowed' ? ['bad', `⚠ ${t('srcNotAllowed')}`]
          : ['unknown', t('srcUnknown')];
        line.className = `src-check ${cls}`;
        setText(line, msg);
      } catch { line.textContent = ''; }
    }, 450);
  };
  input.addEventListener('input', run);
  line.run = run;
  return line;
}

async function renderCampaignDetail(id) {
  let data;
  try { data = await api(`/api/campaigns/${encodeURIComponent(id)}`); }
  catch (e) { if (e.status === 404) { location.hash = '#/campaigns'; return; } throw e; }
  const { campaign, projects } = data;
  const status = campaign.analysis_status || 'idle';
  // A campaign that was never analysed (older ones) gets analysed on first open.
  if (status === 'idle' && ((campaign.allowed_sources || []).length || campaign.rules_text)) {
    await api(`/api/campaigns/${campaign.id}/analyze`, { method: 'POST', body: { lang: state.locale } }).catch(() => {});
    return renderCampaignDetail(id);
  }
  const analyze = h('button', { class: 'btn secondary', type: 'button', text: `↻ ${t('campReanalyze')}`, disabled: status === 'running', onclick: async () => {
    analyze.disabled = true;
    try { await api(`/api/campaigns/${campaign.id}/analyze`, { method: 'POST', body: { lang: state.locale } }); route(); } catch (e) { fail(e); analyze.disabled = false; }
  } });
  const head = h('div', { class: 'page-head' },
    h('div', {}, h('a', { href: '#/campaigns', class: 'btn ghost sm', text: backText() }),
      h('h1', { style: 'margin-top:8px', text: campaign.name }), h('p', { text: t('campDetailSimpleSub') })),
    h('div', { class: 'row' }, analyze, h('a', { class: 'btn secondary', href: `#/campaigns/${campaign.id}/edit`, text: `⚙ ${t('campEdit')}` })));

  if (status === 'running') {
    show(h('div', { class: 'narrow-page' }, head,
      h('div', { class: 'card analyzing' }, h('div', { class: 'spinner big-spin' }), h('h2', { text: t('campAnalyzing') }), h('p', { class: 'muted', text: t('campAnalyzingSub') }))));
    state.pollTimer = setTimeout(() => location.hash === `#/campaigns/${id}` && renderCampaignDetail(id).catch(fail), 3000);
    return;
  }

  // ---- what was understood from the terms
  const d = campaign.discovered || {};
  const tags = campaign.account_tags || {};
  const facts = [
    campaign.min_duration || campaign.max_duration ? ['⏱', t('campDurationRule'), `${campaign.min_duration ?? '…'}–${campaign.max_duration ?? '…'} ${t('seconds')}`] : null,
    tags.default ? ['@', t('campMainTag'), tags.default] : null,
    campaign.caption_first_line ? ['✍', t('campFirstLine'), campaign.caption_first_line] : null,
    campaign.hashtags ? ['#', t('campHashtags'), campaign.hashtags] : null,
    (campaign.forbidden_words || []).length ? ['⛔', t('campForbidden'), `${campaign.forbidden_words.slice(0, 12).join('، ')}${campaign.forbidden_words.length > 12 ? '…' : ''}`] : null,
    campaign.block_shorts ? ['🚫', t('campBlockShorts'), ''] : null,
  ].filter(Boolean);
  const understood = h('div', { class: 'card' },
    h('div', { class: 'card-title' }, h('div', { class: 'row' }, h('div', { class: 'section-icon', text: '✨' }),
      h('div', {}, h('h2', { text: t('campUnderstood') }), h('div', { class: 'sub', text: d.ai ? t('campUnderstoodAi') : t('campUnderstoodBasic') })))),
    status === 'failed' ? h('div', { class: 'alert' }, h('span', { text: '⚠️' }), h('span', { text: t('campAnalyzeFailed') })) : null,
    (d.notes || []).length ? h('ul', { class: 'notes' }, d.notes.map((n) => h('li', { dir: 'auto', text: n }))) : null,
    facts.length ? h('div', { class: 'facts' }, facts.map(([i, label, value]) => h('div', { class: 'fact' }, h('span', { class: 'fact-i', text: i }),
      h('div', { class: 'fact-text' }, h('small', { class: 'muted', text: label }), value ? h('bdi', { dir: 'auto', class: 'fact-value', text: value }) : null)))) : null,
    !facts.length && !(d.notes || []).length ? h('p', { class: 'muted', text: t('campNothingFound') }) : null,
    campaign.rules_text ? h('details', { class: 'campaign-rules' }, h('summary', { text: t('campFullTerms') }), h('p', { class: 'muted pre-wrap', dir: 'auto', text: campaign.rules_text })) : null);

  // ---- the videos found in the sources: tick, then start
  const done = new Map();
  for (const p of projects) if (p.video_id && !done.has(p.video_id)) done.set(p.video_id, p);
  const videos = campaign.source_videos || [];
  const boxes = [];
  const rows = videos.map((v, i) => {
    const project = done.get(v.id);
    const box = h('input', { type: 'checkbox', id: `vid-${i}`, disabled: !!project });
    if (!project) boxes.push({ box, v });
    return h('div', { class: `vid-row${project ? ' done' : ''}` },
      h('label', { class: 'check', for: `vid-${i}` }, box,
        h('span', { class: 'vid-text' }, h('bdi', { dir: 'auto', class: 'vid-title', text: v.title || v.url }),
          h('small', { class: 'faint' }, v.duration ? `${fmtTime(v.duration)} · ` : '', h('a', { class: 'ltr', href: v.url, target: '_blank', rel: 'noopener', text: t('campWatch') })))),
      project ? h('div', { class: 'row' }, statusBadge(project.status),
        project.clip_count ? h('small', { class: 'muted', text: `${project.clip_count} ${t('kpiClips')}` }) : null,
        h('a', { class: 'btn secondary sm', href: `#/p/${project.id}`, text: t('openProject') })) : null);
  });
  const allBox = h('input', { type: 'checkbox', id: 'vid-all', disabled: !boxes.length });
  allBox.addEventListener('change', () => boxes.forEach((b) => { b.box.checked = allBox.checked; }));
  const howMany = h('select', { id: 'camp-count' }, [3, 5, 8, 10, 12, 15].map((n) => h('option', { value: String(n), text: String(n), selected: n === 5 })));
  const rights = h('input', { type: 'checkbox', id: 'camp-rights' });
  const note = h('small', { class: 'faint' });
  const start = h('button', { class: 'btn lg', type: 'button', text: `▶ ${t('campStartSelected')}`, disabled: !boxes.length, onclick: async () => {
    const picked = boxes.filter((b) => b.box.checked);
    if (!picked.length) { toast(t('campPickOne'), true); return; }
    if (!rights.checked) return askRights(rights);
    start.disabled = true;
    try {
      for (const [k, b] of picked.entries()) {
        note.textContent = `${t('campStarting')} ${k + 1}/${picked.length}…`;
        await startCampaignSource(campaign, b.v.url, b.v.title ? `${b.v.title}`.slice(0, 190) : `${campaign.name} · ${k + 1}`, Number(howMany.value));
      }
      toast(t('processingStarted')); route();
    } catch (e) { fail(e); start.disabled = false; note.textContent = ''; }
  } });
  const failedSources = d.failedSources || [];
  const videosCard = h('div', { class: 'card' },
    h('div', { class: 'card-title' }, h('div', { class: 'row' }, h('div', { class: 'section-icon', text: '🎬' }),
      h('div', {}, h('h2', { text: t('campPickVideos') }), h('div', { class: 'sub', text: videos.length ? `${videos.length} ${t('campVideosFound')}` : t('campNoVideos') })))),
    failedSources.length ? h('div', { class: 'alert info' }, h('span', { text: 'ℹ️' }),
      h('span', {}, t('campSourceUnreadable'), ' ', ...failedSources.slice(0, 3).map((u) => h('a', { class: 'ltr', href: u, target: '_blank', rel: 'noopener', text: ` ${u} ` })))) : null,
    rows.length ? h('label', { class: 'check select-all', for: 'vid-all' }, allBox, h('span', { text: t('campSelectAll') })) : null,
    rows.length ? h('div', { class: 'vid-list' }, rows) : null,
    boxes.length ? h('div', { class: 'start-box' },
      h('label', { class: 'row', for: 'camp-count' }, h('span', { text: t('campHowMany') }), howMany),
      h('label', { class: 'check', for: 'camp-rights' }, rights, h('span', { text: t('rightsConfirm') })),
      start, note) : null);

  const others = projects.filter((p) => !videos.some((v) => v.id === p.video_id));
  show(h('div', { class: 'narrow-page' }, head, understood, videosCard,
    ...(others.length ? [h('div', { class: 'card' },
      h('h3', { text: t('campProjectsTitle') }),
      h('div', { class: 'stack', style: 'margin-top:10px' }, others.map((p) => h('div', { class: 'vid-row done' }, h('b', { text: p.title }),
        h('div', { class: 'row' }, statusBadge(p.status), h('a', { class: 'btn secondary sm', href: `#/p/${p.id}`, text: t('openProject') }))))))] : [])));
  if (projects.some((p) => IN_FLIGHT.includes(p.status))) {
    state.pollTimer = setTimeout(() => location.hash === `#/campaigns/${id}` && !document.querySelector('.vid-list input:checked') && renderCampaignDetail(id).catch(fail), 8000);
  }
}

/** Publish or schedule one reel to the user's linked accounts, with a description per platform. */
async function openPublishDialog(projectId, clip, aspectRatio) {
  const { accounts } = await api('/api/social/accounts');
  const dlg = h('dialog', { class: 'dialog', 'aria-labelledby': 'pub-title' });
  const close = () => { dlg.close(); dlg.remove(); };
  dlg.addEventListener('close', () => dlg.remove());
  const head = h('div', { class: 'row between' }, h('h2', { id: 'pub-title', text: `➤ ${t('publishTitle')}` }),
    h('button', { class: 'icon-btn', type: 'button', 'aria-label': t('close'), text: '✕', onclick: close }));
  if (!accounts.length) {
    dlg.append(head, h('p', { class: 'muted', style: 'margin:12px 0', text: t('pubNoAccounts') }),
      h('a', { class: 'btn', href: '#/accounts', text: `🔗 ${t('accConnect')}`, onclick: close }));
    document.body.append(dlg); dlg.showModal();
    return;
  }
  const targets = accounts.map((a) => {
    const box = h('input', { type: 'checkbox', id: `acc-${a.id}` });
    const caption = h('textarea', { dir: 'auto', rows: '5', class: 'prose' });
    caption.value = clip.captions?.[a.platform] ?? clip.title ?? '';
    const counter = h('small', { class: 'faint counter' });
    const count = () => { const n = captionLength(a.platform, caption.value); counter.textContent = `${n} / ${PLATFORM_MAX[a.platform]}`; counter.classList.toggle('over', n > PLATFORM_MAX[a.platform]); };
    caption.addEventListener('input', count); count();
    const title = a.platform === 'youtube' ? h('input', { value: clip.youtube_title || clip.title || '', maxlength: '100' }) : null;
    const body = h('div', { class: 'stack pub-body', hidden: true },
      title ? h('label', { class: 'field' }, h('span', { text: t('pubYoutubeTitle') }), title) : null,
      h('label', { class: 'field' }, h('span', { text: t('pubCaption') }), caption), counter,
      a.platform === 'tiktok' || a.platform === 'youtube' ? h('small', { class: 'faint', text: t(`pubNote_${a.platform}`) }) : null,
      a.platform === 'x' ? h('small', { class: 'campaign-warn', text: t('pubNote_x') }) : null);
    box.addEventListener('change', () => { body.hidden = !box.checked; });
    return { a, box, caption, title, el: h('div', { class: 'pub-target' }, h('label', { class: 'check', for: `acc-${a.id}` }, box, platformLabel(a.platform), h('bdi', { class: 'muted', text: a.display_name })), body) };
  });
  const whenNow = h('input', { type: 'radio', name: 'pub-when', id: 'pub-now', checked: true });
  const whenLater = h('input', { type: 'radio', name: 'pub-when', id: 'pub-later' });
  const pad = (n) => String(n).padStart(2, '0');
  const local = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const at = h('input', { type: 'datetime-local', min: local(new Date()), value: local(new Date(Date.now() + 3600_000)), disabled: true });
  [whenNow, whenLater].forEach((r) => r.addEventListener('change', () => { at.disabled = !whenLater.checked; }));
  const go = h('button', { class: 'btn', type: 'button', text: `➤ ${t('pubSubmit')}`, onclick: async () => {
    const chosen = targets.filter((x) => x.box.checked);
    if (!chosen.length) { toast(t('pubPickAccount'), true); return; }
    const over = chosen.find((x) => captionLength(x.a.platform, x.caption.value) > PLATFORM_MAX[x.a.platform]);
    if (over) { toast(t('err_CAPTION_TOO_LONG'), true); return flagEmpty(over.caption); }
    let scheduledAt = null;
    if (whenLater.checked) {
      const d = new Date(at.value);
      if (!at.value || Number.isNaN(d.getTime())) return flagEmpty(at);
      scheduledAt = d.toISOString();
    }
    go.disabled = true;
    try {
      await api(`/api/projects/${projectId}/clips/${clip.id}/publish`, { method: 'POST', body: {
        aspectRatio, scheduledAt,
        targets: chosen.map((x) => ({ accountId: x.a.id, caption: x.caption.value, ...(x.title ? { title: x.title.value.trim() } : {}) })) } });
      toast(scheduledAt ? t('pubScheduled') : t('pubQueued'));
      close(); route();
    } catch (e) { fail(e); go.disabled = false; }
  } });
  dlg.append(head,
    h('p', { class: 'muted', style: 'margin:6px 0 12px', text: clip.title || '' }),
    h('div', { class: 'stack' }, targets.map((x) => x.el)),
    h('div', { class: 'pub-when' },
      h('label', { class: 'check', for: 'pub-now' }, whenNow, h('span', { text: t('pubNow') })),
      h('label', { class: 'check', for: 'pub-later' }, whenLater, h('span', { text: t('pubLater') })), at),
    h('small', { class: 'faint', text: t('pubAwakeNote') }),
    h('div', { class: 'row', style: 'justify-content:flex-end;margin-top:14px' }, h('button', { class: 'btn ghost', type: 'button', text: t('cancel'), onclick: close }), go));
  document.body.append(dlg);
  dlg.showModal();
}

async function renderAccounts(query = '') {
  const params = new URLSearchParams(query);
  if (params.get('connected')) toast(`✓ ${t('accConnected')} ${PLATFORM_NAME[params.get('connected')] || ''}`);
  if (params.get('social_error')) toast(errorText(params.get('social_error')), true);
  if (query) history.replaceState(null, '', '#/accounts');
  const [{ platforms, accounts }, { posts }] = await Promise.all([api('/api/social/accounts'), api('/api/posts')]);
  const reload = () => renderAccounts().catch(fail);
  const connect = async (p, btn) => {
    btn.disabled = true;
    try { location.href = (await api(`/api/social/connect/${p}`, { method: 'POST' })).url; } catch (e) { fail(e); btn.disabled = false; }
  };
  const owner = Boolean(state.user?.isOwner);
  const cards = platforms.map(({ platform: p, available }) => {
    const mine = accounts.filter((a) => a.platform === p);
    const btn = h('button', { class: 'btn sm', type: 'button', text: mine.length ? `＋ ${t('accAddAnother')}` : `🔗 ${t('accConnect')}`, disabled: !available });
    btn.addEventListener('click', () => connect(p, btn));
    return h('div', { class: 'card acc-card' },
      h('div', { class: 'row between' }, h('h3', {}, platformLabel(p)), available ? btn : h('span', { class: 'badge expired', text: t('accNotConfigured') })),
      mine.length ? h('div', { class: 'stack', style: 'margin-top:10px' }, mine.map((a) => h('div', { class: 'acc-row' },
        h('span', { class: 'avatar', text: (a.display_name || '?').replace('@', '').charAt(0).toUpperCase() }), h('b', { class: 'grow' }, h('bdi', { text: a.display_name })),
        h('button', { class: 'btn danger sm', type: 'button', text: t('accDisconnect'), onclick: async () => {
          if (!confirm(t('accConfirmDisconnect'))) return;
          try { await api(`/api/social/accounts/${a.id}`, { method: 'DELETE' }); reload(); } catch (e) { fail(e); }
        } })))) : h('small', { class: 'faint', text: available ? t('accNone') : (owner ? t('accSetupOwner') : t('accSetupUser')) }),
      !available && owner ? h('div', { class: 'acc-setup' },
        h('small', { class: 'muted', text: `${t('accKeys')}: ` }), h('code', { class: 'ltr', text: ACC_KEYS[p] }),
        h('small', { class: 'muted', text: `${t('accCallback')}: ` }), h('code', { class: 'ltr', text: `${location.origin}/api/social/callback/${p}` })) : null,
      h('small', { class: 'faint', text: t(`accNote_${p}`) }));
  });
  const upcoming = posts.filter((p) => ['scheduled', 'publishing'].includes(p.status));
  const past = posts.filter((p) => !['scheduled', 'publishing'].includes(p.status)).slice(0, 30);
  const postGroup = (list) => h('div', { class: 'stack' }, list.map((p) => h('div', { class: 'post-item' },
    h('a', { class: 'post-clip', href: p.project_id ? `#/p/${p.project_id}` : null, text: p.clip_title || '—' }), postRow(p, reload))));
  show(
    h('div', { class: 'page-head' }, h('div', {}, h('h1', { text: t('accTitle') }), h('p', { text: t('accSub') }))),
    h('div', { class: 'acc-grid' }, cards),
    h('div', { class: 'card' },
      h('div', { class: 'card-title' }, h('div', { class: 'row' }, h('div', { class: 'section-icon', text: '📅' }), h('h2', { text: t('postsUpcoming') }))),
      upcoming.length ? postGroup(upcoming) : h('p', { class: 'muted', text: t('postsNone') })),
    ...(past.length ? [h('div', { class: 'card' }, h('h3', { text: t('postsHistory') }), h('div', { style: 'margin-top:10px' }, postGroup(past)))] : []));
  if (upcoming.some((p) => p.status === 'publishing')) {
    clearTimeout(state.pollTimer);
    state.pollTimer = setTimeout(() => location.hash.startsWith('#/accounts') && reload(), 5000);
  }
}
const ACC_KEYS = {
  instagram: 'INSTAGRAM_APP_ID · INSTAGRAM_APP_SECRET', facebook: 'FACEBOOK_APP_ID · FACEBOOK_APP_SECRET', tiktok: 'TIKTOK_CLIENT_KEY · TIKTOK_CLIENT_SECRET',
  youtube: 'GOOGLE_OAUTH_CLIENT_ID · GOOGLE_OAUTH_CLIENT_SECRET', x: 'X_CLIENT_ID · X_CLIENT_SECRET',
};

async function renderProject(id) {
  let data;
  try {
    data = await api(`/api/projects/${encodeURIComponent(id)}`);
  } catch (e) {
    if (e.status === 404) { toast(t('err_PROJECT_NOT_FOUND'), true); location.hash = '#/projects'; return; }
    throw e;
  }
  const { project, source, jobs, clips } = data;
  if (project.settings_json?.purpose === 'text' && !clips.length) { location.replace(`#/t/${id}`); return; }
  const campaignInfo = data.campaign;
  const { campaigns } = await api('/api/campaigns?limit=50').catch(() => ({ campaigns: [] }));
  const busy = IN_FLIGHT.includes(project.status);
  const latestJob = jobs[0];
  const s = project.settings_json || {};

  // ---- header
  const del = h('button', { class: 'btn danger sm', text: t('deleteProject'), onclick: async () => {
    if (!confirm(t('confirmDelete'))) return;
    try { await api(`/api/projects/${id}`, { method: 'DELETE' }); location.hash = '#/projects'; } catch (e) { fail(e); }
  } });
  // A platform refused our server: offer the ways that always work.
  const jobAlert = () => {
    const code = latestJob.error_code;
    if (code !== 'SOURCE_BLOCKED_BY_PLATFORM') return h('div', { class: 'alert', style: 'margin-top:14px' }, h('span', { text: '⚠️' }), h('span', { text: errorText(code) }));
    return h('div', { class: 'alert soft-fail', style: 'margin-top:14px' }, h('span', { text: 'ℹ️' }),
      h('div', { class: 'stack' }, h('span', { text: t('err_SOURCE_BLOCKED_BY_PLATFORM') }),
        h('button', { class: 'btn sm', type: 'button', text: `⬆ ${t('uploadInstead')}`, onclick: () => {
          setMode('file'); const fold = setupCard.querySelector('details'); if (fold) fold.open = true; setupCard.scrollIntoView({ behavior: 'smooth', block: 'start' }); setTimeout(() => drop.focus({ preventScroll: true }), 400);
        } })));
  };
  const header = h('div', { class: 'card' },
    h('div', { class: 'row between' },
      h('div', { class: 'row' }, h('a', { href: '#/projects', class: 'btn ghost sm', text: backText() }), h('h1', { style: 'font-size:1.4rem', text: project.title }), statusBadge(project.status),
        campaignInfo ? h('a', { class: 'badge campaign', href: `#/campaigns/${campaignInfo.id}`, text: `🎯 ${campaignInfo.name}` }) : null),
      del),
    project.status !== 'draft' ? stepper(project.status, latestJob?.progress, data.queue) : h('p', { class: 'muted', style: 'margin-top:12px', text: t('draftHint') }),
    latestJob?.error_code && latestJob.status !== 'completed' ? jobAlert() : null,
    latestJob?.error_code === 'NO_NEW_CLIPS' && latestJob.status === 'completed' ? h('div', { class: 'alert info', style: 'margin-top:14px' }, h('span', { text: 'ℹ️' }), h('span', { text: t('noNewClips') })) : null,
    campaignInfo?.check?.status === 'not_allowed' ? h('div', { class: 'alert', style: 'margin-top:14px' }, h('span', { text: '⚠️' }), h('span', { text: t('srcNotAllowedProject') })) : null,
    campaignInfo?.check?.status === 'allowed' ? h('div', { class: 'alert ok', style: 'margin-top:14px' }, h('span', { text: '✓' }),
      h('span', { text: `${t('srcAllowed')}${campaignInfo.check.matched ? ` · ${campaignInfo.check.matched}` : ''}` })) : null,
    campaignInfo?.check?.rejectedClips ? h('div', { class: 'alert info', style: 'margin-top:14px' }, h('span', { text: 'ℹ️' }),
      h('span', { text: t('campRejected').replace('{n}', String(campaignInfo.check.rejectedClips)) })) : null);

  // ---- source
  const rights = h('input', { type: 'checkbox', id: 'rights' });
  // ---- Campaign Mode: pick a saved campaign; the link is checked against its sources while typing.
  const campSel = h('select', { id: 'campaign-pick' },
    h('option', { value: 'none', text: t('campNone') }),
    campaigns.map((c) => h('option', { value: c.id, text: c.name, selected: s.campaign === c.id })));
  const campaignSettings = () => ({ campaign: campSel.value });
  const campaignField = campaigns.length
    ? h('label', { class: 'field', for: 'campaign-pick' }, h('span', { text: `🎯 ${t('campPick')}` }), campSel)
    : null;
  const urlInput = h('input', { class: 'ltr', type: 'url', placeholder: 'https://drive.google.com/file/…', value: source?.source_url || '' });
  const fileInput = h('input', { type: 'file', accept: 'video/*', class: 'hidden' });
  const fileLabel = h('small', { text: t('dropHint') });
  const drop = h('div', { class: 'dropzone', tabindex: '0', onclick: () => fileInput.click() },
    h('div', { class: 'drop-art', 'aria-hidden': 'true' }, h('i'), h('i'), h('span', {}, icon('upload'))),
    h('strong', { class: 'drop-idle', text: t('dropTitle') }), h('strong', { class: 'drop-now', text: t('dropRelease') }), fileLabel,
    h('div', { class: 'drop-bar', 'aria-hidden': 'true' }, h('b')));
  const dropProgress = (f, left) => { drop.classList.toggle('sending', f !== null); drop.style.setProperty('--p', `${Math.round((f ?? 0) * 100)}%`); if (f !== null) uploadNote.textContent = uploadText(f, left); };
  const pickFile = (f) => { if (!f) return; fileInput.files = f instanceof FileList ? f : fileInput.files; fileLabel.textContent = `${f[0]?.name ?? f.name} · ${((f[0]?.size ?? f.size) / 1048576).toFixed(0)} MB`; drop.classList.add('picked'); };
  fileInput.addEventListener('change', () => pickFile(fileInput.files));
  drop.addEventListener('dragover', (ev) => { ev.preventDefault(); drop.classList.add('drag'); });
  drop.addEventListener('dragleave', (ev) => { if (!drop.contains(ev.relatedTarget)) drop.classList.remove('drag'); });
  drop.addEventListener('drop', (ev) => { ev.preventDefault(); drop.classList.remove('drag'); if (ev.dataTransfer.files.length) { fileInput.files = ev.dataTransfer.files; pickFile(ev.dataTransfer.files); } });

  let mode = source?.source_url && source.provider !== 'upload' && latestJob?.error_code !== 'SOURCE_BLOCKED_BY_PLATFORM' ? 'link' : 'file'; // a file never gets refused, so it comes first
  const urlCheck = sourceCheckLine(() => campSel.value, urlInput);
  campSel.addEventListener('change', () => {
    urlCheck.run();
    const c = campaigns.find((x) => x.id === campSel.value); // the campaign's own reel length, when it has one
    if (c?.min_duration) minD.value = c.min_duration;
    if (c?.max_duration) maxD.value = c.max_duration;
  });
  if (urlInput.value) urlCheck.run();
  const linkPane = h('div', { class: 'stack' }, h('label', { class: 'field' }, h('span', { text: t('sourceUrl') }), urlInput), platformWarning(urlInput, () => { setMode('file'); fileInput.click(); }), urlCheck, h('small', { class: 'faint', text: t('sourceUrlHint') }));
  const filePane = h('div', { class: 'stack' }, drop, fileInput, h('small', { class: 'faint', text: `${t('fastTip')} ${t('keepTip')}` }));
  const tabLink = h('button', { type: 'button', text: `🔗 ${t('tabLink')}` });
  const tabFile = h('button', { type: 'button', text: `⬆ ${t('tabFile')}` });
  const setMode = (m) => { mode = m; tabLink.className = m === 'link' ? 'on' : ''; tabFile.className = m === 'file' ? 'on' : ''; linkPane.hidden = m !== 'link'; filePane.hidden = m !== 'file'; };
  tabLink.onclick = () => setMode('link'); tabFile.onclick = () => setMode('file');
  setMode(mode);
  if (state.incoming?.id === id) { // the file or link given on the home page
    const { file, link } = state.incoming;
    state.incoming = null;
    if (file) { const box = new DataTransfer(); box.items.add(file); fileInput.files = box.files; pickFile(fileInput.files); setMode('file'); }
    else { urlInput.value = link; keepLink(urlInput, id); setMode('link'); urlInput.dispatchEvent(new Event('input')); urlCheck.run(); }
  } else if (!source) { keepLink(urlInput, id); if (urlInput.value) { setMode('link'); urlInput.dispatchEvent(new Event('input')); } }

  const uploadNote = h('small', { class: 'faint' });
  const saveAndStart = h('button', { class: 'btn', style: 'width:100%', disabled: busy, text: `▶ ${source ? t('saveAndRestart') : t('saveAndStart')}`, onclick: async () => {
    if (mode === 'file' && !fileInput.files[0]) { toast(t('txNeedSource'), true); return; }
    if (mode === 'link' && !readLink(urlInput)) return;
    if (!numbersOk(minD, maxD, count)) return;
    if (!rights.checked) return askRights(rights);
    if (mode === 'link' && urlCheck.result?.status === 'not_allowed' && !confirm(t('srcNotAllowedConfirm'))) return;
    saveAndStart.disabled = true;
    try {
      await api(`/api/projects/${id}`, { method: 'PATCH', body: { settings: formSettings() } });
      if (mode === 'file') {
        const maxMb = state.user?.limits?.maxUploadMb;
        if (maxMb && fileInput.files[0].size > maxMb * 1024 * 1024) { toast(errorText('FILE_TOO_LARGE'), true); saveAndStart.disabled = false; return; }
        dropProgress(0);
        const fd = new FormData();
        fd.append('rightsConfirmed', 'true'); // must precede the file part
        fd.append('file', fileInput.files[0]);
        await uploadForm(`/api/projects/${id}/source/upload`, fd, dropProgress, drop);
        uploadNote.textContent = '';
      } else {
        const res = await api(`/api/projects/${id}/source/url`, { method: 'POST', body: { url: urlInput.value.trim(), rightsConfirmed: true } });
        if (res?.campaignCheck?.status === 'not_allowed') toast(t('srcNotAllowed'), true);
      }
      await api(`/api/projects/${id}/process`, { method: 'POST', headers: { 'Idempotency-Key': `process-${crypto.randomUUID()}` } });
      toast(t('processingStarted'));
      route();
    } catch (e) { fail(e); saveAndStart.disabled = false; dropProgress(null); uploadNote.textContent = e.message === 'UPLOAD_STOPPED' ? '' : errorText(e.message); }
  } });
  const retry = source && !busy && project.status === 'failed'
    ? h('button', { class: 'btn secondary', style: 'width:100%', text: `↻ ${t('retry')}`, onclick: async (ev) => {
        ev.target.closest('button').disabled = true;
        // A failed "more reels" run is retried as one: a full rerun would replace the reels already made.
        const moreRun = latestJob?.job_type === 'analyze' && latestJob.payload?.mode === 'more';
        try {
          await api(`/api/projects/${id}/${moreRun ? 'more' : 'process'}`, { method: 'POST', ...(moreRun ? { body: { count: latestJob.payload.count || 5 } } : {}),
            headers: { 'Idempotency-Key': `process-${crypto.randomUUID()}` } });
          route();
        }
        catch (e) { fail(e); ev.target.closest('button').disabled = false; }
      } })
    : null;

  // ---- settings (one card with the video: link or file, then how the reels should be)
  const minD = h('input', { type: 'number', min: '5', max: '180', value: s.minDuration ?? 20, 'aria-label': t('minDuration') });
  const maxD = h('input', { type: 'number', min: '10', max: '300', value: s.maxDuration ?? 60, 'aria-label': t('maxDuration') });
  const count = h('input', { type: 'number', min: '1', max: '20', value: s.targetCount ?? 5 });
  const aspect = h('select', {}, ASPECTS.map((a) => h('option', { value: a, text: a, selected: (s.aspectRatio ?? '9:16') === a })));
  const lang = h('select', {}, Object.entries(state.i18n.locales).map(([code, c]) => h('option', { value: code, text: c.label, selected: (s.outputLanguage ?? state.locale) === code })));
  const captions = h('input', { type: 'checkbox', id: 'captions', checked: s.captions !== false });
  const capLang = h('select', {},
    h('option', { value: 'original', text: t('captionOriginal'), selected: (s.captionLanguage ?? 'original') === 'original' }),
    Object.entries(state.i18n.captionLanguages).map(([code, label]) => h('option', { value: code, text: label, selected: s.captionLanguage === code })));
  const framing = framingSelect(s.framing);
  const quality = qualitySelect(s.quality);
  const logo = logoSelect(s.logo ?? 'off');
  const capStyle = captionStylePicker(s.captionFont, s.captionColor, s.captionStyle);
  const capBox = h('section', { class: 'cap-box', hidden: s.captions === false },
    h('div', { class: 'cap-box-head' }, h('span', { class: 'cap-box-ico' }, icon('palette')), h('div', {},
      h('h3', { text: t('captionLookTitle') }), h('p', { class: 'muted', text: t('captionLookSub') }))),
    capStyle.el);
  captions.addEventListener('change', () => { capBox.hidden = !captions.checked; });
  const autoExport = h('input', { type: 'checkbox', id: 'auto-export', checked: s.autoExport !== false });
  const tighten = h('input', { type: 'checkbox', id: 'tighten', checked: s.tighten === true });
  function formSettings() {
    return {
      minDuration: Number(minD.value), maxDuration: Number(maxD.value), targetCount: Number(count.value),
      aspectRatio: aspect.value, outputLanguage: lang.value, captions: captions.checked, captionLanguage: capLang.value,
      ...capStyle.value(), framing: framing.value, quality: quality.value, autoExport: autoExport.checked, tighten: tighten.checked, logo: logo.value, ...campaignSettings(),
    };
  }
  const saveOnly = h('button', { class: 'btn ghost sm', type: 'button', text: t('saveSettings'), disabled: busy, onclick: async () => {
    if (!numbersOk(minD, maxD, count)) return;
    try { await api(`/api/projects/${id}`, { method: 'PATCH', body: { settings: formSettings() } }); toast(`✓ ${t('saved')}`); } catch (e) { fail(e); }
  } });
  const setupBody = [
    source ? h('div', { class: 'source-now' }, h('span', { text: source.provider === 'upload' ? '📁' : '🔗' }),
      h('span', { class: 'ltr', text: source.provider === 'upload' ? source.original_filename : source.source_url })) : null,
    h('div', { class: 'tabs' }, tabFile, tabLink),
    linkPane, filePane,
    h('div', { class: 'fields' },
      h('div', { class: 'field' }, h('span', { text: t('reelLength') }),
        h('div', { class: 'range-pair' }, minD, h('span', { class: 'muted', text: '–' }), maxD, h('small', { class: 'muted', text: t('seconds') }))),
      h('label', { class: 'field' }, h('span', { text: t('targetCount') }), count),
      h('label', { class: 'field' }, h('span', { text: t('aspectRatio') }), aspect),
      h('label', { class: 'field' }, h('span', { text: t('framingLabel') }), framing),
      h('label', { class: 'field' }, h('span', { text: t('qualityLabel') }), quality),
      state.user?.hasLogo ? h('label', { class: 'field' }, h('span', { text: t('logoPlace') }), logo) : null,
      h('label', { class: 'field' }, h('span', { text: t('outputLanguage') }), lang),
      h('label', { class: 'field' }, h('span', { text: t('captionLanguage') }), capLang),
      campaignField ? h('div', { class: 'span-all' }, campaignField) : null),
    h('div', { class: 'checks' },
      h('label', { class: 'check', for: 'captions' }, captions, h('span', { text: t('captionsOn') })),
      h('label', { class: 'check', for: 'tighten' }, tighten, h('span', { text: t('tightenOn') })),
      h('label', { class: 'check', for: 'auto-export' }, autoExport, h('span', { text: t('autoExportOn') })),
      h('label', { class: 'check', for: 'rights' }, rights, h('span', { text: t('rightsConfirm') }))),
    // The caption font and color sit right above Start, so they are chosen before processing begins.
    capBox,
    h('div', { class: 'stack' }, allowance(), saveAndStart, retry, uploadNote, h('div', { class: 'row center' }, saveOnly),
      state.user?.limits?.keepVideoDays ? h('small', { class: 'faint center', text: retentionText() }) : null),
  ];
  const setupTitle = h('div', { class: 'row' }, h('div', { class: 'section-icon', text: '🎥' }), h('h2', { text: t('videoAndSettings') }));
  // Before the first reels the setup is open; afterwards it folds away under the reels.
  const setupCard = h('div', { class: 'card setup-card' },
    ...(source && project.status !== 'draft'
      ? [h('details', { class: 'setup-fold' }, h('summary', {}, setupTitle), h('div', { class: 'stack setup-body' }, setupBody))]
      : [h('div', { class: 'card-title' }, setupTitle), h('div', { class: 'stack setup-body' }, setupBody)]));

  // ---- clips (reels)
  const mainAspect = ASPECTS.includes(s.aspectRatio) ? s.aspectRatio : '9:16';
  const exporting = ['rendering', 'quality_checking'].includes(project.status) || (busy && clips.length > 0);
  const previewUrl = (c, a) => `/api/projects/${id}/clips/${c.id}/download?aspectRatio=${encodeURIComponent(a)}&inline=1`;
  const downloadUrl = (c, a) => `/api/projects/${id}/clips/${c.id}/download?aspectRatio=${encodeURIComponent(a)}`;
  const captionTxtUrl = (c) => `/api/projects/${id}/clips/${c.id}/caption.txt?platform=${CAPTION_PLATFORM}`;
  // One general caption per reel (no per-platform versions for now): the most permissive platform's rules.
  state.capPlatform = CAPTION_PLATFORM;
  const captionBlock = (c) => {
    const p = state.capPlatform;
    let text = c.captions?.[p] || '';
    const box = h('pre', { class: 'caption-preview small' });
    box.textContent = displayCaption(text); // plain text: a caption may start with an emoji
    const issues = h('div', { class: 'stack cap-issues' }, issueLines(c.caption_issues?.[p]));
    const editor = h('textarea', { dir: 'auto', rows: '7', class: 'prose', hidden: true });
    const badge = h('span', { class: 'chip', text: t('capEditedBadge'), hidden: !c.caption_edited?.[p] });
    const show = (next, iss, edited) => { text = next; box.textContent = displayCaption(next); c.captions[p] = next; issues.replaceChildren(...issueLines(iss)); badge.hidden = !edited; };
    const editBtn = h('button', { class: 'btn ghost sm', type: 'button', text: `✏ ${t('capEdit')}` });
    const saveBtn = h('button', { class: 'btn sm', type: 'button', text: `✓ ${t('save')}`, hidden: true });
    const resetBtn = h('button', { class: 'btn ghost sm', type: 'button', text: t('capReset'), hidden: !c.caption_edited?.[p] });
    const editing = (on) => { editor.hidden = !on; box.hidden = on; saveBtn.hidden = !on; editBtn.hidden = on; if (on) { editor.value = text; editor.focus(); } };
    editBtn.onclick = () => editing(true);
    const saveCaption = async (value) => {
      try {
        const r = await api(`/api/projects/${id}/clips/${c.id}/caption`, { method: 'PUT', body: { platform: p, text: value } });
        show(r.caption, r.issues, r.edited); resetBtn.hidden = !r.edited; editing(false); toast(`✓ ${t('saved')}`);
      } catch (e) { fail(e); }
    };
    saveBtn.onclick = () => saveCaption(editor.value);
    resetBtn.onclick = () => saveCaption(null);
    // Live check while editing (forbidden words, length, required parts).
    let checkTimer;
    editor.addEventListener('input', () => {
      clearTimeout(checkTimer);
      checkTimer = setTimeout(async () => {
        try { issues.replaceChildren(...issueLines((await api(`/api/projects/${id}/caption-check`, { method: 'POST', body: { platform: p, text: editor.value } })).issues)); } catch { /* check only */ }
      }, 400);
    });
    const regen = h('button', { class: 'btn ghost sm', type: 'button', text: `↻ ${t('capRegenerate')}`, onclick: async (ev) => {
      if (c.caption_edited && Object.values(c.caption_edited).some(Boolean) && !confirm(t('capRegenerateConfirm'))) return;
      const btn = ev.currentTarget; btn.disabled = true;
      try {
        const r = await api(`/api/projects/${id}/clips/${c.id}/caption/regenerate`, { method: 'POST' });
        Object.assign(c, { captions: r.captions, caption_issues: r.issues, caption_edited: r.edited });
        show(r.captions[p], r.issues[p], false); resetBtn.hidden = true; editing(false);
        toast(r.ai ? `✓ ${t('capRegenerated')}` : t('capRegeneratedCta'));
      } catch (e) { fail(e); }
      btn.disabled = false;
    } });
    return h('div', { class: 'caption-block' },
      h('div', { class: 'row between' }, h('b', { text: `💬 ${t('captionReady')}` }), badge),
      box, editor, issues,
      h('div', { class: 'row cap-actions' },
        h('button', { class: 'btn secondary sm', type: 'button', text: `📋 ${t('capCopyAll')}`, onclick: () => copy(editor.hidden ? text : editor.value) }),
        c.hashtags ? h('button', { class: 'btn ghost sm', type: 'button', text: `# ${t('capCopyHashtags')}`, onclick: () => copy(c.hashtags) }) : null,
        editBtn, saveBtn, resetBtn, regen));
  };
  const clipCards = clips.map((c) => {
    const renderedFor = (a) => c.renders.find((r) => r.aspectRatio === a);
    const shown = renderedFor(mainAspect) ? mainAspect : c.renders[0]?.aspectRatio;
    const ratioClass = `r-${(shown || mainAspect).replace(':', 'x')}`;
    const media = shown
      ? h('div', { class: `reel-media ${ratioClass}` },
          h('video', { src: previewUrl(c, shown), controls: true, preload: 'metadata', playsinline: true,
            poster: renderedFor(shown)?.cover ? coverUrl(id, c.id, shown) : null }))
      : h('div', { class: `reel-media placeholder ${ratioClass}` },
          h('div', { class: 'ph-hook', text: c.hook_text || c.title || '' }),
          h('div', { class: 'ph-state' }, exporting ? h('span', { class: 'spinner' }) : null, h('span', { text: exporting ? t('reelPreparing') : t('reelNotExported') })));

    const pick = h('select', { class: 'compact', 'aria-label': t('aspectRatio') }, ASPECTS.map((a) => h('option', { value: a, text: a, selected: mainAspect === a })));
    const exportBtn = h('button', { class: 'btn secondary sm', disabled: busy, text: '', onclick: async () => {
      exportBtn.disabled = true;
      try {
        await api(`/api/projects/${id}/clips/${c.id}/render`, { method: 'POST', body: { aspectRatio: pick.value }, headers: { 'Idempotency-Key': `render-${crypto.randomUUID()}` } });
        toast(t('renderQueued'));
        route();
      } catch (e) { fail(e); exportBtn.disabled = false; }
    } });
    const syncBtn = () => { setText(exportBtn, renderedFor(pick.value) ? `↻ ${t('reExport')}` : `🎬 ${t('exportMp4')}`); };
    pick.addEventListener('change', syncBtn); syncBtn();
    const durationSec = Math.round(Number(c.end_time) - Number(c.start_time));

    return h('article', { class: 'reel' },
      media,
      h('div', { class: 'reel-info' },
        h('div', { class: 'reel-top' },
          h('div', { class: 'rank', text: `#${c.rank}` }),
          h('div', { class: 'grow' },
            c.hook_text ? h('div', { class: 'hook-line' }, h('span', { class: 'hook-tag', text: `🎣 ${t('hookLabel')}${c.score_breakdown?.hook ? ` ${Math.round(c.score_breakdown.hook)}` : ''}` }), h('b', { text: c.hook_text })) : null,
            h('h3', { text: c.title || '' }),
            h('div', { class: 'chips' },
              h('span', { class: 'chip ltr', text: `⏱ ${fmtTime(c.start_time)} – ${fmtTime(c.end_time)}` }),
              h('span', { class: 'chip', text: `${durationSec} ${t('seconds')}` }))),
          scoreRing(c.score)),
        c.score_breakdown ? scoreBars(c.score_breakdown) : null,
        c.rationale ? h('div', { class: 'why' }, h('b', { text: `💡 ${t('why')} ` }), c.rationale) : null,
        c.description || c.transcript ? h('details', {}, h('summary', { text: t('showTranscript') }),
          c.description ? h('p', { class: 'muted', text: c.description }) : null,
          c.transcript ? h('p', { text: c.transcript }) : null) : null,
        renderedFor(shown)?.stale && !busy ? h('p', { class: 'stale-note', text: t('edStale') }) : null,
        h('div', { class: 'clip-actions' },
          shown ? h('a', { class: 'btn sm', href: downloadUrl(c, shown), text: `⬇ ${t('downloadReel')} ${shown}`, onclick: () => setTimeout(() => fetchFile(captionTxtUrl(c)), 700) }) : null,
          source && !busy ? h('button', { class: 'btn secondary sm', type: 'button', onclick: (ev) => openReelEditor(id, c, shown || mainAspect, ev.currentTarget) }, icon('pencil'), h('span', { text: t('edOpen') })) : null,
          shown && renderedFor(shown)?.cover ? coverBtn(id, c.id, shown) : null,
          renderedFor(shown)?.subtitles ? ['srt', 'vtt'].map((f) => h('a', { class: 'btn ghost sm ltr', href: `/api/projects/${id}/clips/${c.id}/subtitles?aspectRatio=${encodeURIComponent(shown)}&format=${f}`, text: `⬇ ${f.toUpperCase()}`, title: t('subsHint') })) : null,
          c.renders.filter((r) => r.aspectRatio !== shown).map((r) => h('a', { class: 'btn ghost sm', href: downloadUrl(c, r.aspectRatio), text: `⬇ ${r.aspectRatio}`, onclick: () => setTimeout(() => fetchFile(captionTxtUrl(c)), 700) })),
          h('span', { class: 'grow' }),
          pick, exportBtn),
        c.captions ? captionBlock(c) : null));
  });

  const readyCount = clips.filter((c) => c.renders.some((r) => r.aspectRatio === mainAspect)).length;
  const downloadAll = readyCount ? h('button', { class: 'btn sm', type: 'button', text: `⬇ ${t('downloadAll')} (${readyCount})`, onclick: async () => {
    for (const c of clips) {
      if (!c.renders.some((r) => r.aspectRatio === mainAspect)) continue;
      fetchFile(downloadUrl(c, mainAspect));
      await new Promise((r) => setTimeout(r, 900));
      fetchFile(captionTxtUrl(c));
      await new Promise((r) => setTimeout(r, 600));
    }
  } }) : null;
  const zipAll = readyCount ? h('a', { class: 'btn secondary sm', href: `/api/projects/${id}/export.zip?aspectRatio=${encodeURIComponent(mainAspect)}&platform=${CAPTION_PLATFORM}`,
    text: `⬇ ZIP (${readyCount})`, title: t('zipAllHint') }) : null;
  const exportAll = clips.length && !busy && readyCount < clips.length ? h('button', { class: 'btn secondary sm', type: 'button', text: `🎬 ${t('exportAll')} ${mainAspect}`, onclick: async (ev) => {
    const btn = ev.currentTarget; btn.disabled = true;
    try { await api(`/api/projects/${id}/render-all`, { method: 'POST', body: { aspectRatio: mainAspect }, headers: { 'Idempotency-Key': `render-all-${crypto.randomUUID()}` } }); toast(t('renderQueued')); route(); }
    catch (e) { fail(e); btn.disabled = false; }
  } }) : null;

  // More reels from the same video: new moments only, the ones already made stay.
  const moreCount = h('select', { 'aria-label': t('moreCount') }, [3, 5, 8, 10].map((n) => h('option', { value: String(n), text: String(n), selected: n === 5 })));
  const moreBar = clips.length && !busy ? h('div', { class: 'more-bar' },
    h('div', {}, h('b', { text: `＋ ${t('moreTitle')}` }), h('small', { class: 'muted', text: t('moreSub') })),
    h('div', { class: 'row' }, moreCount,
      h('button', { class: 'btn sm', type: 'button', text: t('moreBtn'), onclick: async (ev) => {
        const btn = ev.currentTarget; btn.disabled = true;
        try {
          await api(`/api/projects/${id}/more`, { method: 'POST', body: { count: Number(moreCount.value) }, headers: { 'Idempotency-Key': `more-${crypto.randomUUID()}` } });
          toast(t('processingStarted')); route();
        } catch (e) { fail(e); btn.disabled = false; }
      } }))) : null;

  const clipsSection = h('div', { class: 'card' },
    h('div', { class: 'card-title' },
      h('div', { class: 'row' }, h('div', { class: 'section-icon', text: '🎬' }), h('div', {}, h('h2', { text: t('reelsTitle') }), h('div', { class: 'sub', text: clips.length ? `${readyCount}/${clips.length} ${t('reelsReady')} · ${t('disclaimer')}` : t('disclaimer') }))),
      h('div', { class: 'row' }, data.hasTranscript ? h('a', { class: 'btn secondary sm', href: `#/t/${id}`, text: `📝 ${t('txAll')}` }) : null, exportAll, downloadAll, zipAll)),
    moreBar,
    clips.length ? h('div', { class: 'reels' }, clipCards)
      : h('div', { class: 'empty' }, h('div', { class: 'big', text: busy ? '⏳' : '🎬' }), h('p', { text: busy ? t('clipsComing') : t('noClipsYet') })));

  // Preserve in-progress inputs across poll refreshes.
  const typing = document.activeElement && $app.contains(document.activeElement) && ['INPUT', 'SELECT', 'TEXTAREA'].includes(document.activeElement.tagName);
  const watching = [...$app.querySelectorAll('video')].some((v) => !v.paused);
  if (!((typing || watching) && state.pollTimer)) {
    const first = source && project.status !== 'draft' ? [clipsSection, setupCard] : [setupCard, clipsSection];
    show(h('div', { class: 'project-center' }, header, ...first));
  }

  clearTimeout(state.pollTimer);
  state.pollTimer = busy ? setTimeout(() => location.hash === `#/p/${id}` && renderProject(id).catch(fail), 3000) : null;
}

// ---------------- transcripts ----------------
/** The transcript tool's own page: one file or link in, all the words out. */
async function renderTexts() {
  const first = await api('/api/projects?limit=20&purpose=text');
  const file = h('input', { type: 'file', accept: 'video/*,audio/*', class: 'hidden' });
  const link = h('input', { class: 'ltr', type: 'url', placeholder: 'https://drive.google.com/file/…' });
  const rights = h('input', { type: 'checkbox', id: 'tx-rights' });
  const hint = h('small', { text: t('txDropHint') });
  let picked = null;
  const take = (f) => { if (!f) return; picked = f; hint.textContent = `${f.name} · ${(f.size / 1048576).toFixed(0)} MB`; drop.classList.add('picked'); link.value = ''; };
  const drop = h('div', { class: 'dropzone', role: 'button', tabindex: '0', onclick: () => file.click(), onkeydown: (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); file.click(); } } },
    h('div', { class: 'drop-art', 'aria-hidden': 'true' }, h('i'), h('i'), h('span', {}, icon('upload'))),
    h('strong', { class: 'drop-idle', text: t('txDrop') }), h('strong', { class: 'drop-now', text: t('dropRelease') }), hint,
    h('div', { class: 'drop-bar', 'aria-hidden': 'true' }, h('b')));
  file.addEventListener('change', () => take(file.files[0]));
  drop.addEventListener('dragover', (ev) => { ev.preventDefault(); drop.classList.add('drag'); });
  drop.addEventListener('dragleave', (ev) => { if (!drop.contains(ev.relatedTarget)) drop.classList.remove('drag'); });
  drop.addEventListener('drop', (ev) => { ev.preventDefault(); drop.classList.remove('drag'); take(ev.dataTransfer.files[0]); });
  link.addEventListener('input', () => { if (link.value) { picked = null; drop.classList.remove('picked'); hint.textContent = t('txDropHint'); } });
  const go = h('button', { class: 'btn', type: 'button', text: t('txStart'), onclick: async () => {
    let url = null;
    if (!picked && !(url = readLink(link))) return;
    if (!rights.checked) return askRights(rights);
    const max = state.user?.limits?.maxUploadMb;
    if (picked && max && picked.size > max * 1048576) return toast(errorText('FILE_TOO_LARGE'), true);
    go.disabled = true;
    let id = null;
    try {
      const title = (picked ? picked.name.replace(/\.[^.]+$/, '') : `${t('txWords')} · ${new Date().toLocaleDateString(state.locale)}`).slice(0, 200) || t('txWords');
      id = (await api('/api/projects', { method: 'POST', body: { title, settings: { purpose: 'text', outputLanguage: state.locale, captionStyle: 'highlight', tighten: true } } })).project.id;
      if (picked) {
        const fd = new FormData();
        fd.append('rightsConfirmed', 'true'); // must precede the file part
        fd.append('file', picked);
        drop.classList.add('sending');
        await uploadForm(`/api/projects/${id}/source/upload`, fd, (f, left) => { drop.style.setProperty('--p', `${Math.round(f * 100)}%`); hint.textContent = uploadText(f, left); }, drop);
      } else await api(`/api/projects/${id}/source/url`, { method: 'POST', body: { url, rightsConfirmed: true } });
      await api(`/api/projects/${id}/process`, { method: 'POST', headers: { 'Idempotency-Key': `process-${crypto.randomUUID()}` } });
      location.hash = `#/t/${id}`;
    } catch (e) {
      fail(e); go.disabled = false; drop.classList.remove('sending');
      if (picked) take(picked);
      if (id) api(`/api/projects/${id}`, { method: 'DELETE' }).catch(() => {}); // nothing started: leave no empty project behind
    }
  } });
  const row = (p) => h('a', { class: 'tx-row', href: `#/t/${p.id}` }, h('b', { dir: 'auto', text: p.title }),
    h('span', { class: 'muted small' }, p.duration ? h('span', { class: 'ltr', text: fmtTime(p.duration) }) : null, h('span', { text: fmtDate(p.created_at) })), statusBadge(p.status));
  const list = h('div', { class: 'tx-list' }, first.projects.map(row));
  let cursor = first.nextCursor;
  show(
    h('div', { class: 'page-head' }, h('div', {}, h('h1', { text: t('txTitle') }), h('p', { text: t('txSub') }))),
    allowance(),
    h('div', { class: 'card tx-start' }, drop, file,
      h('div', { class: 'stack' },
        h('label', { class: 'field' }, h('span', { text: t('txOrLink') }), link), platformWarning(link, () => file.click()),
        h('label', { class: 'check', for: 'tx-rights' }, rights, h('span', { text: t('rightsConfirm') })), go)),
    h('section', { class: 'home-block' }, h('div', { class: 'card-title' }, h('h2', { text: t('txMine') })),
      first.projects.length ? h('div', {}, list, moreButton(async () => {
        const next = await api(`/api/projects?limit=20&purpose=text&cursor=${encodeURIComponent(cursor)}`);
        cursor = next.nextCursor; list.append(...next.projects.map(row)); return next.hasMore;
      }, first.hasMore)) : h('p', { class: 'muted', text: t('txNone') })));
}

/** What is open on a transcript page; it stays as it is while the page refreshes itself. */
let txView = { id: null };
async function renderTranscript(id) {
  const data = await api(`/api/projects/${id}/transcript`);
  if (txView.id !== id) txView = { id, tab: 'words', from: null, to: null, q: '', lang: null, times: false };
  const view = txView;
  const { project, source, job, lines, outputs } = data;
  const busy = IN_FLIGHT.includes(project.status);
  const here = () => location.hash === `#/t/${id}`;
  const base = `/api/projects/${id}/transcript`;
  const notes = outputs.find((o) => o.kind === 'notes' && o.status === 'ready');
  const notesRow = outputs.find((o) => o.kind === 'notes');
  const done = outputs.filter((o) => o.kind === 'translation' && o.status === 'ready');
  const waiting = outputs.find((o) => o.kind === 'translation' && ['queued', 'working'].includes(o.status));
  if (!done.some((o) => o.language === view.lang)) view.lang = done[0]?.language ?? null;
  const translated = () => (view.tab === 'translate' ? done.find((o) => o.language === view.lang)?.content.lines : null);
  const textOf = (i) => translated()?.[i] ?? lines[i].text;
  const canCut = source?.stored && source.hasVideo;

  const post = async (path, body, message) => {
    try { await api(`${base}/${path}`, { method: 'POST', body }); if (message) toast(message); renderTranscript(id).catch(fail); return true; } catch (e) { fail(e); return false; }
  };
  const makeReel = (from, to) => post('reel', { from, to }, t('txReelMade'));

  // ---- the video or sound itself
  const player = source?.stored ? h(source.hasVideo ? 'video' : 'audio', { class: 'tx-player', src: `/api/projects/${id}/source/preview`, controls: true, preload: 'metadata', playsinline: true }) : null;
  const playAt = (s) => { if (!player) return; player.currentTime = s; player.play().catch(() => {}); };
  const timeBtn = (s) => h(player ? 'button' : 'span', player ? { class: 'ed-time ltr', type: 'button', 'aria-label': `${t('edPlay')} ${fmtTime(s)}`, text: fmtTime(s), onclick: () => playAt(s) } : { class: 'ed-time ltr', text: fmtTime(s) });

  // ---- the words
  let rows = [], box = null, bar = null;
  const marked = (text) => {
    const q = view.q.trim().toLowerCase(), at = q ? text.toLowerCase().indexOf(q) : -1;
    return at < 0 ? [text] : [text.slice(0, at), h('mark', { text: text.slice(at, at + q.length) }), text.slice(at + q.length)];
  };
  const pickLine = (i) => {
    if (view.from == null) view.from = view.to = i;
    else if (view.from === view.to && view.from === i) view.from = view.to = null;
    else if (view.from === view.to) [view.from, view.to] = [Math.min(view.from, i), Math.max(view.from, i)];
    else view.from = view.to = i;
    paint();
  };
  const paint = () => {
    const has = view.from != null;
    rows.forEach((r, i) => { const on = has && i >= view.from && i <= view.to; r.classList.toggle('picked', on); r.lastChild.setAttribute?.('aria-pressed', String(on)); });
    if (!bar) return;
    bar.hidden = !has;
    if (!has) return;
    const length = lines[view.to].end - lines[view.from].start, one = view.from === view.to && view.tab === 'words';
    bar.replaceChildren(...[
      h('span', { class: 'tx-count' }, `${t('txPicked')}: `, h('b', { class: 'ltr', text: fmtTime(Math.round(length)) })),
      canCut ? h('button', { class: 'btn sm', type: 'button', text: t('txMakeReel'), disabled: busy, onclick: async (ev) => { ev.currentTarget.disabled = true; if (await makeReel(view.from, view.to)) view.from = view.to = null; else paint(); } }) : null,
      h('button', { class: 'btn secondary sm', type: 'button', text: t('copy'), onclick: () => copy(lines.slice(view.from, view.to + 1).map((_, k) => textOf(view.from + k)).join(' ')) }),
      one && !busy ? h('button', { class: 'btn ghost sm', type: 'button', text: t('txFix'), onclick: () => correct(view.from) }) : null,
      h('button', { class: 'icon-btn', type: 'button', 'aria-label': t('txClear'), text: '✕', onclick: () => { view.from = view.to = null; paint(); } })].filter(Boolean));
  };
  const correct = (i) => {
    const area = h('textarea', { dir: 'auto', rows: '3', maxlength: '2000', 'aria-label': t('txFix') });
    area.value = lines[i].text;
    const old = rows[i].lastChild;
    const close = () => { form.replaceWith(old); old.replaceChildren(...marked(lines[i].text)); paint(); };
    const form = h('div', { class: 'tx-fix' }, area, h('div', { class: 'row' },
      h('button', { class: 'btn sm', type: 'button', text: t('save'), onclick: async () => {
        try { lines[i].text = (await api(`${base}/lines/${i}`, { method: 'PUT', body: { text: area.value } })).text; view.from = view.to = null; close(); toast(`✓ ${t('saved')}`); } catch (e) { fail(e); }
      } }),
      h('button', { class: 'btn ghost sm', type: 'button', text: t('cancel'), onclick: close })));
    old.replaceWith(form); bar.hidden = true; area.focus();
  };
  const wordsPane = () => {
    const found = h('span', { class: 'muted small', role: 'status' });
    const search = h('input', { type: 'search', value: view.q, placeholder: t('txSearch'), 'aria-label': t('txSearch') });
    const filter = () => {
      const q = view.q.trim().toLowerCase();
      let n = 0;
      rows.forEach((r, i) => { const text = textOf(i), hit = !q || text.toLowerCase().includes(q); r.hidden = !hit; if (hit) n++; if (r.lastChild.classList.contains('tx-say')) r.lastChild.replaceChildren(...marked(text)); });
      found.textContent = q ? t('txFound').replace('{n}', n) : '';
    };
    let timer;
    search.addEventListener('input', () => { view.q = search.value; clearTimeout(timer); timer = setTimeout(filter, 150); });
    rows = lines.map((l, i) => h('div', { class: 'tx-line' }, timeBtn(l.start), h('button', { class: 'tx-say', type: 'button', dir: 'auto', 'aria-pressed': 'false', text: textOf(i), onclick: () => pickLine(i) })));
    box = h('div', { class: 'tx-lines' }, rows);
    bar = h('div', { class: 'tx-bar', hidden: true });
    if (view.q) filter();
    return [h('div', { class: 'tx-find' }, search, found, h('button', { class: 'btn ghost sm', type: 'button', text: t('txCopyAll'), onclick: () => copy(lines.map((_, i) => textOf(i)).join('\n')) })),
      h('p', { class: 'muted small', text: t('txPickHint') }), h('div', { class: 'tx-frame' }, box, bar)];
  };
  player?.addEventListener('timeupdate', () => {
    if (!box?.isConnected) return;
    let i = lines.findIndex((l) => player.currentTime < l.end); if (i < 0) i = lines.length - 1;
    if (rows[i]?.classList.contains('now')) return;
    box.querySelector('.now')?.classList.remove('now');
    rows[i]?.classList.add('now');
    if (!player.paused && view.from == null && rows[i] && !rows[i].hidden) box.scrollTo({ top: rows[i].offsetTop - box.clientHeight / 3, behavior: CALM.matches ? 'auto' : 'smooth' });
  });

  // ---- summary, chapters, quotes
  const langSelect = (value) => h('select', { 'aria-label': t('captionLanguage') }, Object.entries(state.i18n.captionLanguages).map(([code, label]) => h('option', { value: code, text: label, selected: code === value })));
  const waitLine = () => h('div', { class: 'tx-wait' }, h('span', { class: 'spinner' }), h('span', { text: t('txWriting') }), h('b', { class: 'ltr', id: 'tx-pct', text: `${job?.progress ?? 0}%` }));
  const notesPane = () => {
    const pick = langSelect(notesRow?.language ?? state.locale);
    const ask = h('div', { class: 'tx-ask' }, h('p', { text: notesRow?.status === 'failed' ? t('txFailed') : t('txNotesAsk') }), h('div', { class: 'row' }, pick,
      h('button', { class: `btn${notes ? ' secondary' : ''} sm`, type: 'button', disabled: busy, text: t('txWrite'), onclick: () => post('write', { kind: 'notes', language: pick.value }) })));
    const pending = outputs.some((o) => o.kind === 'notes' && ['queued', 'working'].includes(o.status)) && busy;
    if (!notes) return [pending ? waitLine() : ask];
    const n = notes.content;
    const part = (title, body, text) => h('section', { class: 'tx-part' }, h('div', { class: 'row between' }, h('h3', { text: title }), text ? h('button', { class: 'btn ghost sm', type: 'button', text: title === t('txChapters') ? t('txChaptersCopy') : t('copy'), onclick: () => copy(text) }) : null), body);
    return [
      pending ? waitLine() : null,
      part(t('txSummary'), h('p', { dir: 'auto', text: n.summary }), n.summary),
      n.points.length ? part(t('txPoints'), h('ul', { dir: 'auto' }, n.points.map((p) => h('li', { text: p }))), n.points.map((p) => `- ${p}`).join('\n')) : null,
      n.chapters.length ? part(t('txChapters'), h('div', { class: 'tx-chapters' }, n.chapters.map((c) => h('div', {}, timeBtn(c.start), h('span', { dir: 'auto', text: c.title })))), n.chapters.map((c) => `${fmtTime(c.start)} ${c.title}`).join('\n')) : null,
      n.quotes.length ? part(t('txQuotes'), h('div', { class: 'tx-quotes' }, n.quotes.map((q) => h('div', {}, h('blockquote', { dir: 'auto', text: q.text }), h('div', { class: 'row' }, timeBtn(q.start),
        canCut && q.end - q.start >= 3 ? h('button', { class: 'btn secondary sm', type: 'button', disabled: busy, text: t('txMakeReel'), onclick: () => makeReel(q.from, q.to) }) : null,
        h('button', { class: 'btn ghost sm', type: 'button', text: t('copy'), onclick: () => copy(q.text) })))))) : null,
      n.titles.length ? part(t('txTitles'), h('ul', { dir: 'auto' }, n.titles.map((p) => h('li', { text: p }))), n.titles.join('\n')) : null,
      n.post ? part(t('txPost'), h('p', { class: 'tx-post', dir: 'auto', text: n.post }), n.post) : null,
      h('small', { class: 'faint', text: t('txAiNote') }), pending ? null : ask];
  };
  const translatePane = () => {
    const pick = langSelect(view.lang ?? (state.locale === 'ar' ? 'en' : 'ar'));
    const failed = outputs.some((o) => o.kind === 'translation' && o.status === 'failed');
    return [
      done.length ? h('div', { class: 'chips' }, done.map((o) => h('button', { type: 'button', class: `chip${o.language === view.lang ? ' on' : ''}`, 'aria-pressed': String(o.language === view.lang), text: state.i18n.captionLanguages[o.language], onclick: () => { view.lang = o.language; drawPane(); } }))) : null,
      waiting && busy ? waitLine() : h('div', { class: 'tx-ask' }, h('p', { text: failed && !done.length ? t('txFailed') : t('txTranslateAsk') }), h('div', { class: 'row' }, pick,
        h('button', { class: 'btn sm', type: 'button', disabled: busy, text: t('txDoTranslate'), onclick: () => post('write', { kind: 'translation', language: pick.value }) }))),
      ...(view.lang ? wordsPane() : [])];
  };
  const pane = h('div', { class: 'tx-pane' });
  const tabs = h('div', { class: 'segmented', role: 'group' });
  const drawPane = () => {
    rows = []; box = bar = null;
    tabs.replaceChildren(...[['words', 'txWords'], ['notes', 'txSummary'], ['translate', 'txTranslate']].map(([k, label]) =>
      h('button', { type: 'button', class: view.tab === k ? 'on' : '', 'aria-pressed': String(view.tab === k), text: t(label), onclick: () => { view.tab = k; view.from = view.to = null; drawPane(); } })));
    pane.replaceChildren(...(view.tab === 'words' ? wordsPane() : view.tab === 'notes' ? notesPane() : translatePane()).filter(Boolean));
    paint();
  };

  const times = h('input', { type: 'checkbox', id: 'tx-times', checked: view.times, onchange: () => { view.times = times.checked; } });
  const fileBtn = (format, label) => h('button', { class: 'btn secondary sm', type: 'button', text: label, onclick: () =>
    fetchFile(`${base}/file?format=${format}&times=${view.times ? 1 : 0}${view.tab === 'translate' && view.lang ? `&language=${view.lang}` : ''}`) });
  const side = h('aside', { class: 'tx-side' },
    player ?? h('p', { class: 'muted small', text: t('txGone') }),
    h('div', { class: 'tx-files' }, h('h3', { text: t('txDownload') }), h('div', { class: 'tx-file-grid' }, fileBtn('docx', 'Word'), fileBtn('txt', 'TXT'), fileBtn('srt', 'SRT'), fileBtn('vtt', 'VTT')),
      h('label', { class: 'check', for: 'tx-times' }, times, h('span', { text: t('txTimes') }))),
    data.reels ? h('a', { class: 'btn secondary', href: `#/p/${id}`, text: t('txReels').replace('{n}', data.reels) }) : null,
    canCut && !data.reels ? h('button', { class: 'btn', type: 'button', disabled: busy, text: t('txBest'), onclick: () => post('best-reels', {}, t('processingStarted')) }) : null);

  const failedJob = project.status === 'failed' && job?.error_code;
  show(h('div', { class: 'tx-page' },
    h('div', { class: 'page-head slim' }, h('h1', { dir: 'auto', text: project.title }), h('div', { class: 'row' }, statusBadge(project.status),
      h('a', { href: '#/text', class: 'btn ghost sm', text: backText() }),
      h('button', { class: 'btn danger sm', type: 'button', text: t('deleteProject'), onclick: async () => { if (!confirm(t('confirmDelete'))) return; try { await api(`/api/projects/${id}`, { method: 'DELETE' }); location.hash = '#/text'; } catch (e) { fail(e); } } }))),
    lines.length ? h('div', { class: 'tx-grid' }, side, h('div', { class: 'card tx-main' }, tabs, pane))
      : h('div', { class: 'card tx-empty' }, failedJob
        ? [h('p', { text: errorText(job.error_code) }), h('div', { class: 'row' }, h('button', { class: 'btn', type: 'button', text: t('retry'), onclick: async (ev) => { const btn = ev.currentTarget; btn.disabled = true; try { await api(`/api/projects/${id}/process`, { method: 'POST', headers: { 'Idempotency-Key': `process-${crypto.randomUUID()}` } }); renderTranscript(id).catch(fail); } catch (e) { fail(e); btn.disabled = false; } } }), h('a', { class: 'btn ghost', href: '#/text', text: t('uploadInstead') }))]
        : busy ? [h('div', { class: 'tx-wait' }, h('span', { class: 'spinner' }), h('b', { id: 'tx-stage', text: t(`status_${project.status}`) }), h('b', { class: 'ltr', id: 'tx-pct', text: `${job?.progress ?? 0}%` })), h('p', { class: 'muted', text: t('txWorking') })]
        : [h('p', { text: t('err_TRANSCRIPT_MISSING') }), h('div', { class: 'row' }, h('a', { class: 'btn', href: '#/text', text: t('txStart') }))])));
  if (lines.length) drawPane();

  // While work goes on only the numbers change; the page is drawn again when something new is ready.
  const mark = (d) => JSON.stringify([IN_FLIGHT.includes(d.project.status), d.lines.length, d.reels, d.outputs.map((o) => [o.kind, o.language, o.status === 'ready', o.status === 'failed'])]);
  const seen = mark(data);
  const watch = async () => {
    if (!here()) return;
    const d = await api(base).catch(() => null);
    if (!here()) return;
    if (d && mark(d) !== seen && !document.querySelector('.tx-fix') && (!player || player.paused)) return renderTranscript(id).catch(fail);
    if (d) { const pct = document.getElementById('tx-pct'), stage = document.getElementById('tx-stage'); if (pct) pct.textContent = `${d.job?.progress ?? 0}%`; if (stage) stage.textContent = t(`status_${d.project.status}`); }
    state.pollTimer = setTimeout(watch, 4000);
  };
  clearTimeout(state.pollTimer);
  state.pollTimer = busy && here() ? setTimeout(watch, 4000) : null;
}

// ---------------- reel editor ----------------
/** Trims a reel on the original video and corrects the words on it, then exports it again. */
async function openReelEditor(projectId, clip, aspect, opener) {
  if (opener) opener.disabled = true;
  let data;
  try { data = await api(`/api/projects/${projectId}/clips/${clip.id}/editor`); } catch (e) { fail(e); return; } finally { if (opener) opener.disabled = false; }
  if (!data.sourceAvailable) return toast(t('err_SOURCE_EXPIRED'), true);
  const lo = data.windowStart, hi = data.windowEnd;
  let { start, end } = data;
  const cues = data.cues.map((c) => ({ ...c }));
  let textChanged = data.edited, dirty = false;

  const dlg = h('dialog', { class: 'dialog editor', 'aria-labelledby': 'ed-title' });
  const clock = (s) => { const v = Math.max(0, Math.round(s * 10) / 10); return `${Math.floor(v / 60)}:${(v % 60).toFixed(1).padStart(4, '0')}`; };
  const caption = h('div', { class: 'ed-caption', dir: 'auto' });
  const video = h('video', { src: `/api/projects/${projectId}/source/preview`, preload: 'metadata', playsinline: true });
  const note = h('p', { class: 'muted small', hidden: true, text: t('edNoPreview') });
  video.addEventListener('error', () => { note.hidden = false; });
  const playBtn = h('button', { class: 'btn sm', type: 'button', onclick: () => {
    if (!video.paused) return video.pause();
    if (video.currentTime < start - 0.05 || video.currentTime >= end - 0.1) video.currentTime = start;
    video.play().catch(() => { note.hidden = false; });
  } });
  const syncPlay = () => { const text = video.paused ? t('edPlay') : t('edPause'); playBtn.replaceChildren(icon(video.paused ? 'play' : 'pause'), h('span', { text })); };
  const now = h('span', { class: 'ltr ed-now' });

  // Two handles on one track. The track runs left to right in every language, like the video's own time.
  const handle = (label, value) => h('input', { type: 'range', min: String(lo), max: String(hi), step: '0.05', value: String(value), 'aria-label': label });
  const startIn = handle(t('edStart'), start), endIn = handle(t('edEnd'), end);
  const fill = h('span', { class: 'ed-fill' }), head = h('span', { class: 'ed-head' });
  const pct = (s) => `${((Math.min(hi, Math.max(lo, s)) - lo) / (hi - lo || 1)) * 100}%`;
  const length = h('b'), startOut = h('b', { class: 'ltr' }), endOut = h('b', { class: 'ltr' });
  const list = h('div', { class: 'ed-lines' });
  const rows = cues.map((c) => {
    const input = h('input', { type: 'text', dir: 'auto', value: c.text, maxlength: '300', 'aria-label': `${t('edLines')} ${clock(c.start)}`,
      oninput: () => { c.text = input.value; textChanged = dirty = true; tick(); }, onfocus: () => { if (video.paused) video.currentTime = Math.max(start, c.start + 0.01); } });
    const row = h('div', { class: 'ed-line' }, h('button', { class: 'ed-time ltr', type: 'button', text: clock(c.start), 'aria-label': `${t('edPlay')} ${clock(c.start)}`, onclick: () => { video.currentTime = Math.max(start, c.start); video.play().catch(() => {}); } }), input);
    list.append(row);
    return { c, row };
  });
  const tick = () => {
    const at = video.currentTime || start;
    setText(now, clock(at));
    head.style.left = pct(at);
    const c = cues.find((x) => at >= x.start && at < x.end);
    setText(caption, at >= start - 0.05 && at <= end ? c?.text ?? '' : '');
    for (const r of rows) r.row.classList.toggle('on', r.c === c);
  };
  const paint = () => {
    startIn.value = String(start); endIn.value = String(end);
    fill.style.left = pct(start); fill.style.width = `calc(${pct(end)} - ${pct(start)})`;
    setText(startOut, clock(start)); setText(endOut, clock(end)); setText(length, `${(end - start).toFixed(1)} ${t('seconds')}`);
    for (const r of rows) r.row.hidden = r.c.end <= start + 0.05 || r.c.start >= end - 0.05;
    tick();
  };
  const move = (side, value) => {
    dirty = true;
    if (side === 'start') { start = Math.round(Math.min(end - 3, Math.max(lo, value)) * 100) / 100; video.currentTime = start; }
    else { end = Math.round(Math.max(start + 3, Math.min(hi, value)) * 100) / 100; video.currentTime = Math.max(start, end - 1.5); }
    paint();
  };
  startIn.addEventListener('input', () => move('start', Number(startIn.value)));
  endIn.addEventListener('input', () => move('end', Number(endIn.value)));
  const nudges = (side, label, out) => h('div', { class: 'ed-side' }, h('span', { text: label }), out,
    h('div', { class: 'row' },
      h('button', { class: 'btn ghost sm ltr', type: 'button', text: '−0.5', 'aria-label': `${label} −0.5`, onclick: () => move(side, (side === 'start' ? start : end) - 0.5) }),
      h('button', { class: 'btn ghost sm ltr', type: 'button', text: '+0.5', 'aria-label': `${label} +0.5`, onclick: () => move(side, (side === 'start' ? start : end) + 0.5) }),
      h('button', { class: 'btn ghost sm', type: 'button', text: t('edHere'), title: t('edHereHint'), onclick: () => move(side, video.currentTime) })));

  let frame = 0;
  const loop = () => { if (video.currentTime >= end) { video.pause(); video.currentTime = start; } tick(); frame = video.paused ? 0 : requestAnimationFrame(loop); };
  video.addEventListener('play', () => { syncPlay(); if (!frame) frame = requestAnimationFrame(loop); });
  video.addEventListener('pause', syncPlay);
  video.addEventListener('seeked', tick);
  video.addEventListener('loadedmetadata', () => { video.currentTime = start; });

  const save = async (keepText, btn) => {
    btn.disabled = true;
    try {
      const inside = cues.filter((c) => c.end > start && c.start < end).map(({ start: s, end: e, text, words, raw }) => ({ start: s, end: e, text, words, raw }));
      await api(`/api/projects/${projectId}/clips/${clip.id}/edit`, { method: 'PUT', body: { start, end, cues: keepText ? inside : null } });
      dirty = false; dlg.close();
      await api(`/api/projects/${projectId}/clips/${clip.id}/render`, { method: 'POST', body: { aspectRatio: aspect }, headers: { 'Idempotency-Key': `render-${crypto.randomUUID()}` } });
      toast(t('renderQueued'));
      route();
    } catch (e) { fail(e); btn.disabled = false; if (!dlg.open) route(); }
  };
  const mayClose = () => !dirty || confirm(t('edDiscard'));
  dlg.addEventListener('cancel', (ev) => { if (!mayClose()) ev.preventDefault(); });
  dlg.addEventListener('close', () => { cancelAnimationFrame(frame); video.pause(); video.removeAttribute('src'); dlg.remove(); });
  dlg.append(
    h('div', { class: 'pay-head' }, h('h2', { id: 'ed-title', text: t('edTitle') }),
      h('button', { class: 'icon-btn', type: 'button', 'aria-label': t('close'), text: '✕', onclick: () => mayClose() && dlg.close() })),
    h('div', { class: 'ed-grid' },
      h('div', { class: 'ed-main' },
        h('div', { class: 'ed-screen' }, video, caption), note,
        h('div', { class: 'row between' }, playBtn, now, h('span', { class: 'muted' }, `${t('edLength')} `, length)),
        h('div', { class: 'ed-track', dir: 'ltr' }, fill, head, startIn, endIn),
        h('div', { class: 'ed-sides' }, nudges('start', t('edStart'), startOut), nudges('end', t('edEnd'), endOut))),
      h('div', { class: 'ed-words' }, h('h3', { text: t('edLines') }), h('p', { class: 'muted small', text: t('edLinesHint') }), list)),
    h('div', { class: 'ed-foot' },
      h('button', { class: 'btn', type: 'button', text: t('edSave'), onclick: (ev) => save(textChanged, ev.currentTarget) }),
      data.edited ? h('button', { class: 'btn ghost', type: 'button', text: t('edReset'), onclick: (ev) => save(false, ev.currentTarget) }) : null));
  document.body.append(dlg);
  syncPlay(); paint();
  dlg.showModal();
}

// ---------------- owner panel ----------------
async function renderAdmin() {
  if (!state.user.isOwner) { location.hash = '#/'; return; }
  const [codePage, ov, yt, userPage, fbPage, extPage] = await Promise.all([
    api('/api/admin/codes?limit=20'),
    api('/api/admin/overview').catch(() => null),
    api('/api/admin/youtube-cookies').catch(() => ({ configured: false, updatedAt: null })),
    api('/api/admin/users?limit=20').catch(() => ({ users: [], hasMore: false })),
    api('/api/admin/feedback?limit=20').catch(() => ({ feedback: [], summary: { n: 0 } })),
    api('/api/admin/extension-requests').catch(() => ({ requests: [] })),
  ]);
  if (ov) { state.openReports = ov.open_reports; state.pendingExt = ov.pending_extensions; renderNav(); }
  const { codes } = codePage;
  const trialUsers = userPage.users;

  // ---- create code
  const label = h('input', { placeholder: t('codeLabel'), 'aria-label': t('codeLabel'), maxlength: '100' });
  const duration = h('select', {}, [['life', 'durLifetime'], ['7', 'dur7'], ['30', 'dur30'], ['90', 'dur90'], ['182', 'dur180'], ['365', 'dur365']]
    .map(([v, k]) => h('option', { value: v, text: t(k) })));
  const reveal = h('div');
  // One key per code being made: a double click or a retry after a network error returns the same code.
  let codeKey = crypto.randomUUID();
  const createBtn = h('button', { class: 'btn', text: `＋ ${t('createCode')}`, onclick: async () => {
    if (!label.value.trim()) return flagEmpty(label);
    createBtn.disabled = true;
    try {
      const days = duration.value === 'life' ? null : Number(duration.value);
      const expiresAt = days ? new Date(Date.now() + days * 86400_000).toISOString() : null;
      const { code } = await api('/api/admin/codes', { method: 'POST', headers: { 'Idempotency-Key': codeKey }, body: { label: label.value.trim(), expiresAt } });
      codeKey = crypto.randomUUID();
      await renderAdmin();
      document.getElementById('code-reveal')?.replaceChildren(codeReveal(code, label.value.trim()));
    } catch (e) { fail(e); createBtn.disabled = false; }
  } });

  let codeBody;
  let codeRow;
  const statusText = { active: 'codeActive', expired: 'codeExpired', revoked: 'codeRevoked' };
  const table = codes.length
    ? h('div', { class: 'table-wrap' }, h('table', {},
        h('thead', {}, h('tr', {}, ['thName', 'thCode', 'thStatus', 'thExpires', 'thLastUsed', 'thProjects', ''].map((k) => h('th', { text: k ? t(k) : '' })))),
        codeBody = h('tbody', {}, codes.map(codeRow = (c) => h('tr', {},
          h('td', { text: c.label }),
          h('td', {}, h('span', { class: 'code ltr', text: c.code ?? '—' }), ' ',
            c.code ? h('button', { class: 'btn ghost sm', text: t('copy'), onclick: () => copy(c.code) }) : null),
          h('td', {}, h('span', { class: `badge ${c.status}`, text: t(statusText[c.status]) })),
          h('td', { text: c.expiresAt ? fmtDate(c.expiresAt) : t('durLifetime') }),
          h('td', { text: c.lastUsedAt ? fmtDate(c.lastUsedAt) : '—' }),
          h('td', { text: c.projectCount }),
          h('td', {}, h('div', { class: 'row' },
            c.status === 'revoked'
              ? h('button', { class: 'btn secondary sm', text: t('enable'), onclick: () => patchCode(c.id, { revoked: false }) })
              : h('button', { class: 'btn danger sm', text: t('disable'), onclick: () => confirm(t('confirmDisable')) && patchCode(c.id, { revoked: true }) }),
            h('button', { class: 'btn ghost sm', text: t('extend30'), onclick: () => {
              const base = c.expiresAt && new Date(c.expiresAt) > new Date() ? new Date(c.expiresAt) : new Date();
              patchCode(c.id, { expiresAt: new Date(base.getTime() + 30 * 86400_000).toISOString() });
            } }),
            c.expiresAt ? h('button', { class: 'btn ghost sm', text: t('makeLifetime'), onclick: () => patchCode(c.id, { expiresAt: null }) }) : null))
        )))),
        moreButton(async () => {
          const next = await api(`/api/admin/codes?limit=20&offset=${codeBody.children.length}`);
          codeBody.append(...next.codes.map(codeRow));
          return next.hasMore;
        }, codePage.hasMore))
    : h('div', { class: 'empty' }, h('div', { class: 'big', text: '🎟️' }), h('p', { text: t('noCodes') }));

  // ---- people who signed in with Google (three free days each; the owner can renew)
  const userAct = async (u, body) => {
    try { await api(`/api/admin/users/${u.id}`, { method: 'PATCH', body }); toast(`✓ ${t('saved')}`); renderAdmin(); } catch (e) { fail(e); }
  };
  const userStatus = (u) => PAID_PLANS[u.status] ? h('span', { class: 'badge completed', text: `${planName(u.status)} · ${fmtDate(u.accessUntil)}` })
    : u.status === 'free' ? h('span', { class: 'badge', text: t('planFreeName') })
    : u.status === 'unlimited' ? h('span', { class: 'badge completed', text: t('trialUnlimited') })
    : u.status === 'trial' ? h('span', { class: 'badge running', text: `${t('trialUntil')} ${fmtDate(u.accessUntil)}` })
    : h('span', { class: 'badge failed', text: t('trialEnded') });
  // Switch a plan on after the payment arrived: which plan, and for how long.
  const subscribeControls = (u) => {
    const tier = h('select', { 'aria-label': t('plansTitle') }, Object.entries(PAID_PLANS).map(([v, k]) => h('option', { value: v, text: t(k), selected: v === (PAID_PLANS[u.status] ? u.status : 'pro') })));
    const days = h('select', { 'aria-label': t('subFor') }, [[30, 'periodMonth'], [91, 'periodQuarter'], [365, 'periodYear']].map(([v, k]) => h('option', { value: v, text: t(k) })));
    return [tier, days, h('button', { class: 'btn sm', type: 'button', text: t('subActivate'), onclick: () => userAct(u, { action: 'subscribe', tier: tier.value, days: Number(days.value) }) })];
  };
  let userBody;
  let userRow;
  const usersCard = h('div', { class: 'card' },
    h('div', { class: 'card-title' }, h('div', { class: 'row' }, h('div', { class: 'section-icon', text: '👥' }),
      h('div', {}, h('h2', { text: t('trialUsersTitle') }), h('div', { class: 'sub', text: t('trialUsersSub') })))),
    trialUsers.length
      ? h('div', { class: 'table-wrap' }, h('table', { class: 'users-table' },
          h('thead', {}, h('tr', {}, ['thName', 'thEmail', 'thStatus', 'thProjects', ''].map((k) => h('th', { text: k ? t(k) : '' })))),
          userBody = h('tbody', {}, trialUsers.map(userRow = (u) => h('tr', {},
            h('td', {}, h('bdi', { text: u.name })),
            h('td', { class: 'ltr', text: u.email }),
            h('td', {}, userStatus(u)),
            h('td', { text: u.projects }),
            h('td', {}, h('div', { class: 'row' },
              ...subscribeControls(u),
              h('button', { class: 'btn ghost sm', type: 'button', text: t('trialAdd7'), onclick: () => userAct(u, { action: 'extend', days: 7 }) }),
              h('button', { class: 'btn ghost sm', type: 'button', text: t('trialAdd30'), onclick: () => userAct(u, { action: 'extend', days: 30 }) }),
              u.status !== 'unlimited' ? h('button', { class: 'btn ghost sm', type: 'button', text: t('makeLifetime'), onclick: () => userAct(u, { action: 'unlimited' }) }) : null,
              u.status !== 'ended' ? h('button', { class: 'btn danger sm', type: 'button', text: t('disable'), onclick: () => confirm(t('confirmDisable')) && userAct(u, { action: 'stop' }) }) : null)))))),
          moreButton(async () => {
            const next = await api(`/api/admin/users?limit=20&offset=${userBody.children.length}`);
            userBody.append(...next.users.map(userRow));
            return next.hasMore;
          }, userPage.hasMore))
      : h('div', { class: 'empty' }, h('div', { class: 'big', text: '👥' }), h('p', { text: t('trialUsersEmpty') })));

  // ---- people whose free days ended and who asked for more days
  const resolveExt = async (r, body, row) => {
    try {
      await api(`/api/admin/extension-requests/${r.id}`, { method: 'PATCH', body });
      toast(`✓ ${body.action === 'approve' ? t('extApproved').replace('{n}', String(body.days)) : t('extDeclined')}`);
      renderAdmin();
    } catch (e) { fail(e); row.querySelectorAll('button').forEach((b) => { b.disabled = false; }); }
  };
  const extRow = (r) => {
    const custom = h('input', { type: 'number', min: '1', max: '365', value: '14', class: 'ext-days', 'aria-label': t('extDaysLabel') });
    const row = h('div', { class: 'ext-req' },
      h('div', { class: 'ext-who' },
        h('b', {}, h('bdi', { text: r.display_name || r.email })),
        h('span', { class: 'faint ltr', text: r.email }),
        h('span', { class: 'chips' },
          h('span', { class: 'chip', text: `${r.projects} ${t('extProjects')}` }),
          r.rating ? h('span', { class: 'chip', text: '★'.repeat(r.rating) }) : null,
          h('span', { class: 'chip', text: `${t('extAskedOn')} ${fmtDate(r.created_at)}` })),
        r.message ? h('p', { class: 'ext-msg', dir: 'auto', text: r.message }) : null),
      h('div', { class: 'ext-actions' },
        h('button', { class: 'btn sm', type: 'button', text: t('extAdd7'), onclick: (ev) => { ev.target.closest('button').disabled = true; resolveExt(r, { action: 'approve', days: 7 }, row); } }),
        h('button', { class: 'btn sm', type: 'button', text: t('extAdd10'), onclick: (ev) => { ev.target.closest('button').disabled = true; resolveExt(r, { action: 'approve', days: 10 }, row); } }),
        h('span', { class: 'ext-custom' }, custom, h('button', { class: 'btn secondary sm', type: 'button', text: t('extApprove'), onclick: (ev) => {
          const n = Number(custom.value);
          if (!Number.isInteger(n) || n < 1 || n > 365) return flagEmpty(custom);
          ev.target.closest('button').disabled = true; resolveExt(r, { action: 'approve', days: n }, row);
        } })),
        h('button', { class: 'btn ghost sm', type: 'button', text: t('extDecline'), onclick: (ev) => { if (!confirm(t('extDeclineConfirm'))) return; ev.target.closest('button').disabled = true; resolveExt(r, { action: 'decline' }, row); } })));
    return row;
  };
  const extCard = h('div', { class: `card ext-card${extPage.requests.length ? ' has-requests' : ''}`, id: 'extension-requests' },
    h('div', { class: 'card-title' }, h('div', { class: 'row' }, h('div', { class: 'section-icon', text: '🔔' }),
      h('div', {}, h('h2', {}, t('extTitle'), extPage.requests.length ? h('span', { class: 'ext-count', text: String(extPage.requests.length) }) : null),
        h('div', { class: 'sub', text: t('extSub') })))),
    h('div', { class: `notify-row${extPage.notify ? ' on' : ''}` },
      h('span', { class: 'notify-state', text: t(extPage.notify ? 'notifyOn' : 'notifyOff') }),
      extPage.notify ? h('button', { class: 'btn secondary sm', type: 'button', text: t('notifyTest'), onclick: async (ev) => {
        ev.target.closest('button').disabled = true;
        try { await api('/api/admin/notify-test', { method: 'POST', body: {} }); toast(t('notifyTestSent')); }
        catch { toast(t('notifyTestFailed'), true); }
        finally { ev.target.closest('button').disabled = false; }
      } }) : null),
    extPage.requests.length ? h('div', { class: 'stack' }, extPage.requests.map(extRow))
      : h('div', { class: 'empty' }, h('p', { text: t('extEmpty') })));

  // ---- what people said when their free days ended
  const fs = fbPage.summary || { n: 0 };
  const yesNo = (v) => h('span', { class: `badge ${v ? 'completed' : 'failed'}`, text: v ? t('trialYes') : t('trialNo') });
  const feedbackCard = h('div', { class: 'card' },
    h('div', { class: 'card-title' }, h('div', { class: 'row' }, h('div', { class: 'section-icon', text: '💬' }),
      h('div', {}, h('h2', { text: t('feedbackTitle') }), h('div', { class: 'sub', text: t('feedbackSub') })))),
    fs.n
      ? h('div', { class: 'stack' },
          h('p', { class: 'muted', text: `${t('feedbackAvg')}: ${fs.avg} / 5 · ${t('feedbackLikedN')}: ${fs.liked} / ${fs.n} · ${t('feedbackContinueN')}: ${fs.wants_continue} / ${fs.n}` }),
          h('div', { class: 'table-wrap' }, h('table', {},
            h('thead', {}, h('tr', {}, [t('thName'), t('trialQRating'), t('trialQLiked'), t('trialQContinue'), t('trialQComment')].map((x) => h('th', { text: x })))),
            h('tbody', {}, fbPage.feedback.map((f) => h('tr', {},
              h('td', {}, h('div', { text: f.display_name }), h('div', { class: 'faint ltr', text: f.email })),
              h('td', { text: '★'.repeat(f.rating) }),
              h('td', {}, yesNo(f.liked)), h('td', {}, yesNo(f.wants_continue)),
              h('td', { dir: 'auto', text: f.comment || '—' })))))))
      : h('div', { class: 'empty' }, h('p', { text: t('feedbackEmpty') })));

  // ---- YouTube cookies
  const area = h('textarea', { class: 'ltr', rows: '4', placeholder: t('ytPaste'), 'aria-label': t('ytPaste'), spellcheck: 'false' });
  const cookieFile = h('input', { type: 'file', 'aria-label': t('ytChooseFile'), accept: '.txt,text/plain' });
  cookieFile.addEventListener('change', async () => { if (cookieFile.files[0]) area.value = await cookieFile.files[0].text(); });
  const saveCookies = h('button', { class: 'btn', text: t('ytSave'), onclick: async () => {
    if (area.value.trim().length < 20) return area.focus();
    saveCookies.disabled = true;
    try { await api('/api/admin/youtube-cookies', { method: 'PUT', body: { cookies: area.value } }); toast(t('ytSaved')); renderAdmin(); }
    catch (e) { fail(e); saveCookies.disabled = false; }
  } });

  show(
    h('div', { class: 'page-head' }, h('div', {}, h('h1', { text: t('adminPanel') }), h('p', { text: t('adminSub') }))),
    extCard,
    ov ? h('div', { class: 'kpis four' },
      [['👥', ov.users, 'ovUsers'], ['🎟️', ov.active_codes, 'ovCodes'], ['⏳', ov.active_jobs, 'kpiBusy'], ['⚠️', ov.failed_24h, 'ovFailed'], ['📨', ov.open_reports, 'ovReports']].map(([i, n, k]) =>
        h(k === 'ovReports' ? 'a' : 'div', { class: 'kpi', href: k === 'ovReports' ? '#/admin/reports' : null }, h('div', { class: 'section-icon', text: i }), h('div', {}, h('b', { text: n }), h('span', { text: t(k) }))))) : null,
    h('div', { class: 'card' },
      h('div', { class: 'card-title' }, h('div', { class: 'row' }, h('div', { class: 'section-icon', text: '🎟️' }),
        h('div', {}, h('h2', { text: t('codesTitle') }), h('div', { class: 'sub', text: t('codesSub') })))),
      h('div', { class: 'new-code' },
        h('label', { class: 'field' }, h('span', { text: t('codeLabel') }), label),
        h('label', { class: 'field' }, h('span', { text: t('codeDuration') }), duration),
        createBtn),
      h('div', { id: 'code-reveal' }, reveal),
      h('div', { style: 'margin-top:18px' }, table)),
    usersCard,
    feedbackCard,
    h('div', { class: 'card' },
      h('div', { class: 'card-title' }, h('div', { class: 'row' }, h('div', { class: 'section-icon', text: '▶' }),
        h('div', {}, h('h2', { text: t('ytSection') }), h('div', { class: 'sub', text: t('ytHelp') })))),
      h('div', { class: `alert ${yt.configured ? 'ok' : 'info'}`, style: 'margin-bottom:14px' },
        h('span', { text: yt.configured ? `${t('ytStatusOn')} · ${t('ytUpdated')}: ${new Date(yt.updatedAt).toLocaleString(state.locale)}` : t('ytStatusOff') })),
      area,
      h('div', { class: 'row', style: 'margin-top:10px' }, h('span', { class: 'muted', text: t('ytChooseFile') }), h('div', { class: 'grow' }, cookieFile)),
      h('div', { class: 'row', style: 'margin-top:12px' }, saveCookies,
        yt.configured ? h('button', { class: 'btn danger', text: t('ytDelete'), onclick: async () => {
          try { await api('/api/admin/youtube-cookies', { method: 'DELETE' }); renderAdmin(); } catch (e) { fail(e); }
        } }) : null))
  );
}

function codeReveal(code, who) {
  return h('div', { class: 'code-reveal' },
    h('div', {}, h('div', { class: 'muted', style: 'font-size:.88rem', text: `${t('codeFor')} ${who}` }), h('div', { class: 'code ltr', text: code })),
    h('div', { class: 'row' },
      h('button', { class: 'btn', text: t('copy'), onclick: () => copy(code) }),
      h('button', { class: 'btn secondary', text: t('copyMessage'), onclick: () => copy(`${t('inviteMessage')}\n${location.origin}\n${t('yourCode')}: ${code}`) })));
}

async function patchCode(codeId, body) {
  try { await api(`/api/admin/codes/${codeId}`, { method: 'PATCH', body }); toast(`✓ ${t('saved')}`); renderAdmin(); } catch (e) { fail(e); }
}

/** Starts a file download without leaving the page. */
function fetchFile(href) {
  const a = h('a', { href, download: '' });
  document.body.append(a); a.click(); a.remove();
}

async function copy(text) {
  try { await navigator.clipboard.writeText(text); toast(`✓ ${t('copied')}`); }
  catch { prompt(t('copy'), text); }
}

// ---------------- AI assistant ----------------
const chat = (() => {
  try { return JSON.parse(sessionStorage.getItem('clipora.chat') || 'null') || { messages: [] }; } catch { return { messages: [] }; }
})();
chat.pendingImage = null;
chat.busy = false;
const saveChat = () => {
  // Images stay in memory only; the stored history keeps text.
  sessionStorage.setItem('clipora.chat', JSON.stringify({ messages: chat.messages.slice(-30).map(({ image, ...m }) => ({ ...m, hadImage: !!image || m.hadImage })) }));
};

async function imageToDataUrl(file) {
  if (!file || !/^image\//.test(file.type)) throw new Error('INVALID_IMAGE');
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => { const i = new Image(); i.onload = () => resolve(i); i.onerror = reject; i.src = url; });
    const scale = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(img.naturalWidth * scale);
    canvas.height = Math.round(img.naturalHeight * scale);
    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', 0.82);
  } finally { URL.revokeObjectURL(url); }
}

function chatView({ compact }) {
  const list = h('div', { class: 'chat-list' });
  const input = h('textarea', { rows: '1', placeholder: matchMedia('(pointer: coarse)').matches ? t('assistantPlaceholder').split('…')[0] + '…' : t('assistantPlaceholder'), 'aria-label': t('askAssistant'), maxlength: '4000' });
  const fileInput = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', class: 'hidden' });
  const preview = h('div', { class: 'chat-preview' });
  const sendBtn = h('button', { class: 'btn chat-send', type: 'button', title: t('send'), text: '➤' });

  const setImage = async (file) => {
    try { chat.pendingImage = await imageToDataUrl(file); drawPreview(); } catch { toast(t('err_INVALID_IMAGE'), true); }
  };
  const drawPreview = () => {
    preview.replaceChildren(...(chat.pendingImage ? [h('div', { class: 'chat-thumb' },
      h('img', { src: chat.pendingImage, alt: '' }),
      h('button', { type: 'button', class: 'icon-btn sm', text: '✕', onclick: () => { chat.pendingImage = null; drawPreview(); } }))] : []));
  };

  const report = async (msg, btn) => {
    const userTurns = chat.messages.filter((m) => m.role === 'user');
    const lastUser = [...chat.messages.slice(0, chat.messages.indexOf(msg) + 1)].reverse().find((m) => m.role === 'user') || userTurns[userTurns.length - 1];
    if (!lastUser) return;
    btn.disabled = true;
    try {
      await api('/api/support/reports', { method: 'POST', body: {
        message: userTurns.slice(-4).map((m) => m.content).filter(Boolean).join('\n— ') || t('screenshotOnly'),
        summary: msg.summary || null, image: lastUser.image || null, page: chat.page || location.hash || '#/' } });
      msg.reported = true; saveChat(); draw();
      toast(`✓ ${t('reportSent')}`);
    } catch (e) { fail(e); btn.disabled = false; }
  };

  let head = null;
  const draw = () => {
    if (head) head.hidden = !compact && !chat.messages.length; // nothing to clear yet
    if (!chat.messages.length) {
      list.replaceChildren(h('div', { class: 'chat-empty' },
        h('div', { class: 'teaser-icon', text: '✨' }),
        h('h3', { text: t('assistantHello') }),
        h('p', { text: t('assistantIntro') }),
        h('div', { class: 'chat-suggest' }, ['suggest1', 'suggest2', 'suggest3'].map((k) =>
          h('button', { type: 'button', class: 'chip', text: t(k), onclick: () => send(t(k)) })),
          h('button', { type: 'button', class: 'chip', text: `📸 ${t('suggestShot')}`, onclick: () => fileInput.click() }))));
    } else {
      list.replaceChildren(...chat.messages.map((m) => h('div', { class: `msg ${m.role}` },
        m.role === 'assistant' ? h('div', { class: 'msg-avatar', text: '✨' }) : null,
        h('div', { class: 'msg-bubble' },
          m.image ? h('img', { class: 'msg-img', src: m.image, alt: '' }) : m.hadImage ? h('div', { class: 'muted small', text: `📎 ${t('screenshot')}` }) : null,
          m.content ? h('div', { class: 'msg-text', text: m.content }) : null,
          m.role === 'assistant' && m.report ? h('div', { class: 'msg-report' },
            m.reported ? h('span', { class: 'badge completed', text: `✓ ${t('reportSent')}` })
              : h('button', { type: 'button', class: 'btn sm', text: `🚩 ${t('sendToDev')}`, onclick: (ev) => report(m, ev.currentTarget) })) : null))),
        ...(chat.busy ? [h('div', { class: 'msg assistant' }, h('div', { class: 'msg-avatar', text: '✨' }), h('div', { class: 'msg-bubble typing' }, h('i'), h('i'), h('i')))] : []));
    }
    list.scrollTop = list.scrollHeight;
    sendBtn.disabled = chat.busy;
  };

  const send = async (text) => {
    const content = (text ?? input.value).trim();
    if (chat.busy || (!content && !chat.pendingImage)) return;
    chat.page = location.hash || '#/';
    const turn = { role: 'user', content, image: chat.pendingImage || null };
    chat.messages.push(turn);
    input.value = ''; input.style.height = '';
    chat.pendingImage = null; drawPreview();
    chat.busy = true; draw();
    try {
      const res = await api('/api/assistant', { method: 'POST', body: {
        messages: chat.messages.slice(-12).map((m) => ({ role: m.role, content: m.content || (m.image || m.hadImage ? t('screenshotOnly') : '…') })),
        image: turn.image, page: chat.page, locale: state.locale } });
      chat.messages.push({ role: 'assistant', content: res.reply, report: res.report, summary: res.summary }); announce(res.reply);
    } catch (e) {
      const k = 'err_' + e.message; const v = t(k);
      chat.messages.push({ role: 'assistant', content: v === k ? t('assistantDown') : v, report: true, summary: `Assistant error: ${e.message}` });
    } finally {
      chat.busy = false; saveChat(); draw();
    }
  };

  input.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' && !ev.shiftKey) { ev.preventDefault(); send(); } });
  input.addEventListener('input', () => { input.style.height = ''; input.style.height = Math.min(160, input.scrollHeight) + 'px'; });
  input.addEventListener('paste', (ev) => {
    const file = [...(ev.clipboardData?.files || [])].find((f) => f.type.startsWith('image/'));
    if (file) { ev.preventDefault(); setImage(file); }
  });
  fileInput.addEventListener('change', () => { if (fileInput.files[0]) setImage(fileInput.files[0]); fileInput.value = ''; });
  sendBtn.addEventListener('click', () => send());

  const root = h('div', { class: `chat${compact ? ' compact' : ''}` },
    head = h('div', { class: 'chat-head' },
      // The full page already carries the name as its title.
      !compact ? h('span') : h('div', { class: 'row' }, h('div', { class: 'teaser-icon sm', text: '✨' }),
        h('div', {}, h('b', { text: t('assistantName') }), h('div', { class: 'muted small' }, t('assistantOnline')))),
      h('div', { class: 'row' },
        h('button', { type: 'button', class: 'btn ghost sm', title: t('newChat'), text: `🧹 ${t('newChat')}`, onclick: () => { chat.messages = []; saveChat(); draw(); } }),
        compact ? h('a', { class: 'icon-btn', href: '#/assistant', title: t('expand'), text: '⤢', onclick: () => closeAssistant() }) : null,
        compact ? h('button', { type: 'button', class: 'icon-btn', title: t('close'), text: '✕', onclick: () => closeAssistant() }) : null)),
    list,
    h('div', { class: 'chat-input' },
      preview,
      h('div', { class: 'chat-row' },
        h('button', { type: 'button', class: 'icon-btn', title: t('attachShot'), text: '📎', onclick: () => fileInput.click() }),
        input, sendBtn, fileInput),
      h('div', { class: 'chat-hint', text: t('assistantHint') })));
  drawPreview();
  draw();
  setTimeout(() => input.focus(), 50);
  return root;
}

let assistantFrom = null; // the button that opened it gets the focus back
function openAssistant(prefill) {
  if (!state.user) return;
  const drawer = document.getElementById('assistant-drawer');
  assistantFrom = document.activeElement;
  drawer.setAttribute('role', 'dialog'); drawer.setAttribute('aria-label', t('assistantName'));
  drawer.replaceChildren(chatView({ compact: true }));
  drawer.hidden = false;
  document.getElementById('assistant-fab').hidden = true;
  if (prefill) { const ta = drawer.querySelector('textarea'); ta.value = prefill; ta.focus(); }
}
function closeAssistant() {
  const drawer = document.getElementById('assistant-drawer');
  if (!drawer) return;
  const had = !drawer.hidden && drawer.contains(document.activeElement);
  drawer.hidden = true;
  drawer.replaceChildren();
  const fab = document.getElementById('assistant-fab');
  if (fab && state.user && !(location.hash || '').startsWith('#/assistant')) fab.hidden = false;
  if (had && assistantFrom?.isConnected) assistantFrom.focus();
}

function renderAssistantPage() {
  closeAssistant();
  show(
    h('div', { class: 'page-head' }, h('div', {}, h('h1', { text: `✨ ${t('assistantName')}` }), h('p', { text: t('assistantPageSub') }))),
    h('div', { class: 'card chat-card' }, chatView({ compact: false })));
}

// ---------------- settings ----------------
function renderSettings() {
  const d = { minDuration: 20, maxDuration: 60, targetCount: 5, aspectRatio: '9:16', captions: true, captionLanguage: 'original', framing: 'fill', autoExport: true, ...loadDefaults() };
  const num = (v, min, max) => h('input', { type: 'number', min: String(min), max: String(max), value: String(v) });
  const minD = num(d.minDuration, 5, 180), maxD = num(d.maxDuration, 10, 300), count = num(d.targetCount, 1, 20);
  const aspect = h('select', {}, ASPECTS.map((a) => h('option', { value: a, text: a, selected: a === d.aspectRatio })));
  const capLang = h('select', {},
    h('option', { value: 'original', text: t('captionOriginal'), selected: d.captionLanguage === 'original' }),
    Object.entries(state.i18n.captionLanguages).map(([code, label]) => h('option', { value: code, text: label, selected: d.captionLanguage === code })));
  const captions = h('input', { type: 'checkbox', id: 'def-captions', checked: d.captions !== false });
  const framing = framingSelect(d.framing);
  const quality = qualitySelect(d.quality);
  const logo = logoSelect(d.logo ?? (state.user.hasLogo ? 'tr' : 'off'));
  const capStyle = captionStylePicker(d.captionFont, d.captionColor, d.captionStyle ?? 'highlight');
  const autoExport = h('input', { type: 'checkbox', id: 'def-auto', checked: d.autoExport !== false });
  const tighten = h('input', { type: 'checkbox', id: 'def-tighten', checked: d.tighten !== false });
  const lang = h('select', {}, Object.entries(state.i18n.locales).map(([code, c]) => h('option', { value: code, text: c.label, selected: code === state.locale })));
  lang.addEventListener('change', () => { const sel = document.getElementById('locale-select'); sel.value = lang.value; sel.dispatchEvent(new Event('change')); });

  const account = isCodeAccount(state.user) ? t('signedInWithCode') : state.user.email;
  show(
    h('div', { class: 'page-head' }, h('div', {}, h('h1', { text: t('navSettings') }), h('p', { text: t('settingsSub') }))),
    h('div', { class: 'settings-grid' },
      h('div', { class: 'card' },
        h('div', { class: 'card-title' }, h('div', { class: 'row' }, h('div', { class: 'section-icon', text: '👤' }), h('h2', { text: t('accountTitle') }))),
        h('div', { class: 'profile' },
          h('div', { class: 'avatar lg', text: (state.user.displayName || '?').trim().charAt(0).toUpperCase() }),
          h('div', {}, h('b', { text: state.user.displayName }), h('div', { class: 'muted', text: account }),
            h('span', { class: 'badge completed', style: 'margin-top:6px', text: planName() }))),
        h('button', { class: 'btn ghost', type: 'button', style: 'margin-top:16px', text: t('signOut'), onclick: () => document.getElementById('logout-btn').click() })),
      h('div', { class: 'card' },
        h('div', { class: 'card-title' }, h('div', { class: 'row' }, h('div', { class: 'section-icon', text: '🎨' }), h('h2', { text: t('appearance') }))),
        h('div', { class: 'field', role: 'group', 'aria-label': t('skinLabel') }, h('span', { text: t('skinLabel') }), skinChoices()),
        h('label', { class: 'field', style: 'margin-top:14px' }, h('span', { text: t('interfaceLanguage') }), lang),
        h('label', { class: 'check', for: 'dhikr-on', style: 'margin-top:16px' },
          h('input', { type: 'checkbox', id: 'dhikr-on', checked: dhikrOn(), onchange: (ev) => localStorage.setItem('clipora.dhikr', ev.target.checked ? 'on' : 'off') }),
          h('span', { text: t('dhikrToggle') }))),
      logoCard(),
      h('div', { class: 'card span-2' },
        h('div', { class: 'card-title' }, h('div', { class: 'row' }, h('div', { class: 'section-icon', text: '✂️' }),
          h('div', {}, h('h2', { text: t('clipDefaults') }), h('div', { class: 'sub', text: t('clipDefaultsSub') })))),
        h('div', { class: 'form-grid three' },
          h('label', { class: 'field' }, h('span', { text: t('minDuration') }), minD),
          h('label', { class: 'field' }, h('span', { text: t('maxDuration') }), maxD),
          h('label', { class: 'field' }, h('span', { text: t('targetCount') }), count),
          h('label', { class: 'field' }, h('span', { text: t('aspectRatio') }), aspect),
          h('label', { class: 'field' }, h('span', { text: t('captionLanguage') }), capLang),
          h('label', { class: 'field' }, h('span', { text: t('framingLabel') }), framing),
          h('label', { class: 'field' }, h('span', { text: t('qualityLabel') }), quality),
          state.user.hasLogo ? h('label', { class: 'field' }, h('span', { text: t('logoPlace') }), logo) : null,
          capStyle.el),
        h('div', { class: 'stack', style: 'margin:16px 0; gap:10px' },
          h('label', { class: 'check', for: 'def-captions' }, captions, h('span', { text: t('captionsOn') })),
          h('label', { class: 'check', for: 'def-tighten' }, tighten, h('span', { text: t('tightenOn') })),
          h('label', { class: 'check', for: 'def-auto' }, autoExport, h('span', { text: t('autoExportOn') }))),
        h('button', { class: 'btn', type: 'button', text: t('saveSettings'), onclick: () => {
          if (!numbersOk(minD, maxD, count)) return;
          const v = { minDuration: Number(minD.value), maxDuration: Number(maxD.value), targetCount: Number(count.value), aspectRatio: aspect.value, captions: captions.checked, captionLanguage: capLang.value, ...capStyle.value(), framing: framing.value, quality: quality.value, autoExport: autoExport.checked, tighten: tighten.checked, ...(state.user.hasLogo ? { logo: logo.value } : {}) };
          localStorage.setItem('clipora.defaults', JSON.stringify(v)); toast(`✓ ${t('saved')}`);
        } }))));
}

// ---------------- plans ----------------
/** Paying is done with the developer: what was picked, what happens next, and a message that is already written. */
function openPayDialog(planTitle, amount, per) {
  const price = `${amount} ${per}`;
  const dlg = h('dialog', { class: 'dialog pay', 'aria-labelledby': 'pay-title' });
  dlg.addEventListener('close', () => dlg.remove());
  const fill = (text) => text.replace('{plan}', planTitle).replace('{price}', price).replace('{email}', state.user.email ?? state.user.displayName);
  const subject = encodeURIComponent(`${t('appName')}: ${planTitle} ${price}`), body = encodeURIComponent(fill(t('payMail')));
  // Phones open their mail app; computers often have none set up, so they open Gmail in a new tab.
  const link = matchMedia('(pointer: coarse)').matches
    ? { href: `mailto:${DEVELOPER.email}?subject=${subject}&body=${body}` }
    : { href: `https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(DEVELOPER.email)}&su=${subject}&body=${body}`, target: '_blank', rel: 'noopener noreferrer' };
  const copyBtn = h('button', { class: 'btn secondary', type: 'button', text: t('payCopy'), onclick: async () => { await copy(DEVELOPER.email); setText(copyBtn, `✓ ${t('copied')}`); } });
  dlg.append(
    h('div', { class: 'pay-head' }, h('h2', { id: 'pay-title', text: t('payTitle') }),
      h('button', { class: 'icon-btn', type: 'button', 'aria-label': t('close'), text: '✕', onclick: () => dlg.close() })),
    h('div', { class: 'pay-plan' }, h('span', { text: planTitle }), h('b', { class: 'ltr', text: amount }), h('small', { text: per })),
    h('p', { text: t('payLead') }),
    h('ol', { class: 'pay-steps' }, ['payStep1', 'payStep2', 'payStep3'].map((k) => h('li', { text: t(k) }))),
    h('div', { class: 'pay-actions' }, h('a', { class: 'btn', ...link }, icon('send'), h('span', { text: t('payWrite') })), copyBtn),
    h('p', { class: 'pay-to' }, h('span', { text: DEVELOPER.name }), h('span', { class: 'ltr', text: DEVELOPER.email })),
    h('small', { class: 'faint', text: t('paySafe') }));
  document.body.append(dlg);
  dlg.showModal();
}

function renderPlans() {
  const mine = state.user.limits?.plan, prices = state.user.planPrices;
  const plan = (tier, features) => {
    const key = PAID_PLANS[tier], price = `$${prices[tier]}`, per = t('perMonth'), lead = tier === 'pro', current = mine === tier;
    const ask = h('button', { class: `btn${lead ? '' : ' secondary'}`, type: 'button', text: t(current ? 'subRenew' : 'subAsk'), 'aria-label': `${t(current ? 'subRenew' : 'subAsk')}: ${t(key)}`, onclick: () => {
      // The owner's list is a help, not a gate: the person can still write even if saving the request fails.
      api('/api/subscription-requests', { method: 'POST', body: { plan: tier } }).catch(() => {});
      openPayDialog(t(key), price, per);
      setText(ask, t('subAsked'));
    } });
    return h('div', { class: `card plan plan-${tier}${lead ? ' featured' : ''}` },
      h('div', { class: 'plan-head' },
        current ? h('span', { class: 'plan-tag', text: t('currentPlan') }) : null,
        h('h3', { text: t(key) }),
        h('div', { class: 'price' }, h('b', { class: 'ltr', text: price }), h('span', { text: per })),
        h('p', { class: 'muted', text: t(`${key}Sub`) }),
        lead && !state.user.isOwner ? ask : null),
      h('ul', { class: 'plan-list' }, features.map((f) => h('li', { text: t(f) }))),
      lead || state.user.isOwner ? null : ask);
  };
  const ended = state.user.access?.ended;
  show(
    h('div', { class: 'page-head center' }, h('div', {}, h('h1', { text: ended ? t('freeNowTitle') : t('plansTitle') }), h('p', { text: ended ? t('freeNowBody') : t('plansSub') }))),
    allowance() ? h('div', { class: 'row center' }, allowance()) : null,
    h('div', { class: 'plans' },
      plan('pro', ['pp1', 'pp2', 'pp3', 'pp4', 'pp5']),
      plan('starter', ['ps1', 'ps2', 'ps3', 'ps4', 'pp5']),
      plan('business', ['pb1', 'pb2', 'pb3']),
      plan('agency', ['pa1', 'pa2', 'pb3']),
      plan('company', ['pc1', 'pc2', 'pb3']),
      plan('max', ['pm1', 'pm2', 'pb3']),
      h('div', { class: 'card plan-free' },
        h('div', {}, h('h3', { text: t('planFreeName') }), h('p', { class: 'muted', text: t('planFreeSub') })),
        h('ul', { class: 'plan-list' }, ['pf2', 'pf3', 'pf4'].map((f) => h('li', { text: t(f) }))),
        mine === 'free' || mine === 'trial' ? h('span', { class: 'badge', text: t('currentPlan') }) : null)),
    h('p', { class: 'muted center small', style: 'margin-top:18px', text: t('plansNote') }),
    ended ? h('div', { class: 'card ext-card' }, h('h2', { text: t('extAsk') }), ...extensionForm()) : null);
}

// ---------------- owner: reports ----------------
async function renderReports() {
  if (!state.user.isOwner) { location.hash = '#/'; return; }
  const [first, ov] = await Promise.all([api('/api/admin/reports?limit=20'), api('/api/admin/overview').catch(() => null)]);
  const { reports } = first;
  if (ov) { state.openReports = ov.open_reports; state.pendingExt = ov.pending_extensions; }
  renderNav();
  const who = (r) => r.code_label || (r.email && !/@codes\.clipora\.local$/i.test(r.email) ? r.email : r.display_name) || '—';
  show(
    h('div', { class: 'page-head' }, h('div', {}, h('h1', { text: `📨 ${t('navReports')}` }), h('p', { text: t('reportsSub') }))),
    reports.length ? reportList(reports, first.hasMore, who)
      : h('div', { class: 'card' }, h('div', { class: 'empty' }, h('div', { class: 'big', text: '🎉' }), h('p', { text: t('noReports') }))));
}

function reportList(reports, hasMore, who) {
  const card = (r) => h('div', { class: `card report ${r.status}` },
      h('div', { class: 'report-head' },
        h('div', { class: 'row' }, h('div', { class: 'avatar', text: who(r).charAt(0).toUpperCase() }),
          h('div', {}, h('b', { text: who(r) }), h('div', { class: 'muted small', text: `${new Date(r.created_at).toLocaleString(state.locale)}${r.page ? ' · ' + r.page : ''}` }))),
        h('span', { class: `badge ${r.status === 'open' ? 'failed' : 'completed'}`, text: r.status === 'open' ? t('reportOpen') : t('reportResolved') })),
      h('div', { class: 'report-body' },
        h('div', { class: 'grow' },
          h('p', { class: 'report-msg', text: r.message }),
          r.ai_summary ? h('div', { class: 'why' }, h('b', { text: `✨ ${t('aiSummary')}: ` }), r.ai_summary) : null),
        r.has_screenshot ? h('a', { class: 'report-shot', href: `/api/admin/reports/${r.id}/screenshot`, target: '_blank', rel: 'noopener' },
          h('img', { src: `/api/admin/reports/${r.id}/screenshot`, alt: t('screenshot'), loading: 'lazy' })) : null),
      h('div', { class: 'row' },
        h('button', { class: `btn ${r.status === 'open' ? 'success' : 'secondary'} sm`, type: 'button', text: r.status === 'open' ? `✓ ${t('markResolved')}` : t('reopen'),
          onclick: async () => { try { await api(`/api/admin/reports/${r.id}`, { method: 'PATCH', body: { resolved: r.status === 'open' } }); renderReports(); } catch (e) { fail(e); } } })));
  const list = h('div', { class: 'reports' }, reports.map(card));
  return h('div', {}, list, moreButton(async () => {
    const next = await api(`/api/admin/reports?limit=20&offset=${list.children.length}`);
    list.append(...next.reports.map(card));
    return next.hasMore;
  }, hasMore));
}

// ---------------- routing / boot ----------------
/**
 * Moving between pages: the glass stays, what is on it blurs away and the new page comes into focus piece by piece.
 * A refresh of the same page (a project being processed) is not a move and does not animate.
 */
let shownHash = null;
let turnTimer;
async function route() {
  const hash = location.hash || '#/';
  const moved = member() && hash !== shownHash;
  shownHash = hash;
  if (moved) $app.classList.add('leaving');
  offAgain = null;
  const slow = setTimeout(() => $app.classList.add('slow'), 700);
  try { await showRoute(); } finally {
    clearTimeout(slow); $app.classList.remove('slow');
    $app.classList.remove('leaving');
    if (moved && !CALM.matches) {
      clearTimeout(turnTimer); $app.classList.remove('turn'); void $app.offsetWidth; $app.classList.add('turn');
      turnTimer = setTimeout(() => $app.classList.remove('turn'), 700);
    }
  }
}

/** The tab says which page it is, so several open tabs can be told apart. */
const SITE_TITLE = document.title, SITE_LANG = document.documentElement.lang; // read before any language change
const PAGE_TITLES = [['#/projects', 'navProjects'], ['#/clips', 'kpiClips'], ['#/text', 'navText'], ['#/campaigns', 'navCampaigns'], ['#/settings', 'navSettings'], ['#/plans', 'navPlans'], ['#/admin', 'adminPanel'], ['#/assistant', 'assistantName'], ['#/login', 'loginNav'], ['#/try', 'tryTitle']];
function setTitle() {
  const hash = location.hash || '#/';
  const key = LOST ? 'nfTitle' : PAGE_TITLES.find(([p]) => hash.startsWith(p))?.[1] ?? (member() ? 'homeTitle' : null);
  document.title = key ? `${t(key)} | ${/^ar/.test(state.locale) ? 'قصريل' : 'Qasreel'}` : state.locale === SITE_LANG || !state.i18n ? SITE_TITLE : `${state.locale === 'ar' ? 'قصريل' : 'Qasreel'} | ${t('tagline')}`;
}

/** An address the site does not have (the server answers it with this same page and a 404). */
const LOST = !['/', '/index.html', '/en'].includes(location.pathname);
// The menu still works from here: its links open the real page.
if (LOST) document.addEventListener('click', (e) => {
  const link = e.target.closest?.('a[href^="#"]');
  if (link) { e.preventDefault(); e.stopPropagation(); location.assign('/' + link.getAttribute('href')); }
}, true);
function renderNotFound() {
  show(h('section', { class: 'card not-found' }, h('b', { class: 'ltr', 'aria-hidden': 'true', text: '404' }), h('h1', { text: t('nfTitle') }), h('p', { text: t('nfSub') }), h('a', { class: 'btn', href: '/', text: t('nfBack') })));
}

async function showRoute() {
  clearTimeout(state.pollTimer);
  state.pollTimer = null;
  renderNav();
  window.scrollTo(0, 0);
  setTitle();
  try {
    if (LOST) return renderNotFound();
    if (!member()) return await (location.hash === '#/login' ? renderLogin() : location.hash === '#/try' ? renderTry() : renderLanding());
    if (location.hash === '#/login' || location.hash === '#/try') { location.hash = '#/'; return; }
    if (state.user.access?.stopped) return renderTrialEnded();
    if (state.user.access?.ended && state.user.access.feedbackDue) return renderTrialSurvey();
    // Until they've answered, check again on each page: the survey becomes due after a few finished videos.
    if (!state.user.isOwner && state.user.access && !state.user.access.feedbackGiven) {
      state.user = (await api('/api/me')).user;
      if (state.user.access?.feedbackDue) return renderTrialSurvey();
    }
    const hash = location.hash || '#/';
    if (hash === '#/admin') return await renderAdmin();
    if (hash === '#/admin/reports') return await renderReports();
    if (hash === '#/campaign') { location.hash = '#/campaigns'; return; }
    if (hash === '#/campaigns') return await renderCampaigns();
    if (hash === '#/campaigns/new') return await renderCampaignEditor(null);
    const camp = hash.match(/^#\/campaigns\/([0-9a-f-]{36})(\/edit)?$/i);
    if (camp) return await (camp[2] ? renderCampaignEditor(camp[1]) : renderCampaignDetail(camp[1]));
    if (hash === '#/projects') return await renderProjectList();
    if (hash.startsWith('#/projects?')) return await renderProjectList(projectQuery());
    if (hash === '#/text') return await renderTexts();
    const tx = hash.match(/^#\/t\/([0-9a-f-]{36})$/i);
    if (tx) return await renderTranscript(tx[1]).catch((e) => { if (e.status !== 404) throw e; toast(t('err_PROJECT_NOT_FOUND'), true); location.hash = '#/text'; });
    if (hash === '#/clips') return await renderAllClips();
    if (hash === '#/assistant') return renderAssistantPage();
    if (hash === '#/settings') return renderSettings();
    if (hash === '#/plans') return renderPlans();
    const m = hash.match(/^#\/p\/([0-9a-f-]{36})$/i);
    if (m) return await renderProject(m[1]);
    await renderHome();
    if (hash === '#/new') { const el = document.querySelector('.new'); el?.scrollIntoView({ block: 'center' }); el?.querySelector('.dropzone').focus({ preventScroll: true }); }
    return;
  } catch (e) {
    if (e.status === 401) { state.user = null; renderNav(); return renderLanding(); }
    if (e.status === 402) { state.user = (await api('/api/me').catch(() => ({ user: null }))).user; renderNav(); return state.user ? renderTrialEnded() : renderLanding(); }
    showOffline(route, e);
  }
}

/** A required yes/no or 1–5 choice, built from real radio buttons so keyboards and screen readers work. */
function choiceGroup(name, label, options) {
  return h('fieldset', { class: 'choice' }, h('legend', { text: label }),
    h('div', { class: 'choice-row' }, options.map(([value, text]) =>
      h('label', { class: 'choice-opt' }, h('input', { type: 'radio', name, value, required: true }), h('span', { text })))));
}

/** End of the free days: three required questions before anything else (answers go to the owner). */
function renderTrialSurvey() {
  const form = h('form', { class: 'card trial-survey', novalidate: true });
  const comment = h('textarea', { dir: 'auto', rows: '3', class: 'prose', name: 'comment', maxlength: '2000' });
  const err = h('p', { class: 'form-error', role: 'alert' });
  const send = h('button', { class: 'btn lg', type: 'submit', text: t('trialSurveySend') });
  form.append(
    h('h1', { text: t('trialSurveyTitle') }),
    h('p', { class: 'muted', text: t('trialSurveySub') }),
    choiceGroup('rating', t('trialQRating'), [1, 2, 3, 4, 5].map((n) => [String(n), '★'.repeat(n)])),
    choiceGroup('liked', t('trialQLiked'), [['yes', t('trialYes')], ['no', t('trialNo')]]),
    choiceGroup('cont', t('trialQContinue'), [['yes', t('trialYes')], ['no', t('trialNo')]]),
    h('label', { class: 'field' }, h('span', { text: t('trialQComment') }), comment),
    err, send);
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const pick = (n) => form.querySelector(`input[name="${n}"]:checked`)?.value;
    const rating = pick('rating'), liked = pick('liked'), cont = pick('cont');
    if (!rating || !liked || !cont) { err.textContent = t('trialSurveyMissing'); return; }
    err.textContent = ''; send.disabled = true;
    try {
      await api('/api/feedback/trial', { method: 'POST', body: { rating: Number(rating), liked: liked === 'yes', wantsContinue: cont === 'yes', comment: comment.value.trim() || null } });
      state.user.access.feedbackGiven = true;
      state.user.access.feedbackDue = false;
      toast(`✓ ${t('trialSurveyThanks')}`);
      route();
    } catch (e) { fail(e); send.disabled = false; }
  });
  show(form);
}

/** The free days is over: say so kindly, and let them ask the owner to renew it. */
function renderTrialEnded() {
  if (state.user?.access?.feedbackDue) return renderTrialSurvey();
  show(h('div', { class: 'card trial-ended' },
    h('div', { class: 'big', text: '⏳' }), h('h1', { text: t('stoppedTitle') }), h('p', { class: 'muted', text: t('stoppedBody') }), ...extensionForm()));
}

/** Asking the owner for more days: on the plans page once the free days is over, and on a paused account. */
function extensionForm() {
  const msg = h('textarea', { dir: 'auto', rows: '3', class: 'prose', placeholder: t('trialAskPh'), 'aria-label': t('trialAskPh'), maxlength: '1000' });
  const asked = h('div', { class: 'alert ok ext-asked', hidden: !state.user?.access?.extensionRequested },
    h('b', { text: `✓ ${t('extAskedTitle')}` }), h('span', { text: t('extAskedBody') }));
  const send = h('button', { class: 'btn lg', type: 'button', text: '', onclick: async () => {
    send.disabled = true;
    try {
      await api('/api/extension-requests', { method: 'POST', body: { message: msg.value.trim() || null } });
      if (state.user?.access) state.user.access.extensionRequested = true;
      asked.hidden = false; label(); toast(`✓ ${t('trialAskSent')}`); msg.value = '';
    } catch (e) { fail(e); } finally { send.disabled = false; }
  } });
  const label = () => setText(send, `📨 ${state.user?.access?.extensionRequested ? t('extAskUpdate') : t('extAsk')}`);
  label();
  return [asked, msg, send];
}

/** How much is left: videos today, or minutes this month on a paid plan. Nothing for accounts without a limit. */
function allowance() {
  const l = state.user?.limits;
  if (!l || state.user.isOwner || l.plan === 'full' || l.dailyProcessing == null) return null;
  const left = Math.max(0, l.dailyProcessing - l.usedToday);
  const paid = l.monthlyMinutes != null;
  return h('div', { class: `allowance${left ? '' : ' used'}` }, icon(left ? 'film' : 'clock'),
    h('span', { text: !left ? withLimits(t('dayNone')) : paid ? t('monthLeft').replace('{m}', String(Math.max(0, l.monthlyMinutes - l.minutesUsed))) : withLimits(t('dayLeft').replace('{left}', String(left))) }),
    paid || location.hash === '#/plans' ? null : h('a', { href: '#/plans', text: t('dayUpgrade') }));
}

async function refreshOwnerBadges() {
  if (!state.user?.isOwner) return;
  try {
    const ov = await api('/api/admin/overview');
    state.openReports = ov.open_reports; state.pendingExt = ov.pending_extensions; renderNav();
    // A clear notice once per visit when someone is waiting for more days.
    if (ov.pending_extensions && !state.extNoticeShown) {
      state.extNoticeShown = true;
      toast(`🔔 ${t('extToast').replace('{n}', String(ov.pending_extensions))}`);
    }
  } catch { /* ignore */ }
}

/** Each language is fetched once, when it is first needed. */
async function loadWords(locale) {
  if (state.i18n?.dictionary[locale]) return;
  const got = await api(`/api/i18n?lang=${encodeURIComponent(locale)}`);
  state.i18n = { ...got, dictionary: { ...state.i18n?.dictionary, ...got.dictionary } };
}

/** Who is signed in: null for a visitor. A lost connection is an error, not "signed out", so it is tried once more and then said. */
const whoAmI = () => {
  const ask = () => api('/api/me').catch((e) => { if (e.status === 401) return null; throw e; });
  return ask().catch(() => new Promise((r) => setTimeout(r, 1500)).then(ask));
};

async function boot(asked) {
  try { state.user = (await (asked ?? whoAmI()))?.user ?? null; } catch (e) { applyLocale(); return showOffline(boot, e); }
  if (!localStorage.getItem('clipora.locale') && state.user?.preferredLocale && state.user.preferredLocale !== state.locale) {
    await loadWords(state.user.preferredLocale).then(() => { state.locale = state.user.preferredLocale; }, () => {});
  }
  applyLocale();
  document.getElementById('locale-select').value = state.locale;
  await route();
  refreshOwnerBadges();
}

async function init() {
  const me = whoAmI(); // asked for at the same time as the words, not after them
  me.catch(() => {}); // boot() reports it
  await loadWords(state.locale);
  if (!state.i18n.locales[state.locale]) await loadWords(state.locale = 'ar');
  const sel = document.getElementById('locale-select');
  // A phone has room for two letters in the closed box: the code comes first there, and the full name shows in the open list.
  const narrow = matchMedia('(max-width: 480px)');
  const fillLocales = () => { sel.replaceChildren(...Object.entries(state.i18n.locales).map(([code, c]) => h('option', { value: code, text: narrow.matches ? `${code.toUpperCase()} · ${c.label}` : c.label }))); sel.value = state.locale; };
  fillLocales(); narrow.addEventListener('change', fillLocales);
  sel.addEventListener('change', async () => {
    try { await loadWords(sel.value); } catch (e) { sel.value = state.locale; return fail(e); }
    state.locale = sel.value;
    localStorage.setItem('clipora.locale', state.locale);
    if (member()) api('/api/me', { method: 'PATCH', body: { preferredLocale: state.locale } }).catch(() => {});
    applyLocale();
    route();
    if (!document.getElementById('assistant-drawer').hidden) openAssistant();
  });
  tintBrowser();
  document.getElementById('skin-btn').addEventListener('click', () => skinPicker(document.getElementById('skin-picker').hidden));
  document.addEventListener('click', (e) => {
    if (!e.target.closest('#skin-picker, #skin-btn') && !document.getElementById('skin-picker').hidden) skinPicker(false);
    if (!e.target.closest('#sidebar')) document.getElementById('sidebar').classList.remove('open');
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !document.getElementById('skin-picker').hidden) { skinPicker(false); document.getElementById('skin-btn').focus(); } });
  document.getElementById('logout-btn').addEventListener('click', async () => {
    await api('/api/auth/logout', { method: 'POST' }).catch(() => {});
    state.user = null;
    location.hash = '#/';
    boot();
  });
  window.addEventListener('hashchange', () => {
    const up = state.upload;
    if (up) { // Back or a menu link while a file is going up: ask first, and keep the page as it is on "no"
      if (location.hash === up.hash) return;
      if (!confirm(t('leaveUpload'))) { location.hash = up.hash; return; }
      up.stop();
    }
    document.querySelectorAll('dialog[open]').forEach((d) => d.close());
    route().then(() => { if ([document.body, null].includes(document.activeElement)) $app.focus({ preventScroll: true }); });
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !document.getElementById('assistant-drawer').hidden && !document.querySelector('dialog[open]')) closeAssistant(); });
  document.getElementById('skin-picker').addEventListener('focusout', (e) => { if (e.relatedTarget && !e.relatedTarget.closest('#skin-picker, #skin-btn')) skinPicker(false); });
  document.getElementById('assistant-fab').addEventListener('click', () => openAssistant());
  document.getElementById('assistant-top').addEventListener('click', () => (document.getElementById('assistant-drawer').hidden ? openAssistant() : closeAssistant()));
  const topQ = document.getElementById('top-q');
  document.getElementById('top-search').addEventListener('submit', (e) => {
    e.preventDefault(); const v = topQ.value.trim(); topQ.blur();
    location.hash = v ? `#/projects?q=${encodeURIComponent(v)}` : '#/projects';
  });
  // On the projects page the top bar filters as you type, through that page's own search field.
  topQ.addEventListener('input', () => { const own = document.querySelector('.grow-search input'); if (own) { own.value = topQ.value; own.dispatchEvent(new Event('input')); } });
  document.addEventListener('keydown', (e) => { if ((e.ctrlKey || e.metaKey) && e.code === 'KeyK' && member() && topQ.offsetParent) { e.preventDefault(); topQ.focus(); topQ.select(); } });
  await boot(me);
  startDhikr();
}

// A gentle remembrance every two minutes: a small card on the side that fades away by itself.
// Arabic text in every interface language; it can be turned off in Settings (on by default).
const DHIKR = [
  'اللَّهُمَّ صَلِّ وَسَلِّمْ وَبَارِكْ عَلَى سَيِّدِنَا مُحَمَّد',
  'سُبْحَانَ اللهِ وَبِحَمْدِهِ، سُبْحَانَ اللهِ العَظِيم',
  'لَا إِلَهَ إِلَّا اللهُ وَحْدَهُ لَا شَرِيكَ لَه',
  'الحَمْدُ لِلَّهِ رَبِّ العَالَمِين',
  'أَسْتَغْفِرُ اللهَ العَظِيمَ وَأَتُوبُ إِلَيْه',
  'لَا حَوْلَ وَلَا قُوَّةَ إِلَّا بِالله',
  'اللهُ أَكْبَر',
];
const DHIKR_EVERY_MS = 2 * 60_000;
const DHIKR_SHOW_MS = 9_000;
const dhikrOn = () => localStorage.getItem('clipora.dhikr') !== 'off';
function showDhikr() {
  if (!dhikrOn() || document.hidden || document.querySelector('.dhikr')) return;
  const i = Number(localStorage.getItem('clipora.dhikrIndex') || 0) % DHIKR.length;
  localStorage.setItem('clipora.dhikrIndex', String(i + 1));
  const card = h('div', { class: 'dhikr', role: 'status', 'aria-live': 'polite' },
    h('p', { lang: 'ar', dir: 'rtl', text: DHIKR[i] }),
    h('button', { type: 'button', class: 'dhikr-x', 'aria-label': t('dhikrClose'), text: '✕', onclick: () => hide() }));
  let gone = false;
  const hide = () => { if (gone) return; gone = true; card.classList.remove('in'); setTimeout(() => card.remove(), 400); };
  document.body.append(card);
  requestAnimationFrame(() => card.classList.add('in'));
  setTimeout(hide, DHIKR_SHOW_MS);
}
function startDhikr() {
  setTimeout(showDhikr, 20_000); // the first one shortly after the page opens, then every two minutes
  setInterval(showDhikr, DHIKR_EVERY_MS);
}

init().catch((e) => (state.i18n ? fail(e) : showOffline(() => location.reload(), e)));
