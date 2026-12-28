const db = supabase.createClient(window.SUPABASE_URL, window.SUPABASE_ANON_KEY);
async function getCurrentAuthUser() {
  const { data: { user }, error } = await db.auth.getUser();
  if (error || !user) return null;
  // Берём email; если в user_metadata есть имя — можно использовать его
  return user.email || user.user_metadata?.full_name || user.id;
}
// ==== АВТОРИЗАЦИЯ ====
let authReady = false;

function revealApp() {
  document.body.style.visibility = 'visible';
}
function hideApp() {
  document.body.style.visibility = 'hidden';
}

const authPromise = (async () => {
  const { data: { session } } = await db.auth.getSession();
  if (!session) {
    window.location.replace('login.html');
    return false;
  }

  // Автоматически определяем вошедшего пользователя
  const authUser = await getCurrentAuthUser();
  if (authUser) {
    settings.currentUser = authUser;
    // Добавляем email в список members, если его там нет
    if (!settings.members.includes(authUser)) {
      settings.members.push(authUser);
    }
    // Сохраняем настройки
    localStorage.setItem('lt_settings', JSON.stringify(settings));
  }

  authReady = true;
  revealApp();
  rebuildUserControls();
  const userSelect = document.getElementById('currentUserSelect');
  if (userSelect) {
    userSelect.disabled = true;
    userSelect.title = 'Профиль определяется автоматически по вошедшему аккаунту';
  }
  loadLinks();
  return true;
})();

db.auth.onAuthStateChange((event, session) => {
  if (event === 'SIGNED_OUT') {
    hideApp();
    window.location.replace('login.html');
  } else if (session) {
    revealApp();
  }
});

// bfcache: если браузер вернул страницу из кэша — снова проверяем сессию
window.addEventListener('pageshow', (event) => {
  if (!event.persisted) return;
  hideApp();
  db.auth.getSession().then(({ data }) => {
    if (!data.session) {
      window.location.replace('login.html');
    } else {
      revealApp();
    }
  });
});
let currentTab = 'links';
document.querySelectorAll('.tab-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    currentTab = btn.dataset.tab;
    document.querySelectorAll('.tab-btn').forEach(b => b.classList.toggle('active', b === btn));
    document.querySelectorAll('.tab-pane').forEach(p => p.classList.toggle('active', p.id === 'tab-' + currentTab));
    document.getElementById('whoBox').style.display = currentTab === 'links' ? 'flex' : 'none';
    if (currentTab === 'links') loadLinks();
    if (currentTab === 'images') updateImgCount();
    if (currentTab === 'uniq') uniqInit();
  });
});

// ================= ССЫЛКИ =================
const urlInput = document.getElementById('urlInput');
const descInput = document.getElementById('descInput');
const statusInput = document.getElementById('statusInput');
const addBtn = document.getElementById('addBtn');
const dupHint = document.getElementById('dupHint');
const messageEl = document.getElementById('message');
const tbody = document.getElementById('tbody');
const emptyState = document.getElementById('emptyState');
const searchInput = document.getElementById('searchInput');
const sortSelect = document.getElementById('sortSelect');
const authorFilter = document.getElementById('authorFilter');
const currentUserSelect = document.getElementById('currentUserSelect');
const addMeta = document.getElementById('addMeta');
const trashChip = document.getElementById('trashChip');

let allLinks = [];
let currentFilter = 'all';
let searchQuery = '';
let editingLock = false;
let pendingLinksReload = false;

const defaults = {
  title: 'Таблица ссылок в работе',
  subtitle: 'Общий список: кто взял ссылку, что на ней и в каком статусе',
  theme: 'dark',
  density: 'normal',
  palette: 'system',
  members: ['Сережа', 'Маша'],
  currentUser: 'Сережа',
  threshold: 7
};

let settings = { ...defaults, ...JSON.parse(localStorage.getItem('lt_settings') || '{}') };
if (!['system', 'lavender', 'mint', 'sunset', 'ocean'].includes(settings.palette)) settings.palette = 'system';
if (!Array.isArray(settings.members) || !settings.members.length) settings.members = [...defaults.members];
if (!settings.members.includes(settings.currentUser)) settings.currentUser = settings.members[0];
if (typeof settings.threshold !== 'number') settings.threshold = defaults.threshold;

function profilePreferences() {
  try { return JSON.parse(localStorage.getItem('lt_profile_preferences') || '{}'); }
  catch { return {}; }
}
function loadProfilePreferences() {
  const prefs = profilePreferences()[settings.currentUser];
  settings.theme = ['light', 'dark'].includes(prefs?.theme) ? prefs.theme : defaults.theme;
  settings.density = ['normal', 'compact'].includes(prefs?.density) ? prefs.density : defaults.density;
  settings.palette = ['system', 'lavender', 'mint', 'sunset', 'ocean'].includes(prefs?.palette) ? prefs.palette : defaults.palette;
  sortSelect.value = ['new', 'old', 'url'].includes(prefs?.sort) ? prefs.sort : 'new';
}
function saveSettings() {
  localStorage.setItem('lt_settings', JSON.stringify(settings));
  const profiles = profilePreferences();
  profiles[settings.currentUser] = {
    theme: settings.theme, density: settings.density, palette: settings.palette, sort: sortSelect.value
  };
  localStorage.setItem('lt_profile_preferences', JSON.stringify(profiles));
}
if (profilePreferences()[settings.currentUser]) loadProfilePreferences();

// Display labels do not change the stored member identifiers.
function memberDisplayName(value) {
  const name = String(value || '');
  const lower = name.toLowerCase();
  if (lower === 'сережа' || lower === 'серёжа') return 'Серёжа';
  if (lower === 'маша') return 'Маша';
  const domain = lower.includes('@') ? lower.split('@').pop() : '';
  const labels = { 'gmail.com': 'Маша', 'yandex.ru': 'Серёжа' };
  if (!labels[domain]) return name;
  const matches = [...new Set(settings.members.map(m => String(m).toLowerCase()))]
    .filter(m => m.endsWith('@' + domain));
  return matches.length === 1 && matches[0] === lower ? labels[domain] : name;
}

function visibleMembers() {
  return settings.members.filter(m => {
    if (String(m).includes('@')) return true;
    const label = memberDisplayName(m);
    return !settings.members.some(other => String(other).includes('@') && memberDisplayName(other) === label);
  });
}

function authorIndex(name) {
  const idx = settings.members.indexOf(name);
  return idx >= 0 ? idx % 4 : -1;
}
function authorClass(name) {
  const idx = authorIndex(name);
  return idx >= 0 ? `author-${idx}` : 'author-none';
}

function rebuildUserControls() {
  document.getElementById('profileName').textContent = memberDisplayName(settings.currentUser);
  document.getElementById('profileAvatar').textContent = Array.from(memberDisplayName(settings.currentUser).trim())[0]?.toUpperCase() || '•';
  currentUserSelect.innerHTML = '';
  visibleMembers().forEach(m => {
    const opt = document.createElement('option');
    opt.value = m;
    opt.textContent = memberDisplayName(m);
    if (m === settings.currentUser) opt.selected = true;
    currentUserSelect.appendChild(opt);
  });

  const currentVal = authorFilter.value;
  authorFilter.innerHTML = '<option value="all">Все авторы</option><option value="mine">Только мои</option>';
  visibleMembers().forEach(m => {
    const opt = document.createElement('option');
    opt.value = 'member:' + m;
    opt.textContent = memberDisplayName(m);
    authorFilter.appendChild(opt);
  });
  if ([...authorFilter.options].some(o => o.value === currentVal)) authorFilter.value = currentVal;

  addMeta.textContent = `Новая ссылка будет подписана: ${memberDisplayName(settings.currentUser)}.`;
}

function applySettings() {
  document.getElementById('siteTitle').textContent = settings.title;
  document.getElementById('siteSubtitle').textContent = settings.subtitle;
  document.documentElement.setAttribute('data-theme', settings.theme);
  document.documentElement.setAttribute('data-density', settings.density);
  document.documentElement.dataset.palette = settings.palette;
  rebuildUserControls();
  saveSettings();
}

currentUserSelect.addEventListener('change', () => {
  if (currentUserSelect.disabled) return;
  settings.currentUser = currentUserSelect.value;
  loadProfilePreferences();
  applySettings();
  render();
});

function showMessage(text, type) {
  messageEl.textContent = text || '';
  messageEl.style.color = type === 'ok' ? 'var(--ok)'
    : type === 'err' ? 'var(--danger)'
      : type === 'warn' ? 'var(--warn)' : 'var(--muted)';
}

function escapeHtml(str) {
  return String(str || '').replace(/[&<>"']/g, s => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[s]));
}

function getDomain(url) {
  try { return new URL(url).hostname; } catch { return ''; }
}

function statusClass(status) {
  if (status === 'Отработано') return 'status-done';
  if (status === 'На проверке') return 'status-check';
  return 'status-work';
}

async function loadLinks() {
  if (!authReady) return;
  if (editingLock) { pendingLinksReload = true; return; }
  const { data, error } = await db.from('links').select('*').order('created_at', { ascending: false });
  if (error) { showMessage('Ошибка загрузки: ' + error.message, 'err'); return; }
  allLinks = data || [];
  pendingLinksReload = false;
  render();
}

function authorOptionsHtml(selected) {
  const list = [...visibleMembers()];
  if (selected && !list.includes(selected)) {
    const equivalent = list.find(m => memberDisplayName(m) === memberDisplayName(selected));
    if (equivalent) selected = equivalent;
    else list.push(selected);
  }
  return ['<option value="">— не указан —</option>']
    .concat(list.map(m => `<option value="${escapeHtml(m)}" ${m === selected ? 'selected' : ''}>${escapeHtml(memberDisplayName(m))}</option>`))
    .join('');
}

function assigneePickerHtml(item) {
  const assigned = Boolean(item.assigned_to);
  const label = assigned ? memberDisplayName(item.assigned_to) : 'Назначить';
  return `<span class="assignee-picker ${assigned ? 'is-assigned' : ''}">
    ${assigned ? "<svg class=\"assignee-icon\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.7\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path stroke=\"none\" d=\"M0 0h24v24H0z\" fill=\"none\" /> <path d=\"M8 7a4 4 0 1 0 8 0a4 4 0 0 0 -8 0\" /> <path d=\"M6 21v-2a4 4 0 0 1 4 -4h4\" /> <path d=\"M15 19l2 2l4 -4\" /></svg>" : "<svg class=\"assignee-icon\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.7\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path stroke=\"none\" d=\"M0 0h24v24H0z\" fill=\"none\" /> <path d=\"M8 7a4 4 0 1 0 8 0a4 4 0 0 0 -8 0\" /> <path d=\"M16 19h6\" /> <path d=\"M19 16v6\" /> <path d=\"M6 21v-2a4 4 0 0 1 4 -4h4\" /></svg>"}
    <span class="assignee-label" aria-hidden="true">${escapeHtml(label)}</span>
    <select class="assignee-select" aria-label="Взять в работу" data-id="${item.id}">
      ${authorOptionsHtml(item.assigned_to || '').replace('— не указан —', 'Не назначено')}
    </select>
  </span>`;
}

function render() {
  const me = settings.currentUser;
  const activeLinks = allLinks.filter(x => !x.deleted_at);
  const trashedLinks = allLinks.filter(x => !!x.deleted_at);

  document.getElementById('statTotal').textContent = activeLinks.length;
  document.getElementById('statMine').textContent = activeLinks.filter(x => memberDisplayName(x.assigned_to) === memberDisplayName(me)).length;
  document.getElementById('statWork').textContent = activeLinks.filter(x => (x.status || 'В работе') === 'В работе').length;
  document.getElementById('statCheck').textContent = activeLinks.filter(x => x.status === 'На проверке').length;
  document.getElementById('statDone').textContent = activeLinks.filter(x => x.status === 'Отработано').length;

  trashChip.innerHTML = `<svg class="button-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path stroke="none" d="M0 0h24v24H0z" fill="none" />
  <path d="M4 7l16 0" />
  <path d="M10 11l0 6" />
  <path d="M14 11l0 6" />
  <path d="M5 7l1 12a2 2 0 0 0 2 2h8a2 2 0 0 0 2 -2l1 -12" />
  <path d="M9 7v-3a1 1 0 0 1 1 -1h4a1 1 0 0 1 1 1v3" /></svg> Корзина (${trashedLinks.length})`;

  let list = currentFilter === 'trash' ? [...trashedLinks] : [...activeLinks];

  if (currentFilter !== 'all' && currentFilter !== 'trash') {
    list = list.filter(x => (x.status || 'В работе') === currentFilter);
  }

  const assignmentFilter = document.getElementById('assigneeFilter').value;
  if (assignmentFilter === 'mine') list = list.filter(x => memberDisplayName(x.assigned_to) === memberDisplayName(me));
  const af = authorFilter.value;
  if (af === 'mine') list = list.filter(x => memberDisplayName(x.added_by) === memberDisplayName(me));
  else if (af.startsWith('member:')) {
    const who = af.slice(7);
    list = list.filter(x => memberDisplayName(x.added_by) === memberDisplayName(who));
  }

  if (searchQuery) {
    const q = searchQuery.toLowerCase();
    list = list.filter(x =>
      (x.url || '').toLowerCase().includes(q) ||
      (x.description || '').toLowerCase().includes(q) ||
      (x.added_by || '').toLowerCase().includes(q)
    );
  }

  const sort = sortSelect.value;
  if (currentFilter === 'trash') {
    list.sort((a, b) => new Date(b.deleted_at) - new Date(a.deleted_at));
  } else if (sort === 'old') {
    list.sort((a, b) => new Date(a.created_at) - new Date(b.created_at));
  } else if (sort === 'url') {
    list.sort((a, b) => (a.url || '').localeCompare(b.url || ''));
  } else {
    list.sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
  }

  tbody.innerHTML = '';
  if (!list.length) {
    emptyState.textContent = currentFilter === 'trash'
      ? 'Корзина пуста.'
      : 'Пока нет записей. Добавьте первую ссылку сверху.';
    emptyState.style.display = 'block';
    return;
  }
  emptyState.style.display = 'none';

  list.forEach(item => {
    const tr = document.createElement('tr');
    const status = item.status || 'В работе';
    const author = item.added_by || '';
    const domain = getDomain(item.url);
    const favicon = domain ? `https://www.google.com/s2/favicons?domain=${encodeURIComponent(domain)}&sz=32` : '';
    const isTrash = !!item.deleted_at;

    const updatedInfo = item.updated_by || item.updated_at
      ? `<div style="margin-top:4px;">✎ ${escapeHtml(memberDisplayName(item.updated_by) || '—')}<br>${item.updated_at ? new Date(item.updated_at).toLocaleString() : ''}</div>`
      : '';

    if (isTrash) {
      tr.innerHTML = `
            <td><span class="status-select ${statusClass(status)}" style="cursor:default;">${escapeHtml(status)}</span></td>
            <td><span class="author-select ${authorClass(author)}" style="cursor:default;">${escapeHtml(memberDisplayName(author) || '—')}</span></td>
            <td>${escapeHtml(item.assigned_to || '—')}</td>
            <td>
              <div class="link-cell">
                ${favicon ? `<img class="favicon" src="${favicon}" alt="">` : ''}
                <div><a href="${escapeHtml(item.url)}" target="_blank" rel="noopener">${escapeHtml(item.url)}</a></div>
              </div>
            </td>
            <td><div style="white-space:pre-wrap; color:var(--muted); font-size:13px;">${escapeHtml(item.description || '—')}</div></td>
            <td class="date-cell">
              Добавлено: ${new Date(item.created_at).toLocaleString()}<br>
              <span style="color:var(--danger);">Удалено: ${new Date(item.deleted_at).toLocaleString()}</span>
            </td>
            <td>
              <div class="actions-cell">
                <button class="icon-btn restore-link-btn" data-id="${item.id}"><svg class="button-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path stroke="none" d="M0 0h24v24H0z" fill="none" />
  <path d="M9 14l-4 -4l4 -4" />
  <path d="M5 10h11a4 4 0 1 1 0 8h-1" /></svg> Восстановить</button>
                <button class="icon-btn btn-danger purge-link-btn" data-id="${item.id}"><svg class="button-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path stroke="none" d="M0 0h24v24H0z" fill="none" />
  <path d="M18 6l-12 12" />
  <path d="M6 6l12 12" /></svg> Навсегда</button>
              </div>
            </td>
          `;
    } else {
      tr.innerHTML = `
            <td>
              <select class="status-select ${statusClass(status)}" data-id="${item.id}">
                <option ${status === 'В работе' ? 'selected' : ''}>В работе</option>
                <option ${status === 'На проверке' ? 'selected' : ''}>На проверке</option>
                <option ${status === 'Отработано' ? 'selected' : ''}>Отработано</option>
              </select>
            </td>
            <td>
              <span class="author-select ${authorClass(author)}">${escapeHtml(memberDisplayName(author) || '—')}</span>
            </td>
            <td>
              ${assigneePickerHtml(item)}
            </td>
            <td>
              <div class="link-cell">
                ${favicon ? `<img class="favicon" src="${favicon}" alt="">` : ''}
                <div><a href="${escapeHtml(item.url)}" target="_blank" rel="noopener">${escapeHtml(item.url)}</a></div>
              </div>
            </td>
            <td><textarea class="note-input" data-id="${item.id}" placeholder="Добавить пояснение...">${escapeHtml(item.description || '')}</textarea></td>
            <td class="date-cell">
              ${new Date(item.created_at).toLocaleString()}
              ${updatedInfo}
            </td>
            <td>
              <div class="actions-cell">
                <button class="icon-btn copy-btn" data-url="${escapeHtml(item.url)}" title="Скопировать ссылку" aria-label="Скопировать ссылку"><svg class="button-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path stroke="none" d="M0 0h24v24H0z" fill="none" />
  <path d="M7 9.667a2.667 2.667 0 0 1 2.667 -2.667h8.666a2.667 2.667 0 0 1 2.667 2.667v8.666a2.667 2.667 0 0 1 -2.667 2.667h-8.666a2.667 2.667 0 0 1 -2.667 -2.667l0 -8.666" />
  <path d="M4.012 16.737a2.005 2.005 0 0 1 -1.012 -1.737v-10c0 -1.1 .9 -2 2 -2h10c.75 0 1.158 .385 1.5 1" /></svg></button>
                <button class="icon-btn btn-danger delete-btn" data-id="${item.id}" title="В корзину" aria-label="В корзину"><svg class="button-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path stroke="none" d="M0 0h24v24H0z" fill="none" />
  <path d="M4 7l16 0" />
  <path d="M10 11l0 6" />
  <path d="M14 11l0 6" />
  <path d="M5 7l1 12a2 2 0 0 0 2 2h8a2 2 0 0 0 2 -2l1 -12" />
  <path d="M9 7v-3a1 1 0 0 1 1 -1h4a1 1 0 0 1 1 1v3" /></svg></button>
              </div>
            </td>
          `;
    }
    const historyButton = document.createElement('button');
    historyButton.type = 'button';
    historyButton.className = 'icon-btn history-btn';
    historyButton.innerHTML = "<svg class=\"button-icon\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.7\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path stroke=\"none\" d=\"M0 0h24v24H0z\" fill=\"none\" /> <path d=\"M12 7v5l3 3\" /> <path d=\"M13 20.94a9 9 0 1 0 -4.087 -.49\" /> <path d=\"M4 21h5v-5\" /></svg>";
    historyButton.title = 'История';
    historyButton.setAttribute('aria-label', 'История ссылки');
    historyButton.addEventListener('click', () => showLinkHistory(item));
    tr.querySelector('.actions-cell')?.appendChild(historyButton);
    tbody.appendChild(tr);
  });
}

function showLinkHistory(item) {
  const dialog = document.createElement('dialog');
  dialog.className = 'link-history-dialog';
  const heading = document.createElement('h2');
  heading.textContent = 'История ссылки';
  const subtitle = document.createElement('p');
  subtitle.textContent = item.url || '';
  dialog.append(heading, subtitle);
  const entries = Array.isArray(item.activity_history) ? [...item.activity_history].reverse() : [];
  const labels = {
    url: 'Ссылка', description: 'Описание', status: 'Статус',
    assigned_to: 'Ответственный', added_by: 'Автор', deleted_at: 'Корзина'
  };
  if (!entries.length) {
    const empty = document.createElement('p');
    empty.textContent = 'История для этой ссылки пока отсутствует.';
    dialog.append(empty);
  } else {
    const list = document.createElement('ol');
    for (const entry of entries) {
      const row = document.createElement('li');
      const title = document.createElement('strong');
      title.textContent = (memberDisplayName(entry.by) || 'Не указан') + (entry.event === 'created' ? ' · Добавление' : ' · Изменение');
      const time = document.createElement('small');
      time.textContent = entry.at ? new Date(entry.at).toLocaleString() : '';
      row.append(title, document.createElement('br'), time);
      for (const [field, change] of Object.entries(entry.changes || {})) {
        const detail = document.createElement('div');
        detail.textContent = (labels[field] || field) + ': ' +
          (change.from ?? '—') + ' → ' + (change.to ?? '—');
        row.append(detail);
      }
      list.append(row);
    }
    dialog.append(list);
  }
  const close = document.createElement('button');
  close.type = 'button';
  close.textContent = 'Закрыть';
  close.addEventListener('click', () => dialog.close());
  dialog.append(close);
  dialog.addEventListener('close', () => dialog.remove(), { once: true });
  document.body.append(dialog);
  dialog.showModal();
}

function findDuplicate(url) {
  const clean = url.trim();
  return allLinks.find(x => !x.deleted_at && (x.url || '').trim() === clean);
}

function findTrashedDuplicate(url) {
  const clean = url.trim();
  return allLinks.find(x => !!x.deleted_at && (x.url || '').trim() === clean);
}

function updateDupHint() {
  const val = urlInput.value.trim();
  if (!val) { dupHint.classList.remove('show'); return; }
  const existing = findDuplicate(val);
  if (existing) {
    const who = existing.added_by ? ` <b>${escapeHtml(memberDisplayName(existing.added_by))}</b>` : ' (автор не указан)';
    dupHint.innerHTML = `⚠️ Эта ссылка уже есть в таблице. Добавил:${who}, статус: <b>${escapeHtml(existing.status || 'В работе')}</b>.<br>Пояснение: ${escapeHtml(existing.description || 'без описания')}`;
    dupHint.classList.add('show');
    return;
  }
  const trashed = findTrashedDuplicate(val);
  if (trashed) {
    dupHint.innerHTML = `ℹ️ Эта ссылка ранее была в корзине (удалена ${new Date(trashed.deleted_at).toLocaleString()}). Её можно восстановить во вкладке «Корзина» или добавить заново.`;
    dupHint.classList.add('show');
    return;
  }
  dupHint.classList.remove('show');
}
urlInput.addEventListener('input', updateDupHint);

async function addLink() {
  const url = urlInput.value.trim();
  const description = descInput.value.trim();
  const status = statusInput.value;
  if (!url) { showMessage('Вставьте ссылку.', 'warn'); return; }

  const existing = findDuplicate(url);
  if (existing) { showMessage('Эта ссылка уже в работе — добавление отменено.', 'warn'); updateDupHint(); return; }

  const now = new Date().toISOString();
  const { error } = await db.from('links').insert({
    url,
    description,
    status,
    added_by: settings.currentUser,
    updated_by: settings.currentUser,
    updated_at: now
  });

  if (error) {
    if (error.code === '23505') showMessage('Эта ссылка уже есть (поймано базой).', 'warn');
    else showMessage('Ошибка добавления: ' + error.message, 'err');
    return;
  }
  showMessage(`Ссылка добавлена от имени «${memberDisplayName(settings.currentUser)}».`, 'ok');
  urlInput.value = '';
  descInput.value = '';
  dupHint.classList.remove('show');
  await loadLinks();
}

addBtn.addEventListener('click', addLink);
urlInput.addEventListener('keydown', e => { if (e.key === 'Enter') addLink(); });

tbody.addEventListener('change', async (e) => {
  const now = new Date().toISOString();
  if (e.target.classList.contains('status-select')) {
    const id = e.target.dataset.id;
    const status = e.target.value;
    editingLock = true;
    const { error } = await db.from('links').update({
      status,
      updated_by: settings.currentUser,
      updated_at: now
    }).eq('id', id);
    editingLock = false;
    if (error) showMessage('Ошибка обновления статуса: ' + error.message, 'err');
    else loadLinks();
  }
  if (e.target.classList.contains('assignee-select')) {
    const id = e.target.dataset.id;
    const assigned_to = e.target.value || null;
    editingLock = true;
    try {
      const { error } = await db.from('links').update({
        assigned_to,
        updated_by: settings.currentUser,
        updated_at: now
      }).eq('id', id);
      if (error) {
        showMessage('Ошибка назначения: ' + error.message, 'err');
        e.target.value = allLinks.find(x => String(x.id) === String(id))?.assigned_to || '';
      } else {
        const item = allLinks.find(x => String(x.id) === String(id));
        if (item) item.assigned_to = assigned_to;
        showMessage('Ответственный сохранён.', 'ok');
      }
    } finally {
      editingLock = false;
    }
    await loadLinks();
  }
  if (e.target.classList.contains('author-select')) {
    const id = e.target.dataset.id;
    const added_by = e.target.value;
    editingLock = true;
    const { error } = await db.from('links').update({
      added_by,
      updated_by: settings.currentUser,
      updated_at: now
    }).eq('id', id);
    editingLock = false;
    if (error) showMessage('Ошибка смены автора: ' + error.message, 'err');
    else loadLinks();
  }
});

tbody.addEventListener('focusin', (e) => { if (e.target.classList.contains('note-input')) editingLock = true; });

tbody.addEventListener('focusout', async (e) => {
  if (e.target.classList.contains('note-input')) {
    const id = e.target.dataset.id;
    const description = e.target.value;
    editingLock = false;
    const { error } = await db.from('links').update({
      description,
      updated_by: settings.currentUser,
      updated_at: new Date().toISOString()
    }).eq('id', id);
    if (error) showMessage('Ошибка сохранения описания: ' + error.message, 'err');
    else loadLinks();
  }
});

tbody.addEventListener('click', async (e) => {
  if (e.target.classList.contains('delete-btn')) {
    const id = e.target.dataset.id;
    if (!confirm('Переместить ссылку в корзину?')) return;
    const { error } = await db.from('links').update({
      deleted_at: new Date().toISOString(),
      updated_by: settings.currentUser,
      updated_at: new Date().toISOString()
    }).eq('id', id);
    if (error) showMessage('Ошибка удаления: ' + error.message, 'err');
    else { showMessage('Ссылка перемещена в корзину.', 'ok'); loadLinks(); }
  }

  if (e.target.classList.contains('restore-link-btn')) {
    const id = e.target.dataset.id;
    const { error } = await db.from('links').update({
      deleted_at: null,
      updated_by: settings.currentUser,
      updated_at: new Date().toISOString()
    }).eq('id', id);
    if (error) showMessage('Ошибка восстановления: ' + error.message, 'err');
    else { showMessage('Ссылка восстановлена.', 'ok'); loadLinks(); }
  }

  if (e.target.classList.contains('purge-link-btn')) {
    const id = e.target.dataset.id;
    if (!confirm('Удалить ссылку из базы навсегда? Восстановить будет нельзя.')) return;
    const { error } = await db.from('links').delete().eq('id', id);
    if (error) showMessage('Ошибка удаления: ' + error.message, 'err');
    else { showMessage('Ссылка удалена навсегда.', 'ok'); loadLinks(); }
  }

  if (e.target.classList.contains('copy-btn')) {
    const url = e.target.dataset.url;
    navigator.clipboard.writeText(url).then(() => showMessage('Ссылка скопирована в буфер обмена.', 'ok'));
  }
});

searchInput.addEventListener('input', () => { searchQuery = searchInput.value.trim(); render(); });
document.querySelectorAll('.chip').forEach(chip => {
  chip.addEventListener('click', () => {
    document.querySelectorAll('.chip').forEach(c => c.classList.remove('active'));
    chip.classList.add('active');
    currentFilter = chip.dataset.filter;
    render();
  });
});
sortSelect.addEventListener('change', () => { saveSettings(); render(); });
document.getElementById('assigneeFilter').addEventListener('change', render);
authorFilter.addEventListener('change', render);

document.getElementById('exportBtn').addEventListener('click', () => {
  const rows = [['URL', 'Описание', 'Статус', 'Кто добавил', 'Изменено кем', 'Добавлено', 'Изменено', 'Удалено']];
  allLinks.forEach(x => rows.push([
    x.url,
    (x.description || '').replace(/\n/g, ' '),
    x.status || 'В работе',
    x.added_by || '',
    x.updated_by || '',
    x.created_at || '',
    x.updated_at || '',
    x.deleted_at || ''
  ]));
  const csv = rows.map(r => r.map(v => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\n');
  const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  const url = URL.createObjectURL(blob);
  a.href = url;
  a.download = 'links.csv';
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 1000);
});

// ================= КАРТИНКИ: ПАГИНАЦИЯ + REALTIME =================
const dropzone = document.getElementById('dropzone');
const fileInput = document.getElementById('fileInput');
const imgGrid = document.getElementById('imgGrid');
const imgEmpty = document.getElementById('imgEmpty');
const imgCount = document.getElementById('imgCount');
const imgDbCount = document.getElementById('imgDbCount');
const imgOnlyDup = document.getElementById('imgOnlyDup');
const refreshHashesBtn = document.getElementById('refreshHashesBtn');
const imgTrashToggle = document.getElementById('imgTrashToggle');
const imgLoadMoreWrap = document.getElementById('imgLoadMoreWrap');
const imgLoadMoreBtn = document.getElementById('imgLoadMoreBtn');

const IMG_PAGE_SIZE = 40;

let images = [];
let dbImageMeta = [];
let deletedImages = [];
let thumbCache = new Map();
let imgMetaLoaded = false;
let imgShowTrash = false;
let archiveOffset = 0;
let archiveHasMore = true;
let archiveLoading = false;

// Persistent browser cache for local image analysis. Supabase remains the source of truth.
const IMAGE_CACHE_DB = 'link-tracker-image-cache';
const IMAGE_CACHE_VERSION = 1;
const IMAGE_CACHE_STORE = 'processed-images';
const IMAGE_CACHE_LIMIT_BYTES = 50 * 1024 * 1024; // 50 MiB; cache only, never source images
let imageCacheDbPromise = null;
let imageWorker = null;
let imageWorkerSeq = 0;
const imageWorkerJobs = new Map();

function openImageCache() {
  if (!('indexedDB' in window)) return Promise.resolve(null);
  if (imageCacheDbPromise) return imageCacheDbPromise;
  imageCacheDbPromise = new Promise((resolve) => {
    const request = indexedDB.open(IMAGE_CACHE_DB, IMAGE_CACHE_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(IMAGE_CACHE_STORE)) {
        db.createObjectStore(IMAGE_CACHE_STORE, { keyPath: 'key' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => resolve(null);
    request.onblocked = () => resolve(null);
  });
  return imageCacheDbPromise;
}

function estimateCacheEntryBytes(value) {
  // Count the stored payload conservatively. IndexedDB implementation overhead is browser-specific.
  const thumbBytes = value && typeof value.thumb === 'string'
    ? new Blob([value.thumb]).size
    : 0;
  const metadataBytes = new Blob([JSON.stringify({
    key: value && value.key, phash: value && value.phash,
    width: value && value.width, height: value && value.height,
    updatedAt: value && value.updatedAt
  })]).size;
  return thumbBytes + metadataBytes;
}

async function getImageCacheEntries() {
  const db = await openImageCache();
  if (!db) return [];
  return new Promise(resolve => {
    try {
      const request = db.transaction(IMAGE_CACHE_STORE, 'readonly').objectStore(IMAGE_CACHE_STORE).getAll();
      request.onsuccess = () => resolve(request.result || []);
      request.onerror = () => resolve([]);
    } catch (_) { resolve([]); }
  });
}

async function updateImageCacheStatus() {
  const statusEl = document.getElementById('imageCacheStatus');
  if (!statusEl) return;
  const cacheDb = await openImageCache();
  if (!cacheDb) {
    statusEl.textContent = 'IndexedDB недоступна';
    statusEl.title = 'Локальный постоянный кэш недоступен в этом браузере или режиме приватности. Данные Supabase не затронуты.';
    return;
  }
  const entries = await getImageCacheEntries();
  const bytes = entries.reduce((sum, entry) => sum + (entry.sizeBytes || estimateCacheEntryBytes(entry)), 0);
  const mib = (bytes / (1024 * 1024)).toFixed(1);
  let originText = '';
  try {
    if (navigator.storage && navigator.storage.estimate) {
      const estimate = await navigator.storage.estimate();
      if (Number.isFinite(estimate.usage)) originText = ` · всё хранилище сайта: ${(estimate.usage / 1048576).toFixed(1)} МБ`;
    }
  } catch (_) { /* Storage estimate is optional and may be unavailable. */ }
  statusEl.textContent = `Локальный кэш: ${mib} / 50 МБ (${entries.length} записей)${originText}`;
  statusEl.title = 'Лимит относится только к временным миниатюрам и отпечаткам IndexedDB. Изображения в Supabase не удаляются.';
}

async function pruneImageCache() {
  const db = await openImageCache();
  if (!db) return;
  try {
    const entries = await getImageCacheEntries();
    entries.forEach(entry => {
      if (!entry.sizeBytes) entry.sizeBytes = estimateCacheEntryBytes(entry);
    });
    let total = entries.reduce((sum, entry) => sum + entry.sizeBytes, 0);
    if (total <= IMAGE_CACHE_LIMIT_BYTES) return;
    // LRU: remove only local cache records. Never touch the Supabase images table.
    entries.sort((a, b) => (a.updatedAt || 0) - (b.updatedAt || 0));
    const tx = db.transaction(IMAGE_CACHE_STORE, 'readwrite');
    const store = tx.objectStore(IMAGE_CACHE_STORE);
    for (const entry of entries) {
      if (total <= IMAGE_CACHE_LIMIT_BYTES) break;
      store.delete(entry.key);
      total -= entry.sizeBytes;
    }
    await new Promise(resolve => { tx.oncomplete = tx.onerror = tx.onabort = resolve; });
  } catch (_) { /* Cache maintenance must never interrupt image processing. */ }
  updateImageCacheStatus();
}

async function imageCacheGet(key) {
  const db = await openImageCache();
  if (!db) return null;
  return new Promise(resolve => {
    try {
      const tx = db.transaction(IMAGE_CACHE_STORE, 'readwrite');
      const store = tx.objectStore(IMAGE_CACHE_STORE);
      const request = store.get(key);
      request.onsuccess = () => {
        const value = request.result || null;
        if (value) {
          value.updatedAt = Date.now();
          store.put(value);
        }
        resolve(value);
      };
      request.onerror = () => resolve(null);
    } catch (_) { resolve(null); }
  });
}

async function imageCachePut(value) {
  const db = await openImageCache();
  if (!db || !value || !value.key) return;
  value.sizeBytes = estimateCacheEntryBytes(value);
  // An individual oversized thumbnail is still usable in the current session, but is not cached.
  if (value.sizeBytes > IMAGE_CACHE_LIMIT_BYTES) return;
  await new Promise(resolve => {
    try {
      const tx = db.transaction(IMAGE_CACHE_STORE, 'readwrite');
      tx.objectStore(IMAGE_CACHE_STORE).put(value);
      tx.oncomplete = tx.onerror = tx.onabort = () => resolve();
    } catch (_) { resolve(); }
  });
  await pruneImageCache();
  updateImageCacheStatus();
}

async function clearLocalImageCache() {
  const db = await openImageCache();
  if (!db) return false;
  return new Promise(resolve => {
    try {
      const tx = db.transaction(IMAGE_CACHE_STORE, 'readwrite');
      tx.objectStore(IMAGE_CACHE_STORE).clear();
      tx.oncomplete = () => { updateImageCacheStatus(); resolve(true); };
      tx.onerror = tx.onabort = () => resolve(false);
    } catch (_) { resolve(false); }
  });
}

async function imageFingerprint(file) {
  // Content digest avoids stale cache hits when name/size/timestamp are reused.
  const fallbackKey = `${file.name}|${file.size}|${file.lastModified}|${file.type}`;
  try {
    if (typeof crypto === 'undefined' || !crypto.subtle || !file.arrayBuffer) return fallbackKey;
    const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
    return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
  } catch (_) {
    return fallbackKey;
  }
}

function getImageWorker() {
  if (imageWorker) return imageWorker;
  if (typeof Worker === 'undefined' || typeof OffscreenCanvas === 'undefined' || typeof createImageBitmap === 'undefined') return null;
  try {
    imageWorker = new Worker(new URL('./image.worker.js', document.baseURI), { name: 'link-tracker-image-worker' });
    imageWorker.onmessage = (event) => {
      const message = event.data || {};
      const job = imageWorkerJobs.get(message.id);
      if (!job) return;
      imageWorkerJobs.delete(message.id);
      clearTimeout(job.timeout);
      if (message.error) job.reject(new Error(message.error));
      else job.resolve(message.result);
    };
    imageWorker.onmessageerror = () => {
      for (const job of imageWorkerJobs.values()) {
        clearTimeout(job.timeout);
        job.reject(new Error('Invalid message from image worker'));
      }
      imageWorkerJobs.clear();
      imageWorker.terminate();
      imageWorker = null;
    };
    imageWorker.onerror = () => {
      for (const job of imageWorkerJobs.values()) {
        clearTimeout(job.timeout);
        job.reject(new Error('Image worker failed'));
      }
      imageWorkerJobs.clear();
      imageWorker.terminate();
      imageWorker = null;
    };
    return imageWorker;
  } catch (_) { return null; }
}

function processImageInWorker(file, options = {}) {
  const worker = getImageWorker();
  if (!worker) return Promise.reject(new Error('Worker is unavailable'));
  const id = ++imageWorkerSeq;
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      imageWorkerJobs.delete(id);
      reject(new Error('Image worker timed out'));
      if (imageWorker) {
        imageWorker.terminate();
        imageWorker = null;
        for (const [pendingId, pendingJob] of imageWorkerJobs) {
          clearTimeout(pendingJob.timeout);
          pendingJob.reject(new Error('Image worker restarted after timeout'));
          imageWorkerJobs.delete(pendingId);
        }
      }
    }, 60000);
    imageWorkerJobs.set(id, { resolve, reject, timeout });
    try {
      worker.postMessage({ id, file, ...options });
    } catch (error) {
      const job = imageWorkerJobs.get(id);
      if (job) clearTimeout(job.timeout);
      imageWorkerJobs.delete(id);
      reject(error);
    }
  });
}

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error || new Error('Не удалось прочитать миниатюру'));
    reader.readAsDataURL(blob);
  });
}

function computeDHash(img) {
  const w = 9, h = 8;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(img, 0, 0, w, h);
  const data = ctx.getImageData(0, 0, w, h).data;

  const gray = [];
  for (let i = 0; i < w * h; i++) {
    const r = data[i * 4], g = data[i * 4 + 1], b = data[i * 4 + 2];
    gray.push(0.299 * r + 0.587 * g + 0.114 * b);
  }

  let bits = '';
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w - 1; x++) {
      const left = gray[y * w + x];
      const right = gray[y * w + x + 1];
      bits += left > right ? '1' : '0';
    }
  }

  let hex = '';
  for (let i = 0; i < 64; i += 4) {
    hex += parseInt(bits.slice(i, i + 4), 2).toString(16);
  }
  return hex;
}

function hammingDistance(hex1, hex2) {
  if (!hex1 || !hex2 || hex1.length !== hex2.length) return 999;
  let dist = 0;
  for (let i = 0; i < hex1.length; i++) {
    const a = parseInt(hex1[i], 16);
    const b = parseInt(hex2[i], 16);
    let xor = a ^ b;
    while (xor) {
      dist += xor & 1;
      xor >>= 1;
    }
  }
  return dist;
}

function makeThumb(img, size = 150) {
  const ratio = img.naturalWidth / img.naturalHeight;
  const w = ratio >= 1 ? size : Math.round(size * ratio);
  const h = ratio >= 1 ? Math.round(size / ratio) : size;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  canvas.getContext('2d').drawImage(img, 0, 0, w, h);
  return canvas.toDataURL('image/jpeg', 0.55);
}

function rowToItem(row) {
  return {
    id: row.id,
    rowId: row.id,
    name: row.name || 'image',
    url: row.thumb || '',
    thumb: row.thumb || '',
    phash: row.phash,
    width: row.width || 0,
    height: row.height || 0,
    added_by: row.added_by || '',
    created_at: row.created_at,
    fromDb: true,
    saved: true,
    duplicateInfo: null
  };
}

async function loadImageMeta() {
  if (!authReady) return false;
  let all = [];
  let from = 0;
  const page = 1000;

  while (true) {
    const { data, error } = await db
      .from('images')
      .select('id, name, phash, width, height, added_by, created_at')
      .is('deleted_at', null)
      .order('created_at', { ascending: false })
      .range(from, from + page - 1);

    if (error) {
      imgDbCount.textContent = 'ошибка';
      console.warn('loadImageMeta error:', error.message);
      return false;
    }
    if (!data || !data.length) break;
    all = all.concat(data);
    if (data.length < page) break;
    from += page;
  }

  dbImageMeta = all;
  imgMetaLoaded = true;
  imgDbCount.textContent = dbImageMeta.length;
  return true;
}

async function loadDeletedImages() {
  const { data, error } = await db
    .from('images')
    .select('id, name, thumb, width, height, added_by, created_at, deleted_at')
    .not('deleted_at', 'is', null)
    .order('deleted_at', { ascending: false })
    .limit(500);

  if (error || !data) {
    console.warn('loadDeletedImages error:', error && error.message);
    return false; // Preserve last known state; a failed read is not an empty trash.
  }
  deletedImages = data;
  imgTrashToggle.innerHTML = `<svg class="button-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path stroke="none" d="M0 0h24v24H0z" fill="none" />
  <path d="M4 7l16 0" />
  <path d="M10 11l0 6" />
  <path d="M14 11l0 6" />
  <path d="M5 7l1 12a2 2 0 0 0 2 2h8a2 2 0 0 0 2 -2l1 -12" />
  <path d="M9 7v-3a1 1 0 0 1 1 -1h4a1 1 0 0 1 1 1v3" /></svg> Корзина (${deletedImages.length})`;
  return true;
}

function updateImgCount() {
  if (imgShowTrash) {
    imgCount.textContent = `В корзине: ${deletedImages.length}`;
    imgEmpty.textContent = 'Корзина картинок пуста.';
    imgEmpty.style.display = deletedImages.length ? 'none' : 'block';
    imgLoadMoreWrap.style.display = 'none';
    return;
  }

  const dupCount = images.filter(x => x.duplicateInfo).length;
  if (imgOnlyDup.checked) {
    imgCount.textContent = `Дубликатов: ${dupCount}`;
    imgEmpty.textContent = 'Дубликатов не найдено. Снимите галочку «только дубликаты», чтобы увидеть все картинки.';
    imgEmpty.style.display = dupCount ? 'none' : 'block';
  } else {
    imgCount.textContent = `В сетке: ${images.length} (в базе: ${dbImageMeta.length})`;
    imgEmpty.textContent = 'Картинок пока нет. Добавьте файлы или вставьте из буфера.';
    imgEmpty.style.display = images.length ? 'none' : 'block';
  }

  const showLoadMore = !imgOnlyDup.checked && (archiveHasMore || archiveLoading);
  imgLoadMoreWrap.style.display = showLoadMore ? 'block' : 'none';
  if (showLoadMore) {
    imgLoadMoreBtn.disabled = archiveLoading;
    const loadedFromDb = images.filter(x => x.fromDb).length;
    imgLoadMoreBtn.textContent = archiveLoading
      ? 'Загрузка...'
      : `Показать ещё (загружено ${loadedFromDb} из ${dbImageMeta.length})`;
  }
}

async function loadArchivePage({ reset = false } = {}) {
  if (!authReady) return false;
  if (imgShowTrash) return true;
  if (archiveLoading) return false;

  if (reset) {
    archiveOffset = 0;
    archiveHasMore = true;
    images = images.filter(x => !x.fromDb);
  }
  if (!archiveHasMore) { renderImages(); return true; }

  archiveLoading = true;
  updateImgCount();

  const { data, error } = await db
    .from('images')
    .select('id, name, phash, width, height, added_by, created_at')
    .is('deleted_at', null)
    .order('created_at', { ascending: false })
    .range(archiveOffset, archiveOffset + IMG_PAGE_SIZE - 1);

  if (error) {
    archiveLoading = false;
    console.warn('loadArchivePage error:', error.message);
    renderImages();
    return false;
  }

  if (data) {
    const existingRowIds = new Set(images.map(x => x.rowId).filter(Boolean));

    // Load cached thumbnails first. Fetch only cache misses from Supabase.
    const cachedThumbs = await Promise.all(data.map(async row => ({
      id: row.id,
      cached: await imageCacheGet(`db:${row.id}`)
    })));
    const thumbById = new Map();
    const missingIds = [];
    cachedThumbs.forEach(entry => {
      if (entry.cached && entry.cached.thumb) thumbById.set(entry.id, entry.cached.thumb);
      else missingIds.push(entry.id);
    });

    if (missingIds.length) {
      const { data: thumbRows, error: thumbError } = await db
        .from('images')
        .select('id, thumb')
        .in('id', missingIds);
      if (!thumbError && thumbRows) {
        thumbRows.forEach(row => {
          thumbById.set(row.id, row.thumb || '');
          imageCachePut({ key: `db:${row.id}`, thumb: row.thumb || '', updatedAt: Date.now() });
        });
      } else if (thumbError) {
        archiveLoading = false;
        console.warn('loadArchivePage thumbnails error:', thumbError.message);
        renderImages();
        return false;
      }
    }

    data.forEach(row => {
      row.thumb = thumbById.get(row.id) || '';
      thumbCache.set(row.id, row.thumb);
    });
    const newItems = data.filter(r => !existingRowIds.has(r.id)).map(rowToItem);
    images = images.concat(newItems);
    archiveOffset += data.length;
    if (data.length < IMG_PAGE_SIZE) archiveHasMore = false;
  } else {
    archiveHasMore = false;
  }

  archiveLoading = false;
  renderImages();
  return true;
}

async function resetArchiveAndLoad() {
  if (imgShowTrash) return true;
  return await loadArchivePage({ reset: true });
}

async function loadImageFile(file) {
  let phash;
  let thumb;
  let width = 0;
  let height = 0;
  const cacheKey = await imageFingerprint(file);
  const cached = await imageCacheGet(cacheKey);

  if (cached && cached.phash && cached.thumb) {
    // Cache hit: no full-size image decode or base64 copy is needed.
    phash = cached.phash;
    thumb = cached.thumb;
    width = cached.width || 0;
    height = cached.height || 0;
  } else {
    const objectUrl = URL.createObjectURL(file);
    try {
      try {
        const processed = await processImageInWorker(file, { thumbSize: 150 });
        phash = processed.phash;
        thumb = await blobToDataUrl(processed.thumbBlob);
        width = processed.width;
        height = processed.height;
      } catch (_) {
        // Compatibility fallback. The temporary object URL is released below.
        const img = new Image();
        await new Promise((resolve, reject) => {
          img.onload = resolve;
          img.onerror = () => reject(new Error('Файл повреждён или не является изображением'));
          img.src = objectUrl;
        });
        width = img.naturalWidth;
        height = img.naturalHeight;
        phash = computeDHash(img);
        thumb = makeThumb(img);
        img.onload = null;
        img.onerror = null;
        img.src = '';
      }
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
    await imageCachePut({ key: cacheKey, phash, thumb, width, height, updatedAt: Date.now() });
  }

  return {
    id: (crypto.randomUUID ? crypto.randomUUID() : String(Date.now() + Math.random())),
    rowId: null,
    name: file.name || `image-${Date.now()}.png`,
    type: file.type || 'image/png',
    width,
    height,
    phash,
    thumb,
    cacheKey,
    fromDb: false,
    saved: false,
    duplicateInfo: null
  };
}

function findDuplicate(item) {
  const THRESHOLD = Number(settings.threshold ?? 7);

  let best = null;
  for (const row of dbImageMeta) {
    if (item.rowId && row.id === item.rowId) continue;
    const d = hammingDistance(item.phash, row.phash);
    if (d <= THRESHOLD && (!best || d < best.distance)) {
      best = {
        type: 'db',
        dbId: row.id,
        distance: d,
        similarity: Math.round((64 - d) / 64 * 100),
        name: row.name,
        thumb: thumbCache.get(row.id) || null,
        added_by: row.added_by || '—',
        created_at: row.created_at
      };
    }
  }

  for (const other of images) {
    if (!other.phash || other.id === item.id) continue;
    if (item.rowId && other.rowId === item.rowId) continue;
    const d = hammingDistance(item.phash, other.phash);
    if (d <= THRESHOLD && (!best || d < best.distance)) {
      best = {
        type: 'local',
        dbId: other.rowId || null,
        distance: d,
        similarity: Math.round((64 - d) / 64 * 100),
        name: other.name,
        thumb: other.thumb || other.url,
        added_by: other.added_by || 'в этой сессии',
        created_at: other.created_at || new Date().toISOString()
      };
    }
  }

  return best;
}

async function ensureDupThumb(dup) {
  if (!dup || dup.type !== 'db' || dup.thumb || !dup.dbId) return dup;
  const { data, error } = await db
    .from('images')
    .select('thumb')
    .eq('id', dup.dbId)
    .maybeSingle();
  if (!error && data && data.thumb) {
    dup.thumb = data.thumb;
    thumbCache.set(dup.dbId, data.thumb);
  }
  return dup;
}

async function saveImageHash(item) {
  if (item.saved) return;
  const already = dbImageMeta.some(r => r.phash === item.phash);
  if (already) return;

  const { data, error } = await db
    .from('images')
    .insert({
      name: item.name,
      phash: item.phash,
      thumb: item.thumb,
      width: item.width,
      height: item.height,
      added_by: settings.currentUser
    })
    .select('id, name, phash, width, height, added_by, created_at')
    .maybeSingle();

  if (error) {
    console.warn('saveImageHash error:', error.message);
    return;
  }
  if (data) {
    dbImageMeta.unshift(data);
    thumbCache.set(data.id, item.thumb);
    item.rowId = data.id;
    item.id = data.id;
    item.saved = true;
    item.added_by = data.added_by;
    item.created_at = data.created_at;
    imgDbCount.textContent = dbImageMeta.length;
  }
}

async function addFiles(files) {
  if (imgShowTrash) {
    alert('Сейчас открыта корзина. Переключитесь обратно к активным картинкам, чтобы добавлять новые.');
    return;
  }
  if (!imgMetaLoaded) await loadImageMeta();

  const list = Array.from(files).filter(f => f.type.startsWith('image/'));
  if (!list.length) return;

  let i = 0;
  for (const f of list) {
    i++;
    imgCount.textContent = `Обработка ${i}/${list.length}...`;
    try {
      const item = await loadImageFile(f);
      const dup = findDuplicate(item);
      item.duplicateInfo = dup;
      if (dup) await ensureDupThumb(dup);

      // Keep every existing gallery card visible. A duplicate is marked, not substituted
      // for or removed from the archive/session list. Duplicate candidates are not inserted
      // into Supabase, so the persistent image archive remains unchanged.
      if (!dup) await saveImageHash(item);
      images.unshift(item);
    } catch (e) {
      console.warn('Не удалось загрузить файл', f.name, e);
    }
  }
  renderImages();
}

async function recheckSessionDuplicates() {
  for (const item of images) {
    if (item.fromDb) continue;
    const dup = findDuplicate(item);
    item.duplicateInfo = dup;
    if (dup) await ensureDupThumb(dup);
  }
  if (!imgShowTrash) renderImages();
  else updateImgCount();
}

function renderImages() {
  updateImgCount();
  imgGrid.innerHTML = '';

  if (imgShowTrash) {
    deletedImages.forEach(row => {
      const card = document.createElement('div');
      card.className = 'img-card is-trash';
      const dims = (row.width && row.height) ? `${row.width}×${row.height}` : '';
      card.innerHTML = `
            <div class="img-stage">
              <span class="img-badge badge-trash"><svg class="button-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path stroke="none" d="M0 0h24v24H0z" fill="none" />
  <path d="M4 7l16 0" />
  <path d="M10 11l0 6" />
  <path d="M14 11l0 6" />
  <path d="M5 7l1 12a2 2 0 0 0 2 2h8a2 2 0 0 0 2 -2l1 -12" />
  <path d="M9 7v-3a1 1 0 0 1 1 -1h4a1 1 0 0 1 1 1v3" /></svg> В корзине</span>
              <img src="${row.thumb || ''}" alt="" loading="lazy" decoding="async" width="240" height="180">
            </div>
            <div class="img-info" style="flex-direction:column;align-items:flex-start;gap:6px;">
              <div class="img-name" title="${escapeHtml(row.name || '')}">${escapeHtml(row.name || 'без имени')}</div>
              <div>${dims ? dims + ' · ' : ''}Добавил: ${escapeHtml(memberDisplayName(row.added_by) || '—')}</div>
              <div style="color:var(--danger);">Удалено: ${row.deleted_at ? new Date(row.deleted_at).toLocaleString() : ''}</div>
              <div style="display:flex;gap:6px;margin-top:4px;">
                <button class="icon-btn restore-img-btn" data-id="${row.id}"><svg class="button-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path stroke="none" d="M0 0h24v24H0z" fill="none" />
  <path d="M9 14l-4 -4l4 -4" />
  <path d="M5 10h11a4 4 0 1 1 0 8h-1" /></svg> Восстановить</button>
                <button class="icon-btn btn-danger purge-img-btn" data-id="${row.id}"><svg class="button-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path stroke="none" d="M0 0h24v24H0z" fill="none" />
  <path d="M18 6l-12 12" />
  <path d="M6 6l12 12" /></svg> Навсегда</button>
              </div>
            </div>
          `;
      imgGrid.appendChild(card);
    });
    return;
  }

  const list = imgOnlyDup.checked ? images.filter(x => x.duplicateInfo) : images;

  list.forEach(item => {
    const card = document.createElement('div');
    const dup = item.duplicateInfo;
    card.className = 'img-card' + (dup ? ' is-dup' : '');

    const badgeClass = dup ? 'badge-dup' : (item.fromDb ? 'badge-db' : 'badge-ok');
    const badgeText = dup
      ? `⚠️ Дубликат ${dup.similarity}%`
      : (item.fromDb ? '🗄 В базе' : '✅ Уникально');

    const dupHtml = dup ? `
          <div class="dup-box">
            <div class="dup-box-row">
              ${dup.thumb ? `<img class="dup-thumb" src="${dup.thumb}" alt="" loading="lazy" decoding="async" width="64" height="64">` : ''}
              <div class="dup-box-text">
                <div><b>Совпадение ${dup.similarity}%</b> (${dup.type === 'db' ? 'из базы' : 'в этой партии'})</div>
                <div class="dup-name" title="${escapeHtml(dup.name || '')}">${escapeHtml(dup.name || 'без имени')}</div>
                <div>Добавил: ${escapeHtml(memberDisplayName(dup.added_by) || '—')}</div>
                <div>${dup.created_at ? new Date(dup.created_at).toLocaleString() : ''}</div>
              </div>
            </div>
          </div>
        ` : '';

    const dims = (item.width && item.height) ? `${item.width}×${item.height}` : '';

    card.innerHTML = `
          <div class="img-stage">
            <span class="img-badge ${badgeClass}">${badgeText}</span>
            <img src="${item.thumb || ''}" alt="" loading="lazy" decoding="async" width="240" height="180">
          </div>
          ${dupHtml}
          <div class="img-info">
            <span class="img-name" title="${escapeHtml(item.name)}">${escapeHtml(item.name)}</span>
            <span style="display:flex;gap:8px;align-items:center;">
              <span>${dims}</span>
              <button class="icon-btn btn-danger" data-act="remove" data-id="${item.id}" title="В корзину / убрать" aria-label="В корзину / убрать"><svg class="button-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path stroke="none" d="M0 0h24v24H0z" fill="none" />
  <path d="M18 6l-12 12" />
  <path d="M6 6l12 12" /></svg></button>
            </span>
          </div>
        `;
    imgGrid.appendChild(card);
  });
}

imgGrid.addEventListener('click', async (e) => {
  const btn = e.target.closest('button');
  if (!btn) return;
  const id = btn.dataset.id;
  const act = btn.dataset.act;

  if (btn.classList.contains('restore-img-btn')) {
    const { error } = await db.from('images').update({ deleted_at: null }).eq('id', id);
    if (error) { alert('Ошибка восстановления: ' + error.message); return; }
    await loadImageMeta();
    await loadDeletedImages();
    if (imgShowTrash) renderImages();
    else await resetArchiveAndLoad();
    return;
  }

  if (btn.classList.contains('purge-img-btn')) {
    if (!confirm('Удалить картинку из базы навсегда? Восстановить будет нельзя.')) return;
    const { error } = await db.from('images').delete().eq('id', id);
    if (error) { alert('Ошибка удаления: ' + error.message); return; }
    deletedImages = deletedImages.filter(r => r.id !== id);
    renderImages();
    return;
  }

  if (act !== 'remove') return;

  const item = images.find(x => x.id === id);
  if (!item) return;

  if (item.rowId) {
    if (!confirm('Переместить картинку в корзину? Она перестанет считаться дубликатом.')) return;
    const { error } = await db.from('images').update({ deleted_at: new Date().toISOString() }).eq('id', item.rowId);
    if (error) { alert('Ошибка удаления: ' + error.message); return; }
    dbImageMeta = dbImageMeta.filter(r => r.id !== item.rowId);
    thumbCache.delete(item.rowId);
    images = images.filter(x => x.id !== id && x.rowId !== item.rowId);
    imgDbCount.textContent = dbImageMeta.length;
    await loadDeletedImages();
    renderImages();
    return;
  }

  const dbId = item.duplicateInfo && item.duplicateInfo.dbId;
  images = images.filter(x => x.id !== id);
  if (dbId && !images.some(x => x.rowId === dbId)) {
    const { data } = await db
      .from('images')
      .select('id, name, phash, thumb, width, height, added_by, created_at')
      .eq('id', dbId)
      .maybeSingle();
    if (data) {
      thumbCache.set(data.id, data.thumb);
      images.unshift(rowToItem(data));
    }
  }
  renderImages();
});

dropzone.addEventListener('click', () => fileInput.click());
fileInput.addEventListener('change', (e) => {
  addFiles(e.target.files);
  fileInput.value = '';
});

['dragenter', 'dragover'].forEach(ev => {
  dropzone.addEventListener(ev, (e) => { e.preventDefault(); dropzone.classList.add('dragover'); });
});
['dragleave', 'drop'].forEach(ev => {
  dropzone.addEventListener(ev, (e) => { e.preventDefault(); dropzone.classList.remove('dragover'); });
});
dropzone.addEventListener('drop', (e) => {
  if (e.dataTransfer && e.dataTransfer.files) addFiles(e.dataTransfer.files);
});

window.addEventListener('dragover', e => e.preventDefault());
window.addEventListener('drop', e => e.preventDefault());

window.addEventListener('paste', (e) => {
  if (currentTab !== 'images') return;
  if (document.getElementById('settingsModal').classList.contains('open')) return;
  const tag = (document.activeElement && document.activeElement.tagName) || '';
  if (['INPUT', 'TEXTAREA', 'SELECT'].includes(tag)) return;

  const items = e.clipboardData && e.clipboardData.items;
  if (!items) return;
  const files = [];
  for (const it of items) {
    if (it.type && it.type.startsWith('image/')) {
      const f = it.getAsFile();
      if (f) files.push(f);
    }
  }
  if (files.length) {
    e.preventDefault();
    addFiles(files);
  }
});

imgOnlyDup.addEventListener('change', renderImages);

imgTrashToggle.addEventListener('click', async () => {
  imgShowTrash = !imgShowTrash;
  imgTrashToggle.classList.toggle('btn-primary', imgShowTrash);
  if (imgShowTrash) {
    await loadDeletedImages();
    renderImages();
  } else {
    await loadDeletedImages();
    await resetArchiveAndLoad();
  }
});

imgLoadMoreBtn.addEventListener('click', () => {
  loadArchivePage();
});

refreshHashesBtn.addEventListener('click', async () => {
  refreshHashesBtn.disabled = true;
  try {
    const refreshed = await loadImageMeta();
    if (!refreshed) {
      alert('Не удалось обновить отпечатки из Supabase. Проверьте соединение и попробуйте ещё раз. Старые данные не изменены.');
      return;
    }
    const trashRefreshed = await loadDeletedImages();
    if (!trashRefreshed) {
      alert('Не удалось обновить корзину из Supabase. Старые данные сохранены.');
      return;
    }
    if (imgShowTrash) { renderImages(); return; }
    const archiveRefreshed = await resetArchiveAndLoad();
    if (!archiveRefreshed) {
      alert('Отпечатки обновлены, но архив фотографий загрузить не удалось. Повторите обновление.');
      return;
    }
    await recheckSessionDuplicates();
  } finally {
    refreshHashesBtn.disabled = false;
  }
});

const clearImageCacheBtn = document.getElementById('clearImageCacheBtn');
if (clearImageCacheBtn) {
  clearImageCacheBtn.addEventListener('click', async () => {
    const confirmed = confirm('Очистить только локальный кэш миниатюр и отпечатков? Изображения и записи в Supabase останутся нетронутыми.');
    if (!confirmed) return;
    const cleared = await clearLocalImageCache();
    if (cleared) {
      thumbCache.clear();
      // Reload the currently visible archive from Supabase; no image records are deleted.
      if (!imgShowTrash) await resetArchiveAndLoad();
      await updateImageCacheStatus();
      alert('Локальный кэш очищен. Изображения в базе не затронуты.');
    } else {
      alert('Не удалось очистить локальный кэш. Данные в базе не затронуты.');
    }
  });
}

// ================= НАСТРОЙКИ И СТАТИСТИКА =================
const modal = document.getElementById('settingsModal');
const cfgTitle = document.getElementById('cfgTitle');
const cfgSubtitle = document.getElementById('cfgSubtitle');
const cfgMembers = document.getElementById('cfgMembers');
const cfgTheme = document.getElementById('cfgTheme');
const cfgDensity = document.getElementById('cfgDensity');
const cfgPalette = document.getElementById('cfgPalette');
const paletteButtons = [...document.querySelectorAll('.theme-swatch')];
function showPalette(palette) {
  cfgPalette.value = palette;
  document.documentElement.dataset.palette = palette;
  paletteButtons.forEach(b => b.setAttribute('aria-pressed', String(b.dataset.palette === palette)));
}
paletteButtons.forEach(b => b.addEventListener('click', () => showPalette(b.dataset.palette)));
cfgTheme.addEventListener('change', () => { document.documentElement.dataset.theme = cfgTheme.value; });
const cfgThreshold = document.getElementById('cfgThreshold');
const cfgThresholdVal = document.getElementById('cfgThresholdVal');
const cfgThresholdPct = document.getElementById('cfgThresholdPct');
const dbStatsContent = document.getElementById('dbStatsContent');

function updateThresholdLabel() {
  const t = Number(cfgThreshold.value);
  cfgThresholdVal.textContent = t;
  const minPct = Math.round((64 - t) / 64 * 100);
  cfgThresholdPct.textContent = `(совпадение от ~${minPct}%)`;
}
cfgThreshold.addEventListener('input', updateThresholdLabel);

function estimateDbUsage() {
  const activeLinks = allLinks.filter(x => !x.deleted_at).length;
  const trashLinks = allLinks.filter(x => !!x.deleted_at).length;
  const activeImgs = dbImageMeta.length;
  const trashImgs = deletedImages.length;

  const thumbs = [...thumbCache.values()];
  const avgThumbBytes = thumbs.length
    ? thumbs.reduce((s, t) => s + Math.round((t || '').length * 0.75), 0) / thumbs.length
    : 3000;

  let trashThumbBytes = 0;
  deletedImages.forEach(r => { if (r.thumb) trashThumbBytes += Math.round(r.thumb.length * 0.75); });

  const thumbBytes = activeImgs * avgThumbBytes + trashThumbBytes;
  const linksBytes = (activeLinks + trashLinks) * 350;
  const imgOverhead = (activeImgs + trashImgs) * 250;
  const totalBytes = thumbBytes + linksBytes + imgOverhead;
  const totalMb = totalBytes / (1024 * 1024);
  const limitMb = 500;
  const pct = (totalMb / limitMb * 100);

  dbStatsContent.innerHTML = `
        <div>Ссылок: <b>${activeLinks}</b> (в корзине: <b>${trashLinks}</b>)</div>
        <div>Картинок: <b>${activeImgs}</b> (в корзине: <b>${trashImgs}</b>)</div>
        <div>Занято миниатюрами и отпечатками: <b>${totalMb < 0.01 ? (totalBytes / 1024).toFixed(1) + ' КБ' : totalMb.toFixed(2) + ' МБ'}</b></div>
        <div style="color:var(--muted);">Бесплатный лимит БД: 500 МБ (использовано ~${pct < 0.01 ? '0.00' : pct.toFixed(2)}%)</div>
      `;
}

async function refreshDbStats() {
  dbStatsContent.textContent = 'Подсчёт...';
  if (!allLinks.length) await loadLinks();
  if (!imgMetaLoaded) await loadImageMeta();
  await loadDeletedImages();
  estimateDbUsage();
}

document.getElementById('settingsBtn').addEventListener('click', async () => {
  cfgTitle.value = settings.title;
  cfgSubtitle.value = settings.subtitle;
  cfgMembers.value = settings.members.join(', ');
  document.getElementById('settingsOwnerName').textContent = memberDisplayName(settings.currentUser);
  document.getElementById('cfgSort').value = sortSelect.value;
  cfgTheme.value = settings.theme;
  cfgDensity.value = settings.density;
  showPalette(settings.palette);
  cfgThreshold.value = settings.threshold;
  updateThresholdLabel();
  modal.classList.add('open');
  document.getElementById('cfgTheme').focus();
  await refreshDbStats();
});

document.getElementById('closeSettings').addEventListener('click', () => {
  settings.title = cfgTitle.value.trim() || defaults.title;
  settings.subtitle = cfgSubtitle.value.trim() || defaults.subtitle;
  const members = cfgMembers.value.split(',').map(s => s.trim()).filter(Boolean);
  settings.members = members.length ? members : [...defaults.members];
  if (!settings.members.includes(settings.currentUser)) settings.currentUser = settings.members[0];
  sortSelect.value = document.getElementById('cfgSort').value;
  settings.theme = cfgTheme.value;
  settings.density = cfgDensity.value;
  settings.palette = cfgPalette.value;
  settings.threshold = Number(cfgThreshold.value);

  applySettings();
  render();

  recheckSessionDuplicates();

  modal.classList.remove('open');
  document.getElementById('settingsBtn').focus();
});

function cancelSettings() {
  document.documentElement.dataset.theme = settings.theme;
  document.documentElement.dataset.palette = settings.palette;
  modal.classList.remove('open');
  document.getElementById('settingsBtn').focus();
}
document.getElementById('cancelSettings').addEventListener('click', cancelSettings);
modal.addEventListener('click', e => { if (e.target === modal) cancelSettings(); });
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && modal.classList.contains('open')) cancelSettings();
  if (e.key === 'Tab' && modal.classList.contains('open')) {
    const controls = [...modal.querySelectorAll('button, input, select, summary')]
      .filter(el => !el.disabled && el.getClientRects().length);
    if (!controls.length) return;
    if (e.shiftKey && document.activeElement === controls[0]) {
      e.preventDefault();
      controls[controls.length - 1].focus();
    } else if (!e.shiftKey && document.activeElement === controls[controls.length - 1]) {
      e.preventDefault();
      controls[0].focus();
    }
  }
});

document.getElementById('refreshBtn').addEventListener('click', () => {
  loadLinks();
  showMessage('Список обновлён.', 'ok');
});

// ================= ПРОВЕРКА УНИКАЛЬНОСТИ (Яндекс + Google) =================
const UQ_PAGE_SRC = 'img-uniq-page';
const UQ_EXT_SRC = 'img-uniq-ext';
const UQ_HIST_KEY = 'lt_uniq_history';
const UQ_HIST_MAX = 30;
const UQ_BATCH_MAX = 30;
const UQ_BATCH_PAUSE_MS = 3000;
const UQ_BATCH_WAIT_MS = 20000;

const uqEl = {
  banner: document.getElementById('uniqBanner'),
  extStatus: document.getElementById('uniqExtStatus'),
  dropzone: document.getElementById('uniqDropzone'),
  fileInput: document.getElementById('uniqFileInput'),
  urlInput: document.getElementById('uniqUrlInput'),
  urlBtn: document.getElementById('uniqUrlBtn'),
  batchCard: document.getElementById('uniqBatchCard'),
  batchSummary: document.getElementById('uniqBatchSummary'),
  batchStatus: document.getElementById('uniqBatchStatus'),
  batchBar: document.getElementById('uniqBatchBar'),
  batchBody: document.getElementById('uniqBatchBody'),
  batchStop: document.getElementById('uniqBatchStop'),
  batchCsv: document.getElementById('uniqBatchCsv'),
  resultCard: document.getElementById('uniqResultCard'),
  preview: document.getElementById('uniqPreview'),
  meta: document.getElementById('uniqMeta'),
  badge: document.getElementById('uniqBadge'),
  text: document.getElementById('uniqVerdictText'),
  chipYandex: document.getElementById('uniqChipYandex'),
  chipGoogle: document.getElementById('uniqChipGoogle'),
  openBoth: document.getElementById('uniqOpenBoth'),
  repeat: document.getElementById('uniqRepeat'),
  history: document.getElementById('uniqHistory'),
  historyEmpty: document.getElementById('uniqHistoryEmpty'),
  historyClear: document.getElementById('uniqHistoryClear'),
  panels: {
    yandex: {
      dot: document.getElementById('uniqYandexDot'),
      note: document.getElementById('uniqYandexNote'),
      frame: document.getElementById('uniqYandexFrame'),
      stub: document.getElementById('uniqYandexStub'),
      open: document.getElementById('uniqYandexOpen'),
      reload: document.getElementById('uniqYandexReload')
    },
    google: {
      dot: document.getElementById('uniqGoogleDot'),
      note: document.getElementById('uniqGoogleNote'),
      frame: document.getElementById('uniqGoogleFrame'),
      stub: document.getElementById('uniqGoogleStub'),
      open: document.getElementById('uniqGoogleOpen'),
      reload: document.getElementById('uniqGoogleReload')
    }
  }
};

const uq = {
  inited: false,
  ext: false,
  extVersion: '',
  reqSeq: 0,
  cur: null,
  timer: null,
  history: [],
  batch: null
};

function uniqInit() {
  if (uq.inited) return;
  uq.inited = true;
  uq.history = uniqLoadHistory();
  uniqBind();
  uniqRenderHistory();
  uniqPingExt(0);
}

function uniqPingExt(attempt) {
  window.postMessage({ source: UQ_PAGE_SRC, type: 'hello' }, '*');
  if (attempt >= 6) uniqSetExtStatus(true);
  if (attempt < 10) {
    setTimeout(() => { if (!uq.ext) uniqPingExt(attempt + 1); }, 500);
  }
}

function uniqSetExtStatus(final) {
  if (!uqEl.extStatus) return;
  if (uq.ext) {
    uqEl.extStatus.textContent = 'Расширение подключено · v' + (uq.extVersion || '1.0.0');
    uqEl.extStatus.className = 'uniq-chip is-ok';
    uqEl.banner.style.display = 'none';
    return;
  }
  if (!final) return;
  uqEl.extStatus.textContent = 'Расширение не найдено';
  uqEl.extStatus.className = 'uniq-chip is-bad';
  uqEl.banner.style.display = 'flex';
}

window.addEventListener('message', (event) => {
  if (event.source !== window) return;
  const d = event.data;
  if (!d || d.source !== UQ_EXT_SRC) return;

  if (d.type === 'hello') {
    if (!uq.ext) {
      uq.ext = true;
      uq.extVersion = d.version || '';
      uniqSetExtStatus();
    }
    return;
  }
  if (d.type === 'check-result') { uniqOnCheckResult(d); return; }
  if (d.type === 'verdict') { uniqOnVerdict(d); }
});

function uniqBind() {
  uqEl.dropzone.addEventListener('click', () => {
    if (uq.batch && uq.batch.active) {
      uniqToast('Пакетная проверка уже идёт — дождитесь окончания или остановите её.');
      return;
    }
    uqEl.fileInput.click();
  });

  uqEl.fileInput.addEventListener('change', (e) => {
    const files = e.target.files ? Array.from(e.target.files) : [];
    uqEl.fileInput.value = '';
    if (files.length) uniqHandleFiles(files);
  });

  ['dragenter', 'dragover'].forEach(ev => {
    uqEl.dropzone.addEventListener(ev, (e) => { e.preventDefault(); uqEl.dropzone.classList.add('dragover'); });
  });
  ['dragleave', 'drop'].forEach(ev => {
    uqEl.dropzone.addEventListener(ev, (e) => { e.preventDefault(); uqEl.dropzone.classList.remove('dragover'); });
  });
  uqEl.dropzone.addEventListener('drop', (e) => {
    e.stopPropagation();
    const files = e.dataTransfer && e.dataTransfer.files ? Array.from(e.dataTransfer.files) : [];
    if (files.length) uniqHandleFiles(files);
  });

  uqEl.urlBtn.addEventListener('click', () => uniqCheckUrl(uqEl.urlInput.value));
  uqEl.urlInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') uniqCheckUrl(uqEl.urlInput.value);
  });

  uqEl.repeat.addEventListener('click', () => {
    if (uq.batch && uq.batch.active) {
      uniqToast('Дождитесь окончания пакетной проверки или остановите её.');
      return;
    }
    if (!uq.cur) return;
    if (uq.cur.source === 'url' && uq.cur.sourceUrl) {
      uniqCheckUrl(uq.cur.sourceUrl, true);
      return;
    }
    if (!uq.cur.dataUrl) {
      uniqToast('Файл не сохранён в истории — перетащите его снова.');
      return;
    }
    uniqSendCheck();
  });

  uqEl.openBoth.addEventListener('click', uniqOpenBoth);

  uqEl.batchStop.addEventListener('click', () => {
    if (!uq.batch || !uq.batch.active) return;
    uq.batch.stopRequested = true;
    uniqRenderBatch();
  });

  uqEl.batchCsv.addEventListener('click', uniqBatchDownloadCsv);

  uqEl.batchBody.addEventListener('click', (e) => {
    const btn = e.target && e.target.closest ? e.target.closest('[data-batch-show]') : null;
    if (!btn) return;
    if (uq.batch && uq.batch.active) return;
    const id = btn.getAttribute('data-batch-show');
    const item = uq.batch ? uq.batch.items.find(x => x.id === id) : null;
    if (!item || item.status !== 'done') return;
    if (uniqRestore(item)) {
      uniqToast('Показал «' + (item.name || 'картинку') + '» в панелях.');
      uqEl.resultCard.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  });

  ['yandex', 'google'].forEach(engine => {
    const p = uqEl.panels[engine];
    p.reload.addEventListener('click', () => {
      if (uq.batch && uq.batch.active) {
        uniqToast('Дождитесь окончания пакетной проверки или остановите её.');
        return;
      }
      const src = p.frame.getAttribute('src');
      if (!src) return;
      if (uq.cur && uq.cur[engine]) {
        if (engine === 'google') {
          uq.cur[engine].exact = null;
          uq.cur[engine].blocked = null;
        } else {
          uq.cur[engine].dups = null;
          uq.cur[engine].sites = null;
          uq.cur[engine].notFound = false;
        }
      }
      const targetCur = uq.cur;
      p.frame.removeAttribute('src');
      p.dot.className = 'uniq-panel-dot';
      p.note.textContent = 'загружаю…';
      setTimeout(() => {
        if (!uq.cur || uq.cur !== targetCur) return;
        uniqPanelLoad(engine, src);
        uniqRenderStatus();
      }, 80);
    });
    p.frame.addEventListener('load', () => {
      const src = p.frame.getAttribute('src');
      if (!src) return;
      p.note.textContent = src.indexOf('about:blank') === 0 ? '' : 'выдача открыта';
    });
  });

  uqEl.historyClear.addEventListener('click', () => {
    uq.history = [];
    try { localStorage.removeItem(UQ_HIST_KEY); } catch (e) { /* ignore */ }
    uniqRenderHistory();
  });

  window.addEventListener('paste', (e) => {
    if (currentTab !== 'uniq') return;
    if (document.getElementById('settingsModal').classList.contains('open')) return;
    const tag = (document.activeElement && document.activeElement.tagName) || '';
    if (['INPUT', 'TEXTAREA', 'SELECT'].includes(tag)) return;
    const items = e.clipboardData && e.clipboardData.items;
    if (!items) return;
    const files = [];
    for (const it of items) {
      if (it.type && it.type.indexOf('image/') === 0) {
        const file = it.getAsFile();
        if (file) files.push(file);
      }
    }
    if (files.length) {
      e.preventDefault();
      uniqHandleFiles(files);
    }
  });

  window.addEventListener('dragover', (e) => {
    if (currentTab !== 'uniq') return;
    if (document.getElementById('settingsModal').classList.contains('open')) return;
    e.preventDefault();
  });

  window.addEventListener('drop', (e) => {
    if (currentTab !== 'uniq') return;
    if (document.getElementById('settingsModal').classList.contains('open')) return;
    e.preventDefault();
    const files = e.dataTransfer && e.dataTransfer.files ? Array.from(e.dataTransfer.files) : [];
    if (files.length) uniqHandleFiles(files);
  });
}

/* ---------- подготовка файла ---------- */

async function uniqPrepare(file) {
  try {
    const processed = await processImageInWorker(file, {
      thumbSize: 160,
      maxSide: 1800,
      resizeThreshold: 3.5 * 1024 * 1024
    });
    const dataUrl = processed.resizedBlob
      ? await blobToDataUrl(processed.resizedBlob)
      : await blobToDataUrl(file);
    return {
      dataUrl,
      thumb: await blobToDataUrl(processed.thumbBlob),
      width: processed.width,
      height: processed.height,
      size: file.size || 0,
      name: file.name || 'image.jpg'
    };
  } catch (_) {
    // Legacy path is retained for browsers where Worker/OffscreenCanvas is unavailable.
    return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('файл не читается'));
    reader.onload = () => {
      const original = String(reader.result || '');
      const img = new Image();
      img.onerror = () => reject(new Error('файл повреждён или это не картинка'));
      img.onload = () => {
        const w = img.naturalWidth;
        const h = img.naturalHeight;
        const maxSide = 1800;
        const needResize = Math.max(w, h) > maxSide || (file.size || 0) > 3.5 * 1024 * 1024;
        let dataUrl = original;

        if (needResize && w && h) {
          const k = Math.min(1, maxSide / Math.max(w, h));
          const cw = Math.max(1, Math.round(w * k));
          const ch = Math.max(1, Math.round(h * k));
          const canvas = document.createElement('canvas');
          canvas.width = cw;
          canvas.height = ch;
          const ctx = canvas.getContext('2d');
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, cw, ch);
          ctx.drawImage(img, 0, 0, cw, ch);
          dataUrl = canvas.toDataURL('image/jpeg', 0.92);
        }

        resolve({
          dataUrl: dataUrl,
          thumb: makeThumb(img, 160),
          width: w,
          height: h,
          size: file.size || 0,
          name: file.name || 'image.jpg'
        });
      };
      img.src = original;
    };
    reader.readAsDataURL(file);
    });
  }
}

function uniqHandleFiles(files) {
  const all = Array.from(files || []);
  let list = all.filter(f => f && /^image\//.test(f.type || ''));
  const skipped = all.length - list.length;
  if (!list.length) {
    uniqToast('Среди файлов нет картинок.');
    return;
  }
  if (uq.batch && uq.batch.active) {
    uniqToast('Пакетная проверка уже идёт — дождитесь окончания или остановите её.');
    return;
  }
  if (skipped) uniqToast('Пропустил файлов не-картинок: ' + skipped + '.');
  if (list.length > UQ_BATCH_MAX) {
    list = list.slice(0, UQ_BATCH_MAX);
    uniqToast('За раз можно до ' + UQ_BATCH_MAX + ' картинок — взял первые ' + UQ_BATCH_MAX + '.');
  }
  if (list.length === 1) {
    uniqHandleFile(list[0]);
    return;
  }
  uniqStartBatch(list);
}

function uniqCloseBatchView() {
  if (uq.batch && uq.batch.active) return false;
  uq.batch = null;
  if (uqEl.batchCard) uqEl.batchCard.style.display = 'none';
  return true;
}

async function uniqHandleFile(file) {
  if (!file || !/^image\//.test(file.type || '')) {
    uniqToast('Это не картинка.');
    return;
  }
  if (uq.batch && uq.batch.active) {
    uniqToast('Пакетная проверка уже идёт — дождитесь окончания или остановите её.');
    return;
  }
  uniqCloseBatchView();

  let info;
  try {
    info = await uniqPrepare(file);
  } catch (err) {
    uniqToast('Не удалось прочитать картинку: ' + ((err && err.message) || err));
    return;
  }

  uq.cur = {
    id: 'u' + Date.now().toString(36),
    source: 'file',
    name: info.name,
    dataUrl: info.dataUrl,
    thumb: info.thumb,
    width: info.width,
    height: info.height,
    size: info.size,
    startedAt: Date.now(),
    reqId: null,
    saved: false,
    yandex: { url: '', state: 'idle', sites: null, dups: null, notFound: false },
    google: { url: '', state: 'idle', exact: null, blocked: null }
  };

  uniqRenderPreview();
  uqEl.resultCard.style.display = 'block';
  uqEl.resultCard.scrollIntoView({ behavior: 'smooth', block: 'start' });

  if (!uq.ext) {
    uniqPanelStub('yandex', 'Нужно расширение — без него сайт не может отправить файл в Яндекс.');
    uniqPanelStub('google', 'Нужно расширение — без него сайт не может отправить файл в Google.');
    uniqSetBadge('unknown', 'Нужно расширение');
    uqEl.text.innerHTML = 'Файл выбран, но отправить его в поисковики может только расширение. Инструкция — в жёлтом блоке выше.';
    uqEl.chipYandex.className = 'uniq-chip';
    uqEl.chipYandex.textContent = 'Яндекс: не отправлено';
    uqEl.chipGoogle.className = 'uniq-chip';
    uqEl.chipGoogle.textContent = 'Google: не отправлено';
    uqEl.banner.style.display = 'flex';
    return;
  }

  uniqSendCheck();
}

/* ---------- пакетная проверка ---------- */

async function uniqStartBatch(files) {
  if (uq.batch && uq.batch.active) {
    uniqToast('Пакетная проверка уже идёт.');
    return;
  }
  if (!uq.ext) {
    uqEl.banner.style.display = 'flex';
    uniqToast('Для пакетной проверки файлов нужно расширение — инструкция в жёлтом блоке выше.');
    return;
  }

  const list = Array.from(files || []).filter(f => f && /^image\//.test(f.type || ''));
  if (!list.length) {
    uniqToast('Среди файлов нет картинок.');
    return;
  }

  const runId = 'b' + Date.now().toString(36);
  const base = Date.now().toString(36);
  const items = list.map((file, i) => ({
    id: 'ub_' + base + '_' + i,
    source: 'file',
    file: file,
    name: file.name || ('картинка-' + (i + 1) + '.jpg'),
    status: 'pending',
    stage: '',
    thumb: '',
    dataUrl: '',
    width: 0,
    height: 0,
    size: file.size || 0,
    verdict: '',
    dups: null,
    sites: null,
    notFound: false,
    exact: null,
    blocked: null,
    yandexUrl: '',
    googleUrl: '',
    yandexError: '',
    googleError: '',
    error: ''
  }));

  uq.batch = {
    runId: runId,
    active: true,
    stopRequested: false,
    items: items,
    total: items.length,
    currentIndex: -1,
    pauseUntil: 0,
    startedAt: Date.now()
  };

  // Убираем старую одиночную проверку и старые панели, чтобы не мешали.
  clearTimeout(uq.timer);
  uq.cur = null;
  uqEl.resultCard.style.display = 'none';
  ['yandex', 'google'].forEach(engine => {
    const p = uqEl.panels[engine];
    clearTimeout(p.hintTimer);
    p.frame.hidden = true;
    p.frame.removeAttribute('src');
    p.stub.hidden = false;
    p.open.style.display = 'none';
    p.dot.className = 'uniq-panel-dot';
    p.note.textContent = '';
  });

  uqEl.batchCard.style.display = '';
  uniqRenderBatch();
  uqEl.batchCard.scrollIntoView({ behavior: 'smooth', block: 'start' });

  try {
    for (let i = 0; i < items.length; i++) {
      if (!uq.batch || uq.batch.runId !== runId) return;
      const item = items[i];
      if (uq.batch.stopRequested) {
        item.status = 'stopped';
        uniqRenderBatch();
        break;
      }

      uq.batch.currentIndex = i;
      uq.batch.pauseUntil = 0;
      item.status = 'checking';
      item.stage = 'prepare';
      uniqRenderBatch();

      let info;
      try {
        info = await uniqPrepare(item.file);
      } catch (err) {
        item.status = 'error';
        item.verdict = 'error';
        item.stage = '';
        item.error = 'Не удалось прочитать картинку: ' + ((err && err.message) || err);
        item.yandexError = item.error;
        item.googleError = item.error;
        uq.batch.currentIndex = -1;
        uniqRenderBatch();
        continue;
      }
      if (!uq.batch || uq.batch.runId !== runId) return;
      if (uq.batch.stopRequested) {
        item.status = 'stopped';
        item.stage = '';
        uniqRenderBatch();
        break;
      }

      item.thumb = info.thumb;
      item.dataUrl = info.dataUrl;
      item.width = info.width;
      item.height = info.height;
      item.size = info.size;
      item.name = info.name || item.name;

      uq.cur = {
        id: item.id,
        source: 'file',
        name: item.name,
        dataUrl: item.dataUrl,
        thumb: item.thumb,
        width: item.width,
        height: item.height,
        size: item.size,
        startedAt: Date.now(),
        reqId: null,
        saved: false,
        yandex: { url: '', state: 'idle', sites: null, dups: null, notFound: false },
        google: { url: '', state: 'idle', exact: null, blocked: null }
      };

      uniqRenderPreview();
      uqEl.resultCard.style.display = 'block';
      item.stage = 'check';
      uniqRenderBatch();

      uniqSendCheck();
      await uniqBatchWaitForItem(runId);
      if (!uq.batch || uq.batch.runId !== runId) return;

      const c = uq.cur;
      if (c) {
        const y = c.yandex;
        const g = c.google;
        const yAnswered = typeof y.dups === 'number' || y.notFound === true;
        const gAnswered = typeof g.exact === 'boolean' || !!g.blocked;
        if (!yAnswered && y.state !== 'error') {
          y.state = 'error';
          y.error = 'Яндекс не ответил за отведённое время.';
        }
        if (!gAnswered && g.state !== 'error') {
          g.state = 'error';
          g.error = 'Google не ответил за отведённое время.';
        }
        uniqRenderStatus();
        uniqSaveHistoryIfDone();

        item.status = 'done';
        item.stage = '';
        item.verdict = uniqVerdictKind();
        item.dups = typeof y.dups === 'number' ? y.dups : null;
        item.sites = typeof y.sites === 'number' ? y.sites : null;
        item.notFound = y.notFound === true;
        item.exact = typeof g.exact === 'boolean' ? g.exact : null;
        item.blocked = g.blocked || null;
        item.yandexUrl = y.url || '';
        item.googleUrl = g.url || '';
        item.yandexError = y.state === 'error' ? (y.error || 'Ошибка Яндекса') : '';
        item.googleError = g.state === 'error' ? (g.error || 'Ошибка Google') : '';
      } else {
        item.status = 'error';
        item.verdict = 'error';
        item.error = 'Проверка прервалась.';
      }

      uq.batch.currentIndex = -1;
      uniqRenderBatch();

      if (uq.batch.stopRequested) break;

      if (i < items.length - 1) {
        uq.batch.currentIndex = i + 1;
        uq.batch.pauseUntil = Date.now() + UQ_BATCH_PAUSE_MS;
        uniqRenderBatch();
        await uniqBatchPause(UQ_BATCH_PAUSE_MS, runId);
        if (!uq.batch || uq.batch.runId !== runId) return;
        uq.batch.currentIndex = -1;
        uq.batch.pauseUntil = 0;
        if (uq.batch.stopRequested) break;
        uniqRenderBatch();
      }
    }
  } finally {
    if (uq.batch && uq.batch.runId === runId) {
      items.forEach(it => {
        if (it.status === 'pending' || it.status === 'checking') it.status = 'stopped';
      });
      uq.batch.active = false;
      uq.batch.currentIndex = -1;
      uq.batch.pauseUntil = 0;
      uq.batch.finishedAt = Date.now();
      uniqRenderBatch();
      const counts = uniqBatchCounts();
      const wasStopped = uq.batch.stopRequested && counts.stopped > 0;
      uniqToast((wasStopped ? 'Пакет остановлен' : 'Пакет готов') + ': ' +
        counts.checked + ' из ' + items.length + ' · ' + uniqBatchSummaryText());
      uqEl.batchCard.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }
}

function uniqBatchWaitForItem(runId) {
  return new Promise(resolve => {
    const start = Date.now();
    let arrivedAt = 0;
    const tick = () => {
      if (!uq.batch || uq.batch.runId !== runId || !uq.cur) { resolve(); return; }
      const c = uq.cur;
      const arrived = c.yandex.state !== 'loading' && c.google.state !== 'loading';
      if (arrived && !arrivedAt) arrivedAt = Date.now();
      const yDone = typeof c.yandex.dups === 'number' || c.yandex.notFound === true || c.yandex.state === 'error';
      const gDone = typeof c.google.exact === 'boolean' || !!c.google.blocked ||
        c.google.state === 'error' || c.google.state === 'blocked';
      if (yDone && gDone) { resolve(); return; }
      if (arrivedAt && Date.now() - arrivedAt >= UQ_BATCH_WAIT_MS) { resolve(); return; }
      if (!arrivedAt && Date.now() - start >= 35000) { resolve(); return; }
      setTimeout(tick, 200);
    };
    tick();
  });
}

function uniqBatchPause(ms, runId) {
  return new Promise(resolve => {
    const until = Date.now() + ms;
    const tick = () => {
      if (!uq.batch || uq.batch.runId !== runId || uq.batch.stopRequested || Date.now() >= until) {
        resolve();
        return;
      }
      setTimeout(tick, 150);
    };
    tick();
  });
}

function uniqBatchCounts() {
  const c = { total: 0, checked: 0, copies: 0, unique: 0, unknown: 0, error: 0, pending: 0, stopped: 0 };
  const items = (uq.batch && uq.batch.items) || [];
  c.total = items.length;
  items.forEach(it => {
    if (it.status === 'done') {
      c.checked++;
      if (it.verdict === 'copies') c.copies++;
      else if (it.verdict === 'unique') c.unique++;
      else if (it.verdict === 'error') c.error++;
      else c.unknown++;
    } else if (it.status === 'error') {
      c.checked++;
      c.error++;
    } else if (it.status === 'stopped') {
      c.stopped++;
    } else {
      c.pending++;
    }
  });
  return c;
}

function uniqBatchSummaryText() {
  const c = uniqBatchCounts();
  const parts = [];
  if (c.unique) parts.push('уникальных: ' + c.unique);
  if (c.copies) parts.push('с копиями: ' + c.copies);
  if (c.unknown) parts.push('неясно: ' + c.unknown);
  if (c.error) parts.push('ошибок: ' + c.error);
  if (c.pending) parts.push('осталось: ' + c.pending);
  if (c.stopped) parts.push('остановлено: ' + c.stopped);
  return parts.join(' · ') || 'нет данных';
}

function uniqRenderBatch() {
  const b = uq.batch;
  if (!uqEl.batchCard) return;
  if (!b || !b.items || !b.items.length) {
    uqEl.batchCard.style.display = 'none';
    return;
  }
  uqEl.batchCard.style.display = '';
  const c = uniqBatchCounts();

  const fullyStopped = b.stopRequested && c.stopped > 0;
  let head = '';
  if (b.active) head = 'Проверено ' + c.checked + ' из ' + c.total;
  else if (fullyStopped) head = 'Остановлено: проверено ' + c.checked + ' из ' + c.total;
  else head = 'Готово: проверено ' + c.checked + ' из ' + c.total;
  uqEl.batchSummary.textContent = head + ' · ' + uniqBatchSummaryText();

  let status = '';
  if (b.active) {
    const idx = b.currentIndex;
    if (b.pauseUntil && Date.now() < b.pauseUntil) {
      status = 'Пауза ' + (UQ_BATCH_PAUSE_MS / 1000) + ' с — чтобы не провоцировать капчу Google. Дальше: ' +
        (idx + 1) + ' из ' + c.total + '.';
    } else if (idx >= 0 && idx < b.items.length) {
      const it = b.items[idx];
      status = 'Сейчас ' + (idx + 1) + ' из ' + c.total + ': ' + (it.name || 'картинка') +
        (it.stage === 'prepare' ? ' — читаю файл…' : ' — проверяю Яндекс и Google…');
    } else {
      status = 'Проверяю…';
    }
    if (b.stopRequested) status += ' Остановлю после текущей картинки.';
  } else if (fullyStopped) {
    status = 'Очередь остановлена. У готовых строк нажмите «Показать», чтобы открыть их в панелях.';
  } else {
    status = 'Все картинки проверены. У любой строки можно нажать «Показать» или скачать таблицу в CSV.';
  }
  uqEl.batchStatus.textContent = status;

  const progress = c.total ? Math.round(((c.checked + c.stopped) / c.total) * 100) : 0;
  uqEl.batchBar.style.width = progress + '%';

  uqEl.batchStop.style.display = b.active ? '' : 'none';
  uqEl.batchStop.disabled = !!b.stopRequested;
  uqEl.batchStop.textContent = b.stopRequested ? 'Останавливаю…' : 'Остановить после текущей';
  uqEl.batchCsv.disabled = c.checked === 0;

  uqEl.batchBody.innerHTML = b.items.map((it, i) => uniqBatchRowHtml(it, i, b)).join('');
}

function uniqBatchRowHtml(it, i, b) {
  const current = !!(b && b.active && b.currentIndex === i);
  const thumb = it.thumb
    ? '<img class="uniq-batch-thumb" alt="" src="' + uniqEsc(it.thumb) + '">'
    : '<div class="uniq-batch-thumb"></div>';

  let verdict = '';
  if (it.status === 'pending') {
    verdict = '<span class="uniq-bv">в очереди</span>';
  } else if (it.status === 'stopped') {
    verdict = '<span class="uniq-bv">—</span>';
  } else if (it.status === 'checking') {
    verdict = '<span class="uniq-bv is-pending">' + (it.stage === 'prepare' ? 'читаю…' : 'проверяю…') + '</span>';
  } else {
    const labels = { copies: 'ЕСТЬ КОПИИ', unique: 'УНИКАЛЬНО', unknown: 'НЕЯСНО', error: 'ОШИБКА' };
    const cls = { copies: ' is-copies', unique: ' is-unique', unknown: '', error: ' is-error' };
    verdict = '<span class="uniq-bv' + (cls[it.verdict] || '') + '">' + (labels[it.verdict] || 'НЕЯСНО') + '</span>';
  }

  let action = '';
  if (!b.active && it.status === 'done') {
    action = '<button class="uniq-batch-show" type="button" data-batch-show="' + uniqEsc(it.id) + '">Показать</button>';
  }

  return '<tr class="uniq-batch-row' + (current ? ' is-current' : '') + '">' +
    '<td class="uniq-batch-num">' + (i + 1) + '</td>' +
    '<td>' + thumb + '</td>' +
    '<td class="uniq-batch-file" title="' + uniqEsc(it.name) + '">' + uniqEsc(it.name) + '</td>' +
    '<td>' + verdict + '</td>' +
    '<td>' + uniqBatchYandexCell(it) + '</td>' +
    '<td>' + uniqBatchGoogleCell(it) + '</td>' +
    '<td>' + action + '</td>' +
    '</tr>';
}

function uniqBatchErrorLabel(message) {
  const m = String(message || '');
  if (/робот|капч|captcha|подтверд/i.test(m)) return 'нужна проверка (капча)';
  if (/не принял|не вернул|неожиданный ответ/i.test(m)) return 'ошибка загрузки';
  if (/не ответил|не ответило|не дождались/i.test(m)) return 'нет ответа';
  return 'ошибка';
}

function uniqBatchLink(text, url, title) {
  if (!url) return uniqEsc(text);
  return '<a href="' + uniqEsc(url) + '" target="_blank" rel="noopener" title="' +
    uniqEsc(title || 'Открыть выдачу') + '">' + uniqEsc(text) + ' ↗</a>';
}

function uniqBatchYandexCell(it) {
  if (it.yandexError) {
    return '<span class="uniq-batch-cell is-muted" title="' + uniqEsc(it.yandexError) + '">' +
      uniqEsc(uniqBatchErrorLabel(it.yandexError)) + '</span>';
  }
  if (typeof it.dups === 'number') {
    let text = it.dups > 0 ? 'копии: ' + it.dups : (it.notFound ? 'ничего не нашлось' : 'копий нет');
    if (it.dups === 0 && !it.notFound && typeof it.sites === 'number' && it.sites > 0) {
      text += ' · похожих сайтов: ' + it.sites;
    }
    return '<span class="uniq-batch-cell">' + uniqBatchLink(text, it.yandexUrl, 'Открыть выдачу Яндекса') + '</span>';
  }
  if (it.status === 'checking') {
    return '<span class="uniq-batch-cell is-muted">' + (it.stage === 'prepare' ? '…' : 'ищу…') + '</span>';
  }
  if (it.status === 'done') {
    return '<span class="uniq-batch-cell is-muted" title="' + uniqEsc(it.error || 'Яндекс не ответил.') + '">нет ответа</span>';
  }
  return '<span class="uniq-batch-cell is-muted">—</span>';
}

function uniqBatchGoogleCell(it) {
  if (it.googleError) {
    return '<span class="uniq-batch-cell is-muted" title="' + uniqEsc(it.googleError) + '">' +
      uniqEsc(uniqBatchErrorLabel(it.googleError)) + '</span>';
  }
  let text = '';
  if (it.blocked === 'captcha') text = 'нужна проверка (капча)';
  else if (it.blocked === 'consent') text = 'нужно согласие';
  else if (it.blocked === 'failed') text = 'не загрузил картинку';
  else if (it.exact === true) text = 'точные совпадения';
  else if (it.exact === false) text = 'точных совпадений нет';
  if (text) {
    return '<span class="uniq-batch-cell">' + uniqBatchLink(text, it.googleUrl, 'Открыть выдачу Google') + '</span>';
  }
  if (it.status === 'checking') {
    return '<span class="uniq-batch-cell is-muted">' + (it.stage === 'prepare' ? '…' : 'ищу…') + '</span>';
  }
  if (it.status === 'done') {
    return '<span class="uniq-batch-cell is-muted" title="' + uniqEsc(it.error || 'Google не ответил.') + '">нет ответа</span>';
  }
  return '<span class="uniq-batch-cell is-muted">—</span>';
}

function uniqBatchYandexText(it) {
  if (it.yandexError) return 'ошибка: ' + it.yandexError;
  if (typeof it.dups === 'number') {
    if (it.dups > 0) return 'копии: ' + it.dups;
    if (it.notFound) return 'ничего не нашлось';
    return 'копий нет' + (typeof it.sites === 'number' ? '; похожих сайтов: ' + it.sites : '');
  }
  if (it.status === 'pending' || it.status === 'stopped' || it.status === 'checking') return '';
  return 'нет ответа';
}

function uniqBatchGoogleText(it) {
  if (it.googleError) return 'ошибка: ' + it.googleError;
  if (it.blocked === 'captcha') return 'нужна проверка (капча)';
  if (it.blocked === 'consent') return 'нужно согласие';
  if (it.blocked === 'failed') return 'не загрузил картинку';
  if (it.exact === true) return 'точные совпадения';
  if (it.exact === false) return 'точных совпадений нет';
  if (it.status === 'pending' || it.status === 'stopped' || it.status === 'checking') return '';
  return 'нет ответа';
}

function uniqBatchVerdictText(it) {
  const labels = { copies: 'ЕСТЬ КОПИИ', unique: 'УНИКАЛЬНО', unknown: 'НЕЯСНО', error: 'ОШИБКА' };
  if (it.status === 'pending') return 'в очереди';
  if (it.status === 'checking') return 'проверяется';
  if (it.status === 'stopped') return 'остановлено';
  return labels[it.verdict] || 'НЕЯСНО';
}

function uniqBatchDownloadCsv() {
  const b = uq.batch;
  if (!b || !b.items.length) {
    uniqToast('В пакете пока нет картинок.');
    return;
  }
  const rows = [[
    '№', 'Файл', 'Вердикт', 'Яндекс', 'Яндекс: копий', 'Яндекс: похожих сайтов',
    'Google', 'Ссылка Яндекс', 'Ссылка Google', 'Ошибка'
  ]];
  b.items.forEach((it, i) => {
    const err = it.error || [it.yandexError, it.googleError].filter(Boolean).join(' | ');
    rows.push([
      i + 1,
      it.name || '',
      uniqBatchVerdictText(it),
      uniqBatchYandexText(it),
      typeof it.dups === 'number' ? it.dups : '',
      typeof it.sites === 'number' ? it.sites : '',
      uniqBatchGoogleText(it),
      it.yandexUrl || '',
      it.googleUrl || '',
      err
    ]);
  });
  const csv = '\uFEFF' + rows.map(row => row.map(v => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"').join(';')).join('\r\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const d = new Date();
  const pad = n => String(n).padStart(2, '0');
  const stamp = d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()) + '-' + pad(d.getHours()) + pad(d.getMinutes());
  const a = document.createElement('a');
  const url = URL.createObjectURL(blob);
  a.href = url;
  a.download = 'unikalnost-paket-' + stamp + '.csv';
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    try { URL.revokeObjectURL(url); } catch (e) { /* ignore */ }
    a.remove();
  }, 1500);
}

function uniqSendCheck() {
  if (!uq.cur || !uq.cur.dataUrl) return;

  const reqId = 'q' + (++uq.reqSeq) + '_' + Date.now().toString(36);
  uq.cur.reqId = reqId;
  uq.cur.startedAt = Date.now();
  uq.cur.saved = false;
  uq.cur.yandex = { url: '', state: 'loading', sites: null, dups: null, notFound: false };
  uq.cur.google = { url: '', state: 'loading', exact: null, blocked: null };

  uniqPanelStub('yandex', 'Отправляю картинку в Яндекс…', true);
  uniqPanelStub('google', 'Отправляю картинку в Google…', true);
  uniqRenderStatus();

  window.postMessage({
    source: UQ_PAGE_SRC,
    type: 'check',
    reqId: reqId,
    name: uq.cur.name,
    dataUrl: uq.cur.dataUrl
  }, '*');

  clearTimeout(uq.timer);
  uq.timer = setTimeout(() => {
    if (!uq.cur || uq.cur.reqId !== reqId) return;
    if (uq.cur.yandex.state === 'loading') uniqEngineError('yandex', 'Расширение не ответило. Обновите страницу и попробуйте снова.');
    if (uq.cur.google.state === 'loading') uniqEngineError('google', 'Расширение не ответило. Обновите страницу и попробуйте снова.');
    uniqRenderStatus();
    uniqSaveHistoryIfDone();
  }, 30000);
}

function uniqOnCheckResult(d) {
  if (!uq.cur || !d || d.reqId !== uq.cur.reqId) return;
  clearTimeout(uq.timer);

  const errs = {};
  (d.errors || []).forEach(err => { errs[err.engine] = err.message; });

  if (d.yandex && d.yandex.viewUrl) uniqPanelLoad('yandex', d.yandex.viewUrl);
  else uniqEngineError('yandex', errs.yandex || d.error || 'Яндекс не ответил');

  if (d.google && d.google.viewUrl) uniqPanelLoad('google', d.google.viewUrl);
  else uniqEngineError('google', errs.google || d.error || 'Google не ответил');

  uniqRenderStatus();
  uniqSaveHistoryIfDone();
}

/* ---------- панели ---------- */

function uniqPanelLoad(engine, url) {
  const p = uqEl.panels[engine];
  if (!p || !uq.cur) return;

  uq.cur[engine].url = url;
  uq.cur[engine].state = 'waiting';
  uq.cur[engine].loadedAt = Date.now();

  p.stub.hidden = true;
  p.frame.hidden = false;
  p.frame.setAttribute('src', url);
  p.open.style.display = '';
  p.open.href = url;
  p.note.textContent = 'загружаю…';
  p.dot.className = 'uniq-panel-dot';

  clearTimeout(p.hintTimer);
  p.hintTimer = setTimeout(() => {
    const state = uq.cur && uq.cur[engine];
    if (state && state.state === 'waiting') {
      state.state = 'ready';
      uniqRenderStatus();
      uniqSaveHistoryIfDone();
    }
    if (p.note.textContent === 'загружаю…') {
      p.note.textContent = 'пусто? откройте в отдельном окне ↗';
    }
  }, 12000);
}

function uniqPanelStub(engine, message, spinner) {
  const p = uqEl.panels[engine];
  if (!p) return;
  p.frame.hidden = true;
  p.stub.hidden = false;
  p.stub.innerHTML =
    (spinner ? '<div class="uniq-spinner"></div>' : '') +
    '<div>' + uniqEsc(message) + '</div>';
  p.open.style.display = 'none';
  if (spinner) {
    p.note.textContent = 'загрузка…';
    p.dot.className = 'uniq-panel-dot';
  }
}

function uniqPanelExternal(engine, url, message) {
  const p = uqEl.panels[engine];
  if (!p) return;
  if (uq.cur && uq.cur[engine]) uq.cur[engine].state = 'ready';
  uniqPanelStub(engine, message || 'Выдача открывается в отдельном окне.');
  p.open.style.display = url ? '' : 'none';
  p.open.href = url || '#';
  p.dot.className = 'uniq-panel-dot';
  p.note.textContent = url ? 'в отдельном окне' : 'нет ссылки';
}

function uniqEngineError(engine, message) {
  if (!uq.cur) return;
  uq.cur[engine].state = 'error';
  uq.cur[engine].error = message;
  uniqPanelStub(engine, message);
  const p = uqEl.panels[engine];
  p.dot.className = 'uniq-panel-dot is-err';
  p.note.textContent = 'ошибка';
  p.open.style.display = '';
  p.open.href = uq.cur[engine].url || (engine === 'google' ? 'https://lens.google.com/' : 'https://yandex.ru/images/');
}

/* ---------- вердикт ---------- */

function uniqVerdictKind() {
  const c = uq.cur;
  if (!c) return 'unknown';

  const y = c.yandex || {};
  const g = c.google || {};

  const yAnswered = typeof y.dups === 'number' || y.notFound === true;
  const gAnswered = typeof g.exact === 'boolean';

  // Копии — окончательный ответ, даже если второй поисковик ещё думает.
  if (typeof y.dups === 'number' && y.dups > 0) return 'copies';
  if (g.exact === true) return 'copies';

  if (y.state === 'error' && g.state === 'error') return 'error';

  const yBusy = y.state === 'loading' || (y.state === 'waiting' && !yAnswered);
  const gBusy = g.state === 'loading' || (g.state === 'waiting' && !gAnswered);
  if (yBusy || gBusy) return 'pending';

  // Отсутствие ответа не означает отсутствие копий.
  if (yAnswered && g.exact === false) return 'unique';

  return 'unknown';
}

function uniqRenderStatus() {
  const c = uq.cur;
  if (!c) return;

  const y = c.yandex || {};
  const g = c.google || {};
  const kind = uniqVerdictKind();

  const badges = {
    pending: 'Проверяю…',
    copies: 'ЕСТЬ КОПИИ',
    unique: 'УНИКАЛЬНО',
    unknown: 'СМОТРИТЕ ГЛАЗАМИ',
    error: 'ОШИБКА'
  };
  uniqSetBadge(kind, badges[kind] || 'СМОТРИТЕ ГЛАЗАМИ');

  const yDups = typeof y.dups === 'number' ? y.dups : null;
  const yAnswered = yDups !== null || y.notFound === true;
  const yCopies = yDups !== null && yDups > 0;
  const yZero = yAnswered && !yCopies;
  const gTrue = g.exact === true;
  const gFalse = g.exact === false;
  const gBlockedKind = (g.blocked === 'captcha' || g.blocked === 'consent' || g.blocked === 'failed') ? g.blocked : '';
  const gBlocked = !!gBlockedKind;

  let text = '';

  if (kind === 'pending') {
    text = 'Отправляю картинку в Яндекс и Google. Обычно это занимает 2–5 секунд.';
  } else if (yCopies) {
    text = 'Яндекс нашёл это же изображение ещё в <b>' + yDups + '</b> ' +
      uniqPlural(yDups, 'размере', 'размерах', 'размерах') + ' — значит, копии уже гуляют по интернету.';
    if (gFalse) {
      text += ' <span class="muted">Google точных совпадений не видит (вкладка «Совпадения» — визуально похожие картинки).</span>';
    } else if (gBlockedKind === 'failed') {
      text += ' <span class="muted">Google не смог загрузить картинку по ссылке.</span>';
    } else if (gBlocked) {
      text += ' <span class="muted">Google просит подтверждение — его панель нужно открыть вручную.</span>';
    } else if (g.state === 'error') {
      text += ' <span class="muted">Google не ответил — проверьте его панель.</span>';
    } else if (!gFalse && !gTrue) {
      text += ' <span class="muted">Результат Google не распознан — проверьте его панель.</span>';
    }
  } else if (gTrue) {
    text = 'Google нашёл точные совпадения — картинка уже есть в интернете.';
    if (yZero) text += ' <span class="muted">Яндекс точных копий не видит.</span>';
    else if (y.state === 'error') text += ' <span class="muted">Яндекс не ответил.</span>';
  } else if (y.state === 'error' && g.state === 'error') {
    text = 'Не удалось получить выдачу. Проверьте, что расширение включено, и попробуйте ещё раз.';
  } else if (yZero || gFalse) {
    if (yZero && gFalse) {
      text = 'Точных копий не найдено — ни Яндекс, ни Google не нашли это изображение в других местах.';
    } else if (yZero) {
      text = 'Точных копий не найдено.';
    } else {
      text = 'Google точных совпадений не нашёл.';
    }

    if (yZero && typeof y.sites === 'number' && y.sites > 0) {
      text += ' Яндекс показал <b>' + y.sites + '</b> ' +
        uniqPlural(y.sites, 'похожий сайт', 'похожих сайта', 'похожих сайтов') +
        ' — гляньте, вдруг там ваша картинка.';
    }

    if (gFalse) {
      text += ' <span class="muted">Вкладка Google «Совпадения» показывает визуально похожие картинки, даже если точных копий нет.</span>';
    }

    if (y.state === 'error') {
      text += ' <span class="muted">Яндекс не ответил — проверьте его панель.</span>';
    }

    if (gBlockedKind === 'failed') {
      text += ' <span class="muted">Google не смог загрузить картинку по этой ссылке.</span>';
    } else if (gBlocked) {
      text += ' <span class="muted">Google не смог проверить автоматически: просит подтвердить, что вы не робот, — откройте панель Google или решите проверку в ней.</span>';
    } else if (g.state === 'error') {
      text += ' <span class="muted">Google не ответил — проверьте его панель.</span>';
    }
  } else if (gBlocked) {
    if (gBlockedKind === 'failed') {
      text = 'Google не смог загрузить картинку по этой ссылке и не показал выдачу.';
    } else if (gBlockedKind === 'consent') {
      text = 'Google просит согласиться с условиями и не показал выдачу.';
    } else {
      text = 'Google просит подтвердить, что вы не робот, и не показал выдачу.';
    }
    text += (y.state === 'error' ? ' Яндекс тоже не ответил.' : '') +
      ' Откройте панели или окна и посмотрите вручную.';
  } else if (!uq.ext && c.source === 'url') {
    text = 'Выдачи открыты в отдельных окнах. Без расширения автоматический вердикт недоступен — посмотрите их глазами.';
  } else {
    text = 'Автоматически посчитать копии не получилось — посмотрите выдачу в панелях ниже.';
  }

  uqEl.text.innerHTML = text;

  // чипы движков
  if (yCopies) uniqChip(uqEl.chipYandex, 'Яндекс: копии есть (' + yDups + ')', 'is-bad');
  else if (yZero) uniqChip(uqEl.chipYandex, 'Яндекс: точных копий нет', 'is-ok');
  else if (y.state === 'loading' || y.state === 'waiting') uniqChip(uqEl.chipYandex, 'Яндекс: ищу…', '');
  else if (y.state === 'error') uniqChip(uqEl.chipYandex, 'Яндекс: ошибка', 'is-err');
  else uniqChip(uqEl.chipYandex, 'Яндекс: —', '');

  if (gTrue) uniqChip(uqEl.chipGoogle, 'Google: точные совпадения есть', 'is-bad');
  else if (gFalse) uniqChip(uqEl.chipGoogle, 'Google: точных совпадений нет', 'is-ok');
  else if (g.blocked === 'captcha') uniqChip(uqEl.chipGoogle, 'Google: нужна проверка (капча)', 'is-err');
  else if (g.blocked === 'consent') uniqChip(uqEl.chipGoogle, 'Google: нужно согласие', 'is-err');
  else if (g.blocked === 'failed') uniqChip(uqEl.chipGoogle, 'Google: не смог загрузить', 'is-err');
  else if (g.state === 'loading' || g.state === 'waiting') uniqChip(uqEl.chipGoogle, 'Google: ищу…', '');
  else if (g.state === 'error') uniqChip(uqEl.chipGoogle, 'Google: ошибка', 'is-err');
  else uniqChip(uqEl.chipGoogle, 'Google: —', '');

  // точки в заголовках панелей
  const yDot = y.state === 'error' ? ' is-err' : (yCopies ? ' is-bad' : (yZero ? ' is-ok' : ''));
  uqEl.panels.yandex.dot.className = 'uniq-panel-dot' + yDot;

  const gDot = (g.state === 'error' || gBlocked) ? ' is-err' : (gTrue ? ' is-bad' : (gFalse ? ' is-ok' : ''));
  uqEl.panels.google.dot.className = 'uniq-panel-dot' + gDot;
}

function uniqSetBadge(kind, label) {
  uqEl.badge.className = 'uniq-badge is-' + kind;
  uqEl.badge.textContent = label;
}

function uniqChip(el, text, cls) {
  el.className = 'uniq-chip' + (cls ? ' ' + cls : '');
  el.textContent = text;
}

function uniqOnVerdict(d) {
  const c = uq.cur;
  if (!c || !d || !d.payload) return;

  const p = d.payload;
  const href = String(p.href || '');

  if (d.engine === 'yandex') {
    if (!c.yandex.url) return;
    if (!uniqVerdictBelongs('yandex', href, c.yandex.url, c.startedAt)) return;
    if (typeof p.sites === 'number') c.yandex.sites = p.sites;
    if (typeof p.dups === 'number') c.yandex.dups = p.dups;
    if (p.notFound === true) {
      c.yandex.notFound = true;
      c.yandex.sites = 0;
      c.yandex.dups = 0;
    }
    if (c.yandex.dups !== null || c.yandex.notFound === true) {
      c.yandex.state = 'ready';
      // Запоминаем финальный адрес выдачи (после возможных редиректов),
      // чтобы история и «открыть ↗» вели сразу на результат.
      if (/^https?:\/\//i.test(href) && /[?&](cbir_id|rpt=imageview)/i.test(href)) {
        c.yandex.url = href;
        uqEl.panels.yandex.open.href = href;
      }
    }
  } else if (d.engine === 'google') {
    if (!c.google.url) return;
    if (!uniqVerdictBelongs('google', href, c.google.url, c.startedAt)) return;
    if (p.blocked === 'captcha' || p.blocked === 'consent' || p.blocked === 'failed') {
      c.google.blocked = p.blocked;
      c.google.exact = null;
      c.google.state = 'blocked';
    } else {
      c.google.blocked = null;
      if (typeof p.exact === 'boolean') {
        c.google.exact = p.exact;
        c.google.state = 'ready';
        // В режиме по ссылке lens.google.com редиректит на google.<домен>/search...
        // Храним уже финальную ссылку с udm=48 — она стабильнее и без лишнего редиректа.
        if (/^https?:\/\//i.test(href) && /[?&]vsrid=/i.test(href)) {
          c.google.url = href;
          uqEl.panels.google.open.href = href;
        }
      }
    }
  } else {
    return;
  }

  uniqRenderStatus();
  uniqSyncBatchItemFromCur();
  uniqSaveHistoryIfDone();
}

function uniqUrlBelongsTo(href, target, startedAt) {
  try {
    const a = new URL(href);
    const b = new URL(target);
    for (const key of ['cbir_id', 'vsrid', 'url']) {
      const va = a.searchParams.get(key);
      const vb = b.searchParams.get(key);
      if (va && vb) return va === vb;
    }
    if (a.hostname !== b.hostname) return false;
    return startedAt ? Date.now() - startedAt < 3 * 60 * 1000 : false;
  } catch (e) {
    return true;
  }
}

function uniqVerdictBelongs(engine, href, target, startedAt) {
  if (!href || !target) return false;
  if (uniqUrlBelongsTo(href, target, startedAt)) return true;

  try {
    const a = new URL(href);
    const b = new URL(target);
    const aHost = a.hostname || '';
    const bHost = b.hostname || '';

    const fresh = startedAt ? Date.now() - startedAt < 3 * 60 * 1000 : true;

    if (engine === 'yandex') {
      // У разных проверок разные cbir_id — чужой вердикт не принимаем.
      const aId = a.searchParams.get('cbir_id') || '';
      const bId = b.searchParams.get('cbir_id') || '';
      if (aId && bId) return aId === bId;
      // Яндекс может увести с yandex.ru на yandex.com и т.п.
      return fresh &&
        /(^|\.)yandex\.(ru|com|by|kz|uz)$/i.test(aHost) &&
        /(^|\.)yandex\.(ru|com|by|kz|uz)$/i.test(bHost);
    }

    if (engine === 'google') {
      if (!/(^|\.)google\.[a-z.]+$/i.test(aHost)) return false;

      // Капча / согласие — это тоже ответ Google, его нужно показать в интерфейсе.
      if (/(^|\.)consent\./i.test(aHost) || /\/(sorry|consent)(\/|$)/i.test(a.pathname || '')) return fresh;

      // У разных проверок разные vsrid — чужой вердикт не принимаем.
      const aVsrid = a.searchParams.get('vsrid') || '';
      const bVsrid = b.searchParams.get('vsrid') || '';
      if (aVsrid && bVsrid) return aVsrid === bVsrid;

      // Проверка по ссылке: lens.google.com/uploadbyurl?... редиректит
      // на google.<домен>/search?vsrid=... — это та же самая выдача.
      if (/^lens\.google\./i.test(aHost) || /^lens\.google\./i.test(bHost)) return fresh;

      if (/\/search\/?$/i.test(b.pathname || '') && /\/search\/?$/i.test(a.pathname || '')) {
        return fresh;
      }
    }
  } catch (e) {
    return true;
  }
  return false;
}

/* ---------- превью, история, ссылка ---------- */

function uniqRenderPreview() {
  const c = uq.cur;
  if (!c) return;
  uqEl.preview.src = c.thumb || c.dataUrl || '';
  const parts = [];
  if (c.source === 'url') {
    parts.push('<b>По ссылке</b>');
    parts.push(uniqEsc(c.sourceUrl || ''));
  } else {
    parts.push('<b>' + uniqEsc(c.name) + '</b>');
    if (c.width && c.height) parts.push(c.width + ' × ' + c.height);
    parts.push(uniqFormatBytes(c.size));
  }
  uqEl.meta.innerHTML = parts.join('<br>');
}

function uniqFormatBytes(n) {
  if (!n) return '';
  if (n < 1024) return n + ' Б';
  if (n < 1024 * 1024) return (n / 1024).toFixed(0) + ' КБ';
  return (n / 1024 / 1024).toFixed(1) + ' МБ';
}

// Если после таймаута проверки картинки из пакета один из поисковиков
// всё-таки ответил (например, во время паузы перед следующей), обновляем строку таблицы.
function uniqSyncBatchItemFromCur() {
  const b = uq.batch;
  const c = uq.cur;
  if (!b || !c || !b.items) return;
  const item = b.items.find(x => x.id === c.id);
  if (!item || item.status !== 'done') return;
  const y = c.yandex || {};
  const g = c.google || {};
  const next = {
    verdict: uniqVerdictKind(),
    dups: typeof y.dups === 'number' ? y.dups : null,
    sites: typeof y.sites === 'number' ? y.sites : null,
    notFound: y.notFound === true,
    exact: typeof g.exact === 'boolean' ? g.exact : null,
    blocked: g.blocked || null,
    yandexUrl: y.url || '',
    googleUrl: g.url || '',
    yandexError: y.state === 'error' ? (y.error || 'Ошибка Яндекса') : '',
    googleError: g.state === 'error' ? (g.error || 'Ошибка Google') : ''
  };
  const keys = Object.keys(next);
  let changed = false;
  keys.forEach(k => { if (item[k] !== next[k]) { item[k] = next[k]; changed = true; } });
  if (changed) uniqRenderBatch();
}

function uniqSaveHistoryIfDone() {
  const c = uq.cur;
  if (!c) return;
  if (c.yandex.state === 'loading' || c.google.state === 'loading') return;
  if (c.source === 'file' && !c.yandex.url && !c.google.url) return;

  const kind = uniqVerdictKind();
  if (kind === 'pending') return;
  if (!c.saved && (kind === 'unique' || kind === 'copies') && typeof recordProfileImageCheck === 'function') {
    recordProfileImageCheck(c.id);
  }

  const entry = {
    id: c.id,
    ts: Date.now(),
    name: c.name,
    thumb: c.thumb || '',
    verdict: kind,
    sites: typeof c.yandex.sites === 'number' ? c.yandex.sites : null,
    dups: typeof c.yandex.dups === 'number' ? c.yandex.dups : null,
    notFound: c.yandex.notFound === true,
    exact: typeof c.google.exact === 'boolean' ? c.google.exact : null,
    yandexUrl: c.yandex.url || '',
    googleUrl: c.google.url || '',
    sourceUrl: c.source === 'url' ? (c.sourceUrl || '') : '',
    source: c.source || 'file'
  };

  const idx = uq.history.findIndex(item => item.id === c.id);
  if (idx >= 0) {
    const old = uq.history[idx];
    if (old.verdict === entry.verdict && old.sites === entry.sites && old.dups === entry.dups &&
      old.notFound === entry.notFound && old.exact === entry.exact &&
      old.yandexUrl === entry.yandexUrl && old.googleUrl === entry.googleUrl) {
      return;
    }
    uq.history[idx] = entry;
  } else {
    uq.history.unshift(entry);
    uq.history = uq.history.slice(0, UQ_HIST_MAX);
  }

  uniqPersistHistory();
  uniqRenderHistory();
}

function uniqLoadHistory() {
  try {
    const raw = JSON.parse(localStorage.getItem(UQ_HIST_KEY) || '[]');
    return Array.isArray(raw) ? raw.slice(0, UQ_HIST_MAX) : [];
  } catch (e) {
    return [];
  }
}

function uniqPersistHistory() {
  try {
    localStorage.setItem(UQ_HIST_KEY, JSON.stringify(uq.history));
  } catch (e) {
    uq.history = uq.history.slice(0, 10);
    try { localStorage.setItem(UQ_HIST_KEY, JSON.stringify(uq.history)); } catch (e2) { /* ignore */ }
  }
}

function uniqRenderHistory() {
  if (!uqEl.history) return;
  uqEl.history.innerHTML = '';

  if (!uq.history.length) {
    uqEl.historyEmpty.style.display = 'block';
    return;
  }
  uqEl.historyEmpty.style.display = 'none';

  uq.history.forEach(item => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'uniq-hist-item';

    const verdictLabel = item.verdict === 'copies' ? 'ЕСТЬ КОПИИ'
      : item.verdict === 'unique' ? 'УНИКАЛЬНО' : 'НЕЯСНО';

    btn.innerHTML =
      '<img class="uniq-hist-thumb" alt="" src="' + uniqEsc(item.thumb || '') + '">' +
      '<div class="uniq-hist-body">' +
      '<div class="uniq-hist-name">' + uniqEsc(item.name || 'image') + '</div>' +
      '<div class="uniq-hist-sub">' + uniqFormatDate(item.ts) +
      (typeof item.dups === 'number' && item.dups > 0 ? ' · ' + item.dups + ' ' + uniqPlural(item.dups, 'копия', 'копии', 'копий') : '') +
      '</div>' +
      '<div class="uniq-hist-verdict is-' + (item.verdict || 'unknown') + '">' + verdictLabel + '</div>' +
      '</div>';

    btn.addEventListener('click', () => uniqRestore(item));
    uqEl.history.appendChild(btn);
  });
}

function uniqRestore(item) {
  if (uq.batch && uq.batch.active) {
    uniqToast('Пакетная проверка идёт — дождитесь окончания или остановите её.');
    return false;
  }
  const yUrl = item.yandexUrl || '';
  const gUrl = item.googleUrl || '';
  const yHas = typeof item.dups === 'number' || typeof item.sites === 'number' || item.notFound === true;
  const gHas = typeof item.exact === 'boolean';

  uq.cur = {
    id: item.id,
    source: item.source || 'history',
    sourceUrl: item.sourceUrl || '',
    name: item.name,
    dataUrl: item.dataUrl || '',
    thumb: item.thumb,
    width: item.width || 0,
    height: item.height || 0,
    size: item.size || 0,
    startedAt: Date.now(),
    reqId: null,
    saved: true,
    yandex: {
      url: yUrl,
      state: (uq.ext && yUrl) ? 'waiting' : (yHas ? 'ready' : 'idle'),
      sites: typeof item.sites === 'number' ? item.sites : null,
      dups: typeof item.dups === 'number' ? item.dups : null,
      notFound: item.notFound === true
    },
    google: {
      url: gUrl,
      state: (uq.ext && gUrl) ? 'waiting' : (item.blocked ? 'blocked' : (gHas ? 'ready' : 'idle')),
      exact: typeof item.exact === 'boolean' ? item.exact : null,
      blocked: item.blocked || null
    }
  };

  uniqRenderPreview();
  uqEl.resultCard.style.display = 'block';

  if (uq.ext) {
    if (yUrl) uniqPanelLoad('yandex', yUrl);
    else uniqPanelStub('yandex', 'Ссылки на выдачу Яндекса нет.');

    if (gUrl) uniqPanelLoad('google', gUrl);
    else uniqPanelStub('google', 'Ссылки на выдачу Google нет.');
  } else {
    uniqPanelExternal('yandex', yUrl, 'С расширением выдача Яндекса открывается прямо здесь.');
    uniqPanelExternal('google', gUrl, 'С расширением выдача Google открывается прямо здесь.');
  }

  uniqRenderStatus();
  uqEl.resultCard.scrollIntoView({ behavior: 'smooth', block: 'start' });
  return true;
}

function uniqCheckUrl(raw, silent) {
  if (uq.batch && uq.batch.active) {
    uniqToast('Пакетная проверка идёт — дождитесь окончания или остановите её.');
    return;
  }
  let url = String(raw || '').trim();
  if (!url) { uqEl.urlInput.focus(); return; }
  if (!/^https?:\/\//i.test(url)) url = 'https://' + url;

  try {
    // eslint-disable-next-line no-new
    new URL(url);
  } catch (e) {
    uniqToast('Это не похоже на ссылку.');
    return;
  }

  uniqCloseBatchView();

  const yUrl = 'https://yandex.ru/images/search?rpt=imageview&url=' + encodeURIComponent(url);
  const gUrl = 'https://lens.google.com/uploadbyurl?url=' + encodeURIComponent(url);
  const hasExt = !!uq.ext;

  uq.cur = {
    id: 'u' + Date.now().toString(36),
    source: 'url',
    sourceUrl: url,
    name: url.split('/').pop() || url,
    dataUrl: '',
    thumb: url,
    width: 0,
    height: 0,
    size: 0,
    startedAt: Date.now(),
    reqId: null,
    saved: false,
    yandex: { url: yUrl, state: hasExt ? 'waiting' : 'ready', sites: null, dups: null, notFound: false },
    google: { url: gUrl, state: hasExt ? 'waiting' : 'ready', exact: null, blocked: null }
  };

  uniqRenderPreview();
  uqEl.resultCard.style.display = 'block';

  if (hasExt) {
    uniqPanelLoad('yandex', yUrl);
    uniqPanelLoad('google', gUrl);
  } else {
    uniqPanelExternal('yandex', yUrl, 'Выдача откроется в отдельном окне — нажмите «открыть ↗» или «Открыть оба в окнах».');
    uniqPanelExternal('google', gUrl, 'Выдача откроется в отдельном окне — нажмите «открыть ↗» или «Открыть оба в окнах».');
    window.open(yUrl, '_blank', 'noopener');
    window.open(gUrl, '_blank', 'noopener');
    if (!silent) uniqToast('Открыл две выдачи в новых окнах.');
  }

  uniqRenderStatus();
  uniqSaveHistoryIfDone();
}

function uniqOpenBoth() {
  const c = uq.cur;
  if (!c) return;
  const urls = [c.yandex.url, c.google.url].filter(Boolean);
  if (!urls.length) { uniqToast('Пока нет ссылок на выдачу.'); return; }

  if (uq.ext) {
    window.postMessage({ source: UQ_PAGE_SRC, type: 'open-windows', urls: urls }, '*');
    uniqToast('Открываю два окна рядом.');
  } else {
    urls.forEach(u => window.open(u, '_blank', 'noopener'));
  }
}

function uniqPlural(n, one, few, many) {
  const a = Math.abs(n) % 100;
  const b = a % 10;
  if (a > 10 && a < 20) return many;
  if (b > 1 && b < 5) return few;
  if (b === 1) return one;
  return many;
}

function uniqFormatDate(ts) {
  try {
    return new Date(ts).toLocaleString('ru-RU', {
      day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit'
    });
  } catch (e) {
    return '';
  }
}

function uniqEsc(value) {
  return String(value == null ? '' : value).replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[ch]));
}

function uniqToast(message) {
  let toast = document.getElementById('uniqToast');
  if (!toast) {
    toast = document.createElement('div');
    toast.id = 'uniqToast';
    toast.style.cssText = 'position:fixed;left:50%;bottom:24px;transform:translateX(-50%);' +
      'background:#1f242d;border:1px solid #2b313c;color:#e6e9ef;padding:10px 16px;' +
      'border-radius:10px;font-size:13px;z-index:200;box-shadow:0 8px 24px rgba(0,0,0,.35);' +
      'max-width:90vw;text-align:center;';
    document.body.appendChild(toast);
  }
  toast.textContent = message;
  toast.style.display = 'block';
  clearTimeout(uniqToast._timer);
  uniqToast._timer = setTimeout(() => { toast.style.display = 'none'; }, 3500);
}

// ================= REALTIME =================
let linksRealtimeTimer = null;
let imagesRealtimeTimer = null;

function scheduleLinksRealtime() {
  clearTimeout(linksRealtimeTimer);
  linksRealtimeTimer = setTimeout(() => {
    if (editingLock) { pendingLinksReload = true; return; }
    loadLinks();
  }, 250);
}

async function handleImagesRealtime() {
  const prevMetaIds = new Set(dbImageMeta.map(r => r.id));
  const metaRefreshed = await loadImageMeta();
  if (!metaRefreshed) {
    console.warn('Realtime image refresh skipped: metadata could not be refreshed.');
    return;
  }
  await loadDeletedImages();

  if (imgShowTrash) {
    renderImages();
    return;
  }

  const activeIds = new Set(dbImageMeta.map(r => r.id));
  const beforeLen = images.length;
  images = images.filter(x => !x.rowId || activeIds.has(x.rowId));
  let changed = images.length !== beforeLen;

  const newIds = dbImageMeta.map(r => r.id).filter(id => !prevMetaIds.has(id));
  const toFetchIds = newIds.filter(id => !images.some(x => x.rowId === id)).slice(0, 50);

  if (toFetchIds.length) {
    const { data, error } = await db
      .from('images')
      .select('id, name, phash, thumb, width, height, added_by, created_at')
      .in('id', toFetchIds);

    if (!error && data) {
      data.forEach(r => {
        thumbCache.set(r.id, r.thumb);
        if (!images.some(x => x.rowId === r.id)) {
          images.unshift(rowToItem(r));
          changed = true;
        }
      });
    }
  }

  await recheckSessionDuplicates();
  if (changed) renderImages(); else updateImgCount();
}

function scheduleImagesRealtime() {
  clearTimeout(imagesRealtimeTimer);
  imagesRealtimeTimer = setTimeout(() => { handleImagesRealtime(); }, 400);
}

function setupRealtime() {
  db.channel('rt-links')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'links' }, () => scheduleLinksRealtime())
    .subscribe();

  db.channel('rt-images')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'images' }, () => scheduleImagesRealtime())
    .subscribe();
}

async function init() {
  applySettings();
  await loadLinks();
  await loadImageMeta();
  await loadDeletedImages();
  await resetArchiveAndLoad();
  updateImgCount();
  await updateImageCacheStatus();
  setupRealtime();
}

authPromise.then(ok => {
  if (!ok) return;
  init();
});
