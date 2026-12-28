// Personal appearance and achievements for the current workspace member.
const profileDialog = document.getElementById('profileDialog');
const profileButton = document.getElementById('profileBtn');
const profileForm = document.getElementById('profileForm');
const profileStats = document.getElementById('profileStats');
let profileRequest = 0;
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

function profileAchievementCard(title, count, note, levels) {
  const card = document.createElement('section');
  card.className = 'profile-achievement';
  const heading = document.createElement('h3');
  heading.textContent = title;
  const total = document.createElement('strong');
  total.className = 'profile-total';
  total.textContent = count == null ? '—' : count.toLocaleString('ru-RU');
  const description = document.createElement('small');
  description.textContent = note;
  card.append(heading, total, description);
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
    profileAchievementCard('Добавлено ссылок', links, 'Записи, сохранившиеся в базе', PROFILE_LEVELS.links),
    profileAchievementCard('Загружено изображений', images, 'Записи, сохранившиеся в базе', PROFILE_LEVELS.images),
    profileAchievementCard('Проверено на уникальность', checks, 'Успешные проверки на этом устройстве с момента обновления', PROFILE_LEVELS.checks),
    profileAchievementCard('В работе', assigned, 'Назначенные вам ссылки в работе', PROFILE_LEVELS.assigned),
    profileAchievementCard('Отработано', completed, 'Завершённые ссылки, назначенные вам', PROFILE_LEVELS.completed),
    profileAchievementCard('Ссылки с описанием', described, 'Ваши ссылки с заполненным описанием', PROFILE_LEVELS.described)
  );
}

profileButton.addEventListener('click', () => {
  document.getElementById('profileHeading').textContent = memberDisplayName(settings.currentUser);
  profileForm.elements.theme.value = settings.theme;
  profileForm.elements.density.value = settings.density;
  profileForm.elements.palette.value = settings.palette;
  profileForm.elements.sort.value = sortSelect.value;
  profileDialog.showModal();
  loadProfileAchievements();
});
document.getElementById('profileClose').addEventListener('click', () => profileDialog.close());
profileForm.addEventListener('submit', event => {
  event.preventDefault();
  settings.theme = profileForm.elements.theme.value;
  settings.density = profileForm.elements.density.value;
  settings.palette = profileForm.elements.palette.value;
  sortSelect.value = profileForm.elements.sort.value;
  applySettings();
  render();
  profileDialog.close();
});
