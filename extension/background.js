/* ============================================================
   Уникальность картинок — background service worker
   Загружает файл в Яндекс и Google и возвращает ссылки на выдачу.
   ============================================================ */

const YANDEX_UPLOAD =
  'https://yandex.ru/images-apphost/image-download' +
  '?cbird=111&images_avatars_size=preview&images_avatars_namespace=images-cbir';

const GOOGLE_UPLOAD = 'https://www.google.com/searchbyimage/upload';

const MAX_BYTES = 12 * 1024 * 1024; // 12 МБ — с запасом

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || typeof msg !== 'object') return;

  if (msg.type === 'uniq-hello') {
    sendResponse({ ok: true, version: chrome.runtime.getManifest().version });
    return;
  }

  if (msg.type === 'uniq-check') {
    runCheck(msg, sender)
      .then(sendResponse)
      .catch((err) => sendResponse({ ok: false, error: toText(err) }));
    return true; // ответ будет асинхронным
  }

  if (msg.type === 'uniq-open-windows') {
    openSideBySide(msg.urls || [])
      .then(() => sendResponse({ ok: true }))
      .catch((err) => sendResponse({ ok: false, error: toText(err) }));
    return true;
  }

  if (msg.type === 'uniq-verdict') {
    forwardVerdict(msg, sender);
    return;
  }
});

/* ---------- проверка ---------- */

async function runCheck(msg, sender) {
  const reqId = msg.reqId || 'r' + Date.now();
  const blob = dataUrlToBlob(msg.dataUrl);

  if (!blob) return { ok: false, reqId, error: 'Не удалось прочитать картинку.' };
  if (blob.size > MAX_BYTES) return { ok: false, reqId, error: 'Картинка слишком большая (больше 12 МБ).' };

  const [y, g] = await Promise.allSettled([yandexUpload(blob), googleUpload(blob)]);

  const out = { ok: true, reqId, yandex: null, google: null, errors: [] };

  if (y.status === 'fulfilled') out.yandex = y.value;
  else out.errors.push({ engine: 'yandex', message: toText(y.reason) });

  if (g.status === 'fulfilled') out.google = g.value;
  else out.errors.push({ engine: 'google', message: toText(g.reason) });

  out.ok = !!(out.yandex || out.google);
  if (!out.ok) out.error = out.errors.map((e) => e.message).join(' · ');
  return out;
}

async function yandexUpload(blob) {
  const res = await fetch(YANDEX_UPLOAD, {
    method: 'POST',
    body: blob,
    headers: { 'Content-Type': blob.type || 'image/jpeg' },
    cache: 'no-store'
  });

  const text = await res.text();

  if (!res.ok) {
    throw new Error('Яндекс не принял файл: ' + res.status + ' ' + text.slice(0, 120));
  }

  let data;
  try {
    data = JSON.parse(text);
  } catch (e) {
    throw new Error('Яндекс вернул неожиданный ответ.');
  }

  const cbirId = data && data.cbir_id;
  if (!cbirId) throw new Error('Яндекс не вернул cbir_id.');

  return {
    cbirId,
    viewUrl:
      'https://yandex.ru/images/search?rpt=imageview&cbir_id=' + encodeURIComponent(cbirId)
  };
}

async function googleUpload(blob) {
  const form = new FormData();
  form.append('encoded_image', blob, 'image.jpg');
  form.append('image_content', '');

  const res = await fetch(GOOGLE_UPLOAD, {
    method: 'POST',
    body: form,
    redirect: 'follow',
    cache: 'no-store'
  });

  const finalUrl = res.url || '';
  let finalHost = '';
  try { finalHost = new URL(finalUrl).hostname; } catch (e) { /* ignore */ }

  if (/\/sorry(\/|$)/i.test(finalUrl) || /(^|\.)consent\./i.test(finalHost)) {
    throw new Error('Google просит подтвердить, что вы не робот. Откройте google.com, пройдите проверку и попробуйте снова.');
  }

  if (!/google\.[a-z.]+\/search\?/i.test(finalUrl)) {
    throw new Error('Google не вернул ссылку на выдачу (' + res.status + ').');
  }

  // Сразу открываем вкладку «Точные совпадения» (udm=48), а не общий обзор с ИИ:
  // именно она показывает, есть ли у картинки копии в интернете.
  let viewUrl = finalUrl;
  try {
    const u = new URL(finalUrl);
    u.searchParams.set('udm', '48');
    viewUrl = u.toString();
  } catch (e) {
    /* оставляем исходную ссылку */
  }

  return { viewUrl };
}

/* ---------- окна рядом ---------- */

async function openSideBySide(urls) {
  const list = urls.filter(Boolean).slice(0, 2);
  if (!list.length) return;

  let win = null;
  try {
    win = await chrome.windows.getLastFocused();
  } catch (e) {
    /* ignore */
  }

  const totalWidth = (win && win.width) || 1366;
  const height = (win && win.height) || 900;
  const left = (win && win.left) || 0;
  const top = (win && win.top) || 0;
  const width = Math.max(560, Math.round(totalWidth / 2));

  for (let i = 0; i < list.length; i++) {
    try {
      await chrome.windows.create({
        url: list[i],
        type: 'normal',
        left: left + i * width,
        top,
        width,
        height,
        focused: i === 0
      });
    } catch (e) {
      // Если окно с такими координатами не помещается на экран (или экран
      // меньше ожидаемого) — открываем как обычное окно, без привязки к краям.
      try {
        await chrome.windows.create({ url: list[i], type: 'normal', focused: i === 0 });
      } catch (e2) {
        /* если и так не открылось — не страшно, ссылки есть на странице */
      }
    }
  }
}

/* ---------- вердикт из выдачи ---------- */

function forwardVerdict(msg, sender) {
  const tabId = sender && sender.tab && sender.tab.id;
  if (tabId == null) return;

  const payload = msg.payload || {};
  const href = String(payload.href || '');
  let decoded = href;
  try { decoded = decodeURIComponent(href); } catch (e) { /* ignore */ }

  const useful = /rpt=imageview/i.test(href) ||
    /vsrid=/i.test(decoded) ||
    /lens\.google/i.test(href) ||
    /google\.[a-z.]+\/sorry\//i.test(href) ||
    /consent\.google\./i.test(href) ||
    payload.blocked === 'captcha' ||
    payload.blocked === 'consent' ||
    payload.blocked === 'failed';
  if (!useful) return;

  try {
    chrome.tabs.sendMessage(
      tabId,
      { type: 'uniq-verdict', engine: msg.engine, payload },
      () => void chrome.runtime.lastError
    );
  } catch (e) {
    /* ignore */
  }
}

/* ---------- утилиты ---------- */

function dataUrlToBlob(dataUrl) {
  if (typeof dataUrl !== 'string') return null;
  const comma = dataUrl.indexOf(',');
  if (comma < 0) return null;

  const meta = dataUrl.slice(0, comma);
  const body = dataUrl.slice(comma + 1);
  const mimeMatch = meta.match(/data:([^;]+)/);
  const mime = (mimeMatch && mimeMatch[1]) || 'image/jpeg';

  try {
    const binary = atob(body);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return new Blob([bytes], { type: mime });
  } catch (e) {
    return null;
  }
}

function toText(err) {
  if (!err) return 'Неизвестная ошибка';
  if (typeof err === 'string') return err;
  return err.message || String(err);
}
