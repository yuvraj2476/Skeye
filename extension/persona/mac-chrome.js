(globalThis.__pfPersonas ??= {})['mac-chrome'] = {
  label: 'Chrome on macOS',
  ua: real => real.replace(/\(Windows[^)]*\)/, '(Macintosh; Intel Mac OS X 10_15_7)'),
  platform: 'MacIntel',
  vendor: 'Google Inc.',
  productSub: '20030107',
  uaPlatform: 'macOS',
  gpu: ['Google Inc. (Apple)', 'ANGLE (Apple, ANGLE Metal Renderer: Apple M1, Unspecified Version)'],
};
