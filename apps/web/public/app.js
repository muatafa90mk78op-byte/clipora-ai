// CLIPORA AI web client. Vanilla JS, no build step. All user/model text is rendered with textContent.
const state = { i18n: null, locale: localStorage.getItem('clipora.locale') || 'ar', user: null, pollTimer: null };
const IN_FLIGHT = ['queued', 'validating', 'importing', 'transcribing', 'analyzing', 'rendering', 'quality_checking'];
const ASPECTS = ['9:16', '16:9', '1:1', '4:5'];

const $app = document.getElementById('app');
const t = (key) => state.i18n?.dictionary[state.locale]?.[key] ?? state.i18n?.dictionary.en?.[key] ?? key;
const errorText = (code) => { const k = 'err_' + code; const v = t(k); return v === k ? code : v; };

function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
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
  });
  const data = res.headers.get('content-type')?.includes('json') ? await res.json() : null;
  if (!res.ok) {
    const err = new Error(data?.error || `HTTP_${res.status}`);
    err.status = res.status;
    throw err;
  }
  return data;
}

function toast(msg, isError = false) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.toggle('error', isError);
  el.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => (el.hidden = true), 4500);
}
const fail = (e) => { const k = 'err_' + e.message; const v = t(k); toast(v === k ? `${t('errorGeneric')}: ${e.message}` : v, true); };

function applyLocale() {
  const cfg = state.i18n.locales[state.locale] || state.i18n.locales.ar;
  document.documentElement.lang = state.locale;
  document.documentElement.dir = cfg.dir;
  document.querySelectorAll('[data-i18n]').forEach((el) => (el.textContent = t(el.dataset.i18n)));
  const themeBtn = document.getElementById('theme-btn');
  themeBtn.title = t('themeToggle');
  themeBtn.setAttribute('aria-label', t('themeToggle'));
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
const scrollToId = (id) => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'center' });

const NAV = [
  ['#/', '🏠', 'navHome'],
  ['#/projects', '🎬', 'navProjects'],
  ['#/assistant', '✨', 'assistantName'],
  ['#/settings', '⚙️', 'navSettings'],
  ['#/plans', '💎', 'navPlans'],
];
const OWNER_NAV = [
  ['#/admin', '🛡️', 'adminPanel'],
  ['#/admin/reports', '📨', 'navReports'],
];
const isCodeAccount = (u) => /@codes\.clipora\.local$/i.test(u?.email || '');

function navActive(href) {
  const here = location.hash || '#/';
  if (href === '#/') return here === '#/' || here === '';
  if (href === '#/projects') return here.startsWith('#/projects') || here.startsWith('#/p/');
  if (href === '#/admin') return here === '#/admin';
  return here.startsWith(href);
}

function renderNav() {
  const signedIn = !!state.user;
  document.body.classList.toggle('app-mode', signedIn);
  document.getElementById('nav').replaceChildren();
  const chip = document.getElementById('user-chip');
  chip.hidden = !signedIn;
  document.getElementById('user-name').textContent = state.user?.displayName ?? '';
  document.getElementById('user-avatar').textContent = (state.user?.displayName || '?').trim().charAt(0).toUpperCase();
  document.getElementById('logout-btn').hidden = !signedIn;

  const side = document.getElementById('sidebar');
  side.hidden = !signedIn;
  const fab = document.getElementById('assistant-fab');
  fab.hidden = !signedIn || (location.hash || '').startsWith('#/assistant');
  if (!signedIn) { closeAssistant(); return side.replaceChildren(); }
  const item = ([href, icon, key], badge) => h('a', { href, class: `side-link${navActive(href) ? ' active' : ''}` },
    h('span', { class: 'side-icon', text: icon }), h('span', { class: 'side-text', text: t(key) }),
    badge ? h('span', { class: 'side-badge', text: badge }) : null);
  side.replaceChildren(
    h('div', { class: 'side-group' },
      h('div', { class: 'side-label', text: t('navMain') }),
      NAV.map((n) => item(n))),
    ...(state.user.isOwner ? [h('div', { class: 'side-group' },
      h('div', { class: 'side-label', text: t('navOwner') }),
      OWNER_NAV.map((n) => item(n, n[0] === '#/admin/reports' && state.openReports ? String(state.openReports) : null)))] : []),
    h('div', { class: 'side-plan' },
      h('div', { class: 'side-plan-head' }, h('b', { text: state.user.isOwner ? t('planOwner') : t('planFree') }), h('span', { class: 'badge completed', text: t('codeActive') })),
      h('p', { text: state.user.isOwner ? t('planOwnerSub') : t('planFreeSub') }),
      h('a', { class: 'btn secondary sm', href: '#/plans', text: t('viewPlans') })));
}

// ---------------- landing + sign-in ----------------
async function renderLanding() {
  const cfg = await api('/api/auth/config');
  const signin = h('div', { class: 'card signin-card', id: 'signin' });
  signin.append(h('h2', { text: t('signInTitle') }), h('p', { class: 'muted', style: 'margin:6px 0 16px', text: t('signInSub') }));

  if (cfg.passwordAuth || cfg.codeAuth) {
    const input = h('input', { type: 'password', placeholder: t('codeOrPassword'), class: 'ltr', autocomplete: 'current-password', id: 'signin-input' });
    const submit = async () => {
      const v = input.value.trim();
      if (!v) return input.focus();
      btn.disabled = true;
      try {
        const isCode = /^\s*clp[\s-]*[a-z0-9]/i.test(v);
        await api(isCode ? '/api/auth/code' : '/api/auth/password', { method: 'POST', body: isCode ? { code: v } : { password: v } });
        await boot();
      } catch (e) { fail(e); btn.disabled = false; }
    };
    const btn = h('button', { class: 'btn lg', style: 'width:100%', text: t('signIn'), onclick: submit });
    input.addEventListener('keydown', (ev) => ev.key === 'Enter' && submit());
    signin.append(h('div', { class: 'stack' }, h('label', { class: 'field' }, h('span', { text: t('codeOrPassword') }), input), btn),
      h('p', { class: 'faint', style: 'margin-top:12px;font-size:.85rem', text: t('noCodeYet') }));
  }

  if (cfg.googleClientId) {
    const host = h('div', { style: 'margin-top:14px;display:flex;justify-content:center' });
    signin.append(h('div', { class: 'divider', text: t('or') }), host);
    loadScript('https://accounts.google.com/gsi/client').then(() => {
      window.google.accounts.id.initialize({
        client_id: cfg.googleClientId, nonce: cfg.nonce,
        callback: async ({ credential }) => { try { await api('/api/auth/google', { method: 'POST', body: { credential } }); await boot(); } catch (e) { fail(e); } },
      });
      window.google.accounts.id.renderButton(host, { theme: 'filled_black', size: 'large', text: 'signin_with', locale: state.locale });
    }).catch(() => {});
  }

  if (cfg.devAuth) {
    const name = h('input', { placeholder: t('name'), value: 'Dev User' });
    const email = h('input', { placeholder: t('email'), type: 'email', value: 'dev@example.com', class: 'ltr' });
    signin.append(h('div', { class: 'divider', text: 'dev' }), h('div', { class: 'stack' }, name, email,
      h('button', { class: 'btn ghost', text: t('devSignIn'), onclick: async () => {
        try { await api('/api/auth/dev', { method: 'POST', body: { name: name.value, email: email.value } }); await boot(); } catch (e) { fail(e); }
      } })));
  }

  signin.append(h('div', { class: 'mock', 'aria-hidden': 'true' },
    [92, 86, 78].map((v, i) => h('div', { class: 'mock-row' }, h('div', { class: 'mock-thumb', text: v }),
      h('div', { class: 'mock-lines' }, h('i', { style: `width:${70 - i * 12}%` }), h('i', { style: `width:${90 - i * 8}%` }))))));

  const features = [
    ['🔎', 'landingF1'], ['📊', 'landingF2'], ['💬', 'landingF3'],
    ['🎬', 'landingF4'], ['🌍', 'landingF5'], ['🔗', 'landingF6'],
  ];
  const steps = [['1', 'step1'], ['2', 'step2'], ['3', 'step3']];
  const faqs = ['faq1', 'faq2', 'faq3', 'faq4'];

  $app.replaceChildren(h('div', { class: 'landing' },
    h('section', { class: 'hero' },
      h('div', {},
        h('span', { class: 'pill' }, h('b', { text: t('newBadge') }), t('heroPill')),
        h('h1', {}, h('span', { class: 'gradient-text', text: t('tagline') })),
        h('p', { class: 'lead', text: t('landingLead') }),
        h('div', { class: 'hero-cta' },
          h('button', { class: 'btn lg', text: t('getStarted'), onclick: () => { scrollToId('signin'); document.getElementById('signin-input')?.focus(); } }),
          h('button', { class: 'btn secondary lg', text: t('howItWorks'), onclick: () => scrollToId('how') })),
        h('div', { class: 'hero-note' }, h('span', { text: t('note1') }), h('span', { text: t('note2') }), h('span', { text: t('note3') }))),
      signin),
    h('div', { class: 'strip' }, ['▶ YouTube', '◎ Instagram', 'f Facebook', `⬆ ${t('uploadUpTo')}`].map((s) => h('span', { text: s }))),
    h('section', { class: 'stats' },
      [['5h', 'statLong'], ['6', 'statLangs'], ['4', 'statFormats'], ['100%', 'statWhole']].map(([n, k]) => h('div', { class: 'stat' }, h('b', { class: 'gradient-text', text: n }), h('span', { text: t(k) })))),
    h('section', { id: 'how' },
      h('div', { class: 'section-head' }, h('div', { class: 'kicker', text: t('howKicker') }), h('h2', { text: t('howItWorks') }), h('p', { text: t('howSub') })),
      h('div', { class: 'steps' }, steps.map(([n, k]) => h('div', { class: 'step' }, h('div', { class: 'num', text: n }), h('h3', { text: t(k) }), h('p', { text: t(k + 'b') }))))),
    h('section', {},
      h('div', { class: 'section-head' }, h('div', { class: 'kicker', text: t('featuresKicker') }), h('h2', { text: t('featuresTitle') }), h('p', { text: t('featuresSub') })),
      h('div', { class: 'features' }, features.map(([icon, key]) =>
        h('div', { class: 'feature' }, h('div', { class: 'ico', text: icon }), h('h3', { text: t(key) }), h('p', { text: t(key + 'b') }))))),
    h('section', {},
      h('div', { class: 'section-head' }, h('div', { class: 'kicker', text: 'FAQ' }), h('h2', { text: t('faqTitle') })),
      h('div', { class: 'faq' }, faqs.map((k) => h('details', {}, h('summary', { text: t(k) }), h('p', { text: t(k + 'a') }))))),
    h('section', { class: 'cta-band' },
      h('h2', { text: t('ctaTitle') }), h('p', { text: t('ctaSub') }),
      h('button', { class: 'btn lg', text: t('getStarted'), onclick: () => { scrollToId('signin'); document.getElementById('signin-input')?.focus(); } }))
  ));
}

function loadScript(src) {
  return new Promise((resolve, reject) => {
    if (document.querySelector(`script[src="${src}"]`)) return resolve();
    const s = document.createElement('script');
    s.src = src; s.async = true; s.onload = resolve; s.onerror = reject;
    document.head.append(s);
  });
}

function framingSelect(value) {
  return h('select', {}, [['blur', 'framingBlur'], ['fill', 'framingFill'], ['fit', 'framingFit']]
    .map(([v, k]) => h('option', { value: v, text: t(k), selected: (value || 'blur') === v })));
}

// ---------------- home + projects ----------------
const loadDefaults = () => { try { return JSON.parse(localStorage.getItem('clipora.defaults') || '{}'); } catch { return {}; } };

function projectCard(p) {
  return h('a', { class: 'project-card', href: `#/p/${p.id}` },
    h('div', { class: 'project-thumb' }, statusBadge(p.status), h('span', { text: p.status === 'completed' ? '🎬' : IN_FLIGHT.includes(p.status) ? '⏳' : p.status === 'failed' ? '⚠️' : '📁' })),
    h('div', { class: 'project-body' },
      h('h3', { text: p.title }),
      h('div', { class: 'meta' }, h('span', { text: `${p.clip_count} ${t('clips')}` }), h('span', { text: fmtDate(p.updated_at || p.created_at) }))));
}

function newProjectCard() {
  const title = h('input', { placeholder: t('projectTitle'), maxlength: '200' });
  const create = async () => {
    if (!title.value.trim()) return title.focus();
    try {
      const d = loadDefaults();
      const settings = { outputLanguage: state.locale };
      for (const k of ['minDuration', 'maxDuration', 'targetCount']) if (Number.isInteger(d[k])) settings[k] = d[k];
      for (const k of ['aspectRatio', 'captionLanguage', 'framing']) if (typeof d[k] === 'string') settings[k] = d[k];
      for (const k of ['captions', 'hookTitle', 'autoExport']) if (typeof d[k] === 'boolean') settings[k] = d[k];
      const { project } = await api('/api/projects', { method: 'POST', body: { title: title.value.trim(), settings } });
      location.hash = `#/p/${project.id}`;
    } catch (e) { fail(e); }
  };
  title.addEventListener('keydown', (ev) => ev.key === 'Enter' && create());
  return h('div', { class: 'card create-card' },
    h('div', { class: 'card-title' }, h('div', { class: 'row' }, h('div', { class: 'section-icon', text: '＋' }),
      h('div', {}, h('h2', { text: t('createProject') }), h('div', { class: 'sub', text: t('createSub') })))),
    h('div', { class: 'new-project' }, title, h('button', { class: 'btn', text: `＋ ${t('createProject')}`, onclick: create })));
}

async function renderHome() {
  const { projects } = await api('/api/projects');
  const totalClips = projects.reduce((n, p) => n + Number(p.clip_count || 0), 0);
  const done = projects.filter((p) => p.status === 'completed').length;
  const busy = projects.filter((p) => IN_FLIGHT.includes(p.status));
  const failed = projects.filter((p) => p.status === 'failed');
  const hour = new Date().getHours();
  const greet = hour < 12 ? t('goodMorning') : hour < 18 ? t('goodAfternoon') : t('goodEvening');

  $app.replaceChildren(
    h('div', { class: 'hero-banner' },
      h('div', {},
        h('div', { class: 'pill' }, h('b', { text: '✨ AI' }), h('span', { text: t('heroPill') })),
        h('h1', {}, `${greet}، `, h('span', { class: 'gradient-text', text: state.user.displayName })),
        h('p', { text: t('homeSub') })),
      h('div', { class: 'hero-actions' },
        h('a', { class: 'btn lg', href: '#/projects', text: `＋ ${t('createProject')}`, onclick: (ev) => { ev.preventDefault(); scrollToId('quick-create'); document.querySelector('#quick-create input')?.focus(); } }),
        h('button', { class: 'btn secondary lg', type: 'button', text: `✨ ${t('askAssistant')}`, onclick: () => openAssistant() }))),
    h('div', { class: 'kpis four' },
      [['📁', projects.length, 'kpiProjects'], ['✂️', totalClips, 'kpiClips'], ['⏳', busy.length, 'kpiBusy'], ['✅', done, 'kpiDone']].map(([i, n, k]) =>
        h('div', { class: 'kpi' }, h('div', { class: 'section-icon', text: i }), h('div', {}, h('b', { text: n }), h('span', { text: t(k) }))))),
    h('div', { class: 'home-grid' },
      h('div', { class: 'home-main' },
        h('div', { id: 'quick-create' }, newProjectCard()),
        busy.length ? h('div', { class: 'card' },
          h('div', { class: 'card-title' }, h('h2', { text: `⏳ ${t('nowProcessing')}` })),
          h('div', { class: 'activity' }, busy.map((p) => h('a', { class: 'activity-row', href: `#/p/${p.id}` },
            h('span', { class: 'dot pulse' }), h('b', { text: p.title }), h('span', { class: 'grow' }), statusBadge(p.status))))) : null,
        failed.length ? h('div', { class: 'alert', style: 'margin-bottom:16px' },
          h('span', { text: `⚠️ ${t('someFailed')} ` }),
          h('button', { class: 'btn ghost sm', type: 'button', text: `✨ ${t('askWhy')}`, onclick: () => openAssistant(t('whyFailedPrompt').replace('{title}', failed[0].title)) })) : null,
        h('div', { class: 'card' },
          h('div', { class: 'card-title' }, h('h2', { text: t('recentProjects') }), h('a', { class: 'btn ghost sm', href: '#/projects', text: `${t('viewAll')} ←` })),
          projects.length ? h('div', { class: 'projects' }, projects.slice(0, 6).map(projectCard))
            : h('div', { class: 'empty' }, h('div', { class: 'big', text: '🎞️' }), h('p', { text: t('noProjects') })))),
      h('aside', { class: 'home-side' },
        h('div', { class: 'card assistant-teaser' },
          h('div', { class: 'teaser-icon', text: '✨' }),
          h('h3', { text: t('assistantName') }),
          h('p', { text: t('assistantTeaser') }),
          h('button', { class: 'btn', type: 'button', text: t('askAssistant'), onclick: () => openAssistant() })),
        h('div', { class: 'card' },
          h('h3', { class: 'small-title', text: `💡 ${t('tipsTitle')}` }),
          h('ul', { class: 'tips' }, ['tip1', 'tip2', 'tip3', 'tip4'].map((k) => h('li', { text: t(k) })))))));
}

async function renderProjectList() {
  const { projects } = await api('/api/projects');
  let filter = 'all';
  const search = h('input', { type: 'search', placeholder: `🔎 ${t('searchProjects')}` });
  const grid = h('div');
  const groups = { all: () => true, busy: (p) => IN_FLIGHT.includes(p.status), completed: (p) => p.status === 'completed', failed: (p) => p.status === 'failed', draft: (p) => p.status === 'draft' };
  const chips = h('div', { class: 'chips' });
  const draw = () => {
    chips.replaceChildren(...Object.keys(groups).map((g) => h('button', { type: 'button', class: `chip${filter === g ? ' on' : ''}`,
      text: `${t('filter_' + g)} · ${projects.filter(groups[g]).length}`, onclick: () => { filter = g; draw(); } })));
    const q = search.value.trim().toLowerCase();
    const list = projects.filter(groups[filter]).filter((p) => !q || p.title.toLowerCase().includes(q));
    grid.replaceChildren(list.length ? h('div', { class: 'projects' }, list.map(projectCard))
      : h('div', { class: 'empty' }, h('div', { class: 'big', text: '🔎' }), h('p', { text: projects.length ? t('noMatches') : t('noProjects') })));
  };
  search.addEventListener('input', draw);
  draw();
  $app.replaceChildren(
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

function stepper(status, progress) {
  const idx = STAGES.findIndex(([, list]) => list.includes(status));
  return h('div', {},
    h('div', { class: 'stepper' }, STAGES.map(([key], i) => {
      const cls = status === 'completed' || i < idx ? 'done' : i === idx ? 'current' : '';
      const fill = cls === 'done' ? 100 : cls === 'current' ? Math.max(8, Number(progress) || 0) : 0;
      return h('div', { class: `s ${cls}` }, h('i', {}, h('b', { style: `width:${fill}%` })), h('span', { text: t(`stage_${key}`) }));
    })),
    IN_FLIGHT.includes(status) ? h('div', { class: 'progress-line' }, h('span', { text: t(`status_${status}`) }), h('span', { class: 'ltr', text: `${Number(progress) || 0}%` })) : null);
}

function scoreRing(score) {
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

async function renderProject(id) {
  let data;
  try {
    data = await api(`/api/projects/${encodeURIComponent(id)}`);
  } catch (e) {
    if (e.status === 404) { location.hash = '#/projects'; return; }
    throw e;
  }
  const { project, source, jobs, clips } = data;
  const busy = IN_FLIGHT.includes(project.status);
  const latestJob = jobs[0];
  const s = project.settings_json || {};

  // ---- header
  const del = h('button', { class: 'btn danger sm', text: t('deleteProject'), onclick: async () => {
    if (!confirm(t('confirmDelete'))) return;
    try { await api(`/api/projects/${id}`, { method: 'DELETE' }); location.hash = '#/projects'; } catch (e) { fail(e); }
  } });
  const header = h('div', { class: 'card' },
    h('div', { class: 'row between' },
      h('div', { class: 'row' }, h('a', { href: '#/projects', class: 'btn ghost sm', text: `→ ${t('back')}` }), h('h1', { style: 'font-size:1.4rem', text: project.title }), statusBadge(project.status)),
      del),
    project.status !== 'draft' ? stepper(project.status, latestJob?.progress) : h('p', { class: 'muted', style: 'margin-top:12px', text: t('draftHint') }),
    latestJob?.error_code && latestJob.status !== 'completed' ? h('div', { class: 'alert', style: 'margin-top:14px' }, h('span', { text: '⚠️' }), h('span', { text: errorText(latestJob.error_code) })) : null);

  // ---- source
  const rights = h('input', { type: 'checkbox', id: 'rights' });
  const urlInput = h('input', { class: 'ltr', type: 'url', placeholder: 'https://www.youtube.com/watch?v=…', value: source?.source_url || '' });
  const fileInput = h('input', { type: 'file', accept: 'video/*', class: 'hidden' });
  const fileLabel = h('small', { text: t('dropHint') });
  const drop = h('div', { class: 'dropzone', tabindex: '0', onclick: () => fileInput.click() },
    h('div', { class: 'big', text: '⬆' }), h('strong', { text: t('dropTitle') }), fileLabel);
  const pickFile = (f) => { if (!f) return; fileInput.files = f instanceof FileList ? f : fileInput.files; fileLabel.textContent = `${f[0]?.name ?? f.name} · ${((f[0]?.size ?? f.size) / 1048576).toFixed(0)} MB`; };
  fileInput.addEventListener('change', () => pickFile(fileInput.files));
  drop.addEventListener('dragover', (ev) => { ev.preventDefault(); drop.classList.add('drag'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('drag'));
  drop.addEventListener('drop', (ev) => { ev.preventDefault(); drop.classList.remove('drag'); if (ev.dataTransfer.files.length) { fileInput.files = ev.dataTransfer.files; pickFile(ev.dataTransfer.files); } });

  let mode = source?.provider === 'upload' ? 'file' : 'link';
  const linkPane = h('div', { class: 'stack' }, h('label', { class: 'field' }, h('span', { text: t('sourceUrl') }), urlInput), h('small', { class: 'faint', text: t('sourceUrlHint') }));
  const filePane = h('div', { class: 'stack' }, drop, fileInput);
  const tabLink = h('button', { type: 'button', text: `🔗 ${t('tabLink')}` });
  const tabFile = h('button', { type: 'button', text: `⬆ ${t('tabFile')}` });
  const setMode = (m) => { mode = m; tabLink.className = m === 'link' ? 'on' : ''; tabFile.className = m === 'file' ? 'on' : ''; linkPane.hidden = m !== 'link'; filePane.hidden = m !== 'file'; };
  tabLink.onclick = () => setMode('link'); tabFile.onclick = () => setMode('file');
  setMode(mode);

  const uploadNote = h('small', { class: 'faint' });
  const saveAndStart = h('button', { class: 'btn', style: 'width:100%', disabled: busy, text: `▶ ${source ? t('saveAndRestart') : t('saveAndStart')}`, onclick: async () => {
    if (!rights.checked) { toast(t('rightsConfirm'), true); return; }
    saveAndStart.disabled = true;
    try {
      if (mode === 'file') {
        if (!fileInput.files[0]) { toast(t('dropTitle'), true); saveAndStart.disabled = false; return; }
        uploadNote.textContent = t('uploading');
        const fd = new FormData();
        fd.append('rightsConfirmed', 'true'); // must precede the file part
        fd.append('file', fileInput.files[0]);
        await api(`/api/projects/${id}/source/upload`, { method: 'POST', body: fd });
      } else {
        if (!urlInput.value.trim()) { urlInput.focus(); saveAndStart.disabled = false; return; }
        await api(`/api/projects/${id}/source/url`, { method: 'POST', body: { url: urlInput.value.trim(), rightsConfirmed: true } });
      }
      await api(`/api/projects/${id}/process`, { method: 'POST', headers: { 'Idempotency-Key': `process-${crypto.randomUUID()}` } });
      toast(t('processingStarted'));
      route();
    } catch (e) { fail(e); saveAndStart.disabled = false; uploadNote.textContent = ''; }
  } });
  const retry = source && !busy && project.status === 'failed'
    ? h('button', { class: 'btn secondary', style: 'width:100%', text: `↻ ${t('retry')}`, onclick: async (ev) => {
        ev.target.disabled = true;
        try { await api(`/api/projects/${id}/process`, { method: 'POST', headers: { 'Idempotency-Key': `process-${crypto.randomUUID()}` } }); route(); }
        catch (e) { fail(e); ev.target.disabled = false; }
      } })
    : null;

  const sourceCard = h('div', { class: 'card' },
    h('div', { class: 'card-title' }, h('div', { class: 'row' }, h('div', { class: 'section-icon', text: '🎥' }), h('h2', { text: t('sourceSection') }))),
    source ? h('div', { class: 'source-now' }, h('span', { text: source.provider === 'upload' ? '📁' : '🔗' }),
      h('span', { class: 'ltr', text: source.provider === 'upload' ? source.original_filename : source.source_url })) : null,
    h('div', { class: 'tabs' }, tabLink, tabFile),
    linkPane, filePane,
    h('label', { class: 'check', for: 'rights', style: 'margin:14px 0' }, rights, h('span', { text: t('rightsConfirm') })),
    h('div', { class: 'stack' }, saveAndStart, retry, uploadNote));

  // ---- settings
  const minD = h('input', { type: 'number', min: '5', max: '180', value: s.minDuration ?? 20 });
  const maxD = h('input', { type: 'number', min: '10', max: '300', value: s.maxDuration ?? 60 });
  const count = h('input', { type: 'number', min: '1', max: '20', value: s.targetCount ?? 5 });
  const aspect = h('select', {}, ASPECTS.map((a) => h('option', { value: a, text: a, selected: (s.aspectRatio ?? '9:16') === a })));
  const lang = h('select', {}, Object.entries(state.i18n.locales).map(([code, c]) => h('option', { value: code, text: c.label, selected: (s.outputLanguage ?? state.locale) === code })));
  const captions = h('input', { type: 'checkbox', id: 'captions', checked: s.captions !== false });
  const capLang = h('select', {},
    h('option', { value: 'original', text: t('captionOriginal'), selected: (s.captionLanguage ?? 'original') === 'original' }),
    Object.entries(state.i18n.locales).map(([code, c]) => h('option', { value: code, text: c.label, selected: s.captionLanguage === code })));
  const framing = framingSelect(s.framing);
  const hookTitle = h('input', { type: 'checkbox', id: 'hook-title', checked: s.hookTitle !== false });
  const autoExport = h('input', { type: 'checkbox', id: 'auto-export', checked: s.autoExport !== false });
  const settingsCard = h('div', { class: 'card' },
    h('div', { class: 'card-title' }, h('div', { class: 'row' }, h('div', { class: 'section-icon', text: '⚙️' }), h('h2', { text: t('settings') }))),
    h('div', { class: 'fields' },
      h('label', { class: 'field' }, h('span', { text: t('minDuration') }), minD),
      h('label', { class: 'field' }, h('span', { text: t('maxDuration') }), maxD),
      h('label', { class: 'field' }, h('span', { text: t('targetCount') }), count),
      h('label', { class: 'field' }, h('span', { text: t('aspectRatio') }), aspect),
      h('label', { class: 'field' }, h('span', { text: t('outputLanguage') }), lang),
      h('label', { class: 'field' }, h('span', { text: t('captionLanguage') }), capLang),
      h('label', { class: 'field span-all' }, h('span', { text: t('framingLabel') }), framing)),
    h('div', { class: 'stack', style: 'margin:16px 0; gap:10px' },
      h('label', { class: 'check', for: 'captions' }, captions, h('span', { text: t('captionsOn') })),
      h('label', { class: 'check', for: 'hook-title' }, hookTitle, h('span', { text: t('hookTitleOn') })),
      h('label', { class: 'check', for: 'auto-export' }, autoExport, h('span', { text: t('autoExportOn') }))),
    h('button', { class: 'btn secondary', style: 'width:100%', text: t('saveSettings'), disabled: busy, onclick: async () => {
      try {
        await api(`/api/projects/${id}`, { method: 'PATCH', body: { settings: {
          minDuration: Number(minD.value), maxDuration: Number(maxD.value), targetCount: Number(count.value),
          aspectRatio: aspect.value, outputLanguage: lang.value, captions: captions.checked, captionLanguage: capLang.value,
          framing: framing.value, hookTitle: hookTitle.checked, autoExport: autoExport.checked } } });
        toast(`✓ ${t('saved')}`);
      } catch (e) { fail(e); }
    } }));

  // ---- clips (reels)
  const mainAspect = ASPECTS.includes(s.aspectRatio) ? s.aspectRatio : '9:16';
  const exporting = ['rendering', 'quality_checking'].includes(project.status) || (busy && clips.length > 0);
  const previewUrl = (c, a) => `/api/projects/${id}/clips/${c.id}/download?aspectRatio=${encodeURIComponent(a)}&inline=1`;
  const downloadUrl = (c, a) => `/api/projects/${id}/clips/${c.id}/download?aspectRatio=${encodeURIComponent(a)}`;
  const clipCards = clips.map((c) => {
    const renderedFor = (a) => c.renders.find((r) => r.aspectRatio === a);
    const shown = renderedFor(mainAspect) ? mainAspect : c.renders[0]?.aspectRatio;
    const ratioClass = `r-${(shown || mainAspect).replace(':', 'x')}`;
    const media = shown
      ? h('div', { class: `reel-media ${ratioClass}` },
          h('video', { src: previewUrl(c, shown), controls: true, preload: 'metadata', playsinline: true }))
      : h('div', { class: `reel-media placeholder ${ratioClass}` },
          h('div', { class: 'ph-hook', text: c.hook_text || c.title || '' }),
          h('div', { class: 'ph-state' }, exporting ? h('span', { class: 'spinner' }) : null, h('span', { text: exporting ? t('reelPreparing') : t('reelNotExported') })));

    const pick = h('select', { class: 'compact' }, ASPECTS.map((a) => h('option', { value: a, text: a, selected: mainAspect === a })));
    const exportBtn = h('button', { class: 'btn secondary sm', disabled: busy, text: '', onclick: async () => {
      exportBtn.disabled = true;
      try {
        await api(`/api/projects/${id}/clips/${c.id}/render`, { method: 'POST', body: { aspectRatio: pick.value }, headers: { 'Idempotency-Key': `render-${crypto.randomUUID()}` } });
        toast(t('renderQueued'));
        route();
      } catch (e) { fail(e); exportBtn.disabled = false; }
    } });
    const syncBtn = () => { exportBtn.textContent = renderedFor(pick.value) ? `↻ ${t('reExport')}` : `🎬 ${t('exportMp4')}`; };
    pick.addEventListener('change', syncBtn); syncBtn();
    const durationSec = Math.round(Number(c.end_time) - Number(c.start_time));

    return h('article', { class: 'reel' },
      media,
      h('div', { class: 'reel-info' },
        h('div', { class: 'reel-top' },
          h('div', { class: 'rank', text: `#${c.rank}` }),
          h('div', { class: 'grow' },
            c.hook_text ? h('div', { class: 'hook-line' }, h('span', { class: 'hook-tag', text: `🎣 ${t('hookLabel')}` }), h('b', { text: c.hook_text })) : null,
            h('h3', { text: c.title || '' }),
            h('div', { class: 'chips' },
              h('span', { class: 'chip ltr', text: `⏱ ${fmtTime(c.start_time)} → ${fmtTime(c.end_time)}` }),
              h('span', { class: 'chip', text: `${durationSec} ${t('seconds')}` }))),
          scoreRing(c.score)),
        c.score_breakdown ? scoreBars(c.score_breakdown) : null,
        c.rationale ? h('div', { class: 'why' }, h('b', { text: `💡 ${t('why')} ` }), c.rationale) : null,
        c.description || c.transcript ? h('details', {}, h('summary', { text: t('showTranscript') }),
          c.description ? h('p', { class: 'muted', text: c.description }) : null,
          c.transcript ? h('p', { text: c.transcript }) : null) : null,
        h('div', { class: 'clip-actions' },
          shown ? h('a', { class: 'btn sm', href: downloadUrl(c, shown), text: `⬇ ${t('downloadReel')} ${shown}` }) : null,
          c.renders.filter((r) => r.aspectRatio !== shown).map((r) => h('a', { class: 'btn ghost sm', href: downloadUrl(c, r.aspectRatio), text: `⬇ ${r.aspectRatio}` })),
          h('span', { class: 'grow' }),
          pick, exportBtn)));
  });

  const readyCount = clips.filter((c) => c.renders.some((r) => r.aspectRatio === mainAspect)).length;
  const downloadAll = readyCount ? h('button', { class: 'btn sm', type: 'button', text: `⬇ ${t('downloadAll')} (${readyCount})`, onclick: async () => {
    for (const c of clips) {
      if (!c.renders.some((r) => r.aspectRatio === mainAspect)) continue;
      const a = h('a', { href: downloadUrl(c, mainAspect), download: '' });
      document.body.append(a); a.click(); a.remove();
      await new Promise((r) => setTimeout(r, 900));
    }
  } }) : null;
  const exportAll = clips.length && !busy && readyCount < clips.length ? h('button', { class: 'btn secondary sm', type: 'button', text: `🎬 ${t('exportAll')} ${mainAspect}`, onclick: async (ev) => {
    ev.currentTarget.disabled = true;
    try { await api(`/api/projects/${id}/render-all`, { method: 'POST', body: { aspectRatio: mainAspect }, headers: { 'Idempotency-Key': `render-all-${crypto.randomUUID()}` } }); toast(t('renderQueued')); route(); }
    catch (e) { fail(e); }
  } }) : null;

  const clipsSection = h('div', { class: 'card' },
    h('div', { class: 'card-title' },
      h('div', { class: 'row' }, h('div', { class: 'section-icon', text: '🎬' }), h('div', {}, h('h2', { text: t('reelsTitle') }), h('div', { class: 'sub', text: clips.length ? `${readyCount}/${clips.length} ${t('reelsReady')} · ${t('disclaimer')}` : t('disclaimer') }))),
      h('div', { class: 'row' }, exportAll, downloadAll)),
    clips.length ? h('div', { class: 'reels' }, clipCards)
      : h('div', { class: 'empty' }, h('div', { class: 'big', text: busy ? '⏳' : '🎬' }), h('p', { text: busy ? t('clipsComing') : t('noClipsYet') })));

  // Preserve in-progress inputs across poll refreshes.
  const typing = document.activeElement && $app.contains(document.activeElement) && ['INPUT', 'SELECT', 'TEXTAREA'].includes(document.activeElement.tagName);
  const watching = [...$app.querySelectorAll('video')].some((v) => !v.paused);
  if (!((typing || watching) && state.pollTimer)) {
    $app.replaceChildren(header, h('div', { class: 'project-layout', style: 'margin-top:16px' },
      h('div', {}, clipsSection),
      h('aside', { class: 'sticky-side' }, sourceCard, settingsCard)));
  }

  clearTimeout(state.pollTimer);
  state.pollTimer = busy ? setTimeout(() => location.hash === `#/p/${id}` && renderProject(id).catch(fail), 3000) : null;
}

// ---------------- owner panel ----------------
async function renderAdmin() {
  if (!state.user.isOwner) { location.hash = '#/'; return; }
  const [{ codes }, yt, ov] = await Promise.all([
    api('/api/admin/codes'),
    api('/api/admin/overview').catch(() => null),
    api('/api/admin/youtube-cookies').catch(() => ({ configured: false, updatedAt: null })),
  ]);

  // ---- create code
  const label = h('input', { placeholder: t('codeLabel'), maxlength: '100' });
  const duration = h('select', {}, [['life', 'durLifetime'], ['7', 'dur7'], ['30', 'dur30'], ['90', 'dur90'], ['365', 'dur365']]
    .map(([v, k]) => h('option', { value: v, text: t(k) })));
  const reveal = h('div');
  const createBtn = h('button', { class: 'btn', text: `＋ ${t('createCode')}`, onclick: async () => {
    if (!label.value.trim()) return label.focus();
    createBtn.disabled = true;
    try {
      const days = duration.value === 'life' ? null : Number(duration.value);
      const expiresAt = days ? new Date(Date.now() + days * 86400_000).toISOString() : null;
      const { code } = await api('/api/admin/codes', { method: 'POST', body: { label: label.value.trim(), expiresAt } });
      await renderAdmin();
      document.getElementById('code-reveal')?.replaceChildren(codeReveal(code, label.value.trim()));
    } catch (e) { fail(e); createBtn.disabled = false; }
  } });

  const statusText = { active: 'codeActive', expired: 'codeExpired', revoked: 'codeRevoked' };
  const table = codes.length
    ? h('div', { class: 'table-wrap' }, h('table', {},
        h('thead', {}, h('tr', {}, ['thName', 'thCode', 'thStatus', 'thExpires', 'thLastUsed', 'thProjects', ''].map((k) => h('th', { text: k ? t(k) : '' })))),
        h('tbody', {}, codes.map((c) => h('tr', {},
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
        )))))
    : h('div', { class: 'empty' }, h('div', { class: 'big', text: '🎟️' }), h('p', { text: t('noCodes') }));

  // ---- YouTube cookies
  const area = h('textarea', { class: 'ltr', rows: '4', placeholder: t('ytPaste'), spellcheck: 'false' });
  const cookieFile = h('input', { type: 'file', accept: '.txt,text/plain' });
  cookieFile.addEventListener('change', async () => { if (cookieFile.files[0]) area.value = await cookieFile.files[0].text(); });
  const saveCookies = h('button', { class: 'btn', text: t('ytSave'), onclick: async () => {
    if (area.value.trim().length < 20) return area.focus();
    saveCookies.disabled = true;
    try { await api('/api/admin/youtube-cookies', { method: 'PUT', body: { cookies: area.value } }); toast(t('ytSaved')); renderAdmin(); }
    catch (e) { fail(e); saveCookies.disabled = false; }
  } });

  $app.replaceChildren(
    h('div', { class: 'page-head' }, h('div', {}, h('h1', { text: t('adminPanel') }), h('p', { text: t('adminSub') }))),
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
  const input = h('textarea', { rows: '1', placeholder: t('assistantPlaceholder'), maxlength: '4000' });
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

  const draw = () => {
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
      chat.messages.push({ role: 'assistant', content: res.reply, report: res.report, summary: res.summary });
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
    h('div', { class: 'chat-head' },
      h('div', { class: 'row' }, h('div', { class: 'teaser-icon sm', text: '✨' }),
        h('div', {}, h('b', { text: t('assistantName') }), h('div', { class: 'muted small' }, h('span', { class: 'dot online' }), ` ${t('assistantOnline')}`))),
      h('div', { class: 'row' },
        h('button', { type: 'button', class: 'btn ghost sm', text: `🧹 ${t('newChat')}`, onclick: () => { chat.messages = []; saveChat(); draw(); } }),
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

function openAssistant(prefill) {
  if (!state.user) return;
  const drawer = document.getElementById('assistant-drawer');
  drawer.replaceChildren(chatView({ compact: true }));
  drawer.hidden = false;
  document.getElementById('assistant-fab').hidden = true;
  if (prefill) { const ta = drawer.querySelector('textarea'); ta.value = prefill; ta.focus(); }
}
function closeAssistant() {
  const drawer = document.getElementById('assistant-drawer');
  if (!drawer) return;
  drawer.hidden = true;
  drawer.replaceChildren();
  const fab = document.getElementById('assistant-fab');
  if (fab && state.user && !(location.hash || '').startsWith('#/assistant')) fab.hidden = false;
}

function renderAssistantPage() {
  closeAssistant();
  $app.replaceChildren(
    h('div', { class: 'page-head' }, h('div', {}, h('h1', { text: `✨ ${t('assistantName')}` }), h('p', { text: t('assistantPageSub') }))),
    h('div', { class: 'card chat-card' }, chatView({ compact: false })));
}

// ---------------- settings ----------------
function renderSettings() {
  const d = { minDuration: 20, maxDuration: 60, targetCount: 5, aspectRatio: '9:16', captions: true, captionLanguage: 'original', framing: 'blur', hookTitle: true, autoExport: true, ...loadDefaults() };
  const num = (v, min, max) => h('input', { type: 'number', min: String(min), max: String(max), value: String(v) });
  const minD = num(d.minDuration, 5, 180), maxD = num(d.maxDuration, 10, 300), count = num(d.targetCount, 1, 20);
  const aspect = h('select', {}, ASPECTS.map((a) => h('option', { value: a, text: a, selected: a === d.aspectRatio })));
  const capLang = h('select', {},
    h('option', { value: 'original', text: t('captionOriginal'), selected: d.captionLanguage === 'original' }),
    Object.entries(state.i18n.locales).map(([code, c]) => h('option', { value: code, text: c.label, selected: d.captionLanguage === code })));
  const captions = h('input', { type: 'checkbox', id: 'def-captions', checked: d.captions !== false });
  const framing = framingSelect(d.framing);
  const hookTitle = h('input', { type: 'checkbox', id: 'def-hook', checked: d.hookTitle !== false });
  const autoExport = h('input', { type: 'checkbox', id: 'def-auto', checked: d.autoExport !== false });
  const theme = document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
  const seg = (current, options, onPick) => h('div', { class: 'segmented' }, options.map(([v, label]) =>
    h('button', { type: 'button', class: v === current ? 'on' : '', text: label, onclick: () => onPick(v) })));
  const lang = h('select', {}, Object.entries(state.i18n.locales).map(([code, c]) => h('option', { value: code, text: c.label, selected: code === state.locale })));
  lang.addEventListener('change', () => { const sel = document.getElementById('locale-select'); sel.value = lang.value; sel.dispatchEvent(new Event('change')); });

  const account = isCodeAccount(state.user) ? t('signedInWithCode') : state.user.email;
  $app.replaceChildren(
    h('div', { class: 'page-head' }, h('div', {}, h('h1', { text: t('navSettings') }), h('p', { text: t('settingsSub') }))),
    h('div', { class: 'settings-grid' },
      h('div', { class: 'card' },
        h('div', { class: 'card-title' }, h('div', { class: 'row' }, h('div', { class: 'section-icon', text: '👤' }), h('h2', { text: t('accountTitle') }))),
        h('div', { class: 'profile' },
          h('div', { class: 'avatar lg', text: (state.user.displayName || '?').trim().charAt(0).toUpperCase() }),
          h('div', {}, h('b', { text: state.user.displayName }), h('div', { class: 'muted', text: account }),
            h('span', { class: 'badge completed', style: 'margin-top:6px', text: state.user.isOwner ? t('planOwner') : t('planFree') }))),
        h('button', { class: 'btn ghost', type: 'button', style: 'margin-top:16px', text: t('signOut'), onclick: () => document.getElementById('logout-btn').click() })),
      h('div', { class: 'card' },
        h('div', { class: 'card-title' }, h('div', { class: 'row' }, h('div', { class: 'section-icon', text: '🎨' }), h('h2', { text: t('appearance') }))),
        h('label', { class: 'field' }, h('span', { text: t('themeLabel') }),
          seg(theme, [['dark', `🌙 ${t('themeDark')}`], ['light', `☀️ ${t('themeLight')}`]], (v) => {
            document.documentElement.dataset.theme = v; localStorage.setItem('clipora.theme', v); renderSettings(); })),
        h('label', { class: 'field', style: 'margin-top:14px' }, h('span', { text: t('interfaceLanguage') }), lang)),
      h('div', { class: 'card span-2' },
        h('div', { class: 'card-title' }, h('div', { class: 'row' }, h('div', { class: 'section-icon', text: '✂️' }),
          h('div', {}, h('h2', { text: t('clipDefaults') }), h('div', { class: 'sub', text: t('clipDefaultsSub') })))),
        h('div', { class: 'form-grid three' },
          h('label', { class: 'field' }, h('span', { text: t('minDuration') }), minD),
          h('label', { class: 'field' }, h('span', { text: t('maxDuration') }), maxD),
          h('label', { class: 'field' }, h('span', { text: t('targetCount') }), count),
          h('label', { class: 'field' }, h('span', { text: t('aspectRatio') }), aspect),
          h('label', { class: 'field' }, h('span', { text: t('captionLanguage') }), capLang),
          h('label', { class: 'field' }, h('span', { text: t('framingLabel') }), framing)),
        h('div', { class: 'stack', style: 'margin:16px 0; gap:10px' },
          h('label', { class: 'check', for: 'def-captions' }, captions, h('span', { text: t('captionsOn') })),
          h('label', { class: 'check', for: 'def-hook' }, hookTitle, h('span', { text: t('hookTitleOn') })),
          h('label', { class: 'check', for: 'def-auto' }, autoExport, h('span', { text: t('autoExportOn') }))),
        h('button', { class: 'btn', type: 'button', text: t('saveSettings'), onclick: () => {
          const v = { minDuration: Number(minD.value), maxDuration: Number(maxD.value), targetCount: Number(count.value), aspectRatio: aspect.value, captions: captions.checked, captionLanguage: capLang.value, framing: framing.value, hookTitle: hookTitle.checked, autoExport: autoExport.checked };
          if (!(v.maxDuration > v.minDuration)) return toast(t('err_VALIDATION_FAILED'), true);
          localStorage.setItem('clipora.defaults', JSON.stringify(v)); toast(`✓ ${t('saved')}`);
        } }))));
}

// ---------------- plans ----------------
function renderPlans() {
  const plan = (key, price, features, opts = {}) => h('div', { class: `card plan${opts.featured ? ' featured' : ''}` },
    opts.tag ? h('span', { class: 'plan-tag', text: opts.tag }) : null,
    h('h3', { text: t(key) }),
    h('div', { class: 'price' }, h('b', { text: price }), opts.per ? h('span', { text: opts.per }) : null),
    h('p', { class: 'muted', text: t(key + 'Sub') }),
    h('ul', { class: 'plan-list' }, features.map((f) => h('li', { text: t(f) }))),
    h('button', { class: `btn${opts.featured ? '' : ' secondary'}`, type: 'button', disabled: !opts.current, text: opts.current ? t('currentPlan') : t('comingSoon') }));
  $app.replaceChildren(
    h('div', { class: 'page-head center' }, h('div', {}, h('h1', { text: t('plansTitle') }), h('p', { text: t('plansSub') }))),
    h('div', { class: 'plans' },
      plan('planFree', '$0', ['pf1', 'pf2', 'pf3', 'pf4'], { current: true, per: t('perMonth') }),
      plan('planPro', '$9', ['pp1', 'pp2', 'pp3', 'pp4', 'pp5'], { featured: true, tag: t('comingSoon'), per: t('perMonth') }),
      plan('planBusiness', '$29', ['pb1', 'pb2', 'pb3', 'pb4'], { tag: t('comingSoon'), per: t('perMonth') })),
    h('p', { class: 'muted center small', style: 'margin-top:18px', text: t('plansNote') }));
}

// ---------------- owner: reports ----------------
async function renderReports() {
  if (!state.user.isOwner) { location.hash = '#/'; return; }
  const { reports } = await api('/api/admin/reports');
  state.openReports = reports.filter((r) => r.status === 'open').length;
  renderNav();
  const who = (r) => r.code_label || (r.email && !/@codes\.clipora\.local$/i.test(r.email) ? r.email : r.display_name) || '—';
  $app.replaceChildren(
    h('div', { class: 'page-head' }, h('div', {}, h('h1', { text: `📨 ${t('navReports')}` }), h('p', { text: t('reportsSub') }))),
    reports.length ? h('div', { class: 'reports' }, reports.map((r) => h('div', { class: `card report ${r.status}` },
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
          onclick: async () => { try { await api(`/api/admin/reports/${r.id}`, { method: 'PATCH', body: { resolved: r.status === 'open' } }); renderReports(); } catch (e) { fail(e); } } })))))
      : h('div', { class: 'card' }, h('div', { class: 'empty' }, h('div', { class: 'big', text: '🎉' }), h('p', { text: t('noReports') }))));
}

// ---------------- routing / boot ----------------
async function route() {
  clearTimeout(state.pollTimer);
  state.pollTimer = null;
  renderNav();
  window.scrollTo(0, 0);
  try {
    if (!state.user) return await renderLanding();
    const hash = location.hash || '#/';
    if (hash === '#/admin') return await renderAdmin();
    if (hash === '#/admin/reports') return await renderReports();
    if (hash === '#/projects') return await renderProjectList();
    if (hash === '#/assistant') return renderAssistantPage();
    if (hash === '#/settings') return renderSettings();
    if (hash === '#/plans') return renderPlans();
    const m = hash.match(/^#\/p\/([0-9a-f-]{36})$/i);
    if (m) return await renderProject(m[1]);
    return await renderHome();
  } catch (e) {
    if (e.status === 401) { state.user = null; renderNav(); return renderLanding(); }
    fail(e);
  }
}

async function refreshOwnerBadges() {
  if (!state.user?.isOwner) return;
  try { state.openReports = (await api('/api/admin/overview')).open_reports; renderNav(); } catch { /* ignore */ }
}

async function boot() {
  try {
    state.user = (await api('/api/me')).user;
    if (!localStorage.getItem('clipora.locale') && state.user.preferredLocale) state.locale = state.user.preferredLocale;
  } catch {
    state.user = null;
  }
  applyLocale();
  document.getElementById('locale-select').value = state.locale;
  await route();
  refreshOwnerBadges();
}

async function init() {
  state.i18n = await api('/api/i18n');
  if (!state.i18n.locales[state.locale]) state.locale = 'ar';
  const sel = document.getElementById('locale-select');
  sel.replaceChildren(...Object.entries(state.i18n.locales).map(([code, c]) => h('option', { value: code, text: c.label })));
  sel.addEventListener('change', async () => {
    state.locale = sel.value;
    localStorage.setItem('clipora.locale', state.locale);
    if (state.user) api('/api/me', { method: 'PATCH', body: { preferredLocale: state.locale } }).catch(() => {});
    applyLocale();
    route();
    if (!document.getElementById('assistant-drawer').hidden) openAssistant();
  });
  document.getElementById('theme-btn').addEventListener('click', () => {
    const next = document.documentElement.dataset.theme === 'light' ? 'dark' : 'light';
    document.documentElement.dataset.theme = next;
    localStorage.setItem('clipora.theme', next);
  });
  document.getElementById('logout-btn').addEventListener('click', async () => {
    await api('/api/auth/logout', { method: 'POST' }).catch(() => {});
    state.user = null;
    location.hash = '#/';
    boot();
  });
  window.addEventListener('hashchange', route);
  document.getElementById('assistant-fab').addEventListener('click', () => openAssistant());
  await boot();
}

init().catch(fail);
