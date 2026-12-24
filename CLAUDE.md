# Инструкция для ИИ-помощника

- Оригинал игры — `index.html` в `main`. Тот же файл публикуется на GitHub Pages и отправляется в IU Arena. Не создавай вторую версию или упрощённую графику.
- Игра одиночная. Не добавляй сеть, комнаты и лобби, если автор не попросит.
- Прогресс: если есть `globalThis.IUArena`, используй `IUArena.storage` и ключ `progress.v1`, иначе `localStorage` (`sw20`, `sw20h`). Не стирай данные неизвестной версии.
- Перед каждым выпуском сверяй требования с https://iuarena.org/students/studio/guide/v1/ru.md, затем запусти `cd tests && npm i && npm test`. Отправляй только при всех `PASS`: `git push origin HEAD:refs/heads/main`, без force. Затем сверь `git rev-parse HEAD` с `git ls-remote origin refs/heads/main`.
