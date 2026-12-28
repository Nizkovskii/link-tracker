# Link Tracker

Рабочая панель для учёта ссылок, хранения миниатюр и проверки изображений.

[Открыть Link Tracker](https://nizkovskii.github.io/link-tracker/) · [Расширение браузера](extension/README.md)

## Структура

- `index.html`, `index.js`, `index.extra.js` — основная панель.
- `profile.js` — личные настройки и достижения.
- `index.styles.css`, `macos.css` — стили интерфейса.
- `login.html`, `config.js` — страница входа и конфигурация проекта.
- `extension/` — расширение браузера.
- `database/migrations/` — SQL для ответственных и истории ссылок.
- `docs/profile-features.md` — описание профилей и порядок применения SQL.

SQL-файлы применяются в Supabase вручную. Публикация сайта на GitHub Pages их не запускает.

Лицензия набора значков находится в [TABLER-LICENSE.txt](TABLER-LICENSE.txt).

Проверки профилей запускаются командой `node --test tests/profile.test.cjs`.
