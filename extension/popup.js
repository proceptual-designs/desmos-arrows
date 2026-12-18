const DEFAULTS = { hideFolder: true, delay: 50 };
const box = document.getElementById('hideFolder');
const delay = document.getElementById('delay');
const out = document.getElementById('delayOut');

document.getElementById('ver').textContent = 'v' + chrome.runtime.getManifest().version;
const showDelay = () => { out.textContent = `${delay.value} ms`; };

chrome.storage.sync.get(DEFAULTS, (s) => {
  box.checked = !!s.hideFolder;
  box.setAttribute('aria-checked', String(box.checked));
  delay.value = s.delay;
  showDelay();
});

// open Desmos tabs pick changes up straight away
box.addEventListener('change', () => {
  box.setAttribute('aria-checked', String(box.checked));
  chrome.storage.sync.set({ hideFolder: box.checked });
});
delay.addEventListener('input', showDelay);
delay.addEventListener('change', () => chrome.storage.sync.set({ delay: Number(delay.value) }));
