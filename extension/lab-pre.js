// Laboratory frame: take the engine mode, seed and disguise from the URL before inject.js loads.
const params = new URLSearchParams(location.search);
const persona = globalThis.__pfPersonas[params.get('persona')];
globalThis.__pfMode = params.get('mode');
globalThis.__pfSeed = Number(params.get('seed'));
if (params.get('site') === 'other') globalThis.__pfLabSite = 'https://other-site.invalid';
globalThis.__pfPersonas = persona && { persona };
