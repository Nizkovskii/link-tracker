/* ============================================================
   Читает выданную страницу Яндекса/Google и сообщает вердикт.
   Яндекс: сколько точных копий (другие размеры) и сколько
   похожих сайтов. Google: есть ли точные совпадения
   (вкладка «Точные совпадения», udm=48).
   ============================================================ */

(function () {
  'use strict';

  const host = location.hostname || '';
  const isYandex = /(^|\.)yandex\.(ru|com|by|kz|uz)$/i.test(host);
  const isGoogle = /(^|\.)google\.[a-z.]+$/i.test(host);

  if (!isYandex && !isGoogle) return;
  if (isYandex && !/[?&]rpt=imageview/i.test(location.search)) return;

  // Работаем только во встроенных панелях на нашем сайте, а не на обычных
  // вкладках Google/Яндекса, которые пользователь открывает сам.
  if (window.top === window) return;

  if (isGoogle) {
    const path = location.pathname || '';
    const blockedPage = /\/sorry(\/|$)/i.test(path) ||
      /(^|\.)consent\./i.test(host) ||
      /\/consent(\/|$)/i.test(path);
    const searchPage = /([?&](vsrid|stcs)=|[?&]udm=48([&#]|$)|lens\.google\.)/i.test(location.href);
    if (!blockedPage && !searchPage) return;
  }

  const startedAt = Date.now();
  const MAX_MS = 30000;
  let lastSend = '';
  let sent = 0;

  const GOOGLE_EXACT_SEEN_KEY = 'ltUniqGoogleExactSeen';

  function googleVsrid() {
    try {
      return new URL(location.href).searchParams.get('vsrid') || '';
    } catch (e) {
      return '';
    }
  }

  // Мы уже были на «Точных совпадениях» для этой выдачи Google (или сами
  // туда перешли). Если пользователь затем откроет «Совпадения» или «Все»,
  // не возвращаем его обратно — даже после полной перезагрузки страницы Google.
  function exactAlreadySeen() {
    try {
      const seen = sessionStorage.getItem(GOOGLE_EXACT_SEEN_KEY);
      const v = googleVsrid();
      return !!seen && !!v && seen === v;
    } catch (e) {
      return false;
    }
  }

  function markExactSeen() {
    const v = googleVsrid();
    if (!v) return;
    try { sessionStorage.setItem(GOOGLE_EXACT_SEEN_KEY, v); } catch (e) { /* ignore */ }
  }

  function pageText() {
    try {
      return (document.body && document.body.innerText) || '';
    } catch (e) {
      return '';
    }
  }

  /* ---------- разбор вложенного JSON по строке ---------- */

  function readBalanced(str, start) {
    const open = str[start];
    const close = open === '[' ? ']' : '}';
    let depth = 0;
    let inString = false;
    let escaped = false;

    for (let i = start; i < str.length && i < start + 600000; i++) {
      const ch = str[i];
      if (inString) {
        if (escaped) escaped = false;
        else if (ch === '\\') escaped = true;
        else if (ch === '"') inString = false;
        continue;
      }
      if (ch === '"') { inString = true; continue; }
      if (ch === open) depth++;
      else if (ch === close) {
        depth--;
        if (depth === 0) return str.slice(start, i + 1);
      }
    }
    return null;
  }

  function blockAfter(html, marker) {
    const at = html.indexOf(marker);
    if (at < 0) return null;
    let i = at + marker.length;
    while (i < html.length && (html[i] === ' ' || html[i] === '\n' || html[i] === '\t')) i++;
    if (html[i] !== '[' && html[i] !== '{') return null;
    return readBalanced(html, i);
  }

  /* ---------- Яндекс ---------- */

  function yandexState() {
    const t = pageText();
    if (!t) return null;

    if (/ничего не нашлось|ничего не найдено/i.test(t)) {
      return { sites: 0, dups: 0, notFound: true };
    }

    const html = (document.documentElement.outerHTML || '').replace(/&quot;/g, '"');

    // точные копии — блок «другие размеры»
    const other = blockAfter(html, '"cbirOtherSizes":');
    const dups = other ? (other.match(/"group":/g) || []).length : null;

    // похожие сайты
    const sitesBlock = blockAfter(html, '"cbirSites":{"sites":');
    const sites = sitesBlock ? (sitesBlock.match(/"domain":/g) || []).length : null;

    if (dups === null && sites === null) return null;

    return { sites: sites === null ? null : sites, dups: dups === null ? null : dups, notFound: false };
  }

  /* ---------- Google ---------- */

  const googleNav = { clicks: 0, lastClickAt: 0, blindClicks: 0, forced: false, firstSeenAt: 0 };

  function googleBlockedKind() {
    const path = location.pathname || '';
    if (/(^|\.)consent\./i.test(host) || /\/consent(\/|$)/i.test(path)) return 'consent';
    if (/\/sorry(\/|$)/i.test(path)) return 'captcha';

    const t = pageText();
    if (t && /подозрительн[а-я]+ трафик|unusual traffic|система обнаружила|not a robot|подтвердите, что вы не робот/i.test(t) &&
        document.querySelector('form[action*="sorry"], #captcha-form, iframe[src*="recaptcha"], iframe[src*="captcha"]')) {
      return 'captcha';
    }
    return '';
  }

  // Google не смог загрузить картинку (например, в режиме по ссылке).
  const GOOGLE_PAGE_ERROR =
    /(по этой ссылке нет изображения|this link doesn'?t have an image|похоже, (?:что )?здесь нет изображения|we couldn'?t find (?:that|this) image)/i;

  // Признаки того, что обычная (не-exact) выдача уже отрисовалась.
  const GOOGLE_LOADED_SIGN =
    /(результаты поиска|обзор от ии|визуальные совпадения|ai overview|visual matches|search results)/i;

  // Вкладка «Точные совпадения» (udm=48). В режиме по ссылке Google
  // редиректит с lens.google.com/uploadbyurl и теряет udm — переключаем вкладку сами,
  // но только когда выдача уже загрузилась (иначе Google скажет «нет изображения»).
  function maybeOpenExactTab() {
    if (googleNav.forced) return;
    if (exactAlreadySeen()) { googleNav.forced = true; return; }
    const now = Date.now();
    if (now - startedAt > 18000) { googleNav.forced = true; return; }
    if (googleNav.clicks >= 2) return;
    if (googleNav.clicks > 0 && now - googleNav.lastClickAt < 4000) return;

    const t = pageText();
    if (!t) return;
    if (!googleNav.firstSeenAt) googleNav.firstSeenAt = now;

    let ready = GOOGLE_LOADED_SIGN.test(t) || googleExactCardCount() > 0;
    if (!ready && googleNav.firstSeenAt && now - googleNav.firstSeenAt > 7000) ready = true;
    if (!ready) return;

    const links = Array.prototype.slice.call(document.querySelectorAll('a[href]'));
    const exactLinks = links.filter(function (a) {
      return /[?&]udm=48([&#]|$)/.test(a.getAttribute('href') || '');
    });

    let tab = null;
    for (let i = 0; i < exactLinks.length; i++) {
      const label = (exactLinks[i].innerText || exactLinks[i].textContent || '')
        .replace(/\s+/g, ' ').trim();
      if (/^(точные совпадения|exact matches|exact match)$/i.test(label)) {
        tab = exactLinks[i];
        break;
      }
    }
    if (!tab) {
      for (let i = 0; i < exactLinks.length; i++) {
        const cls = String(exactLinks[i].className || '');
        if (/\bC6AK7c\b/.test(cls)) { tab = exactLinks[i]; break; }
      }
    }
    if (!tab) {
      googleNav.blindClicks++;
      if (googleNav.blindClicks >= 2) googleNav.forced = true;
      return;
    }

    googleNav.clicks++;
    googleNav.lastClickAt = now;
    markExactSeen();
    try { tab.click(); } catch (e) { /* ignore */ }
  }

  function googleExactCardCount() {
    const roots = [
      document.querySelector('#rso'),
      document.querySelector('#search'),
      document.querySelector('#center_col'),
      document.body
    ];

    for (let r = 0; r < roots.length; r++) {
      const root = roots[r];
      if (!root) continue;
      const links = root.querySelectorAll('a[href^="/goto?url="], a[href^="/url?q="], a[href^="/url?"]');
      let n = 0;
      for (let i = 0; i < links.length; i++) {
        const a = links[i];
        if (!a.querySelector('img')) continue;
        const txt = (a.innerText || a.textContent || '').replace(/\s+/g, ' ').trim();
        if (txt.length >= 8) n++;
      }
      if (n > 0) return n;
    }
    return 0;
  }

  // В новой выдаче заголовок и миниатюра могут быть в разных элементах.
  // Учитываем такие карточки только при открытой вкладке точных совпадений.
  function googleExactTabSelected() {
    try {
      if (new URL(location.href).searchParams.get('udm') === '48') return true;
      const selected = document.querySelectorAll(
        '[role="tab"][aria-selected="true"], [aria-current="page"], a[aria-current="true"]'
      );
      return Array.from(selected).some(el =>
        /^(точные совпадения|exact matches|exact match)$/i.test(
          (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim()
        )
      );
    } catch (e) { return false; }
  }

  function googleExactResultPresent() {
    const root = document.querySelector('#rso') || document.querySelector('#search') ||
      document.querySelector('main') || document.querySelector('[role="main"]') || document.body;
    if (!root) return false;
    return Array.from(root.querySelectorAll('a[href]')).some(a => {
      if (!a.getClientRects().length || a.closest('nav, [role="tablist"], header')) return false;
      const label = (a.innerText || a.textContent || '').replace(/\s+/g, ' ').trim();
      const card = a.closest('article, [role="listitem"], .g, [data-ved]');
      const hasImage = !!a.querySelector('img') || !!(card && card.querySelector('img'));
      if (!hasImage || label.length < 5) return false;
      try {
        const url = new URL(a.href, location.href);
        const dest = /\/(url|goto)$/.test(url.pathname)
          ? (url.searchParams.get('url') || url.searchParams.get('q') || '') : url.href;
        const target = new URL(dest);
        return /^https?:$/.test(target.protocol) &&
          !/(^|\.)google\.[a-z.]+$/i.test(target.hostname) &&
          !/(^|\.)gstatic\.com$/i.test(target.hostname);
      } catch (e) { return false; }
    });
  }

  const GOOGLE_EXACT_EMPTY =
    /(точных\s+(соответствий|совпадений)\s+не\s+найдено|точных\s+совпадений\s+нет|no\s+exact\s+matches?(\s+(found|were\s+found))?|exact\s+matches?\s+not\s+found|keine\s+exakten\s+übereinstimmungen|aucune\s+correspondance\s+exacte|точних\s+збігів\s+не\s+знайдено)/i;

  function googleState() {
    const blocked = googleBlockedKind();
    if (blocked) return { blocked: blocked };

    const t = pageText();
    if (!t) return null;

    if (GOOGLE_PAGE_ERROR.test(t)) return { blocked: 'failed' };

    const onExact = googleExactTabSelected();

    if (!onExact) {
      maybeOpenExactTab();
      return null;
    }
    googleNav.forced = true;
    markExactSeen();

    if (GOOGLE_EXACT_EMPTY.test(t)) return { exact: false };

    // Иногда Google пишет «Ничего не найдено» без слова «точных».
    if (/(ничего не найдено|no results found|nothing found)/i.test(t) &&
        /(точные совпадения|exact matches)/i.test(t)) {
      return { exact: false };
    }

    if (googleExactCardCount() > 0 || googleExactResultPresent()) return { exact: true };

    return null;
  }

  /* ---------- цикл ---------- */

  if (isGoogle) {
    // Пользователь сам нажал «Совпадения» / «Все» / «Режим ИИ» — запоминаем
    // это, чтобы после перезагрузки страницы не переключить вкладку обратно.
    document.addEventListener('click', function (ev) {
      try {
        const el = ev.target && ev.target.closest ? ev.target.closest('a[href], [role="tab"], button') : null;
        if (!el) return;
        const href = el.getAttribute('href') || '';
        const label = (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim();
        const udmTab = /[?&]udm=(44|lens_u|50)([&#]|$)/.test(href);
        const roleTab = (el.getAttribute('role') === 'tab' || el.tagName === 'BUTTON') &&
          /^(Совпадения|Все|Режим ИИ|Visual matches|All|AI Mode)$/i.test(label);
        if (udmTab || roleTab) markExactSeen();
      } catch (e) {
        /* ignore */
      }
    }, true);
  }

  function scan() {
    try {
      return isYandex ? yandexState() : googleState();
    } catch (e) {
      return null;
    }
  }

  function send(payload) {
    if (sent > 6) return;
    sent++;
    try {
      chrome.runtime.sendMessage(
        {
          type: 'uniq-verdict',
          engine: isYandex ? 'yandex' : 'google',
          payload: Object.assign({ href: location.href }, payload)
        },
        () => void chrome.runtime.lastError
      );
    } catch (e) {
      /* расширение обновили — молча выходим */
    }
  }

  function tick() {
    const state = scan();
    if (state) {
      const key = JSON.stringify(state);
      if (key !== lastSend) {
        lastSend = key;
        send(state);
      }
    }
    if (Date.now() - startedAt < MAX_MS) setTimeout(tick, 1600);
  }

  if (document.readyState === 'complete') setTimeout(tick, 700);
  else window.addEventListener('load', () => setTimeout(tick, 700), { once: true });
})();
