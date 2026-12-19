// End-to-end check: loads the unpacked extension in Chromium and compares what a
// page can read in each mode.  Usage: node test/e2e.js <path to playwright-core>
const { chromium } = require(process.argv[2] || 'playwright-core');
const http = require('http'), fs = require('fs'), path = require('path'), os = require('os');
const assert = require('node:assert/strict');

const ext = path.resolve(__dirname, '../extension');
const collector = fs.readFileSync(path.join(ext, 'fp.js'), 'utf8') + '; pfCollect()';
// The inline script runs as early as a real fingerprinter could.
const html = `<!doctype html><title>t</title><script>window.early = [navigator.hardwareConcurrency, new Date().getTimezoneOffset(),
  HTMLCanvasElement.prototype.toDataURL.toString()].join(' | ')</script>`;

let server, ctx, profile;
(async () => {
  let acceptLanguage;
  server = http.createServer((req, res) => {
    acceptLanguage = `${req.headers['accept-language']} | ${req.headers['user-agent']} | ${req.headers['sec-ch-ua-platform']}`;
    res.setHeader('content-type', 'text/html');
    res.setHeader('x-test-user-agent', req.headers['user-agent'] ?? '');
    res.setHeader('x-test-language', req.headers['accept-language'] ?? '');
    res.end(html);
  }).listen(0);
  const url = `http://localhost:${server.address().port}/`;

  profile = fs.mkdtempSync(path.join(os.tmpdir(), 'skeye-'));
  ctx = await chromium.launchPersistentContext(profile, {
    ...(process.env.PF_CHROME ? { executablePath: process.env.PF_CHROME, headless: false } : { channel: 'chromium' }),
    args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`, '--host-resolver-rules=MAP *.skeye.test 127.0.0.1', '--no-proxy-server'],
  });
  const sw = ctx.serviceWorkers()[0] ?? await ctx.waitForEvent('serviceworker');
  await new Promise(r => setTimeout(r, 1000));

  const runs = {};
  const scan = async (label, mode, persona = 'auto') => {
    const registered = await sw.evaluate(async ([m, p]) => {
      await chrome.storage.local.set({ mode: m, persona: p });
      await syncScripts();
      return (await chrome.scripting.getRegisteredContentScripts()).map(s => s.id).join();
    }, [mode, persona]);
    const page = await ctx.newPage();
    await page.goto(url);
    const { values, checks } = await page.evaluate(collector);
    values.early = await page.evaluate('window.early');
    values['header.accept-language'] = acceptLanguage;
    values['date.toString'] = await page.evaluate('new Date(2026, 0, 15, 12).toString() + " / " + Intl.DateTimeFormat().resolvedOptions().timeZone');
    await page.waitForTimeout(1500);
    const hits = await sw.evaluate(async () => JSON.stringify(Object.entries(await chrome.storage.session.get()).filter(([k]) => k.startsWith('tab')).map(([, v]) => v).pop()));
    await page.close();
    runs[label] = values;
    console.log(`\n[${label}] registered: ${registered || 'none'} | hits: ${hits}`);
    console.log('  flags:', checks.filter(c => !c.ok).map(c => c.name).join('; ') || 'none');
  };

  await scan('off', 'off');
  await scan('compat', 'compat');
  await scan('balanced', 'balanced');
  await scan('balanced2', 'balanced');
  await scan('strict', 'strict');
  await scan('firefox', 'strict', 'linux-firefox');
  await scan('macchrome', 'balanced', 'mac-chrome');
  assert.notEqual(runs.off['canvas.hash'], runs.compat['canvas.hash'], 'Compatibility changes canvas');
  assert.equal(runs.balanced['canvas.hash'], runs.balanced2['canvas.hash'], 'Canvas stays stable across same-site page loads');
  assert.equal(runs.strict['time.zone'], 'UTC (UTC offset 0 min)', 'Strict sets the scripted time zone');
  const parent = await ctx.newPage();
  await parent.goto(url);
  const frame = await parent.evaluateHandle(async () => {
    const iframe = document.createElement('iframe');
    const loaded = new Promise(resolve => { iframe.onload = resolve; });
    iframe.src = location.href;
    document.body.append(iframe);
    await loaded;
    return iframe;
  });
  const child = await frame.asElement().contentFrame();
  assert.equal((await child.evaluate(collector)).values['canvas.hash'], (await parent.evaluate(collector)).values['canvas.hash'],
    'Same-origin frame and top-level page use the same site key');
  await parent.close();
  assert.equal(runs.balanced['nav.userAgent'], runs.off['nav.userAgent'], 'Balanced Automatic preserves the browser UA');
  assert.match(runs.firefox['nav.userAgent'], /Firefox\//);
  assert.match(runs.firefox['header.accept-language'], /Firefox\//);
  assert.equal(runs.macchrome['nav.platform'], 'MacIntel');
  assert.match(runs.macchrome['header.accept-language'], /Macintosh/);
  console.log('[protection] mode, persona and same-origin frame checks passed');

  // A child rule must win in both JavaScript and HTTP, in either direction.
  const overrides = await ctx.newPage();
  for (const [parentMode, childMode] of [['off', 'strict'], ['strict', 'off']]) {
    await sw.evaluate(async ([parentMode, childMode]) => {
      await chrome.storage.local.set({ mode: 'strict', persona: 'auto', sites: {
        'base.skeye.test': parentMode, 'child.base.skeye.test': childMode, 'leaf.child.base.skeye.test': parentMode,
      } });
      await syncScripts();
    }, [parentMode, childMode]);
    for (const [host, expected] of [['base.skeye.test', parentMode], ['child.base.skeye.test', childMode], ['leaf.child.base.skeye.test', parentMode]]) {
      const response = await overrides.goto(`http://${host}:${server.address().port}/`);
      const strict = expected === 'strict';
      assert.equal(/Firefox\//.test(await overrides.evaluate(() => navigator.userAgent)), strict, `${host}: script persona`);
      assert.equal(/Firefox\//.test(response.headers()['x-test-user-agent']), strict, `${host}: HTTP persona`);
      const language = await overrides.evaluate(async () => {
        const resource = await fetch('/language', { headers: { 'Accept-Language': 'fr-CA' } });
        return resource.headers.get('x-test-language');
      });
      assert.equal(language, strict ? 'en-US,en;q=0.9' : 'fr-CA', `${host}: resource language follows the initiator rule`);
    }
  }
  await overrides.close();
  await sw.evaluate(async () => {
    await chrome.storage.local.set({ mode: 'balanced', persona: 'mac-chrome', sites: {} });
    await syncScripts();
  });
  console.log('[rules] nested overrides agree for JavaScript and HTTP');

  // The dashboard laboratory, driven the way a user would.
  const dash = await ctx.newPage();
  const errors = [];
  dash.on('pageerror', e => errors.push(e.message));
  await dash.goto(sw.url().replace('background.js', 'dashboard.html#lab'));
  await dash.click('button.primary');
  await dash.waitForSelector('th:has-text("Protection comparison")');
  assert.equal(await dash.locator('th:has-text("Simulated fresh session")').count(), 0);
  const seedBefore = await sw.evaluate(async () => (await chrome.storage.session.get('seed')).seed);
  const compare = dash.locator('input[type=checkbox]');
  assert.equal(await compare.count(), 1, 'Lab offers a fresh-session comparison');
  await compare.check();
  await dash.click('button.primary');
  await dash.waitForSelector('th:has-text("Simulated fresh session")');
  const canvas = await dash.locator('tr:has(td code:text-is("canvas.hash")) td').allInnerTexts();
  assert.notEqual(canvas[1], canvas[2], 'Protected canvas differs from baseline');
  assert.notEqual(canvas[2], canvas[3], 'Fresh-session key changes the protected canvas');
  assert.equal(await sw.evaluate(async () => (await chrome.storage.session.get('seed')).seed), seedBefore,
    'Simulating a fresh session does not change live protection');
  await dash.click('button:text-is("Save report")');
  await dash.waitForSelector('button:text-is("Saved")');
  const [download] = await Promise.all([dash.waitForEvent('download'), dash.click('button:text-is("Export JSON")')]);
  assert.match(download.suggestedFilename(), /^skeye-\d+\.json$/);
  const report = JSON.parse(fs.readFileSync(await download.path(), 'utf8'));
  assert.equal(report.fresh['canvas.hash'], canvas[3]);
  assert.equal(report.reload['canvas.hash'], report.prot['canvas.hash'], 'Same site and key produce stable canvas');
  assert.notEqual(report.otherSite['canvas.hash'], report.prot['canvas.hash'], 'Another site gets separate canvas noise');
  await dash.waitForSelector('th:has-text("Simulated same-site reload")');
  await dash.waitForSelector('th:has-text("Simulated different site")');
  const [safeDownload] = await Promise.all([dash.waitForEvent('download'), dash.click('button:text-is("Export summary")')]);
  assert.equal(safeDownload.suggestedFilename(), 'skeye-summary.json');
  const summary = JSON.parse(fs.readFileSync(await safeDownload.path(), 'utf8'));
  assert.deepEqual(Object.keys(summary).sort(), ['checks', 'signals', 'version']);
  assert.deepEqual(summary.signals['canvas.hash'], { protection: 'changed', freshSession: 'changed', sameSite: 'same', otherSite: 'changed' });
  assert.equal(JSON.stringify(summary).includes(report.prot['canvas.hash']), false, 'No raw canvas value exported');
  assert.equal(await dash.title(), 'Skeye');
  await dash.click('button[data-view="reports"]');
  await dash.waitForSelector('th:has-text("Simulated fresh session")');
  // Older live reports can include page-controlled strings; the summary is an allowlisted projection.
  await sw.evaluate(async () => {
    const { reports = [] } = await chrome.storage.local.get('reports');
    await chrome.storage.local.set({ reports: [{ id: 1, kind: 'site', host: 'private.skeye.test', mode: 'strict',
      prot: { 'nav.userAgent': 'private UA', 'unrecognized.private.skeye.test': 'private value' },
      checks: [{ name: 'Fingerprint check', ok: false, detail: 'private details' }],
    }, ...reports] });
  });
  await dash.click('button[data-view="reports"]');
  const fixture = dash.locator('tr:has(td:text-is("private.skeye.test"))');
  const [siteSummary] = await Promise.all([dash.waitForEvent('download'), fixture.locator('button:text-is("Export summary")').click()]);
  assert.deepEqual(JSON.parse(fs.readFileSync(await siteSummary.path(), 'utf8')), {
    version: 1, checks: { passed: 0, flagged: 1 }, signals: { 'nav.userAgent': { observed: true } },
  });
  console.log('[lab] scenario matrix, saved reports, and summary privacy checks passed');

  await dash.click('button[data-view="overview"]');
  await dash.click('button:text-is("Rotate session key")');
  await dash.waitForSelector('text=Rotated. Reloaded pages get a new fingerprint.');
  assert.notEqual(await sw.evaluate(async () => (await chrome.storage.session.get('seed')).seed), seedBefore);
  const checkSite = async () => {
    const page = await ctx.newPage();
    try {
      await page.goto(url);
      return (await page.evaluate(collector)).values['canvas.hash'];
    } finally { await page.close(); }
  };
  assert.notEqual(await checkSite(), runs.macchrome['canvas.hash'], 'Rotating the live key changes canvas on a newly opened page');

  await dash.click('button[data-view="sites"]');
  await dash.locator('input[placeholder="example.com"]').fill('localhost');
  await dash.click('button:text-is("Add rule")');
  await dash.waitForSelector('tr:has(td code:text-is("localhost"))');
  assert.equal(await checkSite(), runs.off['canvas.hash'], 'Per-site Off restores baseline on reload');
  await dash.click('button:text-is("Remove")');
  await dash.waitForSelector('text=No site rules yet.');
  assert.notEqual(await checkSite(), runs.off['canvas.hash'], 'Removing the override restores global protection');
  // Invalid saved configuration must not change the active seed or show success.
  const activeSeed = await sw.evaluate(async () => (await chrome.storage.session.get('seed')).seed);
  await sw.evaluate(() => chrome.storage.local.set({ sites: { 'bad host': 'balanced' } }));
  await dash.click('button[data-view="overview"]');
  await dash.click('button:text-is("Rotate session key")');
  await dash.waitForSelector('text=Could not rotate session key.');
  assert.equal(await dash.locator('text=Rotated. Reloaded pages get a new fingerprint.').count(), 0);
  assert.equal(await sw.evaluate(async () => (await chrome.storage.session.get('seed')).seed), activeSeed);
  await sw.evaluate(async () => { await chrome.storage.local.set({ sites: {} }); await syncScripts(); });
  assert.deepEqual(errors, [], 'No uncaught dashboard errors');
  console.log('[settings] key rotation, override and failure feedback passed');
  await dash.close();

})().finally(async () => {
  try { await ctx?.close(); }
  finally {
    server?.close();
    if (profile) fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
  }
}).catch(e => { console.error(e); process.exitCode = 1; });
