// Runs in the extension's isolated world, where chrome.storage is available, and passes the
// settings to content.js (which runs in the page's own context) as data attributes on <html>.
const DEFAULTS = { hideFolder: true, jumps: true, delay: 50 };

function apply(s) {
  const d = document.documentElement.dataset;
  if ('hideFolder' in s) d.arwHideFolder = s.hideFolder ? '1' : '0';
  if ('jumps' in s) d.arwJumps = s.jumps ? '1' : '0';
  if ('delay' in s) d.arwDelay = String(s.delay);
}

chrome.storage.sync.get(DEFAULTS, apply);
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'sync') return;
  const s = {};
  for (const k of Object.keys(DEFAULTS)) if (changes[k]) s[k] = changes[k].newValue;
  apply(s);
});
