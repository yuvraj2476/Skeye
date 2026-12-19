// Skeye protection engine.
// Runs in the page's MAIN world at document_start, before any page script.
// The mode is set by the modes/*.js file registered alongside this one.
(() => {
  'use strict';
  const MODE = globalThis.__pfMode;
  delete globalThis.__pfMode;
  if (!['compat', 'balanced', 'strict'].includes(MODE)) return;

  const FULL = MODE !== 'compat';
  const STRICT = MODE === 'strict';
  const KEY = Symbol.for('phantomfingerprint');
  // Optional disguise (persona/*.js): a different browser and operating system.
  const P = FULL ? Object.values(globalThis.__pfPersonas ?? {})[0] : null;
  delete globalThis.__pfPersonas;
  const UA = P?.ua(navigator.userAgent);
  const GPU = P?.gpu ?? ['Google Inc. (Intel)', 'ANGLE (Intel, Intel(R) UHD Graphics (0x00009BC4) Direct3D11 vs_5_0 ps_5_0, D3D11)'];

  // Fonts shipped with Windows 11, plus CSS generics and Chrome's built-in aliases.
  const FONTS = new Set(('serif,sans-serif,monospace,cursive,fantasy,system-ui,ui-serif,ui-sans-serif,ui-monospace,emoji,math,' +
    'helvetica,times,courier,arial,arial black,bahnschrift,calibri,cambria,cambria math,candara,comic sans ms,consolas,constantia,' +
    'corbel,courier new,ebrima,franklin gothic medium,gabriola,gadugi,georgia,impact,ink free,javanese text,leelawadee ui,' +
    'lucida console,lucida sans unicode,malgun gothic,microsoft himalaya,microsoft jhenghei,microsoft new tai lue,microsoft phagspa,' +
    'microsoft sans serif,microsoft tai le,microsoft yahei,microsoft yi baiti,mingliu-extb,mongolian baiti,ms gothic,mv boli,' +
    'myanmar text,nirmala ui,palatino linotype,segoe fluent icons,segoe mdl2 assets,segoe print,segoe script,segoe ui,segoe ui emoji,' +
    'segoe ui historic,segoe ui symbol,segoe ui variable,simsun,sitka text,sylfaen,symbol,tahoma,times new roman,trebuchet ms,verdana,' +
    'webdings,wingdings,yu gothic').split(','));

  // Keep our own references: the page may replace these later.
  const doc = document;
  const dispatch = doc.dispatchEvent.bind(doc);
  const listen = doc.addEventListener.bind(doc);
  const Evt = CustomEvent;
  const later = setTimeout;
  const toJSON = JSON.stringify;

  // The session seed is assembled by the seed/N.js files registered before this
  // script (one file per set bit), so it is known synchronously. Mixing in the
  // top-level site keeps the fingerprint stable on a site for the whole session
  // and different on every other site, including for embedded third parties.
  const labSite = location.protocol === 'chrome-extension:' ? globalThis.__pfLabSite : undefined;
  if (labSite) delete globalThis.__pfLabSite;
  const site = labSite ?? location.ancestorOrigins?.[location.ancestorOrigins.length - 1] ?? location.origin;
  let seed = globalThis.__pfSeed | 0;
  delete globalThis.__pfSeed;
  for (let i = 0; i < site.length; i++) seed = Math.imul(seed ^ site.charCodeAt(i), 16777619);
  const chan = 'pf' + crypto.getRandomValues(new Uint32Array(2)).join('');

  const rand = salt => {
    let a = (seed ^ Math.imul(salt, 0x9e3779b1)) >>> 0;
    a = Math.imul(a ^ (a >>> 15), 1 | a);
    a ^= a + Math.imul(a ^ (a >>> 7), 61 | a);
    return ((a ^ (a >>> 14)) >>> 0) / 2 ** 32;
  };

  // Flip the lowest bit of roughly 3% of non-transparent channels. Transparent
  // pixels are left alone so an empty canvas still reads back empty.
  const noise = data => {
    const step = data.length > 1 << 23 ? 16 : 4;
    let s = (seed ^ data.length) | 1;
    for (let p = 0; p < data.length; p += step) {
      if (!data[p + 3]) continue;
      s ^= s << 13; s ^= s >>> 17; s ^= s << 5;
      if (!(s & 31)) data[p + ((s >>> 5) % 3)] ^= 1;
    }
  };

  const scale = samples => {
    const k = 1 - rand(1) * 1e-4;
    for (let i = 0; i < samples.length; i++) samples[i] *= k;
  };

  // Access counters, reported to the extension once a second.
  const hits = {};
  let pending = false;
  const flush = () => {
    pending = false;
    dispatch(new Evt(chan + '>', { detail: toJSON(hits) }));
    for (const k in hits) delete hits[k];
  };
  const hit = kind => {
    hits[kind] = (hits[kind] || 0) + 1;
    if (!pending) { pending = true; later(flush, 1000); }
  };

  const masks = new WeakMap(); // wrapper -> native, so toString() stays native-looking

  const install = win => {
    const FP = win.Function.prototype;
    const nativeToString = FP.toString;
    try { if (nativeToString.call(KEY) === 'pf') return false; } catch {}

    const toString = { toString() { return this === KEY ? 'pf' : nativeToString.call(masks.get(this) ?? this); } }.toString;
    masks.set(toString, nativeToString);
    FP.toString = toString;

    const method = (proto, name, impl) => {
      const orig = proto?.[name];
      if (typeof orig !== 'function') return;
      const fn = { [name](...args) { return impl(orig, this, args); } }[name];
      Object.defineProperty(fn, 'length', { value: orig.length, configurable: true });
      masks.set(fn, orig);
      Object.defineProperty(proto, name, { ...Object.getOwnPropertyDescriptor(proto, name), value: fn });
    };
    const getter = (proto, name, impl) => {
      const d = proto && Object.getOwnPropertyDescriptor(proto, name);
      if (!d?.get) return;
      const get = Object.getOwnPropertyDescriptor({ get [name]() { return impl(() => d.get.call(this), this); } }, name).get;
      masks.set(get, d.get);
      Object.defineProperty(proto, name, { ...d, get });
    };

    // --- Canvas ---
    const HC = win.HTMLCanvasElement?.prototype;
    const C2D = win.CanvasRenderingContext2D?.prototype;
    if (HC && C2D) {
      const { getContext } = HC;
      const { getImageData, putImageData, drawImage } = C2D;
      const createElement = win.Document.prototype.createElement;
      const noised = canvas => {
        try {
          if (!(canvas instanceof win.HTMLCanvasElement) || !canvas.width || !canvas.height) return canvas;
          const copy = createElement.call(win.document, 'canvas');
          copy.width = canvas.width;
          copy.height = canvas.height;
          const ctx = getContext.call(copy, '2d');
          drawImage.call(ctx, canvas, 0, 0);
          const img = getImageData.call(ctx, 0, 0, copy.width, copy.height);
          noise(img.data);
          putImageData.call(ctx, img, 0, 0);
          return copy;
        } catch {
          return canvas; // tainted or unreadable: let the native call decide
        }
      };
      method(HC, 'toDataURL', (orig, self, args) => (hit('canvas'), orig.apply(noised(self), args)));
      method(HC, 'toBlob', (orig, self, args) => (hit('canvas'), orig.apply(noised(self), args)));
      method(C2D, 'getImageData', (orig, self, args) => {
        const img = orig.apply(self, args);
        hit('canvas');
        noise(img.data);
        return img;
      });
    }

    // --- WebGL ---
    if (FULL) {
      for (const GL of [win.WebGLRenderingContext, win.WebGL2RenderingContext]) {
        method(GL?.prototype, 'getParameter', (orig, self, args) => {
          const value = orig.apply(self, args);
          if (value === null || (args[0] !== 37445 && args[0] !== 37446)) return value;
          hit('webgl');
          return GPU[args[0] - 37445];
        });
        method(GL?.prototype, 'readPixels', (orig, self, args) => {
          orig.apply(self, args);
          hit('webgl');
          const buf = args[6];
          if (ArrayBuffer.isView(buf) && buf.BYTES_PER_ELEMENT === 1) noise(buf);
        });
      }
    }

    // --- Audio ---
    const AB = win.AudioBuffer?.prototype;
    if (AB) {
      const getChannelData = AB.getChannelData;
      const done = new WeakMap();
      const farble = (buffer, channel) => {
        let set = done.get(buffer);
        if (!set) done.set(buffer, (set = new Set()));
        if (set.has(channel)) return;
        const samples = getChannelData.call(buffer, channel);
        set.add(channel);
        scale(samples);
      };
      method(AB, 'getChannelData', (orig, self, args) => {
        const samples = orig.apply(self, args);
        hit('audio');
        farble(self, +args[0]);
        return samples;
      });
      method(AB, 'copyFromChannel', (orig, self, args) => {
        hit('audio');
        try { farble(self, +args[1]); } catch {}
        return orig.apply(self, args);
      });
      for (const name of ['getFloatFrequencyData', 'getFloatTimeDomainData']) {
        method(win.AnalyserNode?.prototype, name, (orig, self, args) => {
          orig.apply(self, args);
          hit('audio');
          if (args[0]?.length) scale(args[0]);
        });
      }
    }

    // --- Hardware, battery, screen ---
    if (FULL) {
      const N = win.Navigator.prototype;
      getter(N, 'hardwareConcurrency', real => {
        hit('hardware');
        const n = real();
        if (n <= 2) return n;
        return STRICT ? Math.min(n, 4) : 2 + Math.floor(rand(2) * (n - 1));
      });
      getter(N, 'deviceMemory', real => {
        hit('hardware');
        const m = real();
        if (m <= 2) return m;
        if (STRICT) return Math.min(m, 4);
        const options = [2, 4, 8].filter(v => v <= m);
        return options[Math.floor(rand(3) * options.length)];
      });

      if (P) {
        getter(N, 'userAgent', () => UA);
        getter(N, 'appVersion', () => UA.slice(8));
        getter(N, 'platform', () => P.platform);
        getter(N, 'vendor', () => P.vendor);
        getter(N, 'productSub', () => P.productSub);
        const UAD = win.NavigatorUAData?.prototype;
        if (P.uaPlatform) {
          getter(UAD, 'platform', () => P.uaPlatform);
          method(UAD, 'toJSON', (orig, self, args) => ({ ...orig.apply(self, args), platform: P.uaPlatform }));
        } else {
          // Firefox and Safari have neither client hints nor window.chrome.
          delete N.userAgentData;
          try { delete win.chrome; } catch {}
        }
      }

      // Strict and non-Chrome disguises have no Battery API at all, as in Firefox and Safari.
      if (STRICT || (P && !P.uaPlatform)) delete N.getBattery;
      method(N, 'getBattery', (orig, self, args) => (hit('battery'), orig.apply(self, args)));
      const battery = { charging: true, level: 1, chargingTime: 0, dischargingTime: Infinity };
      for (const k in battery) getter(win.BatteryManager?.prototype, k, () => battery[k]);

      const S = win.Screen?.prototype;
      getter(S, 'availWidth', (_, self) => self.width);
      getter(S, 'availHeight', (_, self) => self.height);
      getter(S, 'availLeft', () => 0);
      getter(S, 'availTop', () => 0);

      // Window geometry: hide window position and the size of the browser chrome.
      getter(win, 'outerWidth', () => win.innerWidth);
      getter(win, 'outerHeight', () => win.innerHeight);
      for (const k of ['screenX', 'screenY', 'screenLeft', 'screenTop']) getter(win, k, () => 0);

      // Fonts: canvas text only ever sees stock Windows fonts and fonts the page
      // itself loaded, so user-installed fonts measure exactly like the fallback.
      const allowed = family => {
        const f = family.trim().replace(/^["']|["']$/g, '').toLowerCase();
        if (FONTS.has(f)) return true;
        try { for (const face of win.document.fonts) if (face.family.replace(/["']/g, '').toLowerCase() === f) return true; } catch {}
        return false;
      };
      const cleanFont = font => {
        const m = /^(.*?\d(?:px|pt|em|rem|%|ex|ch|vw|vh|vmin|vmax|pc|in|cm|mm|q)(?:\s*\/\s*[^\s,]+)?\s+)(.+)$/i.exec(font);
        if (!m) return font;
        const families = m[2].split(',');
        const keep = families.filter(allowed);
        if (keep.length === families.length) return font;
        hit('fonts');
        return m[1] + (keep.length ? keep.join(',') : 'sans-serif');
      };
      const fd = C2D && Object.getOwnPropertyDescriptor(C2D, 'font');
      if (fd?.set) {
        const set = Object.getOwnPropertyDescriptor({ set font(v) { fd.set.call(this, typeof v === 'string' ? cleanFont(v) : v); } }, 'font').set;
        masks.set(set, fd.set);
        Object.defineProperty(C2D, 'font', { ...fd, set });
      }
      method(win, 'queryLocalFonts', (orig, self, args) => {
        hit('fonts');
        return orig.apply(self, args).then(list => list.filter(f => FONTS.has(f.family.toLowerCase())));
      });

      method(win.NavigatorUAData?.prototype, 'getHighEntropyValues', (orig, self, args) => {
        hit('uach');
        const result = orig.apply(self, args);
        if (!STRICT && !P) return result;
        return result.then(v => {
          if (P) {
            v.platform = P.uaPlatform;
            if ('platformVersion' in v) v.platformVersion = '15.5.0';
            if ('architecture' in v) v.architecture = 'arm';
          }
          if (!STRICT) return v;
          for (const k of ['architecture', 'bitness', 'model', 'platformVersion', 'uaFullVersion']) if (k in v) v[k] = '';
          if (v.fullVersionList) v.fullVersionList = v.brands;
          if ('wow64' in v) v.wow64 = false;
          return v;
        });
      });

      if (STRICT) {
        const net = { effectiveType: '4g', rtt: 50, downlink: 10, saveData: false };
        for (const k in net) getter(win.NetworkInformation?.prototype, k, () => net[k]);

        // Language (the Accept-Language header is rewritten by the service worker).
        const langs = Object.freeze(['en-US', 'en']);
        getter(N, 'language', () => 'en-US');
        getter(N, 'languages', () => langs);

        // Screen: report a common 1920x1080, 24-bit display when the window fits in one.
        const fits = () => win.innerWidth <= 1920 && win.innerHeight <= 1080;
        getter(S, 'width', real => (fits() ? 1920 : real()));
        getter(S, 'height', real => (fits() ? 1080 : real()));
        getter(S, 'colorDepth', () => 24);
        getter(S, 'pixelDepth', () => 24);
        getter(win, 'devicePixelRatio', real => (fits() ? 1 : real()));

        // Colour scheme: scripts always see the default light theme.
        method(win, 'matchMedia', (orig, self, args) => orig.call(self, typeof args[0] !== 'string' ? args[0] : args[0]
          .replace(/\(\s*prefers-color-scheme\s*:\s*dark\s*\)/gi, '(max-width: 0px)')
          .replace(/\(\s*prefers-color-scheme\s*:\s*light\s*\)/gi, '(min-width: 0px)')));

        // Time zone: the page lives in UTC.
        const D = win.Date, DP = D.prototype;
        for (const part of ['FullYear', 'Month', 'Date', 'Day', 'Hours', 'Minutes', 'Seconds', 'Milliseconds']) {
          const getUTC = DP['getUTC' + part], setUTC = DP['setUTC' + part];
          method(DP, 'get' + part, (_, self, args) => getUTC.apply(self, args));
          if (setUTC) method(DP, 'set' + part, (_, self, args) => setUTC.apply(self, args));
        }
        method(DP, 'getTimezoneOffset', (orig, self) => (orig.call(self), 0));
        const toUTCString = DP.toUTCString;
        const ZONE = 'GMT+0000 (Coordinated Universal Time)';
        const format = pick => (orig, self) => {
          const m = /^(\w+), (\d+) (\w+) (-?\d+) ([\d:]+)/.exec(toUTCString.call(self));
          return m ? pick(m) : orig.call(self);
        };
        method(DP, 'toString', format(m => `${m[1]} ${m[3]} ${m[2]} ${m[4]} ${m[5]} ${ZONE}`));
        method(DP, 'toDateString', format(m => `${m[1]} ${m[3]} ${m[2]} ${m[4]}`));
        method(DP, 'toTimeString', format(m => `${m[5]} ${ZONE}`));
        const utc = options => { const o = { ...options }; o.timeZone ??= 'UTC'; return o; };
        for (const name of ['toLocaleString', 'toLocaleDateString', 'toLocaleTimeString']) {
          method(DP, name, (orig, self, args) => orig.call(self, args[0], utc(args[1])));
        }
        const DateProxy = new Proxy(D, {
          construct: (target, args, newTarget) => Reflect.construct(target, args.length > 1 ? [target.UTC(...args)] : args, newTarget),
        });
        masks.set(DateProxy, D);
        DP.constructor = DateProxy;
        win.Date = DateProxy;

        const DTF = win.Intl.DateTimeFormat;
        const DateTimeFormat = function (locales, options) { return new DTF(locales, utc(options)); };
        Object.defineProperty(DateTimeFormat, 'name', { value: 'DateTimeFormat', configurable: true });
        DateTimeFormat.prototype = DTF.prototype;
        DateTimeFormat.supportedLocalesOf = DTF.supportedLocalesOf;
        DTF.prototype.constructor = DateTimeFormat;
        masks.set(DateTimeFormat, DTF);
        win.Intl.DateTimeFormat = DateTimeFormat;
        method(win.Temporal?.Now, 'timeZoneId', () => 'UTC');
      }
    }

    // --- Same-origin iframes ---
    // A fresh iframe has pristine prototypes until Chrome injects us there.
    // Patch it the moment the page reaches for it.
    const guard = w => { try { if (w) install(w); } catch {} };
    const IF = win.HTMLIFrameElement?.prototype;
    getter(IF, 'contentWindow', real => { const w = real(); guard(w); return w; });
    getter(IF, 'contentDocument', real => { const d = real(); guard(d?.defaultView); return d; });
    return true;
  };

  if (!install(window)) return; // a parent frame already protected this window

  // Handshake with bridge.js (isolated world). Both scripts run before any page
  // script, so the random channel name is never observable by the page.
  const announce = () => dispatch(new Evt('pf:ready', { detail: chan, cancelable: true }));
  if (announce()) listen('pf:hello', announce, { once: true }); // bridge not loaded yet
})();
