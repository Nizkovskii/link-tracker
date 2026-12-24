/* ============================================================
   Мост между сайтом и расширением.
   Работает только на сайте Link Tracker и реагирует только на
   сообщения с меткой "img-uniq-page" (их отправляет вкладка
   «Уникальность»).
   ============================================================ */

(function () {
  'use strict';

  const host = location.hostname || '';
  const path = location.pathname || '';
  const isSite = (host === 'nizkovskii.github.io' && path.indexOf('/link-tracker/') === 0) ||
    host === 'localhost' || host === '127.0.0.1';
  if (!isSite) return;

  const PAGE_SRC = 'img-uniq-page';
  const EXT_SRC = 'img-uniq-ext';

  let version = '';
  try {
    version = chrome.runtime.getManifest().version;
  } catch (e) {
    return; // расширение обновилось — этот контекст больше не нужен
  }

  function alive() {
    try {
      return !!chrome.runtime && !!chrome.runtime.id;
    } catch (e) {
      return false;
    }
  }

  function reply(payload) {
    if (!alive()) return;
    window.postMessage(Object.assign({ source: EXT_SRC }, payload), '*');
  }

  window.addEventListener('message', function (event) {
    if (event.source !== window) return;
    const data = event.data;
    if (!data || data.source !== PAGE_SRC) return;

    if (data.type === 'hello') {
      document.documentElement.setAttribute('data-img-uniq-ext', version);
      reply({ type: 'hello', version: version, ok: true });
      return;
    }

    if (data.type === 'check') {
      if (!alive()) return;
      try {
        chrome.runtime.sendMessage(
          {
            type: 'uniq-check',
            reqId: data.reqId,
            name: data.name,
            dataUrl: data.dataUrl
          },
          function (res) {
            if (!alive()) return;
            if (chrome.runtime.lastError) {
              reply({
                type: 'check-result',
                reqId: data.reqId,
                ok: false,
                error: chrome.runtime.lastError.message
              });
              return;
            }
            reply(
              Object.assign({ type: 'check-result', reqId: data.reqId }, res || {
                ok: false,
                error: 'Расширение не ответило.'
              })
            );
          }
        );
      } catch (e) {
        reply({ type: 'check-result', reqId: data.reqId, ok: false, error: String(e) });
      }
      return;
    }

    if (data.type === 'open-windows') {
      if (!alive()) return;
      try {
        chrome.runtime.sendMessage({ type: 'uniq-open-windows', urls: data.urls || [] });
      } catch (e) {
        /* ignore */
      }
      return;
    }
  });

  chrome.runtime.onMessage.addListener(function (msg) {
    if (!msg || msg.type !== 'uniq-verdict') return;
    reply({ type: 'verdict', engine: msg.engine, payload: msg.payload || {} });
  });

})();
