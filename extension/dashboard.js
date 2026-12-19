const main = document.getElementById('main');

const COVERAGE = [
  ['Canvas 2D readback (toDataURL, toBlob, getImageData)', 'noise', 'noise', 'noise'],
  ['Audio readback (AudioBuffer, AnalyserNode float data)', 'noise', 'noise', 'noise'],
  ['WebGL vendor and renderer strings', '—', 'generic', 'generic'],
  ['WebGL readPixels', '—', 'noise', 'noise'],
  ['CPU cores and device memory', '—', 'per session', 'fixed low'],
  ['Battery status', '—', 'fixed', 'API removed'],
  ['Browser and operating system (with a disguise selected)', '—', 'disguised', 'disguised'],
  ['Available screen area (taskbar size)', '—', 'masked', 'masked'],
  ['UA client hints, high-entropy values', '—', '—', 'reduced'],
  ['Network Information API', '—', '—', 'fixed'],
  ['Window position and browser chrome size', '—', 'hidden', 'hidden'],
  ['Installed fonts via canvas text and Local Font Access', '—', 'stock Windows set', 'stock Windows set'],
  ['WebRTC local network addresses (global mode only)', '—', 'restricted browser-wide', 'restricted browser-wide'],
  ['Time zone (Date, Intl, Temporal)', '—', '—', 'UTC'],
  ['Language (navigator and Accept-Language header)', '—', '—', 'en-US'],
  ['Screen resolution, pixel ratio and colour depth', '—', '—', '1920×1080 @1x when the window fits'],
  ['Dark / light theme preference (script queries)', '—', '—', 'light'],
];
const UNPROTECTED = [
  'Fonts measured through page layout (element sizes)', 'Browser engine feature tests', 'Viewport size', 'Intl default locale',
  'Public IP address, TLS and HTTP/2 fingerprints', 'Web, shared and service workers (they see real values)',
  'OffscreenCanvas and WebGPU', 'CSS media queries', 'Detection of the noise itself',
];

const exportableSignals = new Set([
  'canvas.hash', 'canvas.pixels', 'webgl.vendor', 'webgl.renderer', 'webgl.version', 'webgl.params', 'webgl.pixels',
  'audio.sum', 'fonts.detected', 'nav.userAgent', 'nav.platform', 'nav.hardwareConcurrency', 'nav.deviceMemory',
  'nav.maxTouchPoints', 'nav.doNotTrack', 'nav.webdriver', 'nav.pdfViewerEnabled', 'nav.languages', 'uach.high',
  'screen.size', 'window.geometry', 'screen.avail', 'time.zone', 'battery', 'network', 'media.devices',
]);
const comparable = value => typeof value === 'number' || typeof value === 'boolean' ||
  (typeof value === 'string' && value !== 'unavailable' && !value.startsWith('error: '));
const statusFor = (from, to) => !comparable(from) || !comparable(to) ? 'unavailable' : from === to ? 'same' : 'changed';
const statusPill = status => pill(status[0].toUpperCase() + status.slice(1), status === 'changed' ? 'ok' : 'dim');
const signalKeys = r => [...new Set([r.base, r.prot, r.fresh, r.reload, r.otherSite].flatMap(sample => Object.keys(sample ?? {})))];

function summarizeReport(r, keys = signalKeys(r).filter(key => exportableSignals.has(key))) {
  const checks = r.checks.reduce((counts, check) => {
    counts[check.ok ? 'passed' : 'flagged']++;
    return counts;
  }, { passed: 0, flagged: 0 });
  const signals = Object.fromEntries(keys.map(key => [key, r.base ? {
    protection: statusFor(r.base[key], r.prot[key]),
    ...(r.fresh && { freshSession: statusFor(r.prot[key], r.fresh[key]) }),
    ...(r.reload && { sameSite: statusFor(r.prot[key], r.reload[key]) }),
    ...(r.otherSite && { otherSite: statusFor(r.prot[key], r.otherSite[key]) }),
  } : { observed: comparable(r.prot[key]) }]));
  return { version: 1, checks, signals };
}

const tile = (value, label, cls = '') => h('div', { className: 'tile ' + cls }, h('b', { textContent: value }), h('span', { textContent: label }));
const heading = (title, sub) => h('header', null, h('h1', { textContent: title }), h('p', { className: 'muted', textContent: sub }));
const pill = (text, cls) => h('span', { className: 'pill ' + cls, textContent: text });
const table = (head, rows) => h('table', null,
  h('thead', null, h('tr', null, head.map(t => h('th', { textContent: t })))),
  h('tbody', null, rows.map(r => h('tr', null, r.map(c => h('td', null, c))))));
const mono = v => h('code', { textContent: String(v), title: String(v) });

function download(name, data) {
  const a = h('a', { href: URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })), download: name });
  a.click();
  URL.revokeObjectURL(a.href);
}

const summaryButton = report => h('button', {
  textContent: 'Export summary', title: 'No raw readings, hostnames, timestamps, or check details',
  onclick: () => download('skeye-summary.json', summarizeReport(report)),
});

function resultView(r) {
  const keys = signalKeys(r);
  const { signals, checks } = summarizeReport(r, keys);
  const headers = r.fresh
    ? ['Surface', 'Without protection', 'With protection', 'Simulated fresh session', 'Protection comparison', 'Session comparison']
    : r.base ? ['Surface', 'Without protection', 'With protection', 'Protection comparison'] : ['Surface', 'Value the site sees'];
  const reading = value => mono(typeof value === 'string' || comparable(value) ? value : 'unavailable');
  const rows = keys.map(k => {
    if (!r.base) return [mono(k), reading(r.prot[k])];
    const start = [mono(k), reading(r.base[k]), reading(r.prot[k])];
    const protection = statusPill(signals[k].protection);
    return r.fresh ? [...start, reading(r.fresh[k]), protection, statusPill(signals[k].freshSession)] : [...start, protection];
  });
  const matrix = r.reload && r.otherSite && r.fresh && h('div', { className: 'card' },
    h('h2', { textContent: 'Site and session comparison' }),
    h('p', { className: 'muted', textContent: 'Each column compares against the first protected sample. These are local simulations using the page engine, not network or real-site measurements.' }),
    table(['Surface', 'Simulated same-site reload', 'Simulated different site', 'Fresh session'],
      keys.map(key => [mono(key), ...['sameSite', 'otherSite', 'freshSession'].map(scenario => statusPill(signals[key][scenario]))])));

  return [
    h('p', { className: 'muted', textContent: `${keys.length} signals sampled · ${checks.flagged} consistency flags. Observed differences are not an anonymity score.` }),
    h('div', { className: 'card' }, h('h2', { textContent: 'Fingerprint surfaces' }), table(headers, rows)),
    ...(matrix ? [matrix] : []),
    h('div', { className: 'card' }, h('h2', { textContent: 'Consistency analysis' }),
      h('ul', { className: 'checks' }, r.checks.map(c => h('li', { className: c.ok ? 'ok' : 'warn' },
        h('b', { textContent: (c.ok ? '✓ ' : '! ') + c.name }), h('span', { className: 'muted', textContent: c.detail }))))),
  ];
}

// Runs the collector inside a frame that loads the real protection engine.
const runProtected = (mode, seed, persona, site = 'local') => {
  const name = persona === 'auto' ? (mode === 'strict' ? 'linux-firefox' : '') : persona;
  return new Promise((resolve, reject) => labFrame(`lab-frame.html?${new URLSearchParams({ mode, seed, persona: name, site })}`, resolve, reject));
};
const freshSeed = seed => {
  const random = crypto.getRandomValues(new Uint32Array(1));
  while (random[0] === seed) crypto.getRandomValues(random);
  return random[0];
};
const labFrame = (src, resolve, reject) => {
  const frame = h('iframe', { src, hidden: true });
  const finish = (fn, value) => { clearTimeout(timer); removeEventListener('message', onMessage); frame.remove(); fn(value); };
  const onMessage = e => { if (e.source === frame.contentWindow && e.data?.pf) finish(resolve, e.data.pf); };
  addEventListener('message', onMessage);
  const timer = setTimeout(() => finish(reject, new Error('The laboratory frame did not respond.')), 20000);
  document.body.append(frame);
};

const views = {
  async overview() {
    const { mode = 'balanced', totals = {}, persona = 'auto' } = await chrome.storage.local.get(['mode', 'totals', 'persona']);
    const settingsNote = h('p', { className: 'warn', role: 'status' });
    const disguise = h('select', { onchange: async () => {
      disguise.disabled = true;
      const ok = await showSettingsResult(() => saveRules({ persona: disguise.value }), settingsNote, 'Could not change persona.');
      if (!ok) disguise.value = (await chrome.storage.local.get('persona')).persona ?? 'auto';
      disguise.disabled = false;
    } },
      h('option', { value: 'auto', textContent: 'Automatic (Firefox on Linux in Strict, none in Balanced)' }),
      h('option', { value: '', textContent: 'None (real browser and OS)' }),
      Object.entries(__pfPersonas).map(([value, p]) => h('option', { value, textContent: p.label })));
    disguise.value = persona;
    const cards = Object.entries(MODES).map(([id, [name, text]]) => h('button', {
      className: 'mode' + (id === mode ? ' active' : ''),
      onclick: async ({ currentTarget }) => {
        currentTarget.disabled = true;
        if (await showSettingsResult(() => saveRules({ mode: id }), settingsNote, 'Could not change mode.')) show('overview');
        else currentTarget.disabled = false;
      },
    }, h('b', { textContent: name }), h('span', { textContent: text })));

    const note = h('span', { className: 'muted', role: 'status' });
    return [
      heading('Overview', 'Default protection for every site without its own rule. Reload open tabs after changing it.'),
      h('div', { className: 'modes' }, cards), settingsNote,
      h('div', { className: 'tiles' }, Object.entries(HITS).map(([k, label]) => tile((totals[k] || 0).toLocaleString(), label))),
      h('div', { className: 'card' }, h('h2', { textContent: 'Browser and system disguise' }),
        h('p', { className: 'muted', textContent: 'Reports a different browser and operating system to pages and servers (User-Agent, platform, vendor, client hints, GPU). Active in Balanced and Strict. Sites may serve a layout meant for that browser, and a determined site can still detect Chrome by testing features. Web workers see the real values.' }),
        h('div', { className: 'row' }, disguise)),
      h('div', { className: 'card' }, h('h2', { textContent: 'Session identity' }),
        h('p', { className: 'muted', textContent: 'Noise is derived from a random key held in memory for this browser session and the top-level site origin. Covered readings that use this noise can change across sites and sessions. Unmodified signals, cookies and other identifiers can still link visits.' }),
        h('div', { className: 'row' },
          h('button', { textContent: 'Rotate session key', onclick: async ({ currentTarget }) => {
            currentTarget.disabled = true;
            if (await showSettingsResult(() => changeProtection({ t: 'rotate' }), note, 'Could not rotate session key.')) {
              note.textContent = 'Rotated. Reloaded pages get a new fingerprint.';
            }
            currentTarget.disabled = false;
          } }),
          h('button', { textContent: 'Clear counters and reports', onclick: async () => { await chrome.storage.local.remove(['totals', 'reports']); show('overview'); } }),
          note)),
      h('div', { className: 'card' }, h('h2', { textContent: 'What is and is not protected' }),
        table(['Surface', 'Compatibility', 'Balanced', 'Strict'],
          COVERAGE.map(([s, ...m]) => [s, ...m.map(v => (v === '—' ? pill('not covered', 'dim') : pill(v, 'ok')))])),
        h('h3', { textContent: 'Not protected in any mode' }),
        h('div', { className: 'row' }, UNPROTECTED.map(u => pill(u, 'warn'))),
        h('p', { className: 'muted', textContent: 'An extension cannot change the network stack, fonts or worker contexts the way Tor Browser or Brave can. If you need those, use one of them; Skeye changes selected browser signals in Chrome, it does not make you anonymous.' })),
    ];
  },

  async lab() {
    const { mode = 'balanced' } = await chrome.storage.local.get('mode');
    const out = h('div');
    const select = h('select', null, ['compat', 'balanced', 'strict'].map(value => h('option', { value, textContent: MODES[value][0] })));
    select.value = mode === 'off' ? 'balanced' : mode;
    select.setAttribute('aria-label', 'Protection mode');
    const simulate = h('input', { type: 'checkbox' });
    const run = h('button', {
      className: 'primary',
      textContent: 'Run analysis',
      onclick: async () => {
        const mode = select.value;
        const compareScenarios = simulate.checked;
        run.disabled = select.disabled = simulate.disabled = true;
        out.replaceChildren(h('p', { className: 'muted', textContent: 'Collecting baseline and protected fingerprints…' }));
        try {
          const { seed = 0 } = await chrome.storage.session.get('seed');
          const { persona = 'auto' } = await chrome.storage.local.get('persona');
          const base = await pfCollect('hc-worker.js');
          const prot = await runProtected(mode, seed, persona);
          const report = { id: Date.now(), kind: 'lab', host: 'Local laboratory', mode, base: base.values, prot: prot.values, checks: prot.checks };
          if (compareScenarios) {
            report.reload = (await runProtected(mode, seed, persona)).values;
            report.otherSite = (await runProtected(mode, seed, persona, 'other')).values;
            report.fresh = (await runProtected(mode, freshSeed(seed), persona)).values;
          }
          const saved = h('button', { textContent: 'Save report', onclick: async () => { await saveReport(report); saved.textContent = 'Saved'; saved.disabled = true; } });
          out.replaceChildren(
            h('div', { className: 'row' }, saved, h('button', { textContent: 'Export JSON', onclick: () => download(`skeye-${report.id}.json`, report) }), summaryButton(report)),
            ...resultView(report));
        } catch (e) {
          out.replaceChildren(h('p', { className: 'warn', textContent: e.message }));
        }
        run.disabled = select.disabled = simulate.disabled = false;
      },
    });
    return [
      heading('Laboratory', 'Compare unmodified browser readings with the mode you pick. The optional site and session simulations do not change protection on open tabs.'),
      h('div', { className: 'row' }, select, h('label', null, simulate, ' Compare site and session scenarios'), run),
      h('p', { className: 'muted', textContent: 'For sharing, Export summary includes comparison results and check counts, not identifying readings or hostnames.' }),
      out,
    ];
  },

  async sites() {
    const { sites = {} } = await chrome.storage.local.get('sites');
    const error = h('span', { className: 'warn', role: 'status' });
    const save = async next => {
      const ok = await showSettingsResult(() => saveRules({ sites: next }), error, 'Could not save site rules.');
      if (ok) show('sites');
      return ok;
    };
    const modeSelect = value => {
      const s = h('select', null, Object.entries(MODES).map(([v, [textContent]]) => h('option', { value: v, textContent })));
      s.value = value;
      return s;
    };
    const rows = Object.entries(sites).sort().map(([host, value]) => {
      const s = modeSelect(value);
      s.onchange = async () => {
        s.disabled = true;
        if (!await save({ ...sites, [host]: s.value })) { s.value = value; s.disabled = false; }
      };
      return [mono(host), s, h('button', { textContent: 'Remove', onclick: async ({ currentTarget }) => {
        currentTarget.disabled = true;
        const next = { ...sites };
        delete next[host];
        if (!await save(next)) currentTarget.disabled = false;
      } })];
    });
    const input = h('input', { placeholder: 'example.com', spellcheck: false });
    const pick = modeSelect('off');
    const add = async ({ currentTarget }) => {
      const host = input.value.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/[/:].*$/, '');
      if (!/^[a-z0-9-]+(\.[a-z0-9-]+)*$/.test(host)) { error.textContent = 'Enter a hostname such as example.com'; return; }
      currentTarget.disabled = true;
      if (!await save({ ...sites, [host]: pick.value })) currentTarget.disabled = false;
    };
    return [
      heading('Site rules', 'Override the default mode for a site and its subdomains. The most specific rule wins. Reload the site afterwards.'),
      h('div', { className: 'card' }, h('div', { className: 'row' }, input, pick, h('button', { className: 'primary', textContent: 'Add rule', onclick: add }), error)),
      h('div', { className: 'card' }, rows.length ? table(['Site', 'Mode', ''], rows)
        : h('p', { className: 'muted', textContent: 'No site rules yet. You can also set one from the toolbar popup.' })),
    ];
  },

  async reports() {
    const { reports = [] } = await chrome.storage.local.get('reports');
    const detail = h('div');
    const open = r => detail.replaceChildren(h('h2', { textContent: `${r.host} · ${new Date(r.id).toLocaleString()}` }), ...resultView(r));
    const rows = reports.map(r => [
      r.host, r.kind === 'lab' ? 'Laboratory' : 'Live site scan', MODES[r.mode]?.[0] ?? r.mode, new Date(r.id).toLocaleString(),
      h('div', { className: 'row' },
        h('button', { textContent: 'View', onclick: () => open(r) }),
        h('button', { textContent: 'Export full JSON', onclick: () => download(`skeye-${r.id}.json`, r) }), summaryButton(r),
        h('button', { textContent: 'Delete', onclick: async () => { await chrome.storage.local.set({ reports: reports.filter(x => x !== r) }); show('reports'); } })),
    ]);
    if (reports[0]) open(reports[0]);
    return [
      heading('Reports', 'Saved laboratory runs and live scans from the toolbar popup. Up to 20 are kept, on this device only.'),
      h('div', { className: 'card' }, rows.length ? table(['Target', 'Type', 'Mode', 'When', ''], rows)
        : h('p', { className: 'muted', textContent: 'No reports yet.' })),
      detail,
    ];
  },
};

async function show(name) {
  if (!views[name]) name = 'overview';
  history.replaceState(null, '', '#' + name);
  for (const b of document.querySelectorAll('nav button')) b.classList.toggle('active', b.dataset.view === name);
  main.replaceChildren(...await views[name]());
}

for (const b of document.querySelectorAll('nav button')) b.onclick = () => show(b.dataset.view);
show(location.hash.slice(1));
