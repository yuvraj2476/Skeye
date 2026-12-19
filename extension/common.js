const MODES = {
  compat: ['Compatibility', 'Canvas and audio readback noise only. Lowest risk of breaking a site.'],
  balanced: ['Balanced', 'Adds WebGL, CPU, memory, battery and screen masking with per-session values.'],
  strict: ['Strict', 'Fixed low-entropy values, reduced client hints and network info. Some sites may misbehave.'],
  off: ['Off', 'No protection. Pages see the real browser.'],
};

const HITS = {
  canvas: 'Canvas readback',
  webgl: 'WebGL probing',
  audio: 'Audio readback',
  hardware: 'Hardware info',
  battery: 'Battery status',
  uach: 'UA client hints',
  fonts: 'Font probing',
};

// Tiny DOM builder. Everything goes through textContent/append, never innerHTML:
// scan results contain strings controlled by the scanned page.
const h = (tag, props, ...kids) => {
  const el = Object.assign(document.createElement(tag), props);
  el.append(...kids.flat().filter(k => k != null));
  return el;
};

// Most specific rule that covers the host (rules apply to subdomains too).
const ruleFor = (host, sites) =>
  Object.keys(sites).filter(r => host === r || host.endsWith('.' + r)).sort((a, b) => b.length - a.length)[0];

async function changeProtection(message) {
  const result = await chrome.runtime.sendMessage(message);
  if (result?.ok !== true) throw new Error(result?.error || 'The extension did not confirm the change.');
}

const saveRules = patch => changeProtection({ t: 'sync', patch });

async function showSettingsResult(action, status, failure) {
  status.textContent = '';
  try { await action(); return true; }
  catch (error) { status.textContent = `${failure} ${error.message}`; return false; }
}

async function saveReport(report) {
  const { reports = [] } = await chrome.storage.local.get('reports');
  await chrome.storage.local.set({ reports: [report, ...reports.filter(r => r.id !== report.id)].slice(0, 20) });
}
