// Isolated-world relay: forwards the engine's access counters to the service worker.
(() => {
  const send = (msg, cb) => {
    try { chrome.runtime.sendMessage(msg).then(cb, () => {}); } catch {}
  };
  const onReady = e => {
    document.removeEventListener('pf:ready', onReady);
    e.preventDefault(); // tells the engine we heard it
    const chan = String(e.detail);
    document.addEventListener(chan + '>', ev => send({ t: 'hits', hits: ev.detail }));
  };
  document.addEventListener('pf:ready', onReady);
  document.dispatchEvent(new CustomEvent('pf:hello'));
  if (window === top) send({ t: 'nav' });
})();
