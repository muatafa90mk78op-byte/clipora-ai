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

function renderNav() {
  const nav = document.getElementById('nav');
  const here = location.hash || '#/';
  const link = (href, key) => h('a', { href, text: t(key), class: (href === '#/' ? here === '#/' || here.startsWith('#/p/') : here.startsWith(href)) ? 'active' : '' });
  nav.replaceChildren(...(state.user ? [link('#/', 'myProjects'), state.user.isOwner ? link('#/admin', 'adminPanel') : null].filter(Boolean) : []));
  const chip = document.getElementById('user-chip');
  chip.hidden = !state.user;
  document.getElementById('user-name').textContent = state.user?.displayName ?? '';
  document.getElementById('user-avatar').textContent = (state.user?.displayName || '?').trim().charAt(0).toUpperCase();
  document.getElementById('logout-btn').hidden = !state.user;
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

// ---------------- dashboard ----------------
async function renderProjects() {
  const { projects } = await api('/api/projects');
  const title = h('input', { placeholder: t('projectTitle'), maxlength: '200' });
  const create = async () => {
    if (!title.value.trim()) return title.focus();
    try {
      const { project } = await api('/api/projects', { method: 'POST', body: { title: title.value.trim(), settings: { outputLanguage: state.locale } } });
      location.hash = `#/p/${project.id}`;
    } catch (e) { fail(e); }
  };
  title.addEventListener('keydown', (ev) => ev.key === 'Enter' && create());

  const totalClips = projects.reduce((n, p) => n + Number(p.clip_count || 0), 0);
  const done = projects.filter((p) => p.status === 'completed').length;
  const busy = projects.filter((p) => IN_FLIGHT.includes(p.status)).length;

  const grid = projects.length
    ? h('div', { class: 'projects' }, projects.map((p) =>
        h('a', { class: 'project-card', href: `#/p/${p.id}` },
          h('div', { class: 'project-thumb' }, statusBadge(p.status), h('span', { text: p.status === 'completed' ? '🎬' : IN_FLIGHT.includes(p.status) ? '⏳' : '📁' })),
          h('div', { class: 'project-body' },
            h('h3', { text: p.title }),
            h('div', { class: 'meta' }, h('span', { text: `${p.clip_count} ${t('clips')}` }), h('span', { text: fmtDate(p.updated_at || p.created_at) }))))))
    : h('div', { class: 'empty' }, h('div', { class: 'big', text: '🎞️' }), h('p', { text: t('noProjects') }));

  $app.replaceChildren(
    h('div', { class: 'page-head' },
      h('div', {}, h('h1', { text: `${t('hello')}، ${state.user.displayName}` }), h('p', { text: t('dashSub') }))),
    h('div', { class: 'kpis' },
      [['📁', projects.length, 'kpiProjects'], ['✂️', totalClips, 'kpiClips'], [busy ? '⏳' : '✅', busy ? busy : done, busy ? 'kpiBusy' : 'kpiDone']].map(([i, n, k]) =>
        h('div', { class: 'kpi' }, h('div', { class: 'section-icon', text: i }), h('div', {}, h('b', { text: n }), h('span', { text: t(k) }))))),
    h('div', { class: 'card' },
      h('div', { class: 'card-title' }, h('div', {}, h('h2', { text: t('createProject') }), h('div', { class: 'sub', text: t('createSub') }))),
      h('div', { class: 'new-project' }, title, h('button', { class: 'btn', text: `＋ ${t('createProject')}`, onclick: create }))),
    h('div', { class: 'card' },
      h('div', { class: 'card-title' }, h('h2', { text: t('myProjects') }), h('span', { class: 'muted', text: projects.length })),
      grid)
  );
}

// ---------------- project ----------------
const STAGES = [
  ['importing', ['queued', 'importing', 'validating']],
  ['transcribing', ['transcribing']],
  ['analyzing', ['analyzing']],
  ['completed', ['rendering', 'quality_checking', 'completed']],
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
    if (e.status === 404) { location.hash = '#/'; return; }
    throw e;
  }
  const { project, source, jobs, clips } = data;
  const busy = IN_FLIGHT.includes(project.status);
  const latestJob = jobs[0];
  const s = project.settings_json || {};

  // ---- header
  const del = h('button', { class: 'btn danger sm', text: t('deleteProject'), onclick: async () => {
    if (!confirm(t('confirmDelete'))) return;
    try { await api(`/api/projects/${id}`, { method: 'DELETE' }); location.hash = '#/'; } catch (e) { fail(e); }
  } });
  const header = h('div', { class: 'card' },
    h('div', { class: 'row between' },
      h('div', { class: 'row' }, h('a', { href: '#/', class: 'btn ghost sm', text: `→ ${t('back')}` }), h('h1', { style: 'font-size:1.4rem', text: project.title }), statusBadge(project.status)),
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
  const settingsCard = h('div', { class: 'card' },
    h('div', { class: 'card-title' }, h('div', { class: 'row' }, h('div', { class: 'section-icon', text: '⚙️' }), h('h2', { text: t('settings') }))),
    h('div', { class: 'fields' },
      h('label', { class: 'field' }, h('span', { text: t('minDuration') }), minD),
      h('label', { class: 'field' }, h('span', { text: t('maxDuration') }), maxD),
      h('label', { class: 'field' }, h('span', { text: t('targetCount') }), count),
      h('label', { class: 'field' }, h('span', { text: t('aspectRatio') }), aspect),
      h('label', { class: 'field' }, h('span', { text: t('outputLanguage') }), lang),
      h('label', { class: 'field' }, h('span', { text: t('captionLanguage') }), capLang)),
    h('label', { class: 'check', for: 'captions', style: 'margin:16px 0' }, captions, h('span', { text: t('captionsOn') })),
    h('button', { class: 'btn secondary', style: 'width:100%', text: t('saveSettings'), disabled: busy, onclick: async () => {
      try {
        await api(`/api/projects/${id}`, { method: 'PATCH', body: { settings: {
          minDuration: Number(minD.value), maxDuration: Number(maxD.value), targetCount: Number(count.value),
          aspectRatio: aspect.value, outputLanguage: lang.value, captions: captions.checked, captionLanguage: capLang.value } } });
        toast(`✓ ${t('saved')}`);
      } catch (e) { fail(e); }
    } }));

  // ---- clips
  const clipCards = clips.map((c) => {
    const pick = h('select', { class: 'compact' }, ASPECTS.map((a) => h('option', { value: a, text: a, selected: (s.aspectRatio ?? '9:16') === a })));
    const renderedFor = (a) => c.renders.find((r) => r.aspectRatio === a);
    const dlWrap = h('div', { class: 'rendered' });
    const refreshDl = () => dlWrap.replaceChildren(...c.renders.map((r) =>
      h('a', { class: 'btn success sm', href: `/api/projects/${id}/clips/${c.id}/download?aspectRatio=${encodeURIComponent(r.aspectRatio)}`, text: `⬇ ${r.aspectRatio}` })));
    refreshDl();
    const exportBtn = h('button', { class: 'btn sm', disabled: busy, text: `🎬 ${t('exportMp4')}`, onclick: async () => {
      exportBtn.disabled = true;
      try {
        await api(`/api/projects/${id}/clips/${c.id}/render`, { method: 'POST', body: { aspectRatio: pick.value }, headers: { 'Idempotency-Key': `render-${crypto.randomUUID()}` } });
        toast(t('renderQueued'));
        route();
      } catch (e) { fail(e); exportBtn.disabled = false; }
    } });
    pick.addEventListener('change', () => { exportBtn.textContent = renderedFor(pick.value) ? `↻ ${t('reExport')}` : `🎬 ${t('exportMp4')}`; });
    pick.dispatchEvent(new Event('change'));
    return h('article', { class: 'clip' },
      h('div', { class: 'clip-head' },
        h('div', { class: 'rank', text: `#${c.rank}` }),
        h('div', {},
          h('h3', { text: c.title || '' }),
          h('div', { class: 'chips' },
            h('span', { class: 'chip ltr', text: `⏱ ${fmtTime(c.start_time)} → ${fmtTime(c.end_time)}` }),
            h('span', { class: 'chip', text: `${Math.round(Number(c.end_time) - Number(c.start_time))} ${t('seconds')}` }))),
        scoreRing(c.score)),
      c.score_breakdown ? scoreBars(c.score_breakdown) : null,
      c.description ? h('p', { text: c.description }) : null,
      c.rationale ? h('div', { class: 'why' }, h('b', { text: `💡 ${t('why')} ` }), c.rationale) : null,
      c.transcript ? h('details', {}, h('summary', { text: t('showTranscript') }), h('p', { text: c.transcript })) : null,
      h('div', { class: 'clip-actions' }, pick, exportBtn, dlWrap));
  });

  const clipsSection = h('div', { class: 'card' },
    h('div', { class: 'card-title' },
      h('div', { class: 'row' }, h('div', { class: 'section-icon', text: '✂️' }), h('div', {}, h('h2', { text: t('clips') }), h('div', { class: 'sub', text: t('disclaimer') }))),
      clips.length ? h('span', { class: 'badge', text: `${clips.length}` }) : null),
    clips.length ? h('div', { class: 'clips' }, clipCards)
      : h('div', { class: 'empty' }, h('div', { class: 'big', text: busy ? '⏳' : '✂️' }), h('p', { text: busy ? t('clipsComing') : t('noClipsYet') })));

  // Preserve in-progress inputs across poll refreshes.
  const typing = document.activeElement && $app.contains(document.activeElement) && ['INPUT', 'SELECT', 'TEXTAREA'].includes(document.activeElement.tagName);
  if (!(typing && state.pollTimer)) {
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
  const [{ codes }, yt] = await Promise.all([
    api('/api/admin/codes'),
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

// ---------------- routing / boot ----------------
async function route() {
  clearTimeout(state.pollTimer);
  state.pollTimer = null;
  renderNav();
  try {
    if (!state.user) return await renderLanding();
    if (location.hash === '#/admin') return await renderAdmin();
    const m = location.hash.match(/^#\/p\/([0-9a-f-]{36})$/i);
    if (m) return await renderProject(m[1]);
    return await renderProjects();
  } catch (e) {
    if (e.status === 401) { state.user = null; renderNav(); return renderLanding(); }
    fail(e);
  }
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
  window.scrollTo(0, 0);
  await route();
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
  await boot();
}

init().catch(fail);
