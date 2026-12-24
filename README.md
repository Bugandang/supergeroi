# Супергерои: 20 миссий

Игровой проект из `superman\Супергерои_ 20 миссий.html`.

Запуск локально: откройте `index.html` в браузере или разверните репозиторий через GitHub Pages.

## Одна игра — GitHub Pages и IU Arena

- Один файл `index.html` для обеих площадок. Сборки нет, отдельного `arena/index.html` нет.
- Прогресс (рекорды миссий и выбранный герой):
  - в IU Arena хранится в `IUArena.storage` под ключом `progress.v1` (`{"v":1,"best":{"номер миссии":секунды},"hero":номер}`);
  - на GitHub Pages и локально хранится в `localStorage` под старыми ключами `sw20` и `sw20h`, как раньше.
- Для проверки Arena есть кнопка `data-iu-start` («▶ Играть»), `globalThis.IUArenaTest` (`state`, `save`, `progress`) и флаг `data-iu-playing`.

## Выпуск

1. Правьте `index.html`.
2. Запустите тесты: `cd tests && npm i && npm test`. Полный прогон идёт около 30–40 минут: программный WebGL в тестовом браузере медленный. Все строки должны быть `PASS`.
3. Сделайте коммит и `git push origin HEAD:refs/heads/main`. GitHub Pages и IU Arena берут один и тот же `index.html` из `main`, поэтому старой сборки не остаётся.

`ORIG_REF=<коммит> npm test` задаёт версию для сравнения (по умолчанию `4de349d` — версия до правок для Arena). `node arena-test.mjs путь/к/index.html` проверяет другой файл.
