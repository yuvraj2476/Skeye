// Fingerprint collector. Self-contained on purpose: the popup injects this
// function into pages with chrome.scripting, so it must not reference anything
// outside its own body.
async function pfCollect(workerUrl) {
  const values = {};
  const checks = [];
  const check = (name, ok, detail) => checks.push({ name, ok, detail });
  const hash = s => {
    let a = 0xdeadbeef, b = 0x41c6ce57;
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      a = Math.imul(a ^ c, 2654435761);
      b = Math.imul(b ^ c, 1597334677);
    }
    a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
    b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
    return (b >>> 0).toString(16).padStart(8, '0') + (a >>> 0).toString(16).padStart(8, '0');
  };
  const set = async (key, fn) => {
    try { values[key] = (await fn()) ?? 'unavailable'; } catch (e) { values[key] = 'error: ' + e.name; }
  };

  // Canvas
  const draw = () => {
    const c = document.createElement('canvas');
    c.width = 280; c.height = 60;
    const x = c.getContext('2d');
    x.fillStyle = '#f60'; x.fillRect(120, 1, 62, 20);
    x.fillStyle = '#069'; x.font = '14px Arial';
    x.fillText('PhantomFingerprint <canvas> 1.0 \u{1F603}', 2, 15);
    x.fillStyle = 'rgba(102,204,0,0.7)'; x.font = '18px Times New Roman';
    x.fillText('Cwm fjordbank glyphs vext quiz', 4, 45);
    x.globalCompositeOperation = 'multiply';
    x.fillStyle = 'rgb(255,0,255)';
    x.beginPath(); x.arc(50, 50, 30, 0, Math.PI * 2); x.fill();
    return c;
  };
  await set('canvas.hash', () => hash(draw().toDataURL()));
  await set('canvas.pixels', () => hash(draw().getContext('2d').getImageData(0, 0, 280, 60).data.join()));
  try {
    check('Canvas output is stable between reads', draw().toDataURL() === draw().toDataURL(),
      'If repeated reads differ, a site can detect that instability. Stable noise can still be detected in other ways.');
    const c = document.createElement('canvas');
    c.width = c.height = 32;
    const x = c.getContext('2d');
    x.fillStyle = '#4080c0'; x.fillRect(0, 0, 32, 32);
    const d = x.getImageData(0, 0, 32, 32).data;
    let flat = true;
    for (let i = 4; i < d.length; i++) if (d[i] !== d[i % 4]) { flat = false; break; }
    check('Canvas readback is unmodified', flat,
      'A solid fill should read back uniform. If not, noise is being added and a site can tell.');
  } catch {}

  // WebGL
  try {
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const gl = c.getContext('webgl');
    if (!gl) throw new Error();
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    values['webgl.vendor'] = gl.getParameter(dbg ? dbg.UNMASKED_VENDOR_WEBGL : gl.VENDOR);
    values['webgl.renderer'] = gl.getParameter(dbg ? dbg.UNMASKED_RENDERER_WEBGL : gl.RENDERER);
    values['webgl.version'] = gl.getParameter(gl.VERSION);
    const params = ['MAX_TEXTURE_SIZE', 'MAX_VIEWPORT_DIMS', 'MAX_RENDERBUFFER_SIZE', 'ALIASED_LINE_WIDTH_RANGE',
      'ALIASED_POINT_SIZE_RANGE', 'MAX_VERTEX_ATTRIBS', 'MAX_VARYING_VECTORS', 'SHADING_LANGUAGE_VERSION'];
    values['webgl.params'] = hash(params.map(p => String(gl.getParameter(gl[p]))).join('|') + gl.getSupportedExtensions().join());

    const prog = gl.createProgram();
    const shaders = [
      [gl.VERTEX_SHADER, 'attribute vec2 p;varying vec2 v;void main(){v=p;gl_Position=vec4(p,0,1);}'],
      [gl.FRAGMENT_SHADER, 'precision mediump float;varying vec2 v;void main(){gl_FragColor=vec4(sin(v.x*9.)*.5+.5,cos(v.y*7.)*.5+.5,v.x*v.y+.5,1);}'],
    ];
    for (const [type, src] of shaders) {
      const s = gl.createShader(type);
      gl.shaderSource(s, src); gl.compileShader(s); gl.attachShader(prog, s);
    }
    gl.linkProgram(prog); gl.useProgram(prog);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, 0, 1]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(prog, 'p');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    const px = new Uint8Array(64 * 64 * 4);
    gl.readPixels(0, 0, 64, 64, gl.RGBA, gl.UNSIGNED_BYTE, px);
    values['webgl.pixels'] = hash(px.join());
  } catch {
    values['webgl.renderer'] ??= 'unavailable';
  }

  // Audio
  await set('audio.sum', async () => {
    const ctx = new OfflineAudioContext(1, 5000, 44100);
    const osc = ctx.createOscillator();
    osc.type = 'triangle'; osc.frequency.value = 10000;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -50; comp.knee.value = 40; comp.ratio.value = 12; comp.attack.value = 0; comp.release.value = 0.25;
    osc.connect(comp); comp.connect(ctx.destination); osc.start(0);
    const data = (await ctx.startRendering()).getChannelData(0);
    let sum = 0;
    for (let i = 4500; i < 5000; i++) sum += Math.abs(data[i]);
    return String(sum);
  });

  // Fonts (width probing against generic fallbacks)
  await set('fonts.detected', () => {
    const fonts = ['Arial', 'Bahnschrift', 'Calibri', 'Cambria', 'Century Gothic', 'Comic Sans MS', 'Consolas', 'Courier New',
      'Garamond', 'Georgia', 'Helvetica', 'Impact', 'Lucida Console', 'Malgun Gothic', 'Monaco', 'MS Gothic', 'Nirmala UI',
      'Noto Sans', 'Palatino Linotype', 'Roboto', 'Segoe UI', 'SimSun', 'Tahoma', 'Times New Roman', 'Trebuchet MS', 'Ubuntu', 'Verdana'];
    const x = document.createElement('canvas').getContext('2d');
    const width = f => { x.font = `72px ${f}`; return x.measureText('mmmmmmmmlli10OQ').width; };
    const generic = ['monospace', 'sans-serif', 'serif'];
    const base = generic.map(width);
    const found = fonts.filter(f => generic.some((g, i) => width(`'${f}',${g}`) !== base[i]));
    return `${found.length}/${fonts.length}: ${found.join(', ')}`;
  });

  // Navigator, screen, locale
  const nav = navigator;
  for (const k of ['userAgent', 'platform', 'hardwareConcurrency', 'deviceMemory', 'maxTouchPoints', 'doNotTrack', 'webdriver', 'pdfViewerEnabled']) {
    await set('nav.' + k, () => nav[k]);
  }
  await set('nav.languages', () => nav.languages.join(', '));
  await set('uach.high', async () => {
    if (!nav.userAgentData) return null;
    const v = await nav.userAgentData.getHighEntropyValues(['architecture', 'bitness', 'model', 'platformVersion', 'uaFullVersion']);
    return `${v.platform} ${v.platformVersion} ${v.architecture}-${v.bitness} ${v.model} ${v.uaFullVersion}`.replace(/\s+/g, ' ').trim();
  });
  await set('screen.size', () => `${screen.width}x${screen.height} @${devicePixelRatio}x, ${screen.colorDepth}-bit`);
  await set('window.geometry', () => `outer ${outerWidth}x${outerHeight} at ${screenX},${screenY}`);
  await set('screen.avail', () => `${screen.availWidth}x${screen.availHeight} +${screen.availLeft},${screen.availTop}`);
  await set('time.zone', () => `${Intl.DateTimeFormat().resolvedOptions().timeZone} (UTC offset ${-new Date().getTimezoneOffset()} min)`);
  await set('battery', async () => {
    if (!nav.getBattery) return null;
    const b = await nav.getBattery();
    return `charging=${b.charging}, level=${b.level}`;
  });
  await set('network', () => nav.connection && `${nav.connection.effectiveType}, rtt ${nav.connection.rtt}, downlink ${nav.connection.downlink}`);
  await set('media.devices', async () => {
    const kinds = {};
    for (const d of await nav.mediaDevices.enumerateDevices()) kinds[d.kind] = (kinds[d.kind] || 0) + 1;
    return Object.entries(kinds).map(([k, n]) => `${k}×${n}`).join(', ') || 'none';
  });

  // Consistency analysis: contradictions a fingerprinter can use to spot spoofing.
  const ua = nav.userAgent;
  const os = /Windows/.test(ua) ? 'Win' : /Mac OS X/.test(ua) ? 'Mac' : /Linux|Android/.test(ua) ? 'Linux' : '';
  check('User-Agent agrees with navigator.platform', !os || nav.platform.startsWith(os), `platform "${nav.platform}"`);
  if (nav.userAgentData) {
    const p = nav.userAgentData.platform;
    check('Client hints agree with User-Agent', !os || p.startsWith(os) || (os === 'Mac' && p === 'macOS') || p === 'Android', `client hint platform "${p}"`);
  }
  check('navigator.language is first in navigator.languages', nav.languages[0] === nav.language, `${nav.language} / ${nav.languages.join(', ')}`);
  check('Available screen area fits inside the screen', screen.availWidth <= screen.width && screen.availHeight <= screen.height, values['screen.avail']);
  const gpu = String(values['webgl.renderer']);
  check('GPU renderer is plausible for the OS', !((/Direct3D/.test(gpu) && os !== 'Win') || (/Apple|Metal/.test(gpu) && os === 'Win')), gpu);
  check('navigator.webdriver is not set', !nav.webdriver, 'Automation flag');
  try {
    const fns = [HTMLCanvasElement.prototype.toDataURL, CanvasRenderingContext2D.prototype.getImageData,
      WebGLRenderingContext.prototype.getParameter, AudioBuffer.prototype.getChannelData,
      Object.getOwnPropertyDescriptor(Navigator.prototype, 'hardwareConcurrency').get];
    const native = fns.every(f => /\{\s*\[native code\]\s*\}$/.test(Function.prototype.toString.call(f)) && !('prototype' in f));
    check('Fingerprinting APIs look native', native, 'Function.prototype.toString and shape of commonly hooked functions');
  } catch {}
  const workerCores = await new Promise(resolve => {
    try {
      const url = workerUrl || URL.createObjectURL(new Blob(['postMessage(navigator.hardwareConcurrency)']));
      const w = new Worker(url);
      w.onmessage = e => { resolve(e.data); w.terminate(); };
      w.onerror = () => resolve(null);
      setTimeout(() => resolve(null), 1500);
    } catch { resolve(null); }
  });
  if (workerCores != null) {
    check('Worker reports the same CPU core count as the page', workerCores === nav.hardwareConcurrency,
      `page ${nav.hardwareConcurrency}, worker ${workerCores}`);
  }

  return { values, checks };
}
