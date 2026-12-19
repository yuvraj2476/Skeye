// Fingerprint this frame through the real protection engine and hand the result to the dashboard.
pfCollect('hc-worker.js').then(pf => parent.postMessage({ pf }, location.origin));
