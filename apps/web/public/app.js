// CLIPORA AI web client. Vanilla JS, no build step. All user/model text is rendered with textContent.
const state = { i18n: null, locale: localStorage.getItem('clipora.locale') || 'ar', user: null, pollTimer: null };
const IN_FLIGHT = ['queued', 'validating', 'importing', 'transcribing', 'analyzing', 'rendering', 'quality_checking'];
const ASPECTS = ['9:16', '16:9', '1:1', '4:5'];

const $app = document.getElementById('app');
const errorText = (code) => { const k = 'err_' + code; const v = t(k); return v === k ? code : v; };
const t = (key) => state.i18n?.dictionary[state.locale]?.[key] ?? state.i18n?.dictionary.en?.[key] ?? key;

function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) if (c != null) el.append(c instanceof Node ? c : document.createTextNode(String(c)));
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
  toast.timer = setTimeout(() => (el.hidden = true), 4000);
}
const fail = (e) => { const k = 'err_' + e.message; const v = t(k); toast(v === k ? `${t('errorGeneric')}: ${e.message}` : v, true); };

function applyLocale() {
  const cfg = state.i18n.locales[state.locale] || state.i18n.locales.ar;
  document.documentElement.lang = state.locale;
  document.documentElement.dir = cfg.dir;
  document.querySelectorAll('[data-i18n]').forEach((el) => (el.textContent = t(el.dataset.i18n)));
  const themeBtn = document.getElementById('theme-btn');
  if (themeBtn) { themeBtn.title = t('themeToggle'); themeBtn.setAttribute('aria-label', t('themeToggle')); }
}

function statusBadge(status) {
  const cls = status === 'completed' ? 'completed' : status === 'failed' ? 'failed' : IN_FLIGHT.includes(status) ? 'busy' : '';
  return h('span', { class: `badge ${cls}`, text: t(`status_${status}`) });
}

const fmtTime = (s) => {
  s = Number(s);
  const m = Math.floor(s / 60);
  return `${m}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
};

function scoreBars(b) {
  return h('div', { class: 'bars' }, ['hook', 'completeness', 'clarity', 'standalone'].map((k) => {
    const v = Math.max(0, Math.min(100, Math.round(Number(b[k]) || 0)));
    return h('div', { class: 'bar-row' },
      h('span', { class: 'bar-label', text: t('bd_' + k) }),
      h('div', { class: 'bar' }, h('div', { class: 'bar-fill', style: `width:${v}%` })),
      h('span', { class: 'bar-value', text: String(v) }));
  }));
}

// ---------------- views ----------------
async function renderLogin() {
  const cfg = await api('/api/auth/config');
  const box = h('div', { class: 'stack', id: 'signin' });
  const features = [['🔎', 'landingF1'], ['📊', 'landingF2'], ['💬', 'landingF3'], ['🎬', 'landingF4']];
  $app.replaceChildren(
    h('section', { class: 'landing-hero' },
      h('div', { class: 'glow', 'aria-hidden': 'true' }),
      h('p', { class: 'motto', text: t('motto') }),
      h('h1', {}, h('span', { class: 'gradient-text', text: t('tagline') })),
      h('p', { class: 'lead', text: t('landingLead') }),
      h('a', { class: 'btn cta', href: '#signin', text: t('openApp'), onclick: (ev) => {
        ev.preventDefault();
        document.getElementById('signin')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        document.querySelector('#signin input')?.focus();
      } }),
      h('p'),
      box),
    h('section', { class: 'features' }, features.map(([icon, key]) =>
      h('div', { class: 'feature' }, h('div', { class: 'feature-icon', text: icon }),
        h('h2', { text: t(key) }), h('p', { class: 'muted', text: t(key + 'b') })))),
    h('footer', { class: 'site-footer muted', text: t('credit') })
  );

  if (cfg.googleClientId) {
    const btnHost = h('div', { id: 'gsi-btn' });
    box.append(btnHost);
    await loadScript('https://accounts.google.com/gsi/client');
    window.google.accounts.id.initialize({
      client_id: cfg.googleClientId,
      nonce: cfg.nonce,
      callback: async ({ credential }) => {
        try {
          await api('/api/auth/google', { method: 'POST', body: { credential } });
          await boot();
        } catch (e) {
          fail(e);
        }
      },
    });
    window.google.accounts.id.renderButton(btnHost, { theme: 'filled_black', size: 'large', text: 'signin_with', locale: state.locale });
  }

  if (cfg.passwordAuth) {
    const pw = h('input', { type: 'password', placeholder: t('password'), class: 'ltr', autocomplete: 'current-password' });
    const submit = async () => {
      try {
        await api('/api/auth/password', { method: 'POST', body: { password: pw.value } });
        await boot();
      } catch (e) { fail(e); }
    };
    pw.addEventListener('keydown', (ev) => ev.key === 'Enter' && submit());
    box.append(h('div', { class: 'card row' }, pw, h('button', { class: 'btn', text: t('signIn'), onclick: submit })));
  }

  if (cfg.devAuth) {
    const name = h('input', { placeholder: t('name'), value: 'Dev User' });
    const email = h('input', { placeholder: t('email'), type: 'email', value: 'dev@example.com', class: 'ltr' });
    box.append(
      h('div', { class: 'card row' }, name, email,
        h('button', { class: 'btn ghost', text: t('devSignIn'), onclick: async () => {
          try {
            await api('/api/auth/dev', { method: 'POST', body: { name: name.value, email: email.value } });
            await boot();
          } catch (e) { fail(e); }
        } }))
    );
  }
}

function loadScript(src) {
  return new Promise((resolve, reject) => {
    if (document.querySelector(`script[src="${src}"]`)) return resolve();
    const s = document.createElement('script');
    s.src = src; s.async = true; s.onload = resolve; s.onerror = reject;
    document.head.append(s);
  });
}

async function renderProjects() {
  const { projects } = await api('/api/projects');
  const title = h('input', { class: 'grow', placeholder: t('projectTitle'), maxlength: '200' });
  const create = h('button', { class: 'btn', text: t('createProject'), onclick: async () => {
    if (!title.value.trim()) return title.focus();
    try {
      const { project } = await api('/api/projects', {
        method: 'POST',
        body: { title: title.value.trim(), settings: { outputLanguage: state.locale } },
      });
      location.hash = `#/p/${project.id}`;
    } catch (e) { fail(e); }
  } });

  const list = projects.length
    ? h('ul', { class: 'project-list' }, projects.map((p) =>
        h('li', {}, h('a', { href: `#/p/${p.id}` },
          h('div', {}, h('strong', { text: p.title }), ' ', h('span', { class: 'muted', text: `· ${p.clip_count} ${t('clips')}` })),
          statusBadge(p.status)))))
    : h('p', { class: 'muted', text: t('noProjects') });

  $app.replaceChildren(
    h('div', { class: 'card' }, h('h2', { text: t('createProject') }), h('div', { class: 'row' }, title, create)),
    h('div', { class: 'card' }, h('h2', { text: t('myProjects') }), list),
    state.user?.isOwner ? await youtubeCookiesCard() : null
  );
}

async function youtubeCookiesCard() {
  let status = { configured: false, updatedAt: null };
  try { status = await api('/api/admin/youtube-cookies'); } catch { /* shown as not configured */ }
  const statusLine = h('p', { class: status.configured ? '' : 'muted', text: status.configured
    ? `${t('ytStatusOn')} · ${t('ytUpdated')}: ${new Date(status.updatedAt).toLocaleString(state.locale)}`
    : t('ytStatusOff') });
  const area = h('textarea', { class: 'grow ltr', rows: '5', placeholder: t('ytPaste'), spellcheck: 'false', style: 'width:100%' });
  const file = h('input', { type: 'file', accept: '.txt,text/plain' });
  file.addEventListener('change', async () => { if (file.files[0]) area.value = await file.files[0].text(); });
  const save = h('button', { class: 'btn', text: t('ytSave'), onclick: async () => {
    if (area.value.trim().length < 20) return area.focus();
    save.disabled = true;
    try {
      await api('/api/admin/youtube-cookies', { method: 'PUT', body: { cookies: area.value } });
      area.value = '';
      toast(t('ytSaved'));
      route();
    } catch (e) { fail(e); } finally { save.disabled = false; }
  } });
  const del = status.configured ? h('button', { class: 'btn ghost', text: t('ytDelete'), onclick: async () => {
    try { await api('/api/admin/youtube-cookies', { method: 'DELETE' }); route(); } catch (e) { fail(e); }
  } }) : null;
  return h('div', { class: 'card' },
    h('h2', { text: t('ytSection') }),
    statusLine,
    h('p', { class: 'muted', text: t('ytHelp') }),
    area,
    h('div', { class: 'row', style: 'margin-top:8px' }, h('span', { class: 'muted', text: t('ytChooseFile') }), file),
    h('div', { class: 'row', style: 'margin-top:8px' }, save, del));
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

  // --- header / status
  const header = h('div', { class: 'card' },
    h('div', { class: 'row', style: 'justify-content:space-between' },
      h('div', { class: 'row' }, h('a', { href: '#/', class: 'btn ghost small', text: t('back') }), h('h2', { style: 'margin:0', text: project.title })),
      statusBadge(project.status)),
    latestJob && (busy || latestJob.status === 'running')
      ? h('div', { class: 'progress' }, h('div', { style: `width:${latestJob.progress}%` }))
      : null,
    latestJob?.error_code ? h('p', { class: 'error', text: errorText(latestJob.error_code) }) : null
  );

  // --- source
  const rights = h('input', { type: 'checkbox', id: 'rights' });
  const urlInput = h('input', { class: 'grow ltr', type: 'url', placeholder: 'https://www.youtube.com/watch?v=…', value: source?.source_url || '' });
  const fileInput = h('input', { type: 'file', accept: 'video/*' });
  const saveSource = h('button', { class: 'btn ghost', text: t('saveSource'), disabled: busy, onclick: async () => {
    if (!rights.checked) { toast(t('rightsConfirm'), true); return; }
    saveSource.disabled = true;
    try {
      if (fileInput.files[0]) {
        const fd = new FormData();
        fd.append('rightsConfirmed', 'true'); // must precede the file part
        fd.append('file', fileInput.files[0]);
        await api(`/api/projects/${id}/source/upload`, { method: 'POST', body: fd });
      } else {
        await api(`/api/projects/${id}/source/url`, { method: 'POST', body: { url: urlInput.value.trim(), rightsConfirmed: true } });
      }
      toast(t('sourceSaved'));
      route();
    } catch (e) { fail(e); saveSource.disabled = false; }
  } });

  const currentSource = source
    ? h('p', { class: 'muted ltr', text: source.provider === 'upload'
        ? `📁 ${source.original_filename}`
        : `🔗 ${source.source_url}` })
    : null;

  const sourceCard = h('div', { class: 'card' },
    h('h2', { text: t('sourceSection') }),
    currentSource,
    h('label', {}, t('sourceUrl'), urlInput, h('span', { class: 'muted', text: t('sourceUrlHint') })),
    h('p', { class: 'divider', text: t('orUpload') }),
    fileInput,
    h('p'),
    h('label', { class: 'check', for: 'rights' }, rights, h('span', { text: t('rightsConfirm') })),
    h('p'),
    h('div', { class: 'row' }, saveSource,
      h('button', { class: 'btn', text: t('startProcessing'), disabled: busy || !source, onclick: async (ev) => {
        ev.target.disabled = true;
        try {
          await api(`/api/projects/${id}/process`, { method: 'POST', headers: { 'Idempotency-Key': `process-${crypto.randomUUID()}` } });
          route();
        } catch (e) { fail(e); ev.target.disabled = false; }
      } }))
  );

  // --- settings
  const s = project.settings_json || {};
  const minD = h('input', { type: 'number', min: '5', max: '180', value: s.minDuration ?? 20 });
  const maxD = h('input', { type: 'number', min: '10', max: '300', value: s.maxDuration ?? 60 });
  const count = h('input', { type: 'number', min: '1', max: '20', value: s.targetCount ?? 5 });
  const aspect = h('select', {}, ASPECTS.map((a) => h('option', { value: a, text: a, selected: (s.aspectRatio ?? '9:16') === a })));
  const lang = h('select', {}, Object.entries(state.i18n.locales).map(([code, c]) =>
    h('option', { value: code, text: c.label, selected: (s.outputLanguage ?? state.locale) === code })));
  const captions = h('input', { type: 'checkbox', id: 'captions', checked: s.captions !== false });
  const capLang = h('select', {},
    h('option', { value: 'original', text: t('captionOriginal'), selected: (s.captionLanguage ?? 'original') === 'original' }),
    Object.entries(state.i18n.locales).map(([code, c]) => h('option', { value: code, text: c.label, selected: s.captionLanguage === code })));
  const settingsCard = h('div', { class: 'card' },
    h('h2', { text: t('settings') }),
    h('div', { class: 'grid' },
      h('label', {}, t('minDuration'), minD), h('label', {}, t('maxDuration'), maxD),
      h('label', {}, t('targetCount'), count), h('label', {}, t('aspectRatio'), aspect),
      h('label', {}, t('outputLanguage'), lang)),
    h('p'),
    h('label', { class: 'check', for: 'captions' }, captions, h('span', { text: t('captionsOn') })),
    h('label', { style: 'max-width:320px;margin-top:10px' }, t('captionLanguage'), capLang),
    h('p'),
    h('button', { class: 'btn ghost', text: t('saveSettings'), disabled: busy, onclick: async () => {
      try {
        await api(`/api/projects/${id}`, { method: 'PATCH', body: { settings: {
          minDuration: Number(minD.value), maxDuration: Number(maxD.value), targetCount: Number(count.value),
          aspectRatio: aspect.value, outputLanguage: lang.value, captions: captions.checked, captionLanguage: capLang.value } } });
        toast('✓');
      } catch (e) { fail(e); }
    } })
  );

  // --- clips
  const defaultAspect = s.aspectRatio ?? '9:16';
  const clipsCard = h('div', { class: 'card' },
    h('h2', { text: t('clips') }),
    h('p', { class: 'muted', text: t('disclaimer') }),
    clips.length ? clips.map((c) => {
      const rendered = c.renders.find((r) => r.aspectRatio === defaultAspect);
      return h('div', { class: 'clip' },
        h('h3', { text: `#${c.rank} ${c.title || ''}` }),
        h('div', { class: 'meta' },
          h('span', {}, `${t('score')}: `, h('span', { class: 'score', text: Math.round(Number(c.score)) })),
          h('span', { class: 'ltr', text: `⏱ ${fmtTime(c.start_time)} → ${fmtTime(c.end_time)}` })),
        c.score_breakdown ? scoreBars(c.score_breakdown) : null,
        h('p', { text: c.description || '' }),
        h('p', {}, h('strong', { text: `${t('why')} ` }), c.rationale || ''),
        h('blockquote', { text: c.transcript || '' }),
        h('div', { class: 'row' },
          h('button', { class: 'btn secondary small', text: `${t('exportMp4')} (${defaultAspect})`, disabled: busy, onclick: async (ev) => {
            ev.target.disabled = true;
            try {
              await api(`/api/projects/${id}/clips/${c.id}/render`, {
                method: 'POST', body: { aspectRatio: defaultAspect },
                headers: { 'Idempotency-Key': `render-${crypto.randomUUID()}` } });
              toast(t('renderQueued'));
              route();
            } catch (e) { fail(e); ev.target.disabled = false; }
          } }),
          rendered ? h('a', { class: 'btn small', href: `/api/projects/${id}/clips/${c.id}/download?aspectRatio=${encodeURIComponent(defaultAspect)}`, text: `⬇ ${t('download')}` }) : null));
    }) : h('p', { class: 'muted', text: t('noClipsYet') })
  );

  const del = h('button', { class: 'btn danger small', text: t('deleteProject'), onclick: async () => {
    if (!confirm(t('confirmDelete'))) return;
    try { await api(`/api/projects/${id}`, { method: 'DELETE' }); location.hash = '#/'; } catch (e) { fail(e); }
  } });

  // Preserve the user's in-progress source inputs across poll refreshes.
  const typing = document.activeElement && $app.contains(document.activeElement) && ['INPUT', 'SELECT'].includes(document.activeElement.tagName);
  if (!(typing && state.pollTimer)) {
    $app.replaceChildren(header, clipsCard, sourceCard, settingsCard, h('div', { class: 'row' }, del));
  }

  clearTimeout(state.pollTimer);
  state.pollTimer = busy ? setTimeout(() => location.hash === `#/p/${id}` && renderProject(id).catch(fail), 3000) : null;
}

// ---------------- routing / boot ----------------
async function route() {
  clearTimeout(state.pollTimer);
  state.pollTimer = null;
  try {
    if (!state.user) return await renderLogin();
    const m = location.hash.match(/^#\/p\/([0-9a-f-]{36})$/i);
    if (m) return await renderProject(m[1]);
    return await renderProjects();
  } catch (e) {
    if (e.status === 401) { state.user = null; return renderLogin(); }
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
  document.getElementById('user-name').textContent = state.user?.displayName ?? '';
  document.getElementById('logout-btn').hidden = !state.user;
  document.getElementById('locale-select').value = state.locale;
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
  const themeBtn = document.getElementById('theme-btn');
  themeBtn.addEventListener('click', () => {
    const next = document.documentElement.dataset.theme === 'light' ? 'dark' : 'light';
    document.documentElement.dataset.theme = next;
    localStorage.setItem('clipora.theme', next);
  });
  document.getElementById('logout-btn').addEventListener('click', async () => {
    await api('/api/auth/logout', { method: 'POST' }).catch(() => {});
    state.user = null;
    boot();
  });
  window.addEventListener('hashchange', route);
  await boot();
}

init().catch(fail);
