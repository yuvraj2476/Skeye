importScripts('persona/mac-chrome.js', 'persona/linux-firefox.js', 'persona/mac-safari.js');
const PERSONAS = self.__pfPersonas;
const MODES = ['compat', 'balanced', 'strict'];
const HIT_KEYS = ['canvas', 'webgl', 'audio', 'hardware', 'battery', 'uach', 'fonts'];
const RESOURCE_TYPES = ['main_frame', 'sub_frame', 'stylesheet', 'script', 'image', 'font', 'xmlhttprequest', 'ping', 'media', 'websocket', 'other'];

const patterns = host => [`*://${host}/*`, `*://*.${host}/*`];

// Serialise storage read-modify-write and script registration.
let queue = Promise.resolve();
const enqueue = fn => {
  const result = queue.then(fn);
  queue = result.catch(console.error);
  return result;
};
const replyTo = (task, reply) => {
  enqueue(task).then(() => reply({ ok: true }), error => reply({ ok: false, error: error.message }));
  return true;
};

const settingKeys = ['mode', 'sites', 'persona'];
const validMode = mode => mode === 'off' || MODES.includes(mode);
function validateSettings({ mode = 'balanced', sites = {}, persona = 'auto' }) {
  if (!validMode(mode)) throw new Error('Choose a valid protection mode.');
  if (persona !== 'auto' && persona !== '' && !Object.hasOwn(PERSONAS, persona)) throw new Error('Choose a valid persona.');
  const hostname = /^[a-z\d-]+(?:\.[a-z\d-]+)*$/i;
  if (!sites || typeof sites !== 'object' || Array.isArray(sites) ||
      Object.entries(sites).some(([host, value]) => !hostname.test(host) || !validMode(value))) {
    throw new Error('A saved site rule has an invalid hostname or mode.');
  }
}

// MAIN-world registration sets the mode synchronously at document_start.
async function syncScripts(settings) {
  settings ??= await chrome.storage.local.get(settingKeys);
  validateSettings(settings);
  const { mode = 'balanced', sites = {}, persona = 'auto' } = settings;
  const rules = Object.entries(sites);
  // "auto" disguises Strict as Firefox on Linux and leaves Balanced as the real browser.
  const auto = persona === 'auto';
  const disguise = PERSONAS[auto ? 'linux-firefox' : persona];
  const disguised = auto ? ['strict'] : ['balanced', 'strict'];
  const personaFile = m => (disguise && disguised.includes(m) ? [`persona/${auto ? 'linux-firefox' : persona}.js`] : []);
  const seed = await sessionSeed();
  const seedFiles = [...Array(32).keys()].filter(bit => seed & (1 << bit)).map(bit => `seed/${bit}.js`);
  const script = (id, m, matches, excludeMatches) => ({
    id,
    matches,
    ...(excludeMatches.length && { excludeMatches }),
    js: [`modes/${m}.js`, ...personaFile(m), ...seedFiles, 'inject.js'],
    world: 'MAIN',
    runAt: 'document_start',
    allFrames: true,
    matchOriginAsFallback: true,
  });

  const scripts = [];
  // A separate registration per explicit site keeps a child from being swallowed
  // by an exclusion on an ancestor that happens to use the same protection mode.
  const ordered = rules.map(([host]) => host).sort();
  for (const [i, host] of ordered.entries()) {
    const siteMode = sites[host];
    if (!MODES.includes(siteMode)) continue;
    const children = ordered.filter(child => child.endsWith('.' + host));
    scripts.push(script('pf-site-' + i, siteMode, patterns(host), children.flatMap(patterns)));
  }
  if (MODES.includes(mode)) {
    scripts.push(script('pf-default', mode, ['<all_urls>'], rules.flatMap(([h]) => patterns(h))));
  }

  await chrome.scripting.unregisterContentScripts();
  if (scripts.length) await chrome.scripting.registerContentScripts(scripts);
  await syncNetwork(mode, rules, disguise, disguised);
}

// Parts of the fingerprint that live outside the page: the Accept-Language
// header (Strict), the User-Agent and client-hint headers (disguise), and the
// local addresses WebRTC would otherwise reveal.
async function syncNetwork(mode, rules, persona, disguised) {
  const addRules = [];
  const hints = ['sec-ch-ua', 'sec-ch-ua-mobile', 'sec-ch-ua-platform', 'sec-ch-ua-platform-version', 'sec-ch-ua-arch',
    'sec-ch-ua-bitness', 'sec-ch-ua-model', 'sec-ch-ua-full-version-list'];
  const headersFor = targetMode => [
    ...(targetMode === 'strict' ? [{ header: 'accept-language', operation: 'set', value: 'en-US,en;q=0.9' }] : []),
    ...(persona && disguised.includes(targetMode) ? [
      { header: 'user-agent', operation: 'set', value: persona.ua(navigator.userAgent) },
      ...(persona.uaPlatform
        ? [{ header: 'sec-ch-ua-platform', operation: 'set', value: `"${persona.uaPlatform}"` }]
        : hints.map(header => ({ header, operation: 'remove' }))),
    ] : []),
  ];
  const add = (priority, action, condition) => addRules.push({ id: addRules.length + 1, priority, action, condition });
  const defaults = headersFor(mode);
  if (defaults.length) add(1, { type: 'modifyHeaders', requestHeaders: defaults }, { resourceTypes: RESOURCE_TYPES });
  const frames = ['main_frame', 'sub_frame'];
  const resources = RESOURCE_TYPES.filter(type => !frames.includes(type));
  for (const [host, targetMode] of rules) {
    // Scope document requests to their destination and other requests to the
    // originating document. More specific hosts outrank all ancestor rules.
    const priority = 2 * host.split('.').length;
    const requestHeaders = headersFor(targetMode);
    for (const condition of [{ requestDomains: [host], resourceTypes: frames }, { initiatorDomains: [host], resourceTypes: resources }]) {
      // This cuts off our lower-priority header rules, even for Off or if the
      // override only supplies a subset of the headers used by the default.
      add(priority, { type: 'allow' }, condition);
      if (requestHeaders.length) add(priority + 1, { type: 'modifyHeaders', requestHeaders }, condition);
    }
  }
  const dnr = chrome.declarativeNetRequest;
  const removeRuleIds = (await dnr.getDynamicRules()).map(rule => rule.id);
  await dnr.updateDynamicRules({ removeRuleIds, addRules });

  const policy = chrome.privacy.network.webRTCIPHandlingPolicy;
  if (mode === 'balanced' || mode === 'strict') await policy.set({ value: 'default_public_interface_only' });
  else await policy.clear({});
}

// The session seed lives in memory-only storage and dies with the browser
// session. A main-world script cannot read storage before page scripts run, so
// the seed is handed over as a set of one-line files, one per set bit. The
// engine mixes in the top-level origin so session-based noise can vary across
// sites and sessions without changing between reads on one site.
async function sessionSeed() {
  let { seed } = await chrome.storage.session.get('seed');
  if (seed == null) {
    seed = crypto.getRandomValues(new Uint32Array(1))[0];
    await chrome.storage.session.set({ seed });
  }
  return seed;
}

async function addHits(tabId, raw) {
  let hits;
  try { hits = JSON.parse(raw); } catch { return; }
  const key = 'tab' + tabId;
  const tab = (await chrome.storage.session.get(key))[key] ?? {};
  const { totals = {} } = await chrome.storage.local.get('totals');
  for (const k of HIT_KEYS) {
    const n = Math.min(Number(hits?.[k]) || 0, 1e6);
    if (n > 0) {
      tab[k] = (tab[k] || 0) + n;
      totals[k] = (totals[k] || 0) + n;
    }
  }
  await Promise.all([chrome.storage.session.set({ [key]: tab }), chrome.storage.local.set({ totals })]);
  const sum = Object.values(tab).reduce((a, b) => a + b, 0);
  chrome.action.setBadgeText({ tabId, text: sum > 999 ? '999+' : String(sum || '') }).catch(() => {});
}

async function applySettings(patch) {
  const previous = await chrome.storage.local.get(settingKeys);
  const next = { ...previous, ...Object.fromEntries(settingKeys.filter(key => Object.hasOwn(patch, key)).map(key => [key, patch[key]])) };
  validateSettings(next);
  try {
    await syncScripts(next);
    await chrome.storage.local.set(next);
  } catch (error) {
    await syncScripts(previous).catch(console.error);
    throw error;
  }
}

async function rotateKey() {
  const settings = await chrome.storage.local.get(settingKeys);
  validateSettings(settings);
  const { seed } = await chrome.storage.session.get('seed');
  await chrome.storage.session.remove('seed');
  try { await syncScripts(settings); }
  catch (error) {
    if (seed === undefined) await chrome.storage.session.remove('seed');
    else await chrome.storage.session.set({ seed });
    await syncScripts(settings).catch(console.error);
    throw error;
  }
}

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  const tabId = sender.tab?.id;
  const internal = sender.url?.startsWith(chrome.runtime.getURL(''));
  switch (msg?.t) {
    case 'hits':
      if (tabId != null) enqueue(() => addHits(tabId, msg.hits));
      break;
    case 'nav':
      if (tabId != null) enqueue(() => chrome.storage.session.remove('tab' + tabId));
      break;
    case 'sync':
      if (internal) return replyTo(() => applySettings(msg.patch ?? {}), reply);
      break;
    case 'rotate':
      if (internal) return replyTo(rotateKey, reply);
  }
});

chrome.tabs.onRemoved.addListener(tabId => chrome.storage.session.remove('tab' + tabId));
chrome.runtime.onInstalled.addListener(() => {
  chrome.action.setBadgeBackgroundColor({ color: '#7c5cff' });
  enqueue(syncScripts);
});
chrome.runtime.onStartup.addListener(() => enqueue(syncScripts));
