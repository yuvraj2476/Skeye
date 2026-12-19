(async () => {
  const root = document.getElementById('root');
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const { mode = 'balanced', sites = {} } = await chrome.storage.local.get(['mode', 'sites']);
  document.getElementById('global').textContent = `Default: ${MODES[mode][0]}`;

  const openDashboard = hash => chrome.tabs.create({ url: chrome.runtime.getURL('dashboard.html' + hash) });
  const dashboard = h('button', { textContent: 'Open dashboard', onclick: () => openDashboard('') });

  const url = URL.canParse(tab?.url ?? '') ? new URL(tab.url) : null;
  if (!url || !/^https?:$/.test(url.protocol)) {
    root.append(h('p', { className: 'muted', textContent: 'Chrome does not allow extensions on this page.' }), dashboard);
    return;
  }

  const host = url.hostname;
  const rule = ruleFor(host, sites);
  const { [host]: override, ...inheritedRules } = sites;
  const inheritedRule = ruleFor(host, inheritedRules);
  const inheritedMode = inheritedRule ? inheritedRules[inheritedRule] : mode;
  const note = h('small', { className: 'warn', role: 'status' });
  const select = h('select', {
    onchange: async () => {
      select.disabled = true;
      const next = select.value === 'default' ? inheritedRules : { ...inheritedRules, [host]: select.value };
      const ok = await showSettingsResult(() => saveRules({ sites: next }), note, 'Could not save site rule.');
      if (ok) { await chrome.tabs.reload(tab.id); close(); }
      else { select.value = override ?? 'default'; select.disabled = false; }
    },
  }, h('option', { value: 'default', textContent: `Inherited (${MODES[inheritedMode][0]})` }),
    Object.entries(MODES).map(([value, [textContent]]) => h('option', { value, textContent })));
  select.value = override ?? 'default';

  const key = 'tab' + tab.id;
  const counts = (await chrome.storage.session.get(key))[key] ?? {};
  const rows = Object.entries(HITS).filter(([k]) => counts[k]).map(([k, label]) =>
    h('li', null, h('span', { textContent: label }), h('b', { textContent: counts[k] })));

  const scan = h('button', {
    className: 'primary',
    textContent: 'Scan what this site sees',
    onclick: async () => {
      scan.disabled = true;
      scan.textContent = 'Scanning…';
      try {
        const [{ result }] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, world: 'MAIN', func: pfCollect });
        const active = rule ? sites[rule] : mode;
        await saveReport({ id: Date.now(), kind: 'site', host, mode: active, prot: result.values, checks: result.checks });
        openDashboard('#reports');
      } catch (e) {
        scan.textContent = 'Scan failed: ' + e.message;
      }
    },
  });

  root.append(
    h('div', { className: 'card' },
      h('label', { textContent: host }),
      select,
      h('small', { className: 'muted', textContent: 'Applies to this site and its subdomains. The tab reloads.' }), note),
    h('div', { className: 'card' },
      h('label', { textContent: 'Fingerprinting API reads on this page' }),
      rows.length ? h('ul', { className: 'hits' }, rows)
        : h('p', { className: 'muted', textContent: 'None observed since the page loaded.' })),
    scan, dashboard);
})();
