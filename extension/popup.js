const DEFAULTS = { hideFolder: true, jumps: true, delay: 50 };
const switches = ['hideFolder', 'jumps'].map((k) => document.getElementById(k));
const delay = document.getElementById('delay');
const out = document.getElementById('delayOut');

document.getElementById('ver').textContent = 'v' + chrome.runtime.getManifest().version;
const showDelay = () => { out.textContent = `${delay.value} ms`; };

chrome.storage.sync.get(DEFAULTS, (s) => {
  for (const box of switches) {
    box.checked = !!s[box.id];
    box.setAttribute('aria-checked', String(box.checked));
  }
  delay.value = s.delay;
  showDelay();
});

// open Desmos tabs pick changes up straight away
for (const box of switches) {
  box.addEventListener('change', () => {
    box.setAttribute('aria-checked', String(box.checked));
    chrome.storage.sync.set({ [box.id]: box.checked });
  });
}
delay.addEventListener('input', showDelay);
delay.addEventListener('change', () => chrome.storage.sync.set({ delay: Number(delay.value) }));
