const DEFAULT_SITE = 'https://nizkovskii.github.io/link-tracker/';

const link = document.getElementById('openSite');
const input = document.getElementById('siteUrl');
const saved = document.getElementById('saved');

function normalize(value) {
  let v = String(value || '').trim();
  if (!v) return '';
  if (!/^https?:\/\//i.test(v)) v = 'https://' + v;
  if (!/\/$/.test(v) && !/\.html?$/i.test(v)) v += '/';
  return v;
}

chrome.storage.sync.get({ siteUrl: DEFAULT_SITE }, (data) => {
  input.value = data.siteUrl || DEFAULT_SITE;
  link.href = data.siteUrl || DEFAULT_SITE;
});

function save() {
  const url = normalize(input.value) || DEFAULT_SITE;
  input.value = url;
  link.href = url;
  chrome.storage.sync.set({ siteUrl: url }, () => {
    saved.textContent = 'Сохранено';
    setTimeout(() => { saved.textContent = ''; }, 1500);
  });
}

input.addEventListener('change', save);
input.addEventListener('blur', save);
input.addEventListener('keydown', (e) => { if (e.key === 'Enter') save(); });
