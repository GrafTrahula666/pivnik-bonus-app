# Чемпионы прошлых сезонов

> Historical implementation/evidence from 2026-10-03, preserved from PR #190.
> The runtime is already integrated in main (#481). Current regression entry
> point is `scripts/pivnik-lab-browser-smoke.mjs` in VK parity CI, covering the
> materialized Telegram client and VK bundle with fixtures. The commands,
> dependency findings and results below describe the original branch, not
> current CI or a new release approval.

В отдельном экране лиги кнопка «Чемпионы прошлых сезонов» открывает историю
завершённых месяцев, начиная с последнего. Каждый месяц показывает первые
три места по фактически оплаченной сумме; если участников меньше трёх,
показываются только существующие участники. Месяцы без покупок не добавляются.
Есть возврат в лигу, загрузка, пустое состояние и повтор после ошибки.

`GET /api/leaderboard/seasons` в обеих серверных копиях использует общий
read-only расчёт `league-seasons.js`. Доступ требует действующую сессию и
принятые правила. Границы месяцев — Europe/Moscow. Учитываются завершённые
accrue/redeem, cash_paid_cents, покупки объединённых аккаунтов; удалённые
пользователи и отменённые операции исключаются. Равные суммы упорядочены по
id, как в текущей gateway-лиге. Соблюдаются profile_public, show_name,
show_avatar и show_leaderboard_amount; собственный результат виден владельцу.

История рассчитывается по актуальным операциям и профилям, поэтому отмена
операции, удаление/объединение аккаунта или смена приватности отражаются в ней.
Это не отдельный архив неизменяемых наград. Миграций и записей в БД нет.

Проверки на исходной main 18a0fa4: 436/436 тестов; materialize дважды
идемпотентен; check, VK startup parity и VK bundle проходят.
После изменения: 438/438 тестов; повторная материализация сохраняет функцию;
SQL-тест покрывает московские границы, текущий месяц, отмены, режимы операций,
цепочку объединений, удаление, равные суммы, приватность и пустую историю.
Паритет новых маршрутов проверяется отдельным тестом.

`node scripts/league-seasons-browser-smoke.mjs` проверяет реальные функции
навигации/загрузки/рендера клиента и стили на fixture-данных в Telegram/VK,
320/375/430 px: переход/возврат, три месяца, неполный топ, скрытые суммы,
ошибку/повтор, пустую историю, HTML escaping, длинную сумму и отсутствие
горизонтального переполнения. Скриншоты и JSON сохраняются в
artifacts/league-seasons-browser-smoke и публикуются штатным VK parity CI.
Визуально проверены мобильные экраны. Fixtures не являются реальными
результатами пользователей.

Попутные существующие ограничения (не исправляются этой задачей):
- npm audit сообщает три moderate зависимости qs/body-parser/express;
  high/critical нет, npm audit --omit=dev --audit-level=high проходит.
- Старый monthly endpoint в standalone server.js отличается от gateway
  по объединениям/границам/previousMonth. Новая история общая для обеих копий;
  текущая monthly логика и награды не менялись.
