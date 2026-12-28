// Personal appearance and achievements for the current workspace member.
const profileDialog = document.getElementById('profileDialog');
const profileButton = document.getElementById('profileBtn');
const profileStats = document.getElementById('profileStats');
let profileRequest = 0;
const PROFILE_ICONS = {"link": "<svg class=\"achievement-icon\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.7\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path stroke=\"none\" d=\"M0 0h24v24H0z\" fill=\"none\" /> <path d=\"M9 15l6 -6\" /> <path d=\"M11 6l.463 -.536a5 5 0 0 1 7.071 7.072l-.534 .464\" /> <path d=\"M13 18l-.397 .534a5.068 5.068 0 0 1 -7.127 0a4.972 4.972 0 0 1 0 -7.071l.524 -.463\" /></svg>", "photo": "<svg class=\"achievement-icon\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.7\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path stroke=\"none\" d=\"M0 0h24v24H0z\" fill=\"none\" /> <path d=\"M15 8h.01\" /> <path d=\"M3 6a3 3 0 0 1 3 -3h12a3 3 0 0 1 3 3v12a3 3 0 0 1 -3 3h-12a3 3 0 0 1 -3 -3v-12\" /> <path d=\"M3 16l5 -5c.928 -.893 2.072 -.893 3 0l5 5\" /> <path d=\"M14 14l1 -1c.928 -.893 2.072 -.893 3 0l3 3\" /></svg>", "search": "<svg class=\"achievement-icon\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.7\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path stroke=\"none\" d=\"M0 0h24v24H0z\" fill=\"none\" /> <path d=\"M3 10a7 7 0 1 0 14 0a7 7 0 1 0 -14 0\" /> <path d=\"M21 21l-6 -6\" /></svg>", "clock": "<svg class=\"achievement-icon\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.7\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path stroke=\"none\" d=\"M0 0h24v24H0z\" fill=\"none\" /> <path d=\"M3 12a9 9 0 1 0 18 0a9 9 0 0 0 -18 0\" /> <path d=\"M12 7v5l3 3\" /></svg>", "circle-check": "<svg class=\"achievement-icon\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.7\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path stroke=\"none\" d=\"M0 0h24v24H0z\" fill=\"none\" /> <path d=\"M3 12a9 9 0 1 0 18 0a9 9 0 1 0 -18 0\" /> <path d=\"M9 12l2 2l4 -4\" /></svg>", "file-text": "<svg class=\"achievement-icon\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.7\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path stroke=\"none\" d=\"M0 0h24v24H0z\" fill=\"none\" /> <path d=\"M14 3v4a1 1 0 0 0 1 1h4\" /> <path d=\"M17 21h-10a2 2 0 0 1 -2 -2v-14a2 2 0 0 1 2 -2h7l5 5v11a2 2 0 0 1 -2 2\" /> <path d=\"M9 9l1 0\" /> <path d=\"M9 13l6 0\" /> <path d=\"M9 17l6 0\" /></svg>"};
const PROFILE_LEVELS = {
  links: [1, 10, 50, 100],
  images: [1, 100, 500, 5000],
  checks: [1, 100, 500, 2500, 10000],
  assigned: [1, 10, 50, 100],
  completed: [1, 10, 50, 100],
  described: [1, 10, 50, 100]
};

function profileCheckStore() {
  try {
    const data = JSON.parse(localStorage.getItem('lt_profile_checks') || '{}');
    return data && typeof data === 'object' && !Array.isArray(data) ? data : {};
  }
  catch { return {}; }
}

function recordProfileImageCheck(id) {
  if (!id || !settings.currentUser) return;
  try {
    const store = profileCheckStore();
    const member = settings.currentUser;
    const saved = store[member];
    const entry = saved && Number.isFinite(saved.count) && Array.isArray(saved.recent)
      ? saved : { count: 0, recent: [] };
    if (entry.recent.includes(id)) return;
    entry.count++;
    entry.recent.unshift(id);
    entry.recent = entry.recent.slice(0, 500);
    store[member] = entry;
    localStorage.setItem('lt_profile_checks', JSON.stringify(store));
  } catch { /* Local storage may be unavailable. */ }
}

function profileAliases() {
  const name = memberDisplayName(settings.currentUser);
  const aliases = [...settings.members, 'Сережа', 'Серёжа', 'Маша'];
  return [...new Set(aliases.filter(m => memberDisplayName(m) === name))];
}

function profileAchievementCard(title, count, note, levels, iconName) {
  const card = document.createElement('section');
  card.className = 'profile-achievement';
  const heading = document.createElement('h3');
  heading.innerHTML = PROFILE_ICONS[iconName] || '';
  const headingText = document.createElement('span');
  headingText.textContent = title;
  heading.append(headingText);
  const total = document.createElement('strong');
  total.className = 'profile-total';
  total.textContent = count == null ? '—' : count.toLocaleString('ru-RU');
  const description = document.createElement('small');
  description.textContent = note;
  const cardHead = document.createElement('div');
  cardHead.className = 'achievement-head';
  cardHead.append(heading, total);
  card.append(cardHead, description);
  if (count != null) {
    const next = levels.find(n => n > count);
    const progress = document.createElement('progress');
    progress.max = next || levels[levels.length - 1];
    progress.value = Math.min(count, progress.max);
    progress.setAttribute('aria-label', 'Прогресс — ' + title);
    const caption = document.createElement('small');
    caption.textContent = next ? 'До следующего достижения: ' + (next - count) : 'Все уровни получены';
    const badges = document.createElement('div');
    badges.className = 'profile-badges';
    for (const n of levels) {
      const badge = document.createElement('span');
      badge.className = count >= n ? 'profile-badge earned' : 'profile-badge';
      badge.textContent = n + (count >= n ? ' ✓' : '');
      badge.title = (count >= n ? 'Получено' : 'Ещё не получено') + ' · ' + n;
      badges.append(badge);
    }
    card.append(progress, caption, badges);
  }
  return card;
}

async function loadProfileAchievements() {
  const request = ++profileRequest;
  const aliases = profileAliases();
  const checks = profileCheckStore()[settings.currentUser]?.count || 0;
  profileStats.textContent = 'Загрузка достижений…';
  const getCount = async (table, field = 'added_by', filter = query => query) => {
    if (!aliases.length) return null;
    try {
      const query = db.from(table)
        .select('id', { count: 'exact', head: true }).in(field, aliases);
      const { count, error } = await filter(query);
      return error ? null : count;
    } catch { return null; }
  };
  const [links, images, assigned, completed, described] = await Promise.all([
    getCount('links'),
    getCount('images'),
    getCount('links', 'assigned_to', query => query.eq('status', 'В работе')),
    getCount('links', 'assigned_to', query => query.eq('status', 'Отработано')),
    getCount('links', 'added_by', query => query.not('description', 'is', null).neq('description', ''))
  ]);
  if (request !== profileRequest || !profileDialog.open) return;
  profileStats.replaceChildren(
    profileAchievementCard('Добавлено ссылок', links, 'Записи, сохранившиеся в базе', PROFILE_LEVELS.links, 'link'),
    profileAchievementCard('Загружено изображений', images, 'Записи, сохранившиеся в базе', PROFILE_LEVELS.images, 'photo'),
    profileAchievementCard('Проверено на уникальность', checks, 'Успешные проверки на этом устройстве с момента обновления', PROFILE_LEVELS.checks, 'search'),
    profileAchievementCard('В работе', assigned, 'Назначенные вам ссылки в работе', PROFILE_LEVELS.assigned, 'clock'),
    profileAchievementCard('Отработано', completed, 'Завершённые ссылки, назначенные вам', PROFILE_LEVELS.completed, 'circle-check'),
    profileAchievementCard('Ссылки с описанием', described, 'Ваши ссылки с заполненным описанием', PROFILE_LEVELS.described, 'file-text')
  );
}

profileButton.addEventListener('click', () => {
  const name = memberDisplayName(settings.currentUser);
  document.getElementById('profileHeading').textContent = name;
  document.getElementById('profileDialogAvatar').textContent = Array.from(name)[0]?.toUpperCase() || '•';
  profileDialog.showModal();
  loadProfileAchievements();
});
document.getElementById('profileClose').addEventListener('click', () => profileDialog.close());
document.getElementById('profileSettings').addEventListener('click', () => {
  profileDialog.close();
  document.getElementById('settingsBtn').click();
});
