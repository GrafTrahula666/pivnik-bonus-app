import { VISIT_REWARDS } from './assets/pivnik-winter/visit-rewards.js';
import { createAchievementTransactionPersistence } from './achievement-transaction-persistence.js';

const MOSCOW_TIME_ZONE = 'Europe/Moscow';

const companion = VISIT_REWARDS.find((reward) => reward.achievement);
const visitAchievement = Object.freeze({
  code: companion.achievement,
  title: companion.title,
  description: 'Накопите 25 подтверждённых визитов в «Пути Пивника».',
  rarity: 'legendary',
  icon: 'spark',
  unit: 'count',
  target: companion.visits,
  rewardBeerMl: 0,
  rewardBonus: companion.bonus
});

// One entry per verified Moscow visit date, including linked Evotor receipts.
// UTC is used only for calendar arithmetic on already-local DATE values.
const quests = [
  ['weekend', 'Полный выходной', 'Зайдите в субботу и следующее воскресенье.', 1],
  ['monday', 'С понедельника', 'Зайдите в два разных понедельника.', 2],
  ['mirror', 'Зеркало', 'Зайдите дважды в одно и то же число разных месяцев.', 2],
  ['gap', 'Снова вместе', 'Вернитесь после перерыва минимум в 7 полных дней.', 1],
  ['midweek', 'Экватор', 'Зайдите в среду и пятницу одной недели.', 1],
  ['bridge', 'Мостик', 'Зайдите в воскресенье и следующий понедельник.', 1],
  ['odd', 'Нечётная компания', 'Зайдите в четыре разных дня с нечётным числом месяца.', 4],
  ['trio', 'Три аккорда', 'Зайдите три раза с интервалом ровно два дня между датами.', 1],
  ['halves', 'Две половины', 'Зайдите до 16-го и после 15-го числа одного месяца.', 2],
  ['border', 'На стыке', 'Зайдите в последний день месяца и первое число следующего.', 1],
  ['squares', 'В квадрате', 'В одном месяце посетите три даты из списка 1, 4, 9, 16, 25.', 3],
  ['cycle', 'Один ритм', 'Зайдите в один и тот же день недели три недели подряд.', 3],
  ['week', 'Семь нот', 'Соберите все семь дней недели в пределах одного месяца.', 7],
  ['pairs', 'Парные билеты', 'Соберите четыре пары суббота–воскресенье.', 4],
  ['orbit', 'На орбите', 'Зайдите хотя бы раз в неделю восемь недель подряд. Начало недели — понедельник.', 8],
  ['quarters', 'Четыре главы', 'В одном месяце зайдите в каждый период дважды. Периоды — 1–7, 8–14, 15–21 и 22–конец.', 4],
  ['prime', 'Простые числа', 'Зайдите в шесть разных простых чисел одного месяца. Подойдут 2, 3, 5, 7, 11, 13, 17, 19, 23, 29 и 31.', 6],
  ['constellation', 'Созвездие', 'В трёх разных месяцах соберите все семь дней недели в каждом.', 3],
  ['seasons', 'Времена года', 'Соберите зиму, весну, лето и осень. В каждом сезоне одного года нужны 6 визитов, включая субботу и воскресенье. Зима начинается в декабре.', 4],
  ['voyage', 'Кругосветка', 'Шесть месяцев подряд заходите минимум в четыре разных дня каждого месяца, включая будний и выходной.', 6]
].map(([key,title,description,target], index) => ({
  code: 'quest-' + key, metric: 'quest-' + key, title, description, target,
  icon: index < 12 ? 'calendar' : 'spark',
  rarity: index < 6 ? 'common' : index < 12 ? 'rare' : index < 17 ? 'epic' : 'legendary',
  rewardBonus: index < 6 ? 5 : index < 12 ? 10 : index < 17 ? 30 : 100
}));

export function visitQuestMetrics(days) {
  const dates = new Set(days);
  const months = new Map(), seasons = new Map(), weeks = new Set(), numbers = new Map();
  const result = {};
  const best = (key, n) => { result[key] = Math.max(result[key] || 0, n); };
  const add = key => { result[key] = (result[key] || 0) + 1; };
  function group(map, key) {
    if (!map.has(key)) map.set(key, { weekdays: new Set(), dates: [] });
    return map.get(key);
  }
  let previous;
  const chains = new Map();
  for (const day of [...dates].sort((a,b) => a-b)) {
    const date = new Date(day * 86400000);
    const weekday = (date.getUTCDay()+6)%7, n = date.getUTCDate();
    const month = date.getUTCFullYear()*12 + date.getUTCMonth();
    const week = day-weekday;
    for (const bucket of [group(months,month),group(seasons,Math.floor((month+1)/3))]) {
      bucket.weekdays.add(weekday);
      bucket.dates.push(n);
    }
    weeks.add(week);
    numbers.set(n,(numbers.get(n)||0)+1);
    best('mirror',numbers.get(n));
    if (weekday === 0) add('monday');
    if (weekday === 6 && dates.has(day-1)) { add('weekend'); add('pairs'); }
    if (day-previous >= 8) add('gap');
    if (weekday === 4 && dates.has(day-2)) add('midweek');
    if (weekday === 0 && dates.has(day-1)) add('bridge');
    if (n%2) add('odd');
    if (dates.has(day-2) && dates.has(day-4)) add('trio');
    if (n === 1 && dates.has(day-1)) add('border');
    chains.set(day, (chains.get(day-7)||0)+1);
    best('cycle',chains.get(day));
    previous = day;
  }
  let streak = 0;
  for (const week of weeks) {
    streak = weeks.has(week-7) ? streak+1 : 1;
    best('orbit',streak);
  }
  let lastMonth, voyage = 0;
  for (const [month,{weekdays,dates:nums}] of months) {
    best('halves',new Set(nums.map(n=>n<16)).size);
    best('squares',nums.filter(n=>Number.isInteger(Math.sqrt(n))).length);
    best('prime',nums.filter(n=>[2,3,5,7,11,13,17,19,23,29,31].includes(n)).length);
    best('week',weekdays.size);
    if (weekdays.size===7) add('constellation');
    const parts = [0,0,0,0];
    for (const n of nums) parts[Math.min(3,Math.floor((n-1)/7))]++;
    best('quarters',parts.filter(count=>count>=2).length);
    if (nums.length>=4 && [...weekdays].some(w=>w<5) && (weekdays.has(5)||weekdays.has(6))) {
      voyage = lastMonth===month-1 ? voyage+1 : 1;
      best('voyage',voyage);
      lastMonth=month;
    }
  }
  const collected = new Set();
  for (const [season, bucket] of seasons) {
    if (bucket.dates.length>=6 && bucket.weekdays.has(5) && bucket.weekdays.has(6)) collected.add(season%4);
  }
  return Object.fromEntries(Object.entries({...result,seasons:collected.size}).map(([k,v])=>['quest-'+k,v]));
}

const catalog = [
  {
    code: 'first-purchase',
    title: 'Первый тост',
    description: 'Совершите первую покупку в «Пивнике».',
    rarity: 'common',
    icon: 'receipt',
    metric: 'purchaseCount',
    target: 1,
    rewardBonus: 10
  },
  {
    code: 'single-check-1000',
    title: 'Тысяча за раз',
    description: 'Оплатите один чек на сумму от 1 000 ₽.',
    rarity: 'common',
    icon: 'banknote',
    metric: 'maxCheckCents',
    target: 100_000,
    unit: 'rub',
    rewardBonus: 10
  },
  {
    code: 'three-purchases',
    title: 'Третий звонок',
    description: 'Совершите 3 покупки.',
    rarity: 'common',
    icon: 'triple',
    metric: 'purchaseCount',
    target: 3,
    rewardBonus: 10
  },
  {
    code: 'three-paid-liters',
    title: 'Пенная тройка',
    description: 'Оплатите суммарно 3 литра разливного пива.',
    rarity: 'common',
    icon: 'pint',
    metric: 'paidBeerMl',
    target: 3_000,
    unit: 'liter',
    rewardBonus: 10
  },
  {
    code: 'first-redemption',
    title: 'Бонус в деле',
    description: 'Впервые используйте бонусы при покупке.',
    rarity: 'common',
    icon: 'spark',
    metric: 'redemptionCount',
    target: 1,
    rewardBonus: 10
  },
  {
    code: 'ten-purchases',
    title: 'Свой человек',
    description: 'Совершите 10 покупок.',
    rarity: 'rare',
    icon: 'receipt-stack',
    metric: 'purchaseCount',
    target: 10,
    rewardBonus: 20
  },
  {
    code: 'single-check-3000',
    title: 'Щедрый стол',
    description: 'Оплатите один чек на сумму от 3 000 ₽.',
    rarity: 'rare',
    icon: 'banknote',
    metric: 'maxCheckCents',
    target: 300_000,
    unit: 'rub',
    rewardBonus: 20
  },
  {
    code: 'total-spend-10000',
    title: 'Золотой десяток',
    description: 'Потратьте суммарно 10 000 ₽.',
    rarity: 'rare',
    icon: 'crown',
    metric: 'totalSpendCents',
    target: 1_000_000,
    unit: 'rub',
    rewardBonus: 20
  },
  {
    code: 'fifteen-paid-liters',
    title: 'Пивная миля',
    description: 'Оплатите суммарно 15 литров разливного пива.',
    rarity: 'rare',
    icon: 'pint',
    metric: 'paidBeerMl',
    target: 15_000,
    unit: 'liter',
    rewardBonus: 20
  },
  {
    code: 'five-visit-days',
    title: 'Пять вечеров',
    description: 'Совершайте покупки в 5 разных дней.',
    rarity: 'rare',
    icon: 'calendar',
    metric: 'purchaseDays',
    target: 5,
    rewardBonus: 20
  },
  {
    code: 'spend-500-bonus',
    title: 'Охотник за бонусами',
    description: 'Используйте суммарно 500 бонусов.',
    rarity: 'rare',
    icon: 'bonus',
    metric: 'bonusSpent',
    target: 500,
    unit: 'bonus',
    rewardBonus: 20
  },
  {
    code: 'monthly-top-spender',
    title: 'Король месяца',
    description: 'Займите 1-е место по фактически оплаченным покупкам за завершившийся месяц.',
    rarity: 'epic',
    icon: 'monthly-crown',
    metric: 'previousMonthWinner',
    target: 1,
    rewardBonus: 0,
    rewardBeerMl: 500,
    recurring: 'monthly'
  },
  {
    code: 'fifty-purchases',
    title: 'Хранитель стойки',
    description: 'Совершите 50 покупок.',
    rarity: 'epic',
    icon: 'receipt-stack',
    metric: 'purchaseCount',
    target: 50,
    rewardBonus: 30
  },
  {
    code: 'single-check-7000',
    title: 'Большой пир',
    description: 'Оплатите один чек на сумму от 7 000 ₽.',
    rarity: 'epic',
    icon: 'banknote',
    metric: 'maxCheckCents',
    target: 700_000,
    unit: 'rub',
    rewardBonus: 30
  },
  {
    code: 'total-spend-50000',
    title: 'Печать завсегдатая',
    description: 'Потратьте суммарно 50 000 ₽.',
    rarity: 'epic',
    icon: 'seal',
    metric: 'totalSpendCents',
    target: 5_000_000,
    unit: 'rub',
    rewardBonus: 30
  },
  {
    code: 'fifty-paid-liters',
    title: 'Мастер пенной школы',
    description: 'Оплатите суммарно 50 литров разливного пива.',
    rarity: 'epic',
    icon: 'pint',
    metric: 'paidBeerMl',
    target: 50_000,
    unit: 'liter',
    rewardBonus: 30
  },
  ...quests,
  {
    code: 'twenty-visit-days',
    title: 'Летописец Пивника',
    description: 'Совершайте покупки в 20 разных дней.',
    rarity: 'epic',
    icon: 'calendar',
    metric: 'purchaseDays',
    target: 20,
    rewardBonus: 30
  }
];

export const ACHIEVEMENT_CATALOG = Object.freeze(
  catalog.map((item) => Object.freeze({
    rewardBeerMl: 0,
    rewardBonus: 0,
    unit: 'count',
    recurring: null,
    ...item
  }))
);

// PIVNIK Business can switch automatic achievements off, change their bonus and add its own
// achievements that are only given by hand. Without saved settings the catalog above applies as is.
const RARITIES = new Set(['common', 'rare', 'epic', 'legendary']);
const MAX_REWARD_BONUS = 100_000;
const MAX_CUSTOM_ACHIEVEMENTS = 100;
const EMPTY_SETTINGS = Object.freeze({ overrides: Object.freeze({}), custom: Object.freeze([]) });
let achievementSettings = EMPTY_SETTINGS;

function settingsError(message) {
  return Object.assign(new Error(message), { statusCode: 400 });
}

function rewardBonusValue(value, label) {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 0 || parsed > MAX_REWARD_BONUS) {
    throw settingsError(`${label}: награда должна быть целым числом от 0 до ${MAX_REWARD_BONUS}.`);
  }
  return parsed;
}

export function normalizeAchievementSettings(raw) {
  const input = raw && typeof raw === 'object' ? raw : {};
  const known = new Map(ACHIEVEMENT_CATALOG.map((item) => [item.code, item]));
  const overrides = {};
  const rawOverrides = input.overrides && typeof input.overrides === 'object' ? input.overrides : {};
  for (const [code, value] of Object.entries(rawOverrides)) {
    const definition = known.get(code);
    if (!definition) continue;
    const item = value && typeof value === 'object' ? value : {};
    const override = {};
    if (item.enabled === false) override.enabled = false;
    if (item.rewardBonus !== undefined && item.rewardBonus !== null) {
      const bonus = rewardBonusValue(item.rewardBonus, definition.title);
      if (bonus !== definition.rewardBonus) override.rewardBonus = bonus;
    }
    if (Object.keys(override).length) overrides[code] = Object.freeze(override);
  }
  const rawCustom = Array.isArray(input.custom) ? input.custom : [];
  if (rawCustom.length > MAX_CUSTOM_ACHIEVEMENTS) throw settingsError(`Можно добавить не больше ${MAX_CUSTOM_ACHIEVEMENTS} своих достижений.`);
  const codes = new Set(known.keys());
  const custom = rawCustom.map((value) => {
    const item = value && typeof value === 'object' ? value : {};
    const code = String(item.code || '').trim().toLowerCase();
    if (!/^custom-[a-z0-9-]{1,60}$/.test(code)) throw settingsError('Код своего достижения должен начинаться с custom-.');
    if (codes.has(code)) throw settingsError('Коды достижений не должны повторяться.');
    codes.add(code);
    const title = String(item.title || '').trim();
    if (!title || title.length > 80) throw settingsError('Название достижения: от 1 до 80 символов.');
    const description = String(item.description || '').trim();
    if (description.length > 300) throw settingsError(`«${title}»: описание не длиннее 300 символов.`);
    const rarity = RARITIES.has(item.rarity) ? item.rarity : 'rare';
    return Object.freeze({ code, title, description, rarity, rewardBonus: rewardBonusValue(item.rewardBonus ?? 0, title) });
  });
  return Object.freeze({ overrides: Object.freeze(overrides), custom: Object.freeze(custom) });
}

// Applies settings read from the database. Broken settings fall back to the built-in catalog.
export function configureAchievements(raw) {
  try {
    achievementSettings = raw ? normalizeAchievementSettings(raw) : EMPTY_SETTINGS;
  } catch (error) {
    console.warn('Achievement settings ignored:', error.message);
    achievementSettings = EMPTY_SETTINGS;
  }
}

export function achievementSettingsSnapshot() {
  return achievementSettings;
}

// The catalog as guests get it now: built-in achievements with Business overrides, then manual ones.
export function activeAchievementCatalog() {
  const { overrides, custom } = achievementSettings;
  return [
    ...ACHIEVEMENT_CATALOG.map((definition) => {
      const override = overrides[definition.code];
      return override
        ? { ...definition, rewardBonus: override.rewardBonus ?? definition.rewardBonus, enabled: override.enabled !== false }
        : { ...definition, enabled: true };
    }),
    ...custom.map((item) => ({
      ...item,
      icon: 'spark',
      metric: 'manual',
      target: 1,
      unit: 'count',
      recurring: null,
      rewardBeerMl: 0,
      manual: true,
      enabled: true
    }))
  ];
}

function automaticCatalog() {
  return activeAchievementCatalog().filter((definition) => definition.enabled && !definition.manual);
}

function isAutomaticallyAwarded(definition) {
  return achievementSettings.overrides[definition.code]?.enabled !== false;
}

function withBusinessReward(definition) {
  const rewardBonus = achievementSettings.overrides[definition.code]?.rewardBonus;
  return rewardBonus === undefined ? definition : { ...definition, rewardBonus };
}

function number(value) {
  const parsed = Number(value || 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

function hasRows(result) {
  return Array.isArray(result?.rows) && result.rows.length > 0;
}

function rublesFromCents(value) {
  return Math.round(number(value)) / 100;
}

function litersFromMl(value) {
  return Math.round(number(value)) / 1000;
}

function formatNumber(value, maximumFractionDigits = 0) {
  return new Intl.NumberFormat('ru-RU', { maximumFractionDigits }).format(number(value));
}

function progressLabel(definition, current) {
  if (definition.unit === 'rub') {
    return `${formatNumber(rublesFromCents(current))} / ${formatNumber(rublesFromCents(definition.target))} ₽`;
  }
  if (definition.unit === 'liter') {
    return `${formatNumber(litersFromMl(current), 2)} / ${formatNumber(litersFromMl(definition.target), 2)} л`;
  }
  if (definition.unit === 'bonus') {
    return `${formatNumber(current)} / ${formatNumber(definition.target)} Б`;
  }
  return `${formatNumber(current)} / ${formatNumber(definition.target)}`;
}

function publicDefinition(definition, current = 0) {
  const normalizedCurrent = Math.max(0, number(current));
  const target = Math.max(1, number(definition.target));
  return {
    code: definition.code,
    title: definition.title,
    description: definition.description,
    rarity: definition.rarity,
    icon: definition.icon,
    unit: definition.unit,
    rewardBonus: number(definition.rewardBonus),
    rewardBeerMl: number(definition.rewardBeerMl),
    rewardBeerLiters: litersFromMl(definition.rewardBeerMl),
    rewardLabel: definition.rewardBeerMl
      ? '1 бесплатная пинта · 0,5 л'
      : `+${formatNumber(definition.rewardBonus)} бонусов`,
    recurring: definition.recurring,
    progress: {
      current: Math.min(normalizedCurrent, target),
      target,
      percent: Math.min(100, Math.round((normalizedCurrent / target) * 100)),
      label: progressLabel(definition, Math.min(normalizedCurrent, target))
    }
  };
}

export function evaluateAchievementCatalog(metrics = {}, catalog = automaticCatalog()) {
  return catalog.map((definition) => {
    const current = number(metrics[definition.metric]);
    return {
      ...publicDefinition(definition, current),
      eligible: current >= definition.target
    };
  });
}

async function collectMetrics(db, userId) {
  const result = await db.query(
    `SELECT
       COUNT(*) FILTER (
         WHERE t.status = 'completed' AND t.mode IN ('accrue','redeem')
       )::bigint AS purchase_count,
       COUNT(*) FILTER (
         WHERE t.status = 'completed' AND t.mode = 'redeem'
       )::bigint AS redemption_count,
       COUNT(DISTINCT (t.created_at AT TIME ZONE $2)::date) FILTER (
         WHERE t.status = 'completed' AND t.mode IN ('accrue','redeem')
       )::bigint AS purchase_days,
       COALESCE(SUM(t.cash_paid_cents) FILTER (
         WHERE t.status = 'completed' AND t.mode IN ('accrue','redeem')
       ), 0)::bigint AS total_spend_cents,
       COALESCE(MAX(t.check_amount_cents) FILTER (
         WHERE t.status = 'completed' AND t.mode IN ('accrue','redeem')
       ), 0)::bigint AS max_check_cents,
       COALESCE(SUM(t.bonus_spent) FILTER (
         WHERE t.status = 'completed' AND t.mode IN ('redeem','shop')
       ), 0)::bigint AS bonus_spent,
       COALESCE(MAX(bl.paid_ml_total), 0)::bigint AS paid_beer_ml
     FROM users u
     LEFT JOIN transactions t ON t.client_id = u.id
     LEFT JOIN beer_loyalty bl ON bl.user_id = u.id
     WHERE u.id = $1::bigint AND u.merged_into_user_id IS NULL
     GROUP BY u.id`,
    [userId, MOSCOW_TIME_ZONE]
  );
  const row = result.rows[0] || {};
  // The standalone legacy server can run without the gateway visit migration.
  const schema = await db.query("SELECT to_regclass('pivnik_visits') AS ledger");
  const days = schema.rows[0]?.ledger ? (await db.query(
    "SELECT visit_day - DATE '1970-01-01' AS day FROM pivnik_visits WHERE user_id = $1", [userId]
  )).rows.map(row => Number(row.day)) : [];
  return {
    ...visitQuestMetrics(days),
    purchaseCount: number(row.purchase_count),
    redemptionCount: number(row.redemption_count),
    purchaseDays: number(row.purchase_days),
    totalSpendCents: number(row.total_spend_cents),
    maxCheckCents: number(row.max_check_cents),
    bonusSpent: number(row.bonus_spent),
    paidBeerMl: number(row.paid_beer_ml),
    previousMonthWinner: 0
  };
}

async function previousMonthWinner(db, userId) {
  const result = await db.query(
    `WITH bounds AS (
       SELECT
         ((date_trunc('month', NOW() AT TIME ZONE $2) - INTERVAL '1 month')
           AT TIME ZONE $2) AS starts_at,
         (date_trunc('month', NOW() AT TIME ZONE $2)
           AT TIME ZONE $2) AS ends_at,
         to_char(
           date_trunc('month', NOW() AT TIME ZONE $2) - INTERVAL '1 month',
           'YYYY-MM'
         ) AS period_key
     ), spend AS (
       SELECT t.client_id AS user_id, SUM(t.cash_paid_cents)::bigint AS spend_cents
       FROM transactions t
       CROSS JOIN bounds b
       JOIN users u ON u.id = t.client_id AND u.merged_into_user_id IS NULL
       WHERE t.status = 'completed'
         AND t.mode IN ('accrue','redeem')
         AND t.created_at >= b.starts_at
         AND t.created_at < b.ends_at
       GROUP BY t.client_id
     ), ranked AS (
       SELECT s.*, ROW_NUMBER() OVER (
         ORDER BY s.spend_cents DESC, s.user_id ASC
       ) AS position
       FROM spend s
       WHERE s.spend_cents > 0
     )
     SELECT b.period_key,
            COALESCE(r.user_id = $1::bigint AND r.position = 1, FALSE) AS is_winner,
            COALESCE(r.spend_cents, 0)::bigint AS winner_spend_cents
     FROM bounds b
     LEFT JOIN ranked r ON r.position = 1`,
    [userId, MOSCOW_TIME_ZONE]
  );
  return {
    periodKey: String(result.rows[0]?.period_key || ''),
    isWinner: Boolean(result.rows[0]?.is_winner),
    winnerSpendCents: number(result.rows[0]?.winner_spend_cents)
  };
}

function grantCode(definition, periodKey = '') {
  return definition.recurring === 'monthly'
    ? `achievement:${definition.code}:${periodKey}`
    : `achievement:${definition.code}`;
}

function achievementRequestKey(definition, userId, periodKey = '') {
  return definition.recurring === 'monthly'
    ? `achievement:${userId}:${definition.code}:${periodKey}`
    : `achievement:${userId}:${definition.code}`;
}

async function awardAchievement(db, userId, definition, periodKey = '') {
  const code = grantCode(definition, periodKey);
  const requestKey = achievementRequestKey(definition, userId, periodKey);
  const inserted = await db.query(
    `INSERT INTO reward_grants (
       code, user_id, amount, source, achievement_code,
       achievement_period, reward_beer_ml
     ) VALUES (
       $1, $2::bigint, $3::bigint, 'achievement', $4, $5, $6::bigint
     )
     ON CONFLICT (code, user_id) DO NOTHING
     RETURNING code`,
    [
      code,
      userId,
      number(definition.rewardBonus),
      definition.code,
      periodKey || null,
      number(definition.rewardBeerMl)
    ]
  );
  if (!hasRows(inserted)) return false;

  const wallet = await db.query(
    `UPDATE wallets
     SET balance = balance + $1::bigint, updated_at = NOW()
     WHERE user_id = $2::bigint
     RETURNING balance`,
    [number(definition.rewardBonus), userId]
  );
  if (!hasRows(wallet)) throw new Error('Бонусный кошелёк достижения не найден.');

  if (definition.rewardBeerMl) {
    const beer = await db.query(
      `UPDATE beer_loyalty
       SET gift_ml_balance = gift_ml_balance + $1::bigint, updated_at = NOW()
       WHERE user_id = $2::bigint
       RETURNING gift_ml_balance`,
      [number(definition.rewardBeerMl), userId]
    );
    if (!hasRows(beer)) throw new Error('Пивной баланс достижения не найден.');
  }

  const rewardDescription = definition.rewardBeerMl
    ? '1 бесплатная пинта пива (0,5 л)'
    : `${definition.rewardBonus} бонусов`;
  const persistAchievementTransaction = createAchievementTransactionPersistence({
    query: (...args) => db.query(...args),
    scopedWritesEnabled: false
  });
  await persistAchievementTransaction({
    transaction: {
      request_key: requestKey,
      client_id: userId,
      mode: 'achievement',
      status: 'completed',
      bonus_earned: number(definition.rewardBonus),
      beer_gift_earned_ml: number(definition.rewardBeerMl),
      balance_after: number(wallet.rows[0].balance),
      reason: `Достижение «${definition.title}» — ${rewardDescription}`,
      reward_code: code
    }
  });
  return true;
}

async function acquireClient(db) {
  if (typeof db?.connect === 'function') {
    const client = await db.connect();
    return { client, release: () => client.release() };
  }
  return { client: db, release: () => {} };
}

export async function syncUserAchievements(db, userId) {
  const { client, release } = await acquireClient(db);
  try {
    await client.query('BEGIN');
    const activeUser = await client.query(
      `SELECT id FROM users
       WHERE id = $1::bigint AND merged_into_user_id IS NULL
       FOR UPDATE`,
      [userId]
    );
    if (!hasRows(activeUser)) {
      await client.query('ROLLBACK');
      return { granted: [] };
    }

    await client.query(
      `INSERT INTO wallets (user_id, balance)
       VALUES ($1::bigint, 0)
       ON CONFLICT (user_id) DO NOTHING`,
      [userId]
    );
    await client.query(
      `INSERT INTO beer_loyalty (user_id)
       VALUES ($1::bigint)
       ON CONFLICT (user_id) DO NOTHING`,
      [userId]
    );

    const metrics = await collectMetrics(client, userId);
    const monthly = await previousMonthWinner(client, userId);
    metrics.previousMonthWinner = monthly.isWinner ? 1 : 0;

    const granted = [];
    for (const definition of ACHIEVEMENT_CATALOG) {
      if (number(metrics[definition.metric]) < definition.target) continue;
      if (!isAutomaticallyAwarded(definition)) continue;
      const periodKey = definition.recurring === 'monthly' ? monthly.periodKey : '';
      if (definition.recurring === 'monthly' && !periodKey) continue;
      if (await awardAchievement(client, userId, withBusinessReward(definition), periodKey)) {
        granted.push(grantCode(definition, periodKey));
      }
    }
    await client.query('COMMIT');
    return { granted };
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch {}
    throw error;
  } finally {
    release();
  }
}

export async function getUserAchievementState(db, userId, { sync = true } = {}) {
  if (sync) await syncUserAchievements(db, userId);
  const metrics = await collectMetrics(db, userId);
  const monthly = await previousMonthWinner(db, userId);
  const grantsResult = await db.query(
    `SELECT code, achievement_code, achievement_period, amount,
            reward_beer_ml, created_at, announced_at
     FROM reward_grants
     WHERE user_id = $1::bigint
       AND source = 'achievement'
       AND achievement_code IS NOT NULL
     ORDER BY created_at DESC, code DESC`,
    [userId]
  );
  metrics.previousMonthWinner = monthly.isWinner ? 1 : 0;

  const grants = grantsResult.rows;
  const awarded = awardedAchievementState(grants);
  const achievements = evaluateAchievementCatalog(metrics).map((item) => ({
    ...item,
    ...(awarded.byCode.get(item.code) || {
      earned: false,
      locked: true,
      grantCode: null,
      grantedAt: null,
      announced: false,
      periodKey: null
    })
  }));
  // Switched-off and manual achievements stay visible to the guests who already have them.
  const shown = new Set(achievements.map((item) => item.code));
  for (const definition of [...activeAchievementCatalog(), visitAchievement]) {
    const earned = awarded.byCode.get(definition.code);
    if (!shown.has(definition.code) && earned?.earned) achievements.push({ ...earned, eligible: true });
  }
  const byCode = new Map(achievements.map((item) => [item.code, item]));
  const earned = achievements.filter((item) => item.earned);
  const unannounced = awarded.unannouncedRows
    .map((row) => ({
      ...byCode.get(row.achievement_code),
      grantCode: row.code,
      grantedAt: row.created_at,
      announced: false,
      periodKey: row.achievement_period || null,
      rewardBonus: number(row.amount),
      rewardBeerMl: number(row.reward_beer_ml),
      rewardBeerLiters: litersFromMl(row.reward_beer_ml)
    }))
    .filter((item) => item.code);

  return { achievements, earned, unannounced };
}

function awardedAchievementState(grants) {
  const latestByAchievement = new Map();
  for (const row of grants) {
    if (!latestByAchievement.has(row.achievement_code)) {
      latestByAchievement.set(row.achievement_code, row);
    }
  }

  // Only actual grants may replace the measured progress with a completed definition.
  const byCode = new Map([...activeAchievementCatalog(), visitAchievement]
    .filter(definition => latestByAchievement.has(definition.code))
    .map((definition) => {
    const grant = latestByAchievement.get(definition.code);
    return [definition.code, {
      ...publicDefinition(definition, definition.target),
      earned: Boolean(grant),
      locked: !grant,
      grantCode: grant?.code || null,
      grantedAt: grant?.created_at || null,
      announced: grant ? Boolean(grant.announced_at) : false,
      periodKey: grant?.achievement_period || null
    }];
  }));
  return {
    byCode,
    unannouncedRows: grants.filter((row) => !row.announced_at)
  };
}

export async function getUserEarnedAchievementState(db, userId) {
  const result = await db.query(
    `SELECT code, achievement_code, achievement_period, amount,
            reward_beer_ml, created_at, announced_at
     FROM reward_grants
     WHERE user_id = $1::bigint
       AND source = 'achievement'
       AND achievement_code IS NOT NULL
     ORDER BY created_at DESC, code DESC`,
    [userId]
  );
  const awarded = awardedAchievementState(result.rows);
  const earned = [...awarded.byCode.values()].filter((item) => item.earned);
  const unannounced = awarded.unannouncedRows
    .map((row) => ({
      ...awarded.byCode.get(row.achievement_code),
      grantCode: row.code,
      grantedAt: row.created_at,
      announced: false,
      periodKey: row.achievement_period || null,
      rewardBonus: number(row.amount),
      rewardBeerMl: number(row.reward_beer_ml),
      rewardBeerLiters: litersFromMl(row.reward_beer_ml)
    }))
    .filter((item) => item.code);
  return { earned, unannounced };
}

export async function acknowledgeAchievement(db, userId, code) {
  const result = await db.query(
    `UPDATE reward_grants
     SET announced_at = COALESCE(announced_at, NOW())
     WHERE user_id = $1::bigint
       AND code = $2
       AND source = 'achievement'
     RETURNING code`,
    [userId, String(code || '')]
  );
  return hasRows(result);
}
// Gives an achievement and its reward by hand (PIVNIK Business). Uses the same grant code as the
// automatic award, so a guest never gets the same achievement twice.
export async function grantAchievementManually(db, userId, code) {
  const definition = activeAchievementCatalog().find((item) => item.code === String(code || ''));
  if (!definition) throw Object.assign(new Error('Такого достижения нет.'), { statusCode: 404 });
  if (definition.recurring) throw Object.assign(new Error('Это достижение выдаётся автоматически раз в месяц.'), { statusCode: 400 });
  const { client, release } = await acquireClient(db);
  try {
    await client.query('BEGIN');
    const user = await client.query(
      `SELECT id FROM users
       WHERE id = $1::bigint AND merged_into_user_id IS NULL AND deleted_at IS NULL
       FOR UPDATE`,
      [userId]
    );
    if (!hasRows(user)) throw Object.assign(new Error('Гость не найден.'), { statusCode: 404 });
    await client.query('INSERT INTO wallets (user_id, balance) VALUES ($1::bigint, 0) ON CONFLICT (user_id) DO NOTHING', [userId]);
    await client.query('INSERT INTO beer_loyalty (user_id) VALUES ($1::bigint) ON CONFLICT (user_id) DO NOTHING', [userId]);
    const granted = await awardAchievement(client, userId, definition, '');
    if (!granted) throw Object.assign(new Error('У гостя уже есть это достижение.'), { statusCode: 409 });
    const wallet = await client.query('SELECT balance FROM wallets WHERE user_id = $1::bigint', [userId]);
    await client.query('COMMIT');
    return {
      code: definition.code,
      title: definition.title,
      rewardBonus: number(definition.rewardBonus),
      rewardBeerMl: number(definition.rewardBeerMl),
      balance: number(wallet.rows[0]?.balance)
    };
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch {}
    throw error;
  } finally {
    release();
  }
}
