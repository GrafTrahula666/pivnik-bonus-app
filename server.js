import { getVisitProgress, recordVisitForPurchase, updateVisitProgress, removeVisitProgress } from './pivnik-visits.js';
import { getLeagueSeasons } from './league-seasons.js';
import { registerWalletRoutes } from './routes/wallet.js';
import { createSpaceverseCustomerHttp } from './routes/spaceverse-customer.js';
import { createSpaceversePosHttp } from './routes/spaceverse-pos.js';
import { createPosHttp } from './pos/http.js';
import { posBonusConfig, processPosBonuses } from './pos/bonus.js';
import { evotorConfig } from './pos/evotor-client.js';
import { syncEvotor } from './pos/sync.js';
import { syncEvotorRecent } from './pos/recent-sync.js';
import compression from 'compression';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import helmet from 'helmet';
import pg from 'pg';
import { GOLD_BARS_FRAME, REWARD_FRAMES, CREATOR_FRAME, isCreatorFrameOwner, selectedRewardFrame, OWNER_FRAME_REPAIR_SQL, FRAME_OWNER_IDENTITY_SQL, GRANTABLE_FRAMES, GRANTABLE_FRAME_CODES, giftedFrameChoices, PERSONAL_FRAME_OWNERSHIP_SQL } from './personal-profile-frames.js';
import {
  BUSINESS_RUNTIME_CONFIG_SQL,
  onRuntimeConfig,
  readRuntimeConfigMeta,
  saveRuntimeConfig,
  startRuntimeConfigRefresh
} from './business-runtime-config.js';
import { configureLoyalty, normalizeLoyaltySettings, statusForSpend, statusLevels, topStatus, welcomeBonusAmount } from './loyalty-config.js';
import { configureWheel, normalizeWheelSettings, wheelPrizeChances, wheelSettingsSnapshot } from './wheel.js';
import QRCode from 'qrcode';
import {
  ACHIEVEMENT_CATALOG,
  achievementSettingsSnapshot,
  acknowledgeAchievement,
  activeAchievementCatalog,
  configureAchievements,
  grantAchievementManually,
  normalizeAchievementSettings,
  getUserAchievementState,
  getUserEarnedAchievementState,
  syncUserAchievements
} from './achievements.js';
import {
  PIVNIK_PLATFORM_FRAME_ANCESTORS,
  effectiveRoleForAuthenticatedIdentity,
  normalizeRequestKey,
  signSession as signCoreSession,
  validateTelegramInitData as validateCoreTelegramInitData,
  verifySession as verifyCoreSession
} from './platform-core.js';
import { guardSpaceverseRuntimeStartup } from './spaceverse-runtime-manifest.js';
import { resolvePersonalQrRecord } from './qr-resolver.js';
import { createAdminAdjustmentPersistence } from './admin-adjustment-persistence.js';
import { createShopPurchasePersistence } from './shop-purchase-persistence.js';
import { createStaffTransactionPersistence } from './staff-transaction-persistence.js';
import { createBeerGiftTransactionPersistence } from './beer-gift-transaction-persistence.js';
import { createBroadcastCampaignStore } from './broadcast-campaign-store.js';
import {
  adminUserCrmStatus,
  adminUserDisplayName,
  adminUserDisplayUsername,
  queryAdminUserDirectory
} from './admin-user-directory.js';

const { Pool } = pg;
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const port = Number(process.env.PORT || 3000);
const botToken = process.env.TELEGRAM_BOT_TOKEN || '';
const vkCommunityId = String(process.env.VK_COMMUNITY_ID || '').trim();
const vkCommunityToken = String(process.env.VK_COMMUNITY_TOKEN || '').trim();
const vkApiVersion = String(process.env.VK_API_VERSION || '5.199').trim() || '5.199';
const ownerTelegramId = String(process.env.OWNER_TELEGRAM_ID || '').trim();
const ownerVkId = String(process.env.OWNER_VK_ID || '').trim();
const ownerTelegramUsername = String(process.env.OWNER_TELEGRAM_USERNAME || '').replace(/^@/, '').trim();
const annaTelegramId = String(process.env.ANNA_TELEGRAM_ID || '').trim();
const olesyaTelegramId = String(process.env.OLESYA_TELEGRAM_ID || '').trim();
const vladislavTelegramId = String(process.env.VLADISLAV_TELEGRAM_ID || '').trim();
const appleWalletIssuerUrl = String(process.env.APPLE_WALLET_ISSUER_URL || '').trim();
const googleWalletIssuerUrl = String(process.env.GOOGLE_WALLET_ISSUER_URL || '').trim();
const allowDemo = String(process.env.ALLOW_DEMO || '').toLowerCase() === 'true';
const isChildServer = process.env.PIVNIK_CHILD_SERVER === '1';
const visitPurchasesEnabled = isChildServer && process.env.SPACEVERSE_RUNTIME_MODE !== 'tenant';
const sessionSecret = crypto
  .createHash('sha256')
  .update(process.env.SESSION_SECRET || `pivnik:${botToken || 'local-development'}`)
  .digest();

if (!process.env.DATABASE_URL) {
  console.error('DATABASE_URL is required.');
  process.exit(1);
}

const useSsl = !String(process.env.DATABASE_URL).includes('railway.internal');
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: useSsl ? { rejectUnauthorized: false } : false,
  max: 10,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 10_000
});

const broadcastCampaignStore = createBroadcastCampaignStore(pool);

const app = express();
app.disable('x-powered-by');
app.use(helmet({ contentSecurityPolicy: false, crossOriginResourcePolicy: false }));
app.use(compression());
app.use(express.json({ limit: '1mb' }));
let spaceverseCustomerHttp = null;
let spaceversePosHttp = null;
app.use((req, res, next) => {
  if (!spaceverseCustomerHttp) return next();
  (async () => {
    if (spaceversePosHttp && await spaceversePosHttp(req, res)) return true;
    return spaceverseCustomerHttp(req, res);
  })().then(handled => { if (!handled) next(); }).catch(next);
});
app.use('/assets', express.static(path.join(__dirname, 'assets'), { maxAge: '1h' }));

// Allow the Run frame in Lab and in the same Mini App hosts as its parent.
app.use('/run', express.static(path.join(__dirname, 'minigames', 'pivnik-run'), {
  maxAge: '1h',
  setHeaders(res, file) {
    if (path.basename(file) !== 'index.html' || res.req.query?.lab !== '1') return;
    res.removeHeader('x-frame-options');
    res.setHeader('content-security-policy', `frame-ancestors 'self' ${PIVNIK_PLATFORM_FRAME_ANCESTORS}`);
  }
}));

app.use('/winter-fight', express.static(path.join(__dirname, 'minigames', 'pivnik-winter'), {
  setHeaders(res, file) {
    if (path.basename(file) !== 'index.html' || res.req.query?.lab !== '1') return;
    res.removeHeader('x-frame-options');
    res.setHeader('content-security-policy', `frame-ancestors 'self' ${PIVNIK_PLATFORM_FRAME_ANCESTORS}`);
  }
}));

const PERSONAL_QR_PREFIX = 'PIVNIK:';
const SUSPICIOUS_THRESHOLD_CENTS = 300_000;
const TERMS_VERSION = '2026-08-08';
const BEER_PAID_TARGET_ML = 14_000;
const BEER_GIFT_ML = 1_000;
const MAX_BEER_ML_PER_TRANSACTION = 100_000;
const STAFF_CANCEL_LIMIT = 3;
const UNLIMITED_BONUS_BALANCE = 9_999_999_999_999;
const MAX_CONTENT_IMAGE_BYTES = 3_200_000;
const AVATAR_SOURCES = new Set(['preset_male', 'preset_female', 'telegram', 'animal']);
const ANIMAL_AVATARS = new Set([
  '01-panda','02-cat','03-dog','04-fox','05-bear','06-rabbit','07-owl','08-raccoon','09-wolf','10-deer',
  '11-koala','12-tiger','13-red-panda','14-penguin','15-mouse','16-dragon','17-unicorn','18-griffin','19-fire-imp'
]);
const AGE_GROUPS = new Set(['18-24', '25-34', '35-44', '45-54', '55+']);
const SHOP_CATEGORIES = new Set(['craft', 'limited', 'profile', 'other']);
const SHOP_PRICE_TYPES = new Set(['bonus', 'rub', 'pending']);
const DEFAULT_PROMOTIONS = [
  { code: 'welcome-100', title: '100 бонусов за первый вход', description: 'Начисляются автоматически при первой регистрации в приложении.', badge: '+100 Б', active: true, sortOrder: 10 },
  { code: 'orange-blanche-1-plus-1-3', title: 'Orange Blanche 1+1=3', description: 'Берите две Orange Blanche — третью пинту получите в подарок. Условия и наличие уточняйте у сотрудника бара.', badge: '1+1=3', active: true, sortOrder: 15 },
  { code: 'beer-15', title: 'Каждый 15-й литр — подарок', description: 'Оплатите 14 литров разливного пива и получите 1 литр бесплатно.', badge: '14 → 1', active: true, sortOrder: 20 },
  { code: 'referral-beta', title: 'Пригласить друга', description: 'Реферальная программа пока недоступна.', badge: 'Скоро', active: false, sortOrder: 30 }
];
const DEFAULT_SHOP_ITEMS = [
  { code: 'cider-dalnyaya-dacha', title: 'Сидр «Дальняя дача»', subtitle: 'Бутылочная позиция. Выдача только в баре, 18+.', category: 'craft', priceType: 'bonus', bonusPrice: 499, cashPrice: 0, imageSrc: '/assets/shop/cider-dalnyaya-dacha.svg', active: true, sortOrder: 10 },
  { code: 'limited-frost-nova', title: 'Frost Nova', subtitle: 'Коллекционная кружка Limited Edition. Детали и стоимость уточняются лично.', category: 'limited', priceType: 'pending', bonusPrice: 0, cashPrice: 0, imageSrc: '/assets/shop/frost-nova.svg', active: true, sortOrder: 20 },
  { code: 'limited-named-glass', title: 'Именной бокал', subtitle: 'Персональный бокал с именем, надписью или короткой фразой.', category: 'limited', priceType: 'pending', bonusPrice: 0, cashPrice: 0, imageSrc: '/assets/shop/named-glass.svg', active: true, sortOrder: 30 },
  { code: 'frame-money-owner', title: 'Рамка с долларами', subtitle: 'Анимированное оформление профиля в стиле владельца приложения.', category: 'profile', priceType: 'rub', bonusPrice: 0, cashPrice: 1000, imageSrc: '/assets/shop/frame-money.svg', active: true, sortOrder: 40 },
  { code: 'frame-fire-partner', title: 'Огненная рамка', subtitle: 'Анимированное оформление профиля в стиле Виталика.', category: 'profile', priceType: 'rub', bonusPrice: 0, cashPrice: 1000, imageSrc: '/assets/shop/frame-fire.svg', active: true, sortOrder: 50 },
  { code: 'frame-diamond', title: 'Алмазная рамка', subtitle: 'Холодное сияние и гранёная анимация вокруг аватара.', category: 'profile', priceType: 'bonus', bonusPrice: 999, cashPrice: 0, imageSrc: '/assets/shop/frame-diamond.svg', active: true, sortOrder: 60 }
];
const QR_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

const DEFAULT_DESIGN = {
  version: 9,
  colors: {
    background: '#07090c',
    header: '#0b0e13',
    surface: '#10141a',
    card: '#131820',
    text: '#f4f6f8',
    muted: '#98a0ab',
    accent: '#f4f6f8',
    accentSoft: '#cfd5dc'
  },
  texts: {
    brand: 'Пивник',
    balanceLabel: 'Ваш баланс',
    byline: 'by Kirill Gamilton',
    qrButton: 'Показать QR'
  },
  sections: {
    promos: true,
    featured: true,
    leaderboard: true,
    team: true,
    byline: true
  },
  radius: 20,
  splash: {
    enabled: false,
    imageUrl: ''
  }
};

function makeShortCode() {
  const chars = Array.from({ length: 8 }, () => QR_ALPHABET[crypto.randomInt(0, QR_ALPHABET.length)]).join('');
  return `PVK-${chars.slice(0, 4)}-${chars.slice(4)}`;
}

function normalizeStaffPin(value) {
  const pin = String(value || '').trim();
  return /^\d{4,6}$/.test(pin) ? pin : '';
}

function normalizeAvatarSource(value) {
  const source = String(value || '').trim();
  return AVATAR_SOURCES.has(source) ? source : 'preset_male';
}

function normalizeAvatarKey(source, value) {
  if (source !== 'animal') return null;
  const key = String(value || '').trim();
  return ANIMAL_AVATARS.has(key) ? key : null;
}

function normalizeAgeGroup(value) {
  const age = String(value || '').trim();
  return AGE_GROUPS.has(age) ? age : null;
}

function normalizeShopCategory(value) {
  const category = String(value || '').trim();
  return SHOP_CATEGORIES.has(category) ? category : 'other';
}

function normalizeShopPriceType(value) {
  const type = String(value || '').trim();
  return SHOP_PRICE_TYPES.has(type) ? type : 'bonus';
}

function isOwnerRow(row) {
  return Boolean(ownerTelegramId && String(row?.telegram_id || row?.telegramId || '') === ownerTelegramId);
}

function isAnnaRow(row) {
  const telegramId = String(row?.telegram_id || row?.telegramId || '');
  return Boolean(annaTelegramId && telegramId === annaTelegramId);
}

function hasUnlimitedBonus(row) {
  return Boolean(row?.unlimited_bonus) || isOwnerRow(row) || row?.role === 'viewer';
}

// Anna frame entitlement and consent persistence hotfix 2026-08-06. A persisted personal frame remains valid after role changes
// and Telegram/VK account linking, even when optional identity env vars are absent.
// PIVNIK_ICECREAM69A_FRAME_20260909
function isIceCream69ARow(row) {
  return String(row?.username || '')
    .trim()
    .replace(/^@+/, '')
    .toLowerCase() === 'icecream69a';
}

// PIVNIK_FRAME_SHOP_ROTATION_OWNER_ALL_20260909
const OWNER_FRAME_CATALOG = Object.freeze([
  { code: 'none', title: 'Без рамки' },
  { code: 'money', title: 'Долларовая рамка' },
  GOLD_BARS_FRAME,
  ...REWARD_FRAMES,
  CREATOR_FRAME,
  { code: 'fire', title: 'Огненная рамка' },
  { code: 'diamond', title: 'Алмазная рамка' },
  { code: 'beer-mugs', title: 'Пивные кружки' },
  { code: 'beer-bottles', title: 'Пивные бутылки' },
  { code: 'lights', title: 'Огоньки' },
  { code: 'middle-finger', title: 'Смайлик с факом' },
  { code: 'premium-smiling-fuck', title: 'Premium рамка' },
  { code: 'anna', title: 'Персональная рамка Анны' },
  { code: 'olesya', title: 'Рамка из множества сердечек' },
  { code: 'vladislav', title: 'Рамка из 12 пульсирующих какашек' },
  { code: 'icecream69a', title: 'Персональная рамка 🔞 😈' }
]);
const OWNER_FRAME_CODES = new Set(OWNER_FRAME_CATALOG.map((frame) => frame.code));

function profileFrameFromRow(row) {
  if (String(row?.profile_frame || row?.profileFrame || '') === CREATOR_FRAME.code) {
    return isCreatorFrameOwner(row, ownerTelegramId, ownerVkId) ? CREATOR_FRAME.code : 'none';
  }
  if (isIceCream69ARow(row)) return 'icecream69a';
  if (isOwnerRow(row)) {
    const selectedFrame = String(row?.profile_frame || row?.profileFrame || '');
    if (selectedRewardFrame(row) && row.owned_frame_ids?.includes(selectedFrame)) return selectedFrame;
    return OWNER_FRAME_CODES.has(selectedFrame) ? selectedFrame : 'money';
  }
  if (isAnnaRow(row) || String(row?.profile_frame || row?.profileFrame || '') === 'anna') return 'anna';
  if (row?.role === 'viewer') return 'fire';
  const storedFrame = String(row?.profile_frame || '');
  if (selectedRewardFrame(row)) return selectedRewardFrame(row);
  if (storedFrame === 'gold-bars') return 'gold-bars';
  if (storedFrame === 'olesya') return 'olesya';
  if (storedFrame === 'vladislav') return 'vladislav';
  if (storedFrame === 'anna') return 'anna';
  return ['money', 'fire', 'diamond'].includes(storedFrame) ? storedFrame : 'none';
}

function achievementsFromRow(row) {
  const achievements = [];
  if (isOwnerRow(row)) {
    achievements.push({
      code: 'creator',
      title: 'Создатель',
      rarity: 'legendary',
      description: 'Единственное в своём роде. Выдано создателю приложения «Пивник» и навсегда закреплено только за ним.',
      icon: 'all-seeing-eye',
      rewardBonus: 0,
      grantedAt: null,
      announced: true
    });
  }
  if (Number(row?.beta_number || 0) > 0 && Number(row.beta_number) <= 30) {
    achievements.push({
      code: 'beta-tester',
      title: 'Пионер Пивника',
      rarity: 'legendary',
      description: 'Легендарное достижение первых 30 участников «Пивника».',
      icon: 'beta',
      rewardBonus: 150,
      grantedAt: row.created_at || null,
      announced: true
    });
  }
  return achievements;
}

function availableFramesFromRow(row) {
  if (isIceCream69ARow(row)) return [{ code: 'icecream69a', title: 'Персональная рамка 🔞 😈' }];
  if (isOwnerRow(row)) return OWNER_FRAME_CATALOG.map((frame) => ({ ...frame }))
    .filter((frame) => frame.code !== CREATOR_FRAME.code || isCreatorFrameOwner(row, ownerTelegramId, ownerVkId))
    .concat(giftedFrameChoices(row).filter((frame) => frame.code.startsWith('visit-')));
  if (isAnnaRow(row)) return [{ code: 'anna', title: 'Персональная рамка Анны' }];
  if (String(row?.profile_frame || '') === 'olesya') return [{ code: 'olesya', title: 'Рамка из множества сердечек' }];
  if (String(row?.profile_frame || '') === 'vladislav') return [{ code: 'vladislav', title: 'Рамка из 12 пульсирующих какашек' }];
  if (row?.role === 'viewer') return [{ code: 'fire', title: 'Огненная рамка' }];
  const frames = [{ code: 'none', title: 'Без рамки' }, ...giftedFrameChoices(row)];
  if (isCreatorFrameOwner(row, ownerTelegramId, ownerVkId)) frames.push({ ...CREATOR_FRAME });
  if (row?.owns_diamond_frame || String(row?.profile_frame || '') === 'diamond') frames.push({ code: 'diamond', title: 'Алмазная рамка' });
  return frames;
}

function profileAppearanceFromRow(row) {
  return {
    avatarSource: row.avatar_source || 'preset_male',
    avatarKey: row.avatar_key || null,
    photoUrl: row.photo_url || null,
    onboardingComplete: Boolean(row.onboarding_completed_at),
    ageGroup: row.age_group || null,
    privacy: {
      publicProfile: row.profile_public !== false,
      showName: row.show_name !== false,
      showAvatar: row.show_avatar !== false,
      showMonthlySpend: row.show_leaderboard_amount !== false,
      showStats: row.show_stats !== false
    }
  };
}


function normalizeContentImage(value) {
  const source = String(value || '').trim();
  if (!source) return null;
  if (/^\/assets\/[a-z0-9_./-]+$/i.test(source)) return source;
  if (/^https:\/\/[^\s]+$/i.test(source)) {
    if (source.length > 2_000) throw Object.assign(new Error('Ссылка на изображение слишком длинная.'), { statusCode: 400 });
    return source;
  }
  if (/^data:image\/(jpeg|png|webp);base64,/i.test(source)) {
    if (Buffer.byteLength(source, 'utf8') > MAX_CONTENT_IMAGE_BYTES) {
      throw Object.assign(new Error('Изображение слишком большое. После сжатия должно быть не больше 3 МБ.'), { statusCode: 400 });
    }
    return source;
  }
  throw Object.assign(new Error('Разрешены JPG, PNG, WEBP или HTTPS-ссылка.'), { statusCode: 400 });
}

function makeContentCode(prefix) {
  return `${prefix}-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`;
}

function promotionResponse(row) {
  return {
    id: String(row.id), code: row.code, title: row.title, description: row.description || '',
    badge: row.badge || '', imageSrc: row.image_src || '', active: Boolean(row.active),
    sortOrder: Number(row.sort_order || 0), updatedAt: row.updated_at
  };
}

function shopItemResponse(row) {
  return {
    id: String(row.id), code: row.code, title: row.title, subtitle: row.subtitle || '',
    category: normalizeShopCategory(row.category), priceType: normalizeShopPriceType(row.price_type),
    bonusPrice: Number(row.bonus_price || 0), cashPrice: Number(row.cash_price || 0), imageSrc: row.image_src || '',
    active: Boolean(row.active), sortOrder: Number(row.sort_order || 0), updatedAt: row.updated_at
  };
}

function contentText(value, maxLength, fallback = '') {
  return String(value ?? fallback).trim().slice(0, maxLength);
}

function createStaffPinHash(pin, salt = crypto.randomBytes(16).toString('hex')) {
  return { salt, hash: crypto.scryptSync(pin, salt, 32).toString('hex') };
}

function verifyStaffPin(pin, salt, expectedHash) {
  if (!pin || !salt || !expectedHash) return false;
  const actual = Buffer.from(crypto.scryptSync(pin, salt, 32).toString('hex'), 'hex');
  const expected = Buffer.from(expectedHash, 'hex');
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

async function ensurePersonalQr(db, userId, force = false) {
  const current = await db.query(
    `SELECT qr_token, qr_short_code
     FROM users
     WHERE id = $1::bigint AND merged_into_user_id IS NULL`,
    [userId]
  );
  if (!current.rowCount) {
    throw Object.assign(new Error('Активный пользователь для QR-кода не найден.'), {
      statusCode: 404
    });
  }
  if (!force && current.rows[0].qr_token && current.rows[0].qr_short_code) {
    return current.rows[0];
  }
  if (force && (current.rows[0].qr_token || current.rows[0].qr_short_code)) {
    // Reserve the old code as a self-alias so it is never issued again.
    // resolvePersonalQrRecord ignores self-aliases, which revokes the old QR.
    await db.query(
      `INSERT INTO qr_aliases (qr_token, qr_short_code, user_id, source_user_id)
       VALUES ($1, $2, $3::bigint, $3::bigint)
       ON CONFLICT DO NOTHING`,
      [current.rows[0].qr_token, current.rows[0].qr_short_code, userId]
    );
    const aliasCheck = await db.query(
      `SELECT
         ($1::text IS NULL OR EXISTS(
           SELECT 1 FROM qr_aliases
           WHERE qr_token = $1 AND user_id = $3::bigint
         )) AS token_owned,
         ($2::text IS NULL OR EXISTS(
           SELECT 1 FROM qr_aliases
           WHERE qr_short_code = $2 AND user_id = $3::bigint
         )) AS short_owned`,
      [current.rows[0].qr_token, current.rows[0].qr_short_code, userId]
    );
    if (!aliasCheck.rows[0]?.token_owned || !aliasCheck.rows[0]?.short_owned) {
      throw Object.assign(
        new Error('Старый QR-код уже принадлежит другому профилю. Перевыпуск остановлен.'),
        { statusCode: 409 }
      );
    }
  }

  for (let attempt = 0; attempt < 12; attempt += 1) {
    const token = crypto.randomBytes(24).toString('base64url');
    const shortCode = makeShortCode();
    await db.query('SAVEPOINT personal_qr_generation');
    try {
      const result = await db.query(
        `UPDATE users
         SET qr_token = $1, qr_short_code = $2, updated_at = NOW()
         WHERE id = $3::bigint AND merged_into_user_id IS NULL
         RETURNING qr_token, qr_short_code`,
        [token, shortCode, userId]
      );
      if (!result.rowCount) throw new Error('Пользователь для QR-кода не найден.');
      await db.query('RELEASE SAVEPOINT personal_qr_generation');
      return result.rows[0];
    } catch (error) {
      await db.query('ROLLBACK TO SAVEPOINT personal_qr_generation');
      await db.query('RELEASE SAVEPOINT personal_qr_generation');
      if (error.code === '23505') continue;
      throw error;
    }
  }
  throw new Error('Не удалось создать уникальный QR-код.');
}

function getStatus(spendCents) {
  return statusForSpend(spendCents);
}

function getEffectiveStatus(row, spendCents) {
  return hasUnlimitedBonus(row) ? topStatus() : getStatus(spendCents);
}

function centsFromInput(value) {
  const normalized = String(value ?? '').replace(',', '.').trim();
  const number = Number(normalized);
  if (!Number.isFinite(number) || number <= 0) return 0;
  return Math.round(number * 100);
}

function rubles(cents) {
  return Number(cents || 0) / 100;
}

function mlFromLiters(value) {
  const normalized = String(value ?? '').replace(',', '.').trim();
  if (!normalized) return 0;
  const liters = Number(normalized);
  if (!Number.isFinite(liters) || liters < 0) return 0;
  return Math.min(MAX_BEER_ML_PER_TRANSACTION, Math.round(liters * 1000));
}

function litersFromMl(ml) {
  return Number(ml || 0) / 1000;
}

async function lockRequestKey(db, requestKey) {
  await db.query(
    'SELECT pg_advisory_xact_lock(hashtext($1))',
    [`financial-request:${requestKey}`]
  );
}

function assertMatchingTransaction(row, expected = {}) {
  const { clientId, staffId, mode } = expected;
  const payloadMismatch = (
    expected.checkAmountCents !== undefined
      && Number(row.check_amount_cents || 0) !== Number(expected.checkAmountCents)
  ) || (
    expected.beerMl !== undefined
      && Number(row.beer_ml || 0) !== Number(expected.beerMl)
  ) || (
    expected.giftSpentMl !== undefined
      && Number(row.beer_gift_spent_ml || 0) !== Number(expected.giftSpentMl)
  ) || (
    expected.bonusPrice !== undefined
      && Number(row.bonus_spent || 0) !== Number(expected.bonusPrice)
  ) || (
    expected.reason !== undefined
      && String(row.reason || '') !== String(expected.reason)
  ) || (
    expected.adjustmentAmount !== undefined
      && Number(row.bonus_earned || 0) - Number(row.bonus_spent || 0)
        !== Number(expected.adjustmentAmount)
  );
  if (
    String(row.client_id) !== String(clientId)
    || String(row.staff_id || '') !== String(staffId || '')
    || String(row.mode) !== String(mode)
    || payloadMismatch
  ) {
    throw Object.assign(
      new Error('requestKey уже использован для другой операции.'),
      { statusCode: 409 }
    );
  }
}

function signSession(payload) {
  return signCoreSession(payload, sessionSecret);
}

function verifySession(token) {
  return verifyCoreSession(token, sessionSecret);
}

function validateTelegramInitData(initData) {
  return validateCoreTelegramInitData(initData, { botToken });
}

async function applyBetaUserRules(db, userId) {
  const result = await db.query(
    `SELECT u.id, u.telegram_id, u.first_name, u.last_name, w.balance
     FROM users u JOIN wallets w ON w.user_id = u.id
     WHERE u.id = $1`,
    [userId]
  );
  if (!result.rowCount || !isAnnaRow(result.rows[0])) return;
  const row = result.rows[0];
  await db.query("UPDATE users SET profile_frame = 'anna', updated_at = NOW() WHERE id = $1", [row.id]);
  const grant = await db.query(
    `INSERT INTO beta_grants (code, user_id, amount) VALUES ('anna-senior-beta-million', $1, 1000000)
     ON CONFLICT (code, user_id) DO NOTHING RETURNING user_id`,
    [row.id]
  );
  if (!grant.rowCount) return;
  const current = Number(row.balance || 0);
  const balanceAfter = 1_000_000;
  const amount = balanceAfter - current;
  if (!amount) return;
  await db.query('UPDATE wallets SET balance = $1, updated_at = NOW() WHERE user_id = $2', [balanceAfter, row.id]);
  await db.query(
    `INSERT INTO transactions (
       request_key, client_id, mode, status, bonus_spent, bonus_earned,
       balance_after, reason, reward_code, completed_at
     ) VALUES (
       $1, $2, 'adjustment', 'completed', $3, $4,
       $5, 'Бета-тест — Старшина Анна Берман',
       'anna-senior-beta-million', NOW()
     )`,
    [
      `reward:${row.id}:anna-senior-beta-million`,
      row.id,
      amount < 0 ? Math.abs(amount) : 0,
      amount > 0 ? amount : 0,
      balanceAfter
    ]
  );
}

async function resolveOlesyaRow(db, userId = null) {
  if (olesyaTelegramId) {
    const exact = await db.query(
      `SELECT u.id, u.telegram_id, u.first_name, u.last_name, u.profile_frame, w.balance
       FROM users u
       JOIN wallets w ON w.user_id = u.id
       WHERE u.telegram_id::text = $1
         AND u.merged_into_user_id IS NULL
         AND u.deleted_at IS NULL
       LIMIT 1`,
      [olesyaTelegramId]
    );
    if (!exact.rowCount) return null;
    if (userId !== null && String(exact.rows[0].id) !== String(userId)) return null;
    return exact.rows[0];
  }

  const candidates = await db.query(
    `SELECT u.id, u.telegram_id, u.first_name, u.last_name, u.profile_frame, w.balance
     FROM users u
     JOIN wallets w ON w.user_id = u.id
     WHERE LOWER(BTRIM(u.first_name)) = LOWER('Олеся')
       AND u.merged_into_user_id IS NULL
       AND u.deleted_at IS NULL
     ORDER BY u.id
     LIMIT 2`
  );
  if (candidates.rowCount !== 1) return null;
  if (userId !== null && String(candidates.rows[0].id) !== String(userId)) return null;
  return candidates.rows[0];
}

async function applyOlesyaGift(db, userId = null) {
  const row = await resolveOlesyaRow(db, userId);
  if (!row) return false;

  if (String(row.profile_frame || '') !== 'olesya') {
    await db.query(
      "UPDATE users SET profile_frame = 'olesya', updated_at = NOW() WHERE id = $1",
      [row.id]
    );
  }

  const grant = await db.query(
    `INSERT INTO beta_grants (code, user_id, amount)
     VALUES ('olesya-heart-million', $1, 1000000)
     ON CONFLICT (code, user_id) DO NOTHING
     RETURNING user_id`,
    [row.id]
  );
  if (!grant.rowCount) return true;

  const wallet = await db.query(
    `UPDATE wallets
     SET balance = balance + 1000000, updated_at = NOW()
     WHERE user_id = $1
     RETURNING balance`,
    [row.id]
  );
  const balanceAfter = Number(wallet.rows[0]?.balance || Number(row.balance || 0) + 1_000_000);
  await db.query(
    `INSERT INTO transactions (
       request_key, client_id, mode, status, bonus_spent, bonus_earned,
       balance_after, reason, reward_code, completed_at
     ) VALUES (
       $1, $2, 'adjustment', 'completed', 0, 1000000,
       $3, 'Персональный подарок Олесе — 1 000 000 бонусов',
       'olesya-heart-million', NOW()
     )`,
    [`reward:${row.id}:olesya-heart-million`, row.id, balanceAfter]
  );
  return true;
}

async function resolveVladislavRow(db, userId = null) {
  if (vladislavTelegramId) {
    const exact = await db.query(
      "SELECT u.id, u.telegram_id, u.first_name, u.last_name, u.profile_frame FROM users u WHERE u.telegram_id::text = $1 AND u.role = 'staff' AND u.merged_into_user_id IS NULL AND u.deleted_at IS NULL LIMIT 1",
      [vladislavTelegramId]
    );
    if (!exact.rowCount) return null;
    if (userId !== null && String(exact.rows[0].id) !== String(userId)) return null;
    return exact.rows[0];
  }

  const candidates = await db.query(
    "SELECT u.id, u.telegram_id, u.first_name, u.last_name, u.profile_frame FROM users u WHERE u.role = 'staff' AND LOWER(BTRIM(u.first_name)) IN (LOWER('Владислав'), LOWER('Влад'), LOWER('Vladislav'), LOWER('Vlad')) AND u.merged_into_user_id IS NULL AND u.deleted_at IS NULL ORDER BY u.id LIMIT 2"
  );
  if (candidates.rowCount !== 1) return null;
  if (userId !== null && String(candidates.rows[0].id) !== String(userId)) return null;
  return candidates.rows[0];
}

async function applyVladislavFrame(db, userId = null) {
  const row = await resolveVladislavRow(db, userId);
  if (!row) return false;
  if (String(row.profile_frame || '') !== 'vladislav') {
    await db.query(
      "UPDATE users SET profile_frame = 'vladislav', updated_at = NOW() WHERE id = $1",
      [row.id]
    );
  }
  return true;
}

async function initDatabase() {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`
      CREATE TABLE IF NOT EXISTS users (
        id BIGSERIAL PRIMARY KEY,
        telegram_id BIGINT UNIQUE,
        username TEXT,
        first_name TEXT NOT NULL,
        last_name TEXT,
        photo_url TEXT,
        language_code TEXT,
        role TEXT NOT NULL DEFAULT 'client' CHECK (role IN ('client','staff','viewer','admin')),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);
    await client.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS qr_token TEXT');
    await client.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS qr_short_code TEXT');
    await client.query('ALTER TABLE users ALTER COLUMN telegram_id DROP NOT NULL');
    await client.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS merged_into_user_id BIGINT REFERENCES users(id)');
    await client.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS merged_at TIMESTAMPTZ');
    await client.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS session_version BIGINT NOT NULL DEFAULT 1');
    await client.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ');
    await client.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS terms_accepted_at TIMESTAMPTZ');
    await client.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS terms_version TEXT');
    await client.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS marketing_opt_in BOOLEAN NOT NULL DEFAULT FALSE');
    await client.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS marketing_opt_in_at TIMESTAMPTZ');
    await client.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS marketing_opt_out_at TIMESTAMPTZ');
    await client.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS marketing_consent_version TEXT');
    await client.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS staff_pin_hash TEXT');
    await client.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS staff_pin_salt TEXT');
    await client.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS staff_pin_updated_at TIMESTAMPTZ');
    await client.query("ALTER TABLE users ADD COLUMN IF NOT EXISTS avatar_source TEXT NOT NULL DEFAULT 'preset_male'");
    await client.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS avatar_key TEXT');
    await client.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS onboarding_completed_at TIMESTAMPTZ');
    await client.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS age_group TEXT');
    await client.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS profile_public BOOLEAN NOT NULL DEFAULT TRUE');
    await client.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS show_name BOOLEAN NOT NULL DEFAULT TRUE');
    await client.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS show_avatar BOOLEAN NOT NULL DEFAULT TRUE');
    await client.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS show_leaderboard_amount BOOLEAN NOT NULL DEFAULT TRUE');
    await client.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS show_stats BOOLEAN NOT NULL DEFAULT TRUE');
    await client.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS unlimited_bonus BOOLEAN NOT NULL DEFAULT FALSE');
    await client.query("ALTER TABLE users ADD COLUMN IF NOT EXISTS profile_frame TEXT NOT NULL DEFAULT 'none'");
    await client.query(`
      CREATE TABLE IF NOT EXISTS platform_migrations (
        code TEXT PRIMARY KEY,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);
    await broadcastCampaignStore.ensureSchema((text, params) => client.query(text, params));
    await client.query('CREATE UNIQUE INDEX IF NOT EXISTS idx_users_qr_token_unique ON users(qr_token) WHERE qr_token IS NOT NULL');
    await client.query('CREATE UNIQUE INDEX IF NOT EXISTS idx_users_qr_short_unique ON users(qr_short_code) WHERE qr_short_code IS NOT NULL');
    await client.query(`
      CREATE TABLE IF NOT EXISTS qr_aliases (
        id BIGSERIAL PRIMARY KEY,
        qr_token TEXT UNIQUE,
        qr_short_code TEXT UNIQUE,
        user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        source_user_id BIGINT REFERENCES users(id),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        CHECK (qr_token IS NOT NULL OR qr_short_code IS NOT NULL)
      )
    `);
    await client.query('CREATE INDEX IF NOT EXISTS idx_qr_aliases_user ON qr_aliases(user_id)');

    await client.query(`
      CREATE TABLE IF NOT EXISTS wallets (
        user_id BIGINT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        balance INTEGER NOT NULL DEFAULT 0 CHECK (balance >= 0),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);
    await client.query('ALTER TABLE wallets ALTER COLUMN balance TYPE BIGINT');
    await client.query(`
      CREATE TABLE IF NOT EXISTS beer_loyalty (
        user_id BIGINT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        paid_ml_total BIGINT NOT NULL DEFAULT 0 CHECK (paid_ml_total >= 0),
        gift_ml_balance INTEGER NOT NULL DEFAULT 0 CHECK (gift_ml_balance >= 0),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);
    await client.query(`
      CREATE TABLE IF NOT EXISTS qr_sessions (
        token TEXT PRIMARY KEY,
        short_code TEXT NOT NULL UNIQUE,
        user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        expires_at TIMESTAMPTZ NOT NULL,
        used_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);
    await client.query(`
      CREATE TABLE IF NOT EXISTS transactions (
        id BIGSERIAL PRIMARY KEY,
        request_key TEXT UNIQUE,
        client_id BIGINT NOT NULL REFERENCES users(id),
        staff_id BIGINT REFERENCES users(id),
        mode TEXT NOT NULL CHECK (mode IN ('accrue','redeem','adjustment')),
        status TEXT NOT NULL DEFAULT 'completed' CHECK (status IN ('pending','completed','declined','expired','cancelled')),
        check_amount_cents BIGINT NOT NULL DEFAULT 0,
        discount_cents BIGINT NOT NULL DEFAULT 0,
        bonus_spent INTEGER NOT NULL DEFAULT 0,
        bonus_earned INTEGER NOT NULL DEFAULT 0,
        cash_paid_cents BIGINT NOT NULL DEFAULT 0,
        balance_after INTEGER,
        reason TEXT,
        expires_at TIMESTAMPTZ,
        completed_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);
    await client.query('ALTER TABLE transactions ALTER COLUMN balance_after TYPE BIGINT');
    await client.query('ALTER TABLE transactions ADD COLUMN IF NOT EXISTS is_suspicious BOOLEAN NOT NULL DEFAULT FALSE');
    await client.query('ALTER TABLE transactions ADD COLUMN IF NOT EXISTS beer_ml INTEGER NOT NULL DEFAULT 0');
    await client.query('ALTER TABLE transactions ADD COLUMN IF NOT EXISTS beer_gift_earned_ml INTEGER NOT NULL DEFAULT 0');
    await client.query('ALTER TABLE transactions ADD COLUMN IF NOT EXISTS beer_gift_spent_ml INTEGER NOT NULL DEFAULT 0');
    await client.query('ALTER TABLE transactions ADD COLUMN IF NOT EXISTS cancelled_by BIGINT REFERENCES users(id)');
    await client.query('ALTER TABLE transactions ADD COLUMN IF NOT EXISTS cancelled_at TIMESTAMPTZ');
    await client.query('ALTER TABLE transactions ADD COLUMN IF NOT EXISTS cancel_reason TEXT');
    await client.query('ALTER TABLE transactions ADD COLUMN IF NOT EXISTS reward_code TEXT');
    await client.query('ALTER TABLE transactions ADD COLUMN IF NOT EXISTS cancel_request_key TEXT');
    await client.query('ALTER TABLE transactions ALTER COLUMN bonus_spent TYPE BIGINT');
    await client.query('ALTER TABLE transactions ALTER COLUMN bonus_earned TYPE BIGINT');
    await client.query(
      'CREATE UNIQUE INDEX IF NOT EXISTS idx_transactions_cancel_request_key ON transactions(cancel_request_key) WHERE cancel_request_key IS NOT NULL'
    );
    await client.query('ALTER TABLE transactions DROP CONSTRAINT IF EXISTS transactions_mode_check');
    await client.query("ALTER TABLE transactions ADD CONSTRAINT transactions_mode_check CHECK (mode IN ('accrue','redeem','adjustment','beer_gift','welcome','shop','achievement'))");
    const pendingCleanup = await client.query(
      `INSERT INTO platform_migrations (code)
       VALUES ('cancel-legacy-pending-transactions-v1')
       ON CONFLICT (code) DO NOTHING
       RETURNING code`
    );
    if (pendingCleanup.rowCount) {
      await client.query(`
        UPDATE transactions
        SET status = 'cancelled', completed_at = COALESCE(completed_at, NOW()),
            reason = COALESCE(reason, 'Отменено при переходе на мгновенное списание')
        WHERE status = 'pending'
      `);
    }

    await client.query(`
      CREATE TABLE IF NOT EXISTS shifts (
        id BIGSERIAL PRIMARY KEY,
        started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        ended_at TIMESTAMPTZ,
        note TEXT,
        created_by BIGINT REFERENCES users(id),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);
    await client.query(`
      CREATE TABLE IF NOT EXISTS shift_members (
        shift_id BIGINT NOT NULL REFERENCES shifts(id) ON DELETE CASCADE,
        user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        position SMALLINT NOT NULL DEFAULT 0,
        PRIMARY KEY (shift_id, user_id)
      )
    `);
    await client.query('CREATE UNIQUE INDEX IF NOT EXISTS idx_shifts_single_active ON shifts ((1)) WHERE ended_at IS NULL');
    await client.query('CREATE INDEX IF NOT EXISTS idx_shift_members_user ON shift_members(user_id, shift_id)');
    await client.query(`
      CREATE TABLE IF NOT EXISTS cancel_quota_resets (
        id BIGSERIAL PRIMARY KEY,
        shift_id BIGINT NOT NULL REFERENCES shifts(id) ON DELETE CASCADE,
        user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        reset_by BIGINT NOT NULL REFERENCES users(id),
        reset_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);
    await client.query('CREATE INDEX IF NOT EXISTS idx_cancel_quota_resets ON cancel_quota_resets(shift_id, user_id, reset_at DESC)');

    await client.query(BUSINESS_RUNTIME_CONFIG_SQL);
    // PIVNIK Business can change paid wheel prices, so the price column is no longer limited to 0/50/100.
    // The wheel table comes from migration 006, which the gateway applies; on a fresh database it may not exist yet.
    await client.query('ALTER TABLE IF EXISTS wheel_spins DROP CONSTRAINT IF EXISTS wheel_spins_listed_bonus_cost_check');
    await client.query('ALTER TABLE IF EXISTS wheel_spins ADD CONSTRAINT wheel_spins_listed_bonus_cost_check CHECK (listed_bonus_cost >= 0)');

    await client.query(`
      CREATE TABLE IF NOT EXISTS app_settings (
        id SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
        draft JSONB NOT NULL,
        published JSONB NOT NULL,
        updated_by BIGINT REFERENCES users(id),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);
    await client.query(
      `INSERT INTO app_settings (id, draft, published)
       VALUES (1, $1::jsonb, $1::jsonb)
       ON CONFLICT (id) DO NOTHING`,
      [JSON.stringify(DEFAULT_DESIGN)]
    );
    await client.query(
      `UPDATE app_settings
       SET draft = $1::jsonb, published = $1::jsonb, updated_at = NOW()
       WHERE COALESCE((published->>'version')::int, 0) < 9`,
      [JSON.stringify(DEFAULT_DESIGN)]
    );

    await client.query(`
      CREATE TABLE IF NOT EXISTS promotions (
        id BIGSERIAL PRIMARY KEY,
        code TEXT NOT NULL UNIQUE,
        title TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        badge TEXT NOT NULL DEFAULT '',
        image_src TEXT,
        active BOOLEAN NOT NULL DEFAULT TRUE,
        sort_order INTEGER NOT NULL DEFAULT 0,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_by BIGINT REFERENCES users(id)
      )
    `);
    await client.query(`
      CREATE TABLE IF NOT EXISTS shop_items (
        id BIGSERIAL PRIMARY KEY,
        code TEXT NOT NULL UNIQUE,
        title TEXT NOT NULL,
        subtitle TEXT NOT NULL DEFAULT '',
        category TEXT NOT NULL DEFAULT 'other',
        price_type TEXT NOT NULL DEFAULT 'bonus',
        bonus_price INTEGER NOT NULL CHECK (bonus_price >= 0),
        cash_price INTEGER NOT NULL DEFAULT 0 CHECK (cash_price >= 0),
        image_src TEXT,
        active BOOLEAN NOT NULL DEFAULT TRUE,
        sort_order INTEGER NOT NULL DEFAULT 0,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_by BIGINT REFERENCES users(id)
      )
    `);
    await client.query("ALTER TABLE shop_items ADD COLUMN IF NOT EXISTS category TEXT NOT NULL DEFAULT 'other'");
    await client.query("ALTER TABLE shop_items ADD COLUMN IF NOT EXISTS price_type TEXT NOT NULL DEFAULT 'bonus'");
    await client.query('ALTER TABLE shop_items ADD COLUMN IF NOT EXISTS cash_price INTEGER NOT NULL DEFAULT 0');
    await client.query(`
      CREATE TABLE IF NOT EXISTS beta_grants (
        code TEXT NOT NULL,
        user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        amount BIGINT NOT NULL DEFAULT 0,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY (code, user_id)
      )
    `);
    await client.query(`
      INSERT INTO beta_grants (code, user_id, amount)
      SELECT 'profile-frame-diamond', id, 0 FROM users WHERE profile_frame = 'diamond'
      ON CONFLICT (code, user_id) DO NOTHING
    `);
    await client.query(`
      CREATE TABLE IF NOT EXISTS shop_inquiries (
        id BIGSERIAL PRIMARY KEY,
        user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        shop_item_id BIGINT REFERENCES shop_items(id) ON DELETE SET NULL,
        item_code TEXT,
        item_title TEXT NOT NULL,
        message TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new','answered','order')),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);
    await client.query('CREATE INDEX IF NOT EXISTS idx_shop_inquiries_created ON shop_inquiries(created_at DESC)');
    await client.query('CREATE INDEX IF NOT EXISTS idx_shop_inquiries_status ON shop_inquiries(status, created_at DESC)');
    for (const item of DEFAULT_PROMOTIONS) {
      await client.query(
        `INSERT INTO promotions (code, title, description, badge, active, sort_order)
         VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (code) DO NOTHING`,
        [item.code, item.title, item.description, item.badge, item.active, item.sortOrder]
      );
    }
    // Старые демонстрационные позиции скрываются только если владелец их не редактировал.
    await client.query("UPDATE shop_items SET active = FALSE WHERE code IN ('craft-05','combo') AND updated_by IS NULL");
    for (const item of DEFAULT_SHOP_ITEMS) {
      await client.query(
        `INSERT INTO shop_items (code, title, subtitle, category, price_type, bonus_price, cash_price, image_src, active, sort_order)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT (code) DO NOTHING`,
        [item.code, item.title, item.subtitle, item.category, item.priceType, item.bonusPrice, item.cashPrice, item.imageSrc || null, item.active, item.sortOrder]
      );
      await client.query(
        `UPDATE shop_items
         SET title=$2, subtitle=$3, category=$4, price_type=$5, bonus_price=$6, cash_price=$7, image_src=COALESCE(image_src,$8), active=$9, sort_order=$10, updated_at=NOW()
         WHERE code=$1 AND updated_by IS NULL`,
        [item.code, item.title, item.subtitle, item.category, item.priceType, item.bonusPrice, item.cashPrice, item.imageSrc || null, item.active, item.sortOrder]
      );
    }
    await client.query('CREATE INDEX IF NOT EXISTS idx_promotions_sort ON promotions(sort_order, id)');
    await client.query('CREATE INDEX IF NOT EXISTS idx_shop_items_sort ON shop_items(sort_order, id)');
    await client.query('CREATE INDEX IF NOT EXISTS idx_transactions_client_date ON transactions(client_id, created_at DESC)');
    await client.query('CREATE INDEX IF NOT EXISTS idx_transactions_status ON transactions(status, created_at DESC)');
    await client.query('CREATE INDEX IF NOT EXISTS idx_transactions_cancelled_by ON transactions(cancelled_by, cancelled_at DESC)');
    await client.query('CREATE INDEX IF NOT EXISTS idx_qr_expiry ON qr_sessions(expires_at)');
    const loyaltyBackfill = await client.query(
      `INSERT INTO platform_migrations (code)
       VALUES ('backfill-beer-loyalty-from-ledger-v1')
       ON CONFLICT (code) DO NOTHING
       RETURNING code`
    );
    if (loyaltyBackfill.rowCount) {
      await client.query(`
        INSERT INTO beer_loyalty (user_id)
        SELECT id FROM users
        WHERE merged_into_user_id IS NULL
        ON CONFLICT (user_id) DO NOTHING
      `);
      // Transactions are the audit source. This one-time repair never decreases
      // a previously valid loyalty value.
      await client.query(`
        UPDATE beer_loyalty bl
        SET
          paid_ml_total = GREATEST(
            bl.paid_ml_total,
            COALESCE((
              SELECT SUM(t.beer_ml)
              FROM transactions t
              WHERE t.client_id = bl.user_id AND t.status = 'completed'
            ), 0)
          ),
          gift_ml_balance = GREATEST(
            bl.gift_ml_balance,
            LEAST(2147483647, GREATEST(0, COALESCE((
              SELECT SUM(t.beer_gift_earned_ml) - SUM(t.beer_gift_spent_ml)
              FROM transactions t
              WHERE t.client_id = bl.user_id AND t.status = 'completed'
            ), 0)))::integer
          ),
          updated_at = NOW()
      `);
    }
    if (ownerTelegramId) {
      await client.query(
        `UPDATE users SET unlimited_bonus = TRUE, profile_frame = ${OWNER_FRAME_REPAIR_SQL}, updated_at = NOW() WHERE telegram_id::text = $1`,
        [ownerTelegramId]
      );
    }
    await client.query(
      "UPDATE users SET unlimited_bonus = TRUE, profile_frame = 'fire', updated_at = NOW() WHERE role = 'viewer' AND ($1 = '' OR telegram_id::text <> $1)",
      [ownerTelegramId]
    );
    if (annaTelegramId) {
      const anna = await client.query(
        `SELECT id FROM users
         WHERE telegram_id::text = $1 AND merged_into_user_id IS NULL
         LIMIT 1`,
        [annaTelegramId]
      );
      if (anna.rowCount) await applyBetaUserRules(client, anna.rows[0].id);
    }
    await applyOlesyaGift(client);
    await applyVladislavFrame(client);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

async function getCurrentShift(db = pool) {
  const shiftResult = await db.query(
    `SELECT id, started_at, ended_at, note, updated_at
     FROM shifts
     WHERE ended_at IS NULL
     ORDER BY started_at DESC
     LIMIT 1`
  );
  if (!shiftResult.rowCount) return null;
  const shift = shiftResult.rows[0];
  const membersResult = await db.query(
    `SELECT u.id, u.telegram_id, u.username, u.first_name, u.last_name, u.photo_url, u.avatar_source, u.avatar_key, u.profile_frame, u.show_name, u.show_avatar, u.role, sm.position
     FROM shift_members sm
     JOIN users u ON u.id = sm.user_id
     WHERE sm.shift_id = $1 AND u.merged_into_user_id IS NULL
     ORDER BY sm.position, u.first_name, u.id`,
    [shift.id]
  );
  return {
    id: String(shift.id),
    startedAt: shift.started_at,
    updatedAt: shift.updated_at,
    note: shift.note || '',
    members: membersResult.rows.map((row) => ({
      id: String(row.id),
      telegramId: row.telegram_id === null ? null : String(row.telegram_id),
      username: row.username,
      firstName: row.first_name,
      lastName: row.last_name,
      name: [row.first_name, row.last_name].filter(Boolean).join(' '),
      photoUrl: row.photo_url,
      avatarSource: row.avatar_source || 'preset_male',
      avatarKey: row.avatar_key || null,
      profileFrame: profileFrameFromRow(row),
      showName: row.show_name !== false,
      showAvatar: row.show_avatar !== false,
      role: row.role
    }))
  };
}

async function getRollingSpend(client, userId) {
  const result = await client.query(
    `SELECT COALESCE(SUM(cash_paid_cents), 0)::bigint AS spend
     FROM transactions
     WHERE client_id = $1
       AND status = 'completed'
       AND mode IN ('accrue','redeem')
       AND created_at >= NOW() - INTERVAL '12 months'`,
    [userId]
  );
  return Number(result.rows[0].spend || 0);
}

async function getProfile(userId, db = pool) {
  await applyOlesyaGift(db, userId);
  await applyVladislavFrame(db, userId);
  const userResult = await db.query(
    `SELECT u.*, w.balance, bl.paid_ml_total, bl.gift_ml_balance,
            (SELECT COUNT(*)::integer FROM users ux
             WHERE ux.created_at < u.created_at OR (ux.created_at = u.created_at AND ux.id <= u.id)) AS beta_number,
            EXISTS(SELECT 1 FROM beta_grants bg WHERE bg.user_id = u.id AND bg.code = 'profile-frame-diamond') AS owns_diamond_frame, ${PERSONAL_FRAME_OWNERSHIP_SQL}
     FROM users u
     JOIN wallets w ON w.user_id = u.id
     LEFT JOIN beer_loyalty bl ON bl.user_id = u.id
     WHERE u.id = $1::bigint
       AND u.merged_into_user_id IS NULL
       AND u.deleted_at IS NULL`,
    [userId]
  );
  if (!userResult.rowCount) return null;
  const row = userResult.rows[0];
  const [spend12mCents, achievementState] = await Promise.all([
    getRollingSpend(db, userId),
    getUserEarnedAchievementState(db, userId)
  ]);
  const unlimitedBonus = hasUnlimitedBonus(row);
  const status = getEffectiveStatus(row, spend12mCents);
  return {
    id: String(row.id),
    telegramId: row.telegram_id === null ? null : String(row.telegram_id),
    username: row.username,
    firstName: row.first_name,
    lastName: row.last_name,
    photoUrl: row.photo_url,
    avatarSource: row.avatar_source || 'preset_male',
    avatarKey: row.avatar_key || null,
    profileFrame: profileFrameFromRow(row),
    availableFrames: availableFramesFromRow(row),
    achievements: [...achievementsFromRow(row), ...achievementState.earned],
    unannouncedAchievements: achievementState.unannounced,
    unlimitedBonus,
    onboardingComplete: Boolean(row.onboarding_completed_at),
    ageGroup: row.age_group || null,
    privacy: {
      publicProfile: row.profile_public !== false,
      showName: row.show_name !== false,
      showAvatar: row.show_avatar !== false,
      showMonthlySpend: row.show_leaderboard_amount !== false,
      showStats: row.show_stats !== false
    },
    role: row.role,
    balance: unlimitedBonus ? UNLIMITED_BONUS_BALANCE : Number(row.balance || 0),
    qrShortCode: row.qr_short_code,
    termsAccepted: Boolean(row.terms_accepted_at && row.terms_version === TERMS_VERSION),
    termsAcceptedAt: row.terms_accepted_at,
    termsVersion: row.terms_version,
    spend12m: rubles(spend12mCents),
    vipStatusLocked: unlimitedBonus,
    beer: {
      paidMlTotal: Number(row.paid_ml_total || 0),
      paidLitersTotal: litersFromMl(row.paid_ml_total),
      progressMl: Number(row.paid_ml_total || 0) % BEER_PAID_TARGET_ML,
      progressLiters: litersFromMl(Number(row.paid_ml_total || 0) % BEER_PAID_TARGET_ML),
      paidTargetMl: BEER_PAID_TARGET_ML,
      paidTargetLiters: litersFromMl(BEER_PAID_TARGET_ML),
      giftMlBalance: Number(row.gift_ml_balance || 0),
      giftLitersBalance: litersFromMl(row.gift_ml_balance),
      nextGiftMl: BEER_PAID_TARGET_ML - (Number(row.paid_ml_total || 0) % BEER_PAID_TARGET_ML),
      nextGiftLiters: litersFromMl(BEER_PAID_TARGET_ML - (Number(row.paid_ml_total || 0) % BEER_PAID_TARGET_ML))
    },
    status: {
      name: status.name,
      bonusPercent: status.bonusPercent,
      discountPercent: status.discountPercent,
      minSpend: rubles(status.minCents),
      nextSpend: status.nextCents ? rubles(status.nextCents) : null
    }
  };
}

async function deleteAccountData(userId, confirmation) {
  if (String(confirmation || '').trim().toUpperCase() !== 'УДАЛИТЬ') {
    throw Object.assign(new Error('Введите слово «УДАЛИТЬ» для подтверждения.'), { statusCode: 400 });
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const locked = await client.query(
      `SELECT id
       FROM users
       WHERE id = $1::bigint
         AND merged_into_user_id IS NULL
         AND deleted_at IS NULL
       FOR UPDATE`,
      [userId]
    );
    if (!locked.rowCount) {
      throw Object.assign(new Error('Аккаунт уже удалён или не найден.'), { statusCode: 404 });
    }

    await client.query('DELETE FROM account_link_codes WHERE user_id = $1::bigint OR used_by_user_id = $1::bigint', [userId]);
    await client.query('DELETE FROM account_link_attempts WHERE user_id = $1::bigint', [userId]);
    await client.query('DELETE FROM user_identities WHERE user_id = $1::bigint', [userId]);
    await client.query('DELETE FROM bar_customers WHERE user_id = $1::bigint', [userId]);
    await removeVisitProgress(client, userId);
    await client.query('DELETE FROM reward_grants WHERE user_id = $1::bigint', [userId]);
    await client.query('DELETE FROM beta_grants WHERE user_id = $1::bigint', [userId]);
    await client.query('DELETE FROM qr_aliases WHERE user_id = $1::bigint OR source_user_id = $1::bigint', [userId]);
    await client.query('DELETE FROM qr_sessions WHERE user_id = $1::bigint', [userId]);
    await client.query('DELETE FROM shift_members WHERE user_id = $1::bigint', [userId]);
    await client.query('DELETE FROM cancel_quota_resets WHERE user_id = $1::bigint OR reset_by = $1::bigint', [userId]);
    await client.query('DELETE FROM shop_inquiries WHERE user_id = $1::bigint', [userId]);
    await client.query('DELETE FROM wallets WHERE user_id = $1::bigint', [userId]);
    await client.query('DELETE FROM beer_loyalty WHERE user_id = $1::bigint', [userId]);
    await client.query('UPDATE shifts SET created_by = NULL WHERE created_by = $1::bigint', [userId]);
    await client.query('UPDATE app_settings SET updated_by = NULL WHERE updated_by = $1::bigint', [userId]);
    await client.query('UPDATE promotions SET updated_by = NULL WHERE updated_by = $1::bigint', [userId]);
    await client.query('UPDATE shop_items SET updated_by = NULL WHERE updated_by = $1::bigint', [userId]);
    await client.query(
      `UPDATE users SET
         telegram_id = NULL, username = NULL,
         first_name = 'Удалённый пользователь', last_name = NULL,
         photo_url = NULL, language_code = NULL, role = 'client',
         qr_token = NULL, qr_short_code = NULL,
         staff_pin_hash = NULL, staff_pin_salt = NULL, staff_pin_updated_at = NULL,
         avatar_source = 'preset_male', avatar_key = NULL, profile_frame = 'none',
         age_group = NULL, profile_public = FALSE, show_name = FALSE,
         show_avatar = FALSE, show_leaderboard_amount = FALSE, show_stats = FALSE,
         unlimited_bonus = FALSE, onboarding_completed_at = NULL,
         terms_accepted_at = NULL, terms_version = NULL,
         session_version = session_version + 1,
         deleted_at = NOW(), updated_at = NOW()
       WHERE id = $1::bigint`,
      [userId]
    );
    await client.query('COMMIT');
    return { ok: true, deleted: true };
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch {}
    throw error;
  } finally {
    client.release();
  }
}

async function authRequired(req, res, next) {
  const raw = req.headers.authorization || '';
  const token = raw.startsWith('Bearer ') ? raw.slice(7) : '';
  const payload = verifySession(token);
  if (!payload || !/^\d+$/.test(String(payload.uid || ''))) {
    return res.status(401).json({ error: 'Требуется повторный вход в приложение.' });
  }
  try {
    const subject = await pool.query(
      `SELECT session_version
       FROM users
       WHERE id = $1::bigint
         AND merged_into_user_id IS NULL
         AND deleted_at IS NULL`,
      [payload.uid]
    );
    if (
      !subject.rowCount
      || !Number.isSafeInteger(Number(payload.sv))
      || Number(subject.rows[0].session_version) !== Number(payload.sv)
    ) {
      return res.status(401).json({ error: 'Сессия устарела. Войдите повторно.' });
    }
    const profile = await getProfile(payload.uid);
    if (!profile) return res.status(401).json({ error: 'Пользователь не найден.' });
    profile.role = effectiveRoleForAuthenticatedIdentity(
      profile.role,
      payload.platform === 'vk' ? 'vk' : 'telegram',
      payload.pid,
      { telegram: ownerTelegramId, vk: ownerVkId }
    );
    req.user = profile;
    req.session = payload;
    next();
  } catch (error) {
    next(error);
  }
}

function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user || !roles.includes(req.user.role)) {
      return res.status(403).json({ error: 'Недостаточно прав.' });
    }
    next();
  };
}

async function resolveActingStaff(req) {
  const raw = String(req.headers['x-staff-session'] || '').trim();
  let profile = req.user;
  if (raw) {
    const payload = verifySession(raw);
    if (
      !payload
      || payload.kind !== 'staff'
      || String(payload.terminalUid) !== String(req.user.id)
      || !Number.isSafeInteger(Number(payload.terminalSv))
      || !Number.isSafeInteger(Number(payload.staffSv))
    ) return null;
    const subjects = await pool.query(
      `SELECT id, session_version
       FROM users
       WHERE id = ANY($1::bigint[])
         AND merged_into_user_id IS NULL
         AND deleted_at IS NULL`,
      [[payload.terminalUid, payload.staffUid]]
    );
    const versions = new Map(subjects.rows.map((row) => [String(row.id), Number(row.session_version)]));
    if (
      versions.get(String(payload.terminalUid)) !== Number(payload.terminalSv)
      || versions.get(String(payload.staffUid)) !== Number(payload.staffSv)
    ) return null;
    profile = await getProfile(payload.staffUid);
  }
  if (!profile || !['staff', 'admin'].includes(profile.role)) return null;
  const shift = await getCurrentShift();
  if (
    profile.role !== 'admin'
    && (
      !shift
      || !shift.members.some((member) => String(member.id) === String(profile.id))
    )
  ) return null;
  return profile;
}

// Staff and shop handlers await notifications while still holding a pooled
// database client, so a stalled Telegram API must not block them indefinitely.
const TELEGRAM_SEND_TIMEOUT_MS = 8_000;
const TELEGRAM_BROADCAST_MAX_RETRY_AFTER_SECONDS = 15;

async function sendTelegramMessage(telegramId, text, retryAttempt = 0) {
  if (!botToken || !telegramId) {
    return { ok: false, status: 0, error: 'telegram_not_configured' };
  }
  try {
    const response = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ chat_id: telegramId, text }),
      signal: AbortSignal.timeout(TELEGRAM_SEND_TIMEOUT_MS)
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok || payload?.ok === false) {
      const retryAfterSeconds = Number(payload?.parameters?.retry_after);
      if (
        response.status === 429
        && retryAttempt < 1
        && Number.isFinite(retryAfterSeconds)
        && retryAfterSeconds > 0
        && retryAfterSeconds <= TELEGRAM_BROADCAST_MAX_RETRY_AFTER_SECONDS
      ) {
        await new Promise((resolve) => setTimeout(resolve, Math.ceil(retryAfterSeconds * 1000)));
        return sendTelegramMessage(telegramId, text, retryAttempt + 1);
      }
      console.error('Telegram sendMessage failed with status:', response.status);
      return {
        ok: false,
        status: response.status,
        error: String(payload?.description || 'telegram_send_failed').slice(0, 180)
      };
    }
    return {
      ok: true,
      status: response.status,
      messageId: payload?.result?.message_id ?? null
    };
  } catch {
    console.error('Telegram sendMessage error:', 'telegram_network_error');
    return { ok: false, status: 0, error: 'telegram_network_error' };
  }
}

async function sendVkCommunityMessage(vkId, text) {
  if (!vkCommunityToken || !vkCommunityId || !vkId) {
    return { ok: false, status: 0, error: 'vk_not_configured' };
  }
  try {
    const form = new URLSearchParams({
      user_id: String(vkId),
      random_id: String(crypto.randomInt(1, 2_147_483_647)),
      message: text,
      access_token: vkCommunityToken,
      v: vkApiVersion
    });
    const response = await fetch('https://api.vk.com/method/messages.send', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded;charset=UTF-8' },
      body: form
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok || payload?.error) {
      const code = payload?.error?.error_code ? `vk_${payload.error.error_code}` : 'vk_send_failed';
      console.error('VK messages.send failed:', code);
      return {
        ok: false,
        status: response.status,
        error: String(payload?.error?.error_msg || code).slice(0, 180)
      };
    }
    return {
      ok: true,
      status: response.status,
      messageId: payload?.response ?? null
    };
  } catch (error) {
    console.error('VK messages.send error:', error.message);
    return { ok: false, status: 0, error: 'vk_network_error' };
  }
}

const BROADCAST_CHANNELS = new Set(['telegram', 'vk', 'all']);
const BROADCAST_AUDIENCES = new Set(['clients', 'all']);
const BROADCAST_MAX_RECIPIENTS = 500;
const BROADCAST_MAX_TEXT = 3000;
const MARKETING_CONSENT_VERSION = 'promotions-2026-09-18';

function normalizeBroadcastChannel(value) {
  const channel = String(value || 'telegram').trim().toLowerCase();
  return BROADCAST_CHANNELS.has(channel) ? channel : '';
}

function normalizeBroadcastAudience(value) {
  const audience = String(value || 'clients').trim().toLowerCase();
  return BROADCAST_AUDIENCES.has(audience) ? audience : '';
}

// userIds (optional) narrows the audience to a Business guest segment; the consent rule below still applies.
async function getBroadcastRecipients(audience, userIds = null) {
  const result = await pool.query(
    `SELECT u.id, u.role,
            COALESCE(
              u.telegram_id::text,
              (SELECT ui.provider_user_id
               FROM user_identities ui
               WHERE ui.user_id = u.id AND ui.provider = 'telegram'
               LIMIT 1)
            ) AS telegram_id,
            (SELECT ui.provider_user_id
             FROM user_identities ui
             WHERE ui.user_id = u.id AND ui.provider = 'vk'
             LIMIT 1) AS vk_id
     FROM users u
     WHERE u.merged_into_user_id IS NULL
       AND u.deleted_at IS NULL
       -- Everyone who accepted the rules, except guests who turned promo messages off (owner's choice, 2026-10-07)
       AND u.terms_accepted_at IS NOT NULL
       AND (u.marketing_opt_in = TRUE OR u.marketing_opt_out_at IS NULL)
       AND ($1::text = 'all' OR u.role = 'client')
       AND ($3::bigint[] IS NULL OR u.id = ANY($3::bigint[]))
     ORDER BY u.created_at ASC
     LIMIT $2`,
    [audience, BROADCAST_MAX_RECIPIENTS + 1, userIds]
  );
  const truncated = result.rows.length > BROADCAST_MAX_RECIPIENTS;
  const rows = truncated ? result.rows.slice(0, BROADCAST_MAX_RECIPIENTS) : result.rows;
  return { rows, truncated };
}

function uniqueRecipientIds(rows, key) {
  return [...new Set(rows.map((row) => String(row[key] || '').trim()).filter(Boolean))];
}

async function deliverBroadcast(ids, sender, delayMs) {
  let delivered = 0;
  let failed = 0;
  const errors = new Map();
  for (const id of ids) {
    const result = await sender(id);
    if (result?.ok) delivered += 1;
    else {
      failed += 1;
      const code = String(result?.error || 'send_failed').slice(0, 180);
      errors.set(code, Number(errors.get(code) || 0) + 1);
    }
    if (delayMs) await new Promise((resolve) => setTimeout(resolve, delayMs));
  }
  return {
    attempted: ids.length,
    delivered,
    failed,
    errors: [...errors.entries()].slice(0, 8).map(([error, count]) => ({ error, count }))
  };
}

function transactionResponse(row) {
  return {
    id: String(row.id),
    mode: row.mode,
    status: row.status,
    checkAmount: rubles(row.check_amount_cents),
    discount: rubles(row.discount_cents),
    bonusSpent: Number(row.bonus_spent || 0),
    bonusEarned: Number(row.bonus_earned || 0),
    cashPaid: rubles(row.cash_paid_cents),
    balanceAfter: row.balance_after === null ? null : Number(row.balance_after),
    reason: row.reason,
    expiresAt: row.expires_at,
    completedAt: row.completed_at,
    createdAt: row.created_at,
    clientName: row.client_name,
    staffName: row.staff_name,
    isSuspicious: Boolean(row.is_suspicious),
    beerMl: Number(row.beer_ml || 0),
    beerLiters: litersFromMl(row.beer_ml),
    beerGiftEarnedMl: Number(row.beer_gift_earned_ml || 0),
    beerGiftEarnedLiters: litersFromMl(row.beer_gift_earned_ml),
    beerGiftSpentMl: Number(row.beer_gift_spent_ml || 0),
    beerGiftSpentLiters: litersFromMl(row.beer_gift_spent_ml),
    cancelledBy: row.cancelled_by ? String(row.cancelled_by) : null,
    cancelledAt: row.cancelled_at,
    cancelReason: row.cancel_reason
  };
}

function publicLeaderboardName(row) {
  const first = String(row.first_name || 'Гость').trim();
  const last = String(row.last_name || '').trim();
  return last ? `${first} ${last.slice(0, 1)}.` : first;
}

async function getCancellationQuota(staffId, db = pool) {
  const shift = await getCurrentShift(db);
  if (!shift || !shift.members.some((member) => String(member.id) === String(staffId))) {
    return { active: false, limit: STAFF_CANCEL_LIMIT, used: 0, remaining: 0, shiftId: null };
  }
  const resetResult = await db.query(
    'SELECT MAX(reset_at) AS reset_at FROM cancel_quota_resets WHERE shift_id = $1 AND user_id = $2',
    [shift.id, staffId]
  );
  const shiftStart = new Date(shift.startedAt);
  const resetAt = resetResult.rows[0]?.reset_at ? new Date(resetResult.rows[0].reset_at) : null;
  const countFrom = resetAt && resetAt > shiftStart ? resetAt : shiftStart;
  const countResult = await db.query(
    `SELECT COUNT(*)::int AS count
     FROM transactions
     WHERE cancelled_by = $1 AND cancelled_at >= $2`,
    [staffId, countFrom]
  );
  const used = Number(countResult.rows[0]?.count || 0);
  return { active: true, limit: STAFF_CANCEL_LIMIT, used, remaining: Math.max(0, STAFF_CANCEL_LIMIT - used), shiftId: shift.id, countFrom };
}

function unlimitedCancellationQuota() {
  return {
    active: true,
    unlimited: true,
    limit: null,
    used: 0,
    remaining: null,
    shiftId: null,
    countFrom: null
  };
}

async function cancelCompletedTransaction(db, transactionId, actorId, reason, requestKey, options = {}) {
  await lockRequestKey(db, requestKey);
  const repeated = await db.query(
    'SELECT * FROM transactions WHERE cancel_request_key = $1 FOR UPDATE',
    [requestKey]
  );
  if (repeated.rowCount) {
    if (
      String(repeated.rows[0].id) !== String(transactionId)
      || String(repeated.rows[0].cancelled_by || '') !== String(actorId)
      || String(repeated.rows[0].cancel_reason || '') !== String(reason)
    ) {
      throw Object.assign(
        new Error('requestKey отмены уже использован для другой операции.'),
        { statusCode: 409 }
      );
    }
    repeated.rows[0].__idempotentReplay = true;
    return repeated.rows[0];
  }

  const txResult = await db.query('SELECT * FROM transactions WHERE id = $1 FOR UPDATE', [transactionId]);
  if (!txResult.rowCount) throw Object.assign(new Error('Операция не найдена.'), { statusCode: 404 });
  const tx = txResult.rows[0];
  if (tx.status !== 'completed') throw Object.assign(new Error('Эта операция уже отменена или не завершена.'), { statusCode: 400 });
  if (!['accrue', 'redeem', 'beer_gift', 'shop'].includes(tx.mode)) {
    throw Object.assign(new Error('Эту операцию нельзя отменить таким способом.'), { statusCode: 400 });
  }
  if (options.staffId && String(tx.staff_id) !== String(options.staffId)) {
    throw Object.assign(new Error('Сотрудник может отменить только свою операцию.'), { statusCode: 403 });
  }
  if (options.notBefore && new Date(tx.created_at) < new Date(options.notBefore)) {
    throw Object.assign(new Error('Можно отменять только операции текущей смены.'), { statusCode: 403 });
  }

  const walletResult = await db.query('SELECT balance FROM wallets WHERE user_id = $1 FOR UPDATE', [tx.client_id]);
  const userResult = await db.query(
    `SELECT telegram_id, role, unlimited_bonus
     FROM users
     WHERE id = $1::bigint AND merged_into_user_id IS NULL`,
    [tx.client_id]
  );
  const beerResult = await db.query('SELECT paid_ml_total, gift_ml_balance FROM beer_loyalty WHERE user_id = $1 FOR UPDATE', [tx.client_id]);
  if (!walletResult.rowCount || !userResult.rowCount || !beerResult.rowCount) throw new Error('Счёт клиента не найден.');

  const unlimitedBonus = hasUnlimitedBonus(userResult.rows[0]);
  const currentBalance = unlimitedBonus ? UNLIMITED_BONUS_BALANCE : Number(walletResult.rows[0].balance || 0);
  const newBalance = unlimitedBonus ? UNLIMITED_BONUS_BALANCE : currentBalance - Number(tx.bonus_earned || 0) + Number(tx.bonus_spent || 0);
  const currentPaidMl = Number(beerResult.rows[0].paid_ml_total || 0);
  const currentGiftMl = Number(beerResult.rows[0].gift_ml_balance || 0);
  const newPaidMl = currentPaidMl - Number(tx.beer_ml || 0);
  const newGiftMl = currentGiftMl - Number(tx.beer_gift_earned_ml || 0) + Number(tx.beer_gift_spent_ml || 0);
  if (newBalance < 0) throw Object.assign(new Error('Отмена невозможна: начисленные бонусы уже использованы.'), { statusCode: 409 });
  if (newPaidMl < 0 || newGiftMl < 0) throw Object.assign(new Error('Отмена невозможна: подарочный объём уже использован. Нужна ручная корректировка владельца.'), { statusCode: 409 });

  if (!unlimitedBonus) {
    await db.query('UPDATE wallets SET balance = $1, updated_at = NOW() WHERE user_id = $2', [newBalance, tx.client_id]);
  }
  await db.query(
    'UPDATE beer_loyalty SET paid_ml_total = $1, gift_ml_balance = $2, updated_at = NOW() WHERE user_id = $3',
    [newPaidMl, newGiftMl, tx.client_id]
  );
  const updated = await db.query(
    `UPDATE transactions
     SET status = 'cancelled', cancelled_by = $1, cancelled_at = NOW(),
         cancel_reason = $2, cancel_request_key = $3
     WHERE id = $4
     RETURNING *`,
    [actorId, reason, requestKey, transactionId]
  );
  return updated.rows[0];
}

app.get('/api/health', async (_req, res) => {
  try {
    const result = await pool.query(`
      SELECT
        (SELECT COUNT(*)::int FROM users) AS users,
        (SELECT COUNT(*)::int FROM transactions) AS transactions
    `);
    res.json({ ok: true, database: 'ok', ...result.rows[0], timestamp: new Date().toISOString() });
  } catch (error) {
    console.error('Health query failed:', error?.code || 'database_error');
    res.status(503).json({ ok: false, database: 'error' });
  }
});

app.post('/api/auth', async (req, res, next) => {
  try {
    let telegramUser;
    const initData = String(req.body?.initData || '');
    if (initData) {
      telegramUser = validateTelegramInitData(initData);
    } else if (allowDemo) {
      telegramUser = {
        id: String(req.body?.demoTelegramId || ownerTelegramId || '999000111'),
        username: 'demo_owner',
        firstName: 'Кирилл',
        lastName: 'Гамильтон',
        photoUrl: null,
        languageCode: 'ru'
      };
    } else {
      return res.status(401).json({ error: 'Откройте приложение через Telegram.' });
    }

    const role = ownerTelegramId && telegramUser.id === ownerTelegramId ? 'admin' : 'client';
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const inserted = await client.query(
        `INSERT INTO users (telegram_id, username, first_name, last_name, photo_url, language_code, role, terms_accepted_at, terms_version, onboarding_completed_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, NULL, NULL, NULL)
         ON CONFLICT (telegram_id) DO NOTHING
         RETURNING id, session_version`,
        [telegramUser.id, telegramUser.username, telegramUser.firstName, telegramUser.lastName, telegramUser.photoUrl, telegramUser.languageCode, role]
      );
      const isNew = inserted.rowCount > 0;
      let userId;
      if (isNew) {
        userId = inserted.rows[0].id;
      } else {
        const updated = await client.query(
          `UPDATE users SET
             username = $2,
             first_name = $3,
             last_name = $4,
             photo_url = $5,
             language_code = $6,
             role = CASE WHEN $7 = 'admin' THEN 'admin' ELSE role END,
             updated_at = NOW()
           WHERE telegram_id = $1::bigint AND merged_into_user_id IS NULL
           RETURNING id, session_version`,
          [telegramUser.id, telegramUser.username, telegramUser.firstName, telegramUser.lastName, telegramUser.photoUrl, telegramUser.languageCode, role]
        );
        if (!updated.rowCount) {
          throw Object.assign(new Error('Профиль был объединён. Войдите через основной аккаунт.'), {
            statusCode: 409
          });
        }
        userId = updated.rows[0].id;
      }
      await client.query(
        'INSERT INTO wallets (user_id, balance) VALUES ($1, $2) ON CONFLICT (user_id) DO NOTHING',
        [userId, 0]
      );
      if (role === 'admin') {
        await client.query(
          `UPDATE users SET unlimited_bonus = TRUE, profile_frame = ${OWNER_FRAME_REPAIR_SQL}, updated_at = NOW() WHERE id = $1`,
          [userId]
        );
      }
      await client.query('INSERT INTO beer_loyalty (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING', [userId]);
      await ensurePersonalQr(client, userId);
      await client.query('COMMIT');
      const profile = await getProfile(userId);
      const designResult = await pool.query('SELECT published FROM app_settings WHERE id = 1');
      const sessionResult = await pool.query(
        'SELECT session_version FROM users WHERE id = $1::bigint AND merged_into_user_id IS NULL',
        [userId]
      );
      const token = signSession({
        uid: String(userId),
        platform: 'telegram',
        pid: String(telegramUser.id),
        sv: Number(sessionResult.rows[0]?.session_version || 1),
        exp: Date.now() + 7 * 24 * 60 * 60 * 1000
      });
      res.json({ token, profile, statuses: statusLevels().map((item) => ({ ...item, min: rubles(item.minCents), next: item.nextCents ? rubles(item.nextCents) : null })), design: designResult.rows[0].published });
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  } catch (error) {
    next(error);
  }
});

app.get('/api/me', authRequired, async (req, res, next) => {
  try {
    const [profile, designResult] = await Promise.all([
      getProfile(req.user.id),
      pool.query('SELECT published FROM app_settings WHERE id = 1')
    ]);
    res.json({ profile, statuses: statusLevels().map((item) => ({ ...item, min: rubles(item.minCents), next: item.nextCents ? rubles(item.nextCents) : null })), design: designResult.rows[0].published });
  } catch (error) {
    next(error);
  }
});

app.delete('/api/me/account', authRequired, async (req, res, next) => {
  try {
    const result = await deleteAccountData(req.user.id, req.body?.confirmation);
    res.json(result);
  } catch (error) {
    next(error);
  }
});


app.get('/api/achievements', authRequired, async (req, res, next) => {
  try {
    const state = await getUserAchievementState(pool, req.user.id);
    const legendary = (req.user.achievements || []).filter((item) =>
      item.rarity === 'legendary' && !state.earned.some(({ code }) => code === item.code));
    res.json({
      achievements: state.achievements,
      profileAchievements: [...legendary, ...state.earned],
      unannouncedAchievements: state.unannounced,
      comingSoon: false
    });
  } catch (error) {
    next(error);
  }
});

app.post('/api/me/achievements/:code/ack', authRequired, async (req, res, next) => {
  try {
    const acknowledged = await acknowledgeAchievement(pool, req.user.id, req.params.code);
    if (!acknowledged) return res.status(404).json({ error: 'Награда достижения не найдена.' });
    res.json({ ok: true });
  } catch (error) {
    next(error);
  }
});

app.post('/api/me/consent', authRequired, async (req, res, next) => {
  try {
    if (String(req.headers['x-pivnik-explicit-consent'] || '') !== '1') {
      return res.status(409).json({ error: 'Согласие можно подтвердить только кнопкой пользователя.' });
    }
    await pool.query(
      `UPDATE users
       SET terms_accepted_at = NOW(), terms_version = $1::text, updated_at = NOW()
       WHERE id = $2::bigint AND merged_into_user_id IS NULL`,
      [TERMS_VERSION, req.user.id]
    );
    res.json({ ok: true, profile: await getProfile(req.user.id) });
  } catch (error) {
    next(error);
  }
});

app.post('/api/me/beta-tester/claim', authRequired, async (req, res, next) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock($1::bigint)', [req.user.id]);
    const ordinalResult = await client.query(
      `SELECT u.terms_accepted_at, u.terms_version,
              (SELECT COUNT(*)::integer FROM users ux
               WHERE ux.merged_into_user_id IS NULL
                 AND (ux.created_at < u.created_at OR (ux.created_at = u.created_at AND ux.id <= u.id))) AS beta_number
       FROM users u
       WHERE u.id = $1::bigint AND u.merged_into_user_id IS NULL`,
      [req.user.id]
    );
    if (
      !ordinalResult.rowCount
      || !ordinalResult.rows[0].terms_accepted_at
      || ordinalResult.rows[0].terms_version !== TERMS_VERSION
    ) {
      throw Object.assign(new Error('Сначала примите правила программы.'), { statusCode: 428 });
    }
    const betaNumber = Number(ordinalResult.rows[0]?.beta_number || 0);
    if (!betaNumber || betaNumber > 30) {
      await client.query('COMMIT');
      return res.json({ eligible: false, granted: false, profile: await getProfile(req.user.id) });
    }
    const grant = await client.query(
      `INSERT INTO beta_grants (code, user_id, amount)
       VALUES ('beta-tester-legendary', $1::bigint, 150::bigint)
       ON CONFLICT (code, user_id) DO NOTHING
       RETURNING user_id`,
      [req.user.id]
    );
    let granted = false;
    if (grant.rowCount) {
      const wallet = await client.query(
        'UPDATE wallets SET balance = balance + 150::bigint, updated_at = NOW() WHERE user_id = $1::bigint RETURNING balance',
        [req.user.id]
      );
      const balanceAfter = Number(wallet.rows[0]?.balance || 0);
      await client.query(
        `INSERT INTO transactions (
           request_key, client_id, mode, status, bonus_earned,
           balance_after, reason, reward_code, completed_at
         ) VALUES (
           $1, $2::bigint, 'adjustment', 'completed', $3::bigint,
           $4::bigint, 'Легендарное достижение «Пионер Пивника»',
           'beta-tester-legendary', NOW()
         )`,
        [`reward:${req.user.id}:beta-tester-legendary`, req.user.id, 150, balanceAfter]
      );
      granted = true;
    }
    await client.query('COMMIT');
    res.json({ eligible: true, granted, profile: await getProfile(req.user.id) });
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch {}
    next(error);
  } finally {
    client.release();
  }
});


app.put('/api/me/profile', authRequired, async (req, res, next) => {
  try {
    const avatarSource = normalizeAvatarSource(req.body?.avatarSource);
    const avatarKey = normalizeAvatarKey(avatarSource, req.body?.avatarKey);
    if (avatarSource === 'animal' && !avatarKey) return res.status(400).json({ error: 'Выберите аватар из коллекции.' });
    if (avatarSource === 'telegram' && !req.user.photoUrl) return res.status(400).json({ error: 'В профиле Telegram нет доступной фотографии.' });
    const ageGroup = normalizeAgeGroup(req.body?.ageGroup);
    const privacy = req.body?.privacy && typeof req.body.privacy === 'object' ? req.body.privacy : {};
    const accessResult = await pool.query(
      `SELECT u.*, EXISTS(SELECT 1 FROM beta_grants bg WHERE bg.user_id = u.id AND bg.code = 'profile-frame-diamond') AS owns_diamond_frame, ${PERSONAL_FRAME_OWNERSHIP_SQL}
       FROM users u WHERE u.id = $1::bigint AND u.merged_into_user_id IS NULL`,
      [req.user.id]
    );
    const accessRow = accessResult.rows[0];
    const availableFrames = availableFramesFromRow(accessRow);
    const requestedFrame = String(req.body?.profileFrame || profileFrameFromRow(accessRow) || 'none');
    if (!availableFrames.some((frame) => frame.code === requestedFrame)) return res.status(400).json({ error: 'Эта рамка недоступна вашему аккаунту.' });
    const storedFrame = isAnnaRow(accessRow) || accessRow?.role === 'viewer' ? profileFrameFromRow(accessRow) : requestedFrame;
    await pool.query(
      `UPDATE users SET
         avatar_source = $1,
         avatar_key = $2,
         age_group = $3,
         profile_public = $4,
         show_name = $5,
         show_avatar = $6,
         show_leaderboard_amount = $7,
         show_stats = $8,
         profile_frame = $9::text,
         onboarding_completed_at = COALESCE(onboarding_completed_at, NOW()),
         updated_at = NOW()
       WHERE id = $10::bigint AND merged_into_user_id IS NULL`,
      [
        avatarSource,
        avatarKey,
        ageGroup,
        privacy.publicProfile !== false,
        privacy.showName !== false,
        privacy.showAvatar !== false,
        privacy.showMonthlySpend !== false,
        privacy.showStats !== false,
        storedFrame,
        req.user.id
      ]
    );
    res.json({ ok: true, profile: await getProfile(req.user.id) });
  } catch (error) {
    next(error);
  }
});

app.post('/api/me/qr', authRequired, async (req, res, next) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock($1::bigint)', [req.user.id]);
    const qr = await ensurePersonalQr(client, req.user.id);
    await client.query('COMMIT');
    const payload = `${PERSONAL_QR_PREFIX}${qr.qr_token}`;
    const image = await QRCode.toDataURL(payload, {
      width: 360,
      margin: 1,
      errorCorrectionLevel: 'M',
      color: { dark: '#18100b', light: '#fffaf2' }
    });
    res.json({ payload, shortCode: qr.qr_short_code, permanent: true, image });
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch {}
    next(error);
  } finally {
    client.release();
  }
});

app.get('/api/me/transactions', authRequired, async (req, res, next) => {
  try {
    const result = await pool.query(
      `SELECT t.*, CONCAT_WS(' ', s.first_name, s.last_name) AS staff_name
       FROM transactions t
       LEFT JOIN users s ON s.id = t.staff_id
       WHERE t.client_id = $1
       ORDER BY t.created_at DESC
       LIMIT 50`,
      [req.user.id]
    );
    res.json({ transactions: result.rows.map(transactionResponse) });
  } catch (error) {
    next(error);
  }
});

app.get('/api/leaderboard/seasons', authRequired, async (req, res, next) => {
  if (!req.user.termsAccepted) return res.status(428).json({ error: 'Сначала примите правила программы.' });
  try {
    res.json(await getLeagueSeasons(pool, req.user.id, profileFrameFromRow));
  } catch (error) {
    next(error);
  }
});

app.get('/api/leaderboard/monthly', authRequired, async (req, res, next) => {
  try {
    const ranked = await pool.query(
      `WITH totals AS (
         SELECT u.id, u.first_name, u.last_name, u.photo_url, u.avatar_source, u.avatar_key, u.profile_frame, u.role, u.telegram_id, ${FRAME_OWNER_IDENTITY_SQL},
                u.show_name, u.show_avatar, u.show_leaderboard_amount,
                COALESCE(SUM(t.cash_paid_cents), 0)::bigint AS spend_cents
         FROM users u
         JOIN transactions t ON t.client_id = u.id
         WHERE t.status = 'completed'
           AND u.deleted_at IS NULL
           AND t.mode IN ('accrue','redeem')
           AND t.created_at >= date_trunc('month', CURRENT_DATE)
           AND t.created_at < date_trunc('month', CURRENT_DATE) + INTERVAL '1 month'
         GROUP BY u.id, u.first_name, u.last_name, u.photo_url, u.avatar_source, u.avatar_key, u.profile_frame, u.role, u.telegram_id,
                  u.show_name, u.show_avatar, u.show_leaderboard_amount
       ), positions AS (
         SELECT *, RANK() OVER (ORDER BY spend_cents DESC, id ASC) AS rank
         FROM totals
       )
       SELECT * FROM positions ORDER BY rank, id LIMIT 10`
    );
    const myResult = await pool.query(
      `WITH totals AS (
         SELECT u.id, COALESCE(SUM(t.cash_paid_cents), 0)::bigint AS spend_cents
         FROM users u
         LEFT JOIN transactions t ON t.client_id = u.id
           AND t.status = 'completed'
           AND t.mode IN ('accrue','redeem')
           AND t.created_at >= date_trunc('month', CURRENT_DATE)
           AND t.created_at < date_trunc('month', CURRENT_DATE) + INTERVAL '1 month'
         WHERE u.deleted_at IS NULL
         GROUP BY u.id
       ), positions AS (
         SELECT *, RANK() OVER (ORDER BY spend_cents DESC, id ASC) AS rank FROM totals
       )
       SELECT rank, spend_cents FROM positions WHERE id = $1`,
      [req.user.id]
    );
    const month = new Intl.DateTimeFormat('ru-RU', { month: 'long', year: 'numeric' }).format(new Date());
    res.json({
      month,
      prizeNote: 'После закрытия месяца участник на 1-м месте получает эпическое достижение и бесплатную пинту 0,5 л.',
      leaders: ranked.rows.map((row) => {
        const isMe = String(row.id) === String(req.user.id);
        return {
          rank: Number(row.rank),
          name: isMe || row.show_name ? publicLeaderboardName(row) : 'Скрытый гость',
          spend: isMe || row.show_leaderboard_amount ? rubles(row.spend_cents) : null,
          isMe,
          avatarSource: isMe || row.show_avatar ? (row.avatar_source || 'preset_male') : null,
          avatarKey: isMe || row.show_avatar ? (row.avatar_key || null) : null,
          photoUrl: isMe || row.show_avatar ? (row.photo_url || null) : null,
          profileFrame: isMe || row.show_avatar ? profileFrameFromRow(row) : 'none',
          showAvatar: Boolean(isMe || row.show_avatar)
        };
      }),
      me: myResult.rowCount ? { rank: Number(myResult.rows[0].rank), spend: rubles(myResult.rows[0].spend_cents) } : null
    });
  } catch (error) {
    next(error);
  }
});

app.get('/api/promotions', authRequired, async (_req, res, next) => {
  try {
    const result = await pool.query('SELECT * FROM promotions ORDER BY sort_order, id');
    res.json({ promotions: result.rows.map(promotionResponse) });
  } catch (error) {
    next(error);
  }
});

app.get('/api/shop/catalog', authRequired, async (_req, res, next) => {
  try {
    const result = await pool.query('SELECT * FROM shop_items ORDER BY sort_order, id');
    res.json({ items: result.rows.map(shopItemResponse), note: 'Каталог разделён по категориям. Товары за бонусы выдаёт сотрудник по QR, рублёвые позиции оплачиваются в баре.' });
  } catch (error) {
    next(error);
  }
});

app.get('/api/shop/contact', authRequired, async (_req, res, next) => {
  try {
    let username = ownerTelegramUsername;
    if (!username && ownerTelegramId) {
      const result = await pool.query('SELECT username FROM users WHERE telegram_id::text = $1 LIMIT 1', [ownerTelegramId]);
      username = String(result.rows[0]?.username || '').replace(/^@/, '');
    }
    res.json({ ownerName: 'Кирилл', ownerUsername: username || null });
  } catch (error) { next(error); }
});

app.get('/api/lab/chess', authRequired, async (_req, res) => {
  const url = 'https://ruslanych-ai-production.up.railway.app/';
  try {
    const response = await fetch(url, { method: 'HEAD', redirect: 'error', signal: AbortSignal.timeout(4000) });
    if (response.ok && response.headers.get('content-type')?.startsWith('text/html')) return res.json({ url });
  } catch (_) {}
  res.status(503).json({ error: 'Шахматы временно недоступны.' });
});

app.post('/api/shop/inquiries', authRequired, async (req, res, next) => {
  try {
    const itemCode = String(req.body?.itemCode || '').trim();
    const message = String(req.body?.message || '').trim();
    if (message.length < 3 || message.length > 1200) return res.status(400).json({ error: 'Напишите вопрос от 3 до 1200 символов.' });
    const itemResult = itemCode ? await pool.query('SELECT id, code, title FROM shop_items WHERE code = $1 LIMIT 1', [itemCode]) : { rowCount: 0, rows: [] };
    const item = itemResult.rows[0] || null;
    const itemTitle = item?.title || String(req.body?.itemTitle || 'Покупка в магазине').trim().slice(0, 120);
    const saved = await pool.query(
      `INSERT INTO shop_inquiries (user_id, shop_item_id, item_code, item_title, message)
       VALUES ($1,$2,$3,$4,$5) RETURNING id, status, created_at`,
      [req.user.id, item?.id || null, item?.code || itemCode || null, itemTitle, message]
    );
    const clientName = [req.user.firstName, req.user.lastName].filter(Boolean).join(' ') || req.user.telegramId;
    if (ownerTelegramId) {
      const isSpaceverseLead = itemCode === 'spaceverse-business-lead';
      const heading = isSpaceverseLead ? '🚀 Новая заявка SPACEVERSE' : '🛒 Новый вопрос из магазина «Пивника»';
      const subject = isSpaceverseLead ? 'Заявка' : 'Товар';
      await sendTelegramMessage(ownerTelegramId, `${heading}\n\nКлиент: ${clientName}${req.user.username ? ` (@${req.user.username})` : ''}\n${subject}: ${itemTitle}\n\n${message}`);
    }
    res.json({ ok: true, inquiry: { id: String(saved.rows[0].id), status: saved.rows[0].status, createdAt: saved.rows[0].created_at } });
  } catch (error) { next(error); }
});

registerWalletRoutes(app, {
  authRequired,
  appleWalletIssuerUrl,
  googleWalletIssuerUrl
});

app.get('/api/staff/session', authRequired, requireRole('staff', 'admin'), async (req, res, next) => {
  try {
    const shift = await getCurrentShift();
    const shiftIds = shift?.members?.length ? shift.members.map((member) => member.id) : [];
    const result = await pool.query(
      `SELECT id, telegram_id, username, first_name, last_name, photo_url, avatar_source, avatar_key, profile_frame, role,
              (staff_pin_hash IS NOT NULL AND staff_pin_salt IS NOT NULL) AS pin_configured
       FROM users
       WHERE role IN ('staff','admin') AND merged_into_user_id IS NULL
       ORDER BY CASE WHEN role = 'admin' THEN 1 ELSE 0 END, first_name, id`
    );
    const available = result.rows
      .filter((row) => row.role === 'admin' || shiftIds.includes(String(row.id)))
      .map((row) => ({
        id: String(row.id),
        telegramId: row.telegram_id === null ? null : String(row.telegram_id),
        username: row.username,
        firstName: row.first_name, lastName: row.last_name,
        name: [row.first_name, row.last_name].filter(Boolean).join(' '), role: row.role,
        photoUrl: row.photo_url,
        avatarSource: row.avatar_source || 'preset_male',
        avatarKey: row.avatar_key || null,
        profileFrame: profileFrameFromRow(row),
        pinConfigured: Boolean(row.pin_configured)
      }));
    const activeStaff = await resolveActingStaff(req);
    res.json({ shift, available, activeStaff: activeStaff ? { id: activeStaff.id, firstName: activeStaff.firstName, lastName: activeStaff.lastName, role: activeStaff.role } : null });
  } catch (error) {
    next(error);
  }
});

app.post('/api/staff/activate', authRequired, requireRole('staff', 'admin'), async (req, res, next) => {
  try {
    const userId = String(req.body?.userId || '');
    const pin = normalizeStaffPin(req.body?.pin);
    if (!userId || !pin) return res.status(400).json({ error: 'Введите PIN сотрудника из 4–6 цифр.' });
    const result = await pool.query(
      `SELECT id, first_name, last_name, role, staff_pin_hash, staff_pin_salt,
              session_version,
              (SELECT session_version FROM users WHERE id = $2::bigint) AS terminal_session_version
       FROM users
       WHERE id = $1::bigint
         AND role IN ('staff','admin')
         AND merged_into_user_id IS NULL`,
      [userId, req.user.id]
    );
    if (!result.rowCount) return res.status(404).json({ error: 'Сотрудник не найден.' });
    const row = result.rows[0];
    if (!verifyStaffPin(pin, row.staff_pin_salt, row.staff_pin_hash)) return res.status(403).json({ error: 'Неверный PIN сотрудника.' });
    const shift = await getCurrentShift();
    if (
      row.role !== 'admin'
      && (
        !shift
        || !shift.members.some((member) => String(member.id) === String(row.id))
      )
    ) {
      return res.status(403).json({ error: 'Этот сотрудник не выбран в текущей смене.' });
    }
    const token = signSession({
      kind: 'staff',
      terminalUid: String(req.user.id),
      terminalSv: Number(row.terminal_session_version),
      staffUid: String(row.id),
      staffSv: Number(row.session_version),
      exp: Date.now() + 16 * 60 * 60 * 1000
    });
    res.json({ token, staff: { id: String(row.id), firstName: row.first_name, lastName: row.last_name, role: row.role } });
  } catch (error) {
    next(error);
  }
});

app.post('/api/staff/qr/resolve', authRequired, requireRole('staff', 'admin'), async (req, res, next) => {
  try {
    const user = await resolvePersonalQrRecord(pool, req.body?.payload);
    if (!user) return res.status(404).json({ error: 'Персональный код не найден.' });
    res.json({ qrToken: user.qr_token, shortCode: user.qr_short_code, client: await getProfile(user.id) });
  } catch (error) {
    next(error);
  }
});

// The gateway checks its current consent version before proxying to the loopback child.
app.get('/api/me/visits', authRequired, async (req, res, next) => {
  if (!isChildServer && !req.user.termsAccepted) return res.status(428).json({ error: 'Сначала примите правила программы.' });
  try {
    res.json(await getVisitProgress(pool, req.user.id));
  } catch (error) {
    next(error);
  }
});

app.post('/api/staff/visits', authRequired, requireRole('staff', 'admin'), async (req, res, next) => {
  if (!isChildServer && !req.user.termsAccepted) return res.status(428).json({ error: 'Сначала примите правила программы.' });
  try {
    const staff = await resolveActingStaff(req);
    if (!staff) return res.status(401).json({ error: 'Сессия сотрудника истекла. Введите PIN снова.' });
    const { qrToken, action, milestone, ageVerified, receiptConfirmed } = req.body || {};
    const progress = await updateVisitProgress(pool, {
      qrToken, action, milestone, ageVerified, receiptConfirmed, staffId: staff.id
    });
    res.json(progress);
  } catch (error) {
    if (error.statusCode) return res.status(error.statusCode).json({ error: error.message });
    next(error);
  }
});

app.post('/api/staff/transactions', authRequired, requireRole('staff', 'admin'), async (req, res, next) => {
  const mode = req.body?.mode === 'redeem' ? 'redeem' : 'accrue';
  const amountCents = centsFromInput(req.body?.amount);
  const beerVolumeWasConfirmed = Object.prototype.hasOwnProperty.call(req.body || {}, 'beerLiters');
  const beerMl = mlFromLiters(req.body?.beerLiters);
  const qrToken = String(req.body?.qrToken || '');
  const requestKey = normalizeRequestKey(req.body?.requestKey);
  if (!amountCents) return res.status(400).json({ error: 'Введите сумму чека.' });
  if (!beerVolumeWasConfirmed) return res.status(400).json({ error: 'Укажите объём разливного или явно выберите 0 л.' });
  if (!qrToken) return res.status(400).json({ error: 'Сначала отсканируйте QR.' });
  if (!requestKey) return res.status(400).json({ error: 'Некорректный requestKey операции.' });
  const actingStaff = await resolveActingStaff(req);
  if (!actingStaff) return res.status(401).json({ error: 'Сессия сотрудника истекла. Введите PIN снова.' });

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await lockRequestKey(client, requestKey);

    const resolvedQr = await resolvePersonalQrRecord(client, qrToken);
    if (!resolvedQr) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Персональный QR-код не найден.' });
    }
    const userResult = await client.query(
      `SELECT id, telegram_id, first_name, last_name, qr_short_code, role, unlimited_bonus
       FROM users
       WHERE id = $1::bigint AND merged_into_user_id IS NULL
       FOR UPDATE`,
      [resolvedQr.id]
    );
    if (!userResult.rowCount) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Персональный QR-код не найден.' });
    }
    const targetUser = userResult.rows[0];
    const existing = await client.query('SELECT * FROM transactions WHERE request_key = $1', [requestKey]);
    if (existing.rowCount) {
      assertMatchingTransaction(existing.rows[0], {
        clientId: targetUser.id,
        staffId: actingStaff.id,
        mode,
        checkAmountCents: amountCents,
        beerMl
      });
      await client.query('COMMIT');
      await syncUserAchievements(pool, existing.rows[0].client_id).catch((error) => console.warn('Purchase achievements sync failed:', error.code || 'unknown'));
      return res.json({
        transaction: transactionResponse(existing.rows[0]),
        client: await getProfile(existing.rows[0].client_id)
      });
    }

    const walletResult = await client.query('SELECT balance FROM wallets WHERE user_id = $1 FOR UPDATE', [targetUser.id]);
    if (!walletResult.rowCount) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Бонусный счёт клиента не найден.' });
    }
    const unlimitedBonus = hasUnlimitedBonus(targetUser);
    const balance = unlimitedBonus ? UNLIMITED_BONUS_BALANCE : Number(walletResult.rows[0].balance || 0);
    const beerResult = await client.query('SELECT paid_ml_total, gift_ml_balance FROM beer_loyalty WHERE user_id = $1 FOR UPDATE', [targetUser.id]);
    if (!beerResult.rowCount) {
      await client.query('INSERT INTO beer_loyalty (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING', [targetUser.id]);
    }
    const beerWallet = beerResult.rows[0] || { paid_ml_total: 0, gift_ml_balance: 0 };
    const previousPaidMl = Number(beerWallet.paid_ml_total || 0);
    const newPaidMl = previousPaidMl + beerMl;
    const previousGiftCount = Math.floor(previousPaidMl / BEER_PAID_TARGET_ML);
    const newGiftCount = Math.floor(newPaidMl / BEER_PAID_TARGET_ML);
    const beerGiftEarnedMl = Math.max(0, newGiftCount - previousGiftCount) * BEER_GIFT_ML;
    const newGiftBalanceMl = Number(beerWallet.gift_ml_balance || 0) + beerGiftEarnedMl;
    const spend12mCents = await getRollingSpend(client, targetUser.id);
    const status = getEffectiveStatus(targetUser, spend12mCents);

    let discountCents = 0;
    let bonusSpent = 0;
    if (mode === 'accrue') {
      discountCents = Math.round((amountCents * status.discountPercent) / 100);
    } else {
      const requested = Math.max(0, Math.floor(Number(req.body?.bonusToSpend || 0)));
      const maxByCheck = Math.floor((amountCents * 30) / 10_000);
      bonusSpent = Math.min(balance, maxByCheck, requested || maxByCheck);
      if (bonusSpent <= 0) {
        await client.query('ROLLBACK');
        return res.status(400).json({ error: 'Нет доступных бонусов для списания.' });
      }
    }

    const cashPaidCents = Math.max(0, amountCents - discountCents - bonusSpent * 100);
    const bonusEarned = Math.max(0, Math.floor((cashPaidCents * status.bonusPercent) / 10_000));
    const balanceAfter = unlimitedBonus ? UNLIMITED_BONUS_BALANCE : balance - bonusSpent + bonusEarned;
    const isSuspicious = amountCents > SUSPICIOUS_THRESHOLD_CENTS;

    const persistStaffTransaction = createStaffTransactionPersistence({
      query: client.query.bind(client)
    });
    const persistedTransaction = await persistStaffTransaction({
      transaction: {
        request_key: requestKey,
        client_id: targetUser.id,
        staff_id: actingStaff.id,
        mode,
        status: 'completed',
        check_amount_cents: amountCents,
        discount_cents: discountCents,
        bonus_spent: bonusSpent,
        bonus_earned: bonusEarned,
        cash_paid_cents: cashPaidCents,
        balance_after: balanceAfter,
        is_suspicious: isSuspicious,
        beer_ml: beerMl,
        beer_gift_earned_ml: beerGiftEarnedMl
      }
    });
    if (!unlimitedBonus) {
      await client.query('UPDATE wallets SET balance = $1, updated_at = NOW() WHERE user_id = $2', [balanceAfter, targetUser.id]);
    }
    await client.query(
      'UPDATE beer_loyalty SET paid_ml_total = $1, gift_ml_balance = $2, updated_at = NOW() WHERE user_id = $3',
      [newPaidMl, newGiftBalanceMl, targetUser.id]
    );
    if (visitPurchasesEnabled) {
      await recordVisitForPurchase(client, {
        userId: targetUser.id, staffId: actingStaff.id, purchasedAt: persistedTransaction.completed_at
      });
    }
    await client.query('COMMIT');
    await syncUserAchievements(pool, targetUser.id).catch((error) => console.warn('Purchase achievements sync failed:', error.code || 'unknown'));

    const tx = persistedTransaction;
    const beerText = beerMl > 0
      ? `
Разливное: ${litersFromMl(beerMl).toFixed(2).replace(/\.00$/, '')} л${beerGiftEarnedMl ? `
Подарок начислен: ${litersFromMl(beerGiftEarnedMl)} л` : ''}`
      : '';
    const operationText = mode === 'redeem'
      ? `Списано: ${bonusSpent} бонусов
Начислено: ${bonusEarned} бонусов${beerText}`
      : `Начислено: ${bonusEarned} бонусов${beerText}`;
    await sendTelegramMessage(
      targetUser.telegram_id,
      `Операция в баре «Пивник»

Чек: ${rubles(amountCents).toFixed(2)} ₽
${operationText}
К оплате: ${rubles(cashPaidCents).toFixed(2)} ₽
Баланс: ${balanceAfter} бонусов

Если вы не совершали эту операцию, обратитесь к администратору.`
    );

    if (isSuspicious && ownerTelegramId) {
      const clientName = [targetUser.first_name, targetUser.last_name].filter(Boolean).join(' ');
      await sendTelegramMessage(
        ownerTelegramId,
        `⚠️ Подозрительная операция свыше 3000 ₽

Клиент: ${clientName || targetUser.telegram_id}
Сотрудник: ${actingStaff.firstName}
Тип: ${mode === 'redeem' ? 'списание' : 'начисление'}
Чек: ${rubles(amountCents).toFixed(2)} ₽`
      );
    }

    res.json({ transaction: transactionResponse(tx), client: await getProfile(targetUser.id) });
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch {}
    next(error);
  } finally {
    client.release();
  }
});

app.post('/api/staff/beer-gift', authRequired, requireRole('staff', 'admin'), async (req, res, next) => {
  const qrToken = String(req.body?.qrToken || '');
  const requestKey = normalizeRequestKey(req.body?.requestKey);
  const giftMl = mlFromLiters(req.body?.giftLiters);
  if (!qrToken) return res.status(400).json({ error: 'Сначала отсканируйте QR.' });
  if (!requestKey) return res.status(400).json({ error: 'Некорректный requestKey операции.' });
  if (![500, 1000].includes(giftMl)) return res.status(400).json({ error: 'Можно выдать 0,5 или 1 литр подарка.' });
  const actingStaff = await resolveActingStaff(req);
  if (!actingStaff) return res.status(401).json({ error: 'Сессия сотрудника истекла. Введите PIN снова.' });

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await lockRequestKey(client, requestKey);

    const resolvedQr = await resolvePersonalQrRecord(client, qrToken);
    if (!resolvedQr) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Персональный QR-код не найден.' });
    }
    const userResult = await client.query(
      `SELECT id, telegram_id, first_name, last_name
       FROM users
       WHERE id = $1::bigint AND merged_into_user_id IS NULL
       FOR UPDATE`,
      [resolvedQr.id]
    );
    if (!userResult.rowCount) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Персональный QR-код не найден.' });
    }
    const targetUser = userResult.rows[0];
    const existing = await client.query('SELECT * FROM transactions WHERE request_key = $1', [requestKey]);
    if (existing.rowCount) {
      assertMatchingTransaction(existing.rows[0], {
        clientId: targetUser.id,
        staffId: actingStaff.id,
        mode: 'beer_gift',
        giftSpentMl: giftMl
      });
      await client.query('COMMIT');
      await syncUserAchievements(pool, existing.rows[0].client_id);
      return res.json({
        transaction: transactionResponse(existing.rows[0]),
        client: await getProfile(existing.rows[0].client_id)
      });
    }
    const beerResult = await client.query('SELECT paid_ml_total, gift_ml_balance FROM beer_loyalty WHERE user_id = $1 FOR UPDATE', [targetUser.id]);
    if (!beerResult.rowCount || Number(beerResult.rows[0].gift_ml_balance || 0) < giftMl) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'На счету недостаточно подарочных литров.' });
    }
    const newGiftBalance = Number(beerResult.rows[0].gift_ml_balance) - giftMl;
    const walletResult = await client.query('SELECT balance FROM wallets WHERE user_id = $1', [targetUser.id]);
    const persistBeerGiftTransaction = createBeerGiftTransactionPersistence({
      query: client.query.bind(client)
    });
    const beerGiftTransaction = await persistBeerGiftTransaction({
      transaction: {
        request_key: requestKey,
        client_id: targetUser.id,
        staff_id: actingStaff.id,
        mode: 'beer_gift',
        status: 'completed',
        check_amount_cents: 0,
        cash_paid_cents: 0,
        balance_after: Number(walletResult.rows[0]?.balance || 0),
        beer_gift_spent_ml: giftMl,
        reason: `Выдан подарочный объём ${litersFromMl(giftMl)} л`
      }
    });
    await client.query('UPDATE beer_loyalty SET gift_ml_balance = $1, updated_at = NOW() WHERE user_id = $2', [newGiftBalance, targetUser.id]);
    await client.query('COMMIT');
    await syncUserAchievements(pool, targetUser.id);

    await sendTelegramMessage(
      targetUser.telegram_id,
      `Подарок в баре «Пивник»

Выдано бесплатно: ${litersFromMl(giftMl)} л разливного пива.
Осталось подарочного объёма: ${litersFromMl(newGiftBalance)} л.`
    );
    res.json({ transaction: transactionResponse(beerGiftTransaction), client: await getProfile(targetUser.id) });
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch {}
    next(error);
  } finally {
    client.release();
  }
});

app.post('/api/staff/shop/purchase', authRequired, requireRole('staff', 'admin'), async (req, res, next) => {
  const qrToken = String(req.body?.qrToken || '');
  const itemCode = String(req.body?.itemCode || '');
  const requestKey = normalizeRequestKey(req.body?.requestKey);
  if (!qrToken) return res.status(400).json({ error: 'Сначала отсканируйте QR.' });
  if (!requestKey) return res.status(400).json({ error: 'Некорректный requestKey операции.' });
  const actingStaff = await resolveActingStaff(req);
  if (!actingStaff) return res.status(401).json({ error: 'Сессия сотрудника истекла. Введите PIN снова.' });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await lockRequestKey(client, requestKey);
    const itemResult = await client.query(
      `SELECT * FROM shop_items
       WHERE code = $1 AND active = TRUE
         AND price_type = 'bonus' AND bonus_price > 0
       FOR SHARE`,
      [itemCode]
    );
    if (!itemResult.rowCount) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'Товар недоступен.' });
    }
    const item = shopItemResponse(itemResult.rows[0]);
    const resolvedQr = await resolvePersonalQrRecord(client, qrToken);
    if (!resolvedQr) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Персональный QR-код не найден.' });
    }
    const userResult = await client.query(
      `SELECT id, telegram_id, first_name, role, unlimited_bonus
       FROM users
       WHERE id = $1::bigint AND merged_into_user_id IS NULL
       FOR UPDATE`,
      [resolvedQr.id]
    );
    if (!userResult.rowCount) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Персональный QR-код не найден.' });
    }
    const target = userResult.rows[0];
    const existing = await client.query('SELECT * FROM transactions WHERE request_key = $1', [requestKey]);
    if (existing.rowCount) {
      assertMatchingTransaction(existing.rows[0], {
        clientId: target.id,
        staffId: actingStaff.id,
        mode: 'shop',
        bonusPrice: item.bonusPrice,
        reason: item.title
      });
      await client.query('COMMIT');
      await syncUserAchievements(pool, existing.rows[0].client_id);
      return res.json({
        transaction: transactionResponse(existing.rows[0]),
        client: await getProfile(existing.rows[0].client_id),
        item
      });
    }
    const walletResult = await client.query('SELECT balance FROM wallets WHERE user_id = $1 FOR UPDATE', [target.id]);
    const unlimitedBonus = hasUnlimitedBonus(target);
    const balance = unlimitedBonus ? UNLIMITED_BONUS_BALANCE : Number(walletResult.rows[0]?.balance || 0);
    if (!unlimitedBonus && balance < item.bonusPrice) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: `Недостаточно бонусов. Нужно ${item.bonusPrice} Б.` });
    }
    const balanceAfter = unlimitedBonus ? UNLIMITED_BONUS_BALANCE : balance - item.bonusPrice;
    const persistShopPurchase = createShopPurchasePersistence({
      query: client.query.bind(client)
    });
    const shopTransaction = await persistShopPurchase({
      transaction: {
        request_key: requestKey,
        client_id: target.id,
        staff_id: actingStaff.id,
        mode: 'shop',
        status: 'completed',
        bonus_spent: item.bonusPrice,
        balance_after: balanceAfter,
        reason: item.title
      }
    });
    if (!unlimitedBonus) {
      await client.query('UPDATE wallets SET balance = $1, updated_at = NOW() WHERE user_id = $2', [balanceAfter, target.id]);
    }
    if (item.code === 'frame-diamond') {
      await client.query(
        `INSERT INTO beta_grants (code, user_id, amount) VALUES ('profile-frame-diamond', $1::bigint, 0::bigint)
         ON CONFLICT (code, user_id) DO NOTHING`,
        [target.id]
      );
      await client.query("UPDATE users SET profile_frame = 'diamond', updated_at = NOW() WHERE id = $1::bigint", [target.id]);
    }
    await client.query('COMMIT');
    await syncUserAchievements(pool, target.id);
    await sendTelegramMessage(target.telegram_id, `Покупка в лавке «Пивника»

${item.title}
Списано: ${item.bonusPrice} бонусов
Баланс: ${balanceAfter} бонусов`);
    res.json({ transaction: transactionResponse(shopTransaction), client: await getProfile(target.id), item });
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch {}
    next(error);
  } finally {
    client.release();
  }
});

app.get('/api/staff/recent', authRequired, requireRole('staff', 'admin'), async (req, res, next) => {
  try {
    const actingStaff = await resolveActingStaff(req);
    if (!actingStaff) return res.status(401).json({ error: 'Сессия сотрудника истекла. Введите PIN снова.' });
    const quota = actingStaff.role === 'admin' ? unlimitedCancellationQuota() : await getCancellationQuota(actingStaff.id);
    const from = quota.active ? quota.countFrom : new Date(Date.now() - 16 * 60 * 60 * 1000);
    const result = await pool.query(
      `SELECT t.*, CONCAT_WS(' ', c.first_name, c.last_name) AS client_name
       FROM transactions t JOIN users c ON c.id = t.client_id
       WHERE t.staff_id = $1 AND t.created_at >= $2
       ORDER BY t.created_at DESC LIMIT 12`,
      [actingStaff.id, from]
    );
    res.json({ transactions: result.rows.map(transactionResponse), quota });
  } catch (error) {
    next(error);
  }
});

app.post('/api/staff/transactions/:id/cancel', authRequired, requireRole('staff', 'admin'), async (req, res, next) => {
  const reason = String(req.body?.reason || '').trim();
  const requestKey = normalizeRequestKey(req.body?.requestKey);
  if (reason.length < 3) return res.status(400).json({ error: 'Укажите причину отмены.' });
  if (!requestKey) return res.status(400).json({ error: 'Некорректный requestKey отмены.' });
  let client;
  try {
    const actingStaff = await resolveActingStaff(req);
    if (!actingStaff) return res.status(401).json({ error: 'Сессия сотрудника истекла. Введите PIN снова.' });
    // V21 · owner unlimited cancellation
    const ownerUnlimitedCancel = actingStaff.role === 'admin';
    const respondWithCancellation = async (tx, notify = false) => {
      try {
        const profile = await getProfile(tx.client_id);
        if (notify) await sendTelegramMessage(profile.telegramId, `Операция в баре «Пивник» отменена.
Причина: ${reason}
Текущий баланс: ${profile.balance} бонусов.`);
        const quota = ownerUnlimitedCancel ? unlimitedCancellationQuota() : await getCancellationQuota(actingStaff.id);
        return res.json({ ok: true, transaction: transactionResponse(tx), client: profile, quota });
      } catch (error) {
        console.error('Staff cancellation response failed after saved reversal:', error?.code || 'internal_error');
        return res.status(503).json({
          error: 'Операция уже отменена. Не удалось обновить данные клиента или лимит отмен. Обновите список операций.',
          code: 'cancellation_committed',
          cancelled: true,
          transaction: transactionResponse(tx)
        });
      }
    };
    const replay = await pool.query(
      'SELECT * FROM transactions WHERE cancel_request_key = $1',
      [requestKey]
    );
    if (replay.rowCount) {
      if (
        String(replay.rows[0].id) !== String(req.params.id)
        || String(replay.rows[0].cancelled_by || '') !== String(actingStaff.id)
        || String(replay.rows[0].cancel_reason || '') !== reason
      ) {
        return res.status(409).json({ error: 'requestKey отмены уже использован для другой операции.' });
      }
      return respondWithCancellation(replay.rows[0]);
    }
    client = await pool.connect();
    await client.query('BEGIN');
    await client.query(
      'SELECT pg_advisory_xact_lock(hashtext($1))',
      [`staff-cancel-quota:${actingStaff.id}`]
    );
    const quota = ownerUnlimitedCancel
      ? unlimitedCancellationQuota()
      : await getCancellationQuota(actingStaff.id, client);
    if (!ownerUnlimitedCancel && !quota.active) {
      await client.query('ROLLBACK');
      return res.status(403).json({ error: 'Отмена доступна только в активной смене.' });
    }
    if (!ownerUnlimitedCancel && quota.remaining <= 0) {
      await client.query('ROLLBACK');
      return res.status(403).json({ error: 'Лимит отмен исчерпан. Следующую отмену проводит владелец.' });
    }
    const tx = await cancelCompletedTransaction(
      client,
      req.params.id,
      actingStaff.id,
      reason,
      requestKey,
      ownerUnlimitedCancel ? {} : { staffId: actingStaff.id, notBefore: quota.countFrom }
    );
    await client.query('COMMIT');
    return await respondWithCancellation(tx, !tx.__idempotentReplay);
  } catch (error) {
    if (client) {
      try { await client.query('ROLLBACK'); } catch {}
    }
    if (error.statusCode) return res.status(error.statusCode).json({ error: error.message });
    next(error);
  } finally {
    client?.release();
  }
});

app.get('/api/staff/transactions/:id', authRequired, requireRole('staff', 'admin'), async (req, res, next) => {
  try {
    const actingStaff = await resolveActingStaff(req);
    if (!actingStaff) return res.status(401).json({ error: 'Сессия сотрудника истекла. Введите PIN снова.' });
    const result = await pool.query(
      `SELECT t.*, CONCAT_WS(' ', c.first_name, c.last_name) AS client_name
       FROM transactions t
       JOIN users c ON c.id = t.client_id
       WHERE t.id = $1 AND t.staff_id = $2`,
      [req.params.id, actingStaff.id]
    );
    if (!result.rowCount) return res.status(404).json({ error: 'Операция не найдена.' });
    res.json({ transaction: transactionResponse(result.rows[0]) });
  } catch (error) {
    next(error);
  }
});

app.get('/api/shift/current', authRequired, async (_req, res, next) => {
  try {
    res.json({ shift: await getCurrentShift() });
  } catch (error) {
    next(error);
  }
});

app.get('/api/admin/shift', authRequired, requireRole('viewer', 'admin'), async (_req, res, next) => {
  try {
    const staffResult = await pool.query(
      `SELECT id, telegram_id, username, first_name, last_name, photo_url, avatar_source, avatar_key, role
       FROM users
       WHERE role IN ('staff','admin') AND merged_into_user_id IS NULL
       ORDER BY CASE WHEN role = 'admin' THEN 1 ELSE 0 END, first_name, id`
    );
    res.json({
      shift: await getCurrentShift(),
      staff: staffResult.rows.map((row) => ({
        id: String(row.id),
        telegramId: row.telegram_id === null ? null : String(row.telegram_id),
        username: row.username,
        firstName: row.first_name,
        lastName: row.last_name,
        name: [row.first_name, row.last_name].filter(Boolean).join(' '),
        photoUrl: row.photo_url,
        avatarSource: row.avatar_source || 'preset_male',
        avatarKey: row.avatar_key || null,
        profileFrame: profileFrameFromRow(row),
        role: row.role
      }))
    });
  } catch (error) {
    next(error);
  }
});

app.put('/api/admin/shift', authRequired, requireRole('admin'), async (req, res, next) => {
  const staffIds = [...new Set((Array.isArray(req.body?.staffIds) ? req.body.staffIds : []).map(String))].slice(0, 20);
  const note = String(req.body?.note || '').trim().slice(0, 120);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const activeResult = await client.query(
      `SELECT id FROM shifts WHERE ended_at IS NULL ORDER BY started_at DESC LIMIT 1 FOR UPDATE`
    );

    if (!staffIds.length) {
      if (activeResult.rowCount) {
        await client.query('UPDATE shifts SET ended_at = NOW(), updated_at = NOW() WHERE id = $1', [activeResult.rows[0].id]);
      }
      await client.query('COMMIT');
      return res.json({ ok: true, shift: null });
    }

    const validResult = await client.query(
      `SELECT id FROM users
       WHERE id = ANY($1::bigint[])
         AND role IN ('staff','admin')
         AND merged_into_user_id IS NULL`,
      [staffIds]
    );
    const validIds = validResult.rows.map((row) => String(row.id));
    if (validIds.length !== staffIds.length) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'В составе смены есть пользователь без роли сотрудника.' });
    }

    let shiftId;
    if (activeResult.rowCount) {
      shiftId = activeResult.rows[0].id;
      await client.query('UPDATE shifts SET note = $1, updated_at = NOW() WHERE id = $2', [note || null, shiftId]);
      await client.query('DELETE FROM shift_members WHERE shift_id = $1', [shiftId]);
    } else {
      const shiftResult = await client.query(
        'INSERT INTO shifts (note, created_by) VALUES ($1,$2) RETURNING id',
        [note || null, req.user.id]
      );
      shiftId = shiftResult.rows[0].id;
    }

    for (let index = 0; index < staffIds.length; index += 1) {
      await client.query(
        'INSERT INTO shift_members (shift_id, user_id, position) VALUES ($1,$2,$3)',
        [shiftId, staffIds[index], index]
      );
    }
    await client.query('COMMIT');
    res.json({ ok: true, shift: await getCurrentShift() });
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch {}
    next(error);
  } finally {
    client.release();
  }
});

// Evotor accruals reuse the bar's own status, unlimited-balance and cancel rules.
const posBonusLedger = {
  unlimitedBalance: UNLIMITED_BONUS_BALANCE,
  suspiciousThresholdCents: SUSPICIOUS_THRESHOLD_CENTS,
  isUnlimited: hasUnlimitedBonus,
  async status(db, user) {
    return getEffectiveStatus(user, await getRollingSpend(db, user.id));
  },
  async cancel(db, transactionId, reason, requestKey) {
    const tx = (await db.query('SELECT client_id FROM transactions WHERE id = $1', [transactionId])).rows[0];
    if (tx) await db.query('INSERT INTO beer_loyalty (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING', [tx.client_id]);
    return cancelCompletedTransaction(db, transactionId, null, reason, requestKey);
  },
  recordVisit: visitPurchasesEnabled ? recordVisitForPurchase : undefined,
  async afterCommit(result) {
    // Failed achievement sync must not hide the guest's POS message.
    await syncUserAchievements(pool, result.user.id).catch((error) => console.warn('POS achievements sync failed:', error.message));
    if (result.kind === 'accrue') {
      await sendTelegramMessage(result.user.telegram_id, `Покупка в баре «Пивник»

Чек: ${rubles(result.amountCents).toFixed(2)} ₽
Начислено: ${result.bonus} бонусов
Баланс: ${result.balanceAfter} бонусов

Если вы не совершали эту покупку, обратитесь к администратору.`);
      return;
    }
    if (result.removed > 0) {
      await sendTelegramMessage(result.user.telegram_id, `Возврат в баре «Пивник»

Списано начисленных за покупку бонусов: ${result.removed}
Баланс: ${result.balanceAfter} бонусов`);
    }
  }
};

async function runPosBonusCycle(config, storeId) {
  try {
    await syncEvotorRecent({ pool, config });
  } catch (error) {
    console.warn('Evotor recent sync skipped:', error.code || error.name);
  }
  try {
    await syncEvotor({ pool, config, maxPages: 5 });
  } catch (error) {
    console.warn('Evotor sync skipped:', error.code || error.message);
  }
  try {
    const results = await processPosBonuses(pool, { storeId, ledger: posBonusLedger });
    for (const item of results) {
      if (item.status !== 'applied') console.warn('Evotor bonus', item.status, item.documentId, item.reason || item.error || '');
    }
  } catch (error) {
    console.warn('Evotor bonus processing skipped:', error.code || error.message);
  }
}

function startPosBonusWorker() {
  const config = evotorConfig();
  const bonus = posBonusConfig();
  if (!config.enabled || !bonus.enabled || !config.token || !config.storeId) return;
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try { await runPosBonusCycle(config, config.storeId); } finally { running = false; }
  };
  setInterval(tick, bonus.syncSeconds * 1000).unref();
  setTimeout(tick, 5000).unref();
  console.log(`Evotor bonus worker: every ${bonus.syncSeconds}s for store ${config.storeId}`);
}
const posHttp = createPosHttp(pool, undefined, Date.now, {
  isUnlimited: hasUnlimitedBonus, unlimitedBalance: UNLIMITED_BONUS_BALANCE
});
app.use('/api/device/pos', async (req, res, next) => {
  try {
    res.set('Cache-Control', 'no-store').json(await posHttp.device({ method: req.method,
      pathname: req.originalUrl.split('?')[0], authorization: req.headers.authorization,
      deviceKey: req.headers['x-pivnik-device-key'],
      body: req.body, address: String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket.remoteAddress }));
  } catch (error) { next(error); }
});
app.use('/api/admin/pos', authRequired, async (req, res, next) => {
  try {
    res.set('Cache-Control', 'no-store').json(await posHttp.admin({ method: req.method,
      pathname: req.originalUrl.split('?')[0], user: req.user, params: req.query, body: req.body }));
  } catch (error) { next(error); }
});
// POS errors keep their HTTP meaning in standalone Express as in the gateway.
app.use(['/api/device/pos', '/api/admin/pos'], (error, _req, res, next) => {
  if (!error.statusCode) return next(error);
  res.status(error.statusCode).set('Cache-Control', 'no-store').json({ error: error.message });
});

app.get('/api/admin/summary', authRequired, requireRole('viewer', 'admin'), async (req, res, next) => {
  try {
    const summaryResult = await pool.query(`
      SELECT
        (SELECT COUNT(*)::int FROM users WHERE merged_into_user_id IS NULL) AS clients,
        (SELECT COALESCE(SUM(bonus_earned),0)::bigint FROM transactions WHERE status='completed') AS issued,
        (SELECT COUNT(*)::int FROM transactions WHERE created_at::date = CURRENT_DATE) AS today_ops,
        (SELECT COALESCE(SUM(check_amount_cents),0)::bigint FROM transactions WHERE status='completed' AND created_at::date = CURRENT_DATE) AS today_check_cents,
        (SELECT COUNT(*)::int FROM transactions WHERE is_suspicious = TRUE AND status = 'completed') AS suspicious_ops,
        (SELECT COUNT(*)::int FROM transactions WHERE status = 'cancelled' AND cancelled_at::date = CURRENT_DATE) AS cancelled_today
    `);
    const opsResult = await pool.query(
      `SELECT t.*, CONCAT_WS(' ', c.first_name, c.last_name) AS client_name,
              CONCAT_WS(' ', s.first_name, s.last_name) AS staff_name
       FROM transactions t
       JOIN users c ON c.id = t.client_id
       LEFT JOIN users s ON s.id = t.staff_id
       ORDER BY t.created_at DESC
       LIMIT 5`
    );
    const settingsResult = await pool.query('SELECT draft, published, updated_at FROM app_settings WHERE id = 1');
    res.json({
      summary: {
        clients: summaryResult.rows[0].clients,
        issued: Number(summaryResult.rows[0].issued || 0),
        todayOperations: summaryResult.rows[0].today_ops,
        todayCheck: rubles(summaryResult.rows[0].today_check_cents),
        suspiciousOperations: summaryResult.rows[0].suspicious_ops,
        cancelledToday: summaryResult.rows[0].cancelled_today
      },
      operations: opsResult.rows.map(transactionResponse),
      settings: settingsResult.rows[0]
    });
  } catch (error) {
    next(error);
  }
});

app.get('/api/me/messaging-config', authRequired, async (req, res, next) => {
  try {
    const result = await pool.query(
      `SELECT marketing_opt_in, marketing_opt_in_at, marketing_opt_out_at, marketing_consent_version
       FROM users
       WHERE id = $1::bigint
         AND merged_into_user_id IS NULL
         AND deleted_at IS NULL`,
      [req.user.id]
    );
    const row = result.rows[0] || {};
    res.json({
      vkCommunityId: /^\d+$/.test(vkCommunityId) ? vkCommunityId : null,
      marketingOptIn: row.marketing_opt_in === true,
      marketingOptInAt: row.marketing_opt_in_at || null,
      marketingOptOutAt: row.marketing_opt_out_at || null,
      marketingConsentVersion: row.marketing_consent_version || null
    });
  } catch (error) {
    next(error);
  }
});

app.post('/api/me/marketing-consent', authRequired, async (req, res, next) => {
  try {
    if (typeof req.body?.enabled !== 'boolean') {
      return res.status(400).json({ error: 'Некорректное значение согласия на акции.' });
    }
    const enabled = req.body.enabled;
    const result = await pool.query(
      `UPDATE users
       SET marketing_opt_in = $1,
           marketing_opt_in_at = CASE WHEN $1 THEN NOW() ELSE marketing_opt_in_at END,
           marketing_opt_out_at = CASE WHEN $1 THEN NULL ELSE NOW() END,
           marketing_consent_version = CASE WHEN $1 THEN $2 ELSE marketing_consent_version END,
           updated_at = NOW()
       WHERE id = $3::bigint
         AND merged_into_user_id IS NULL
         AND deleted_at IS NULL
       RETURNING marketing_opt_in, marketing_opt_in_at, marketing_opt_out_at, marketing_consent_version`,
      [enabled, MARKETING_CONSENT_VERSION, req.user.id]
    );
    if (!result.rowCount) return res.status(404).json({ error: 'Пользователь не найден.' });
    const row = result.rows[0];
    res.json({
      ok: true,
      marketingOptIn: row.marketing_opt_in === true,
      marketingOptInAt: row.marketing_opt_in_at || null,
      marketingOptOutAt: row.marketing_opt_out_at || null,
      marketingConsentVersion: row.marketing_consent_version || null
    });
  } catch (error) {
    next(error);
  }
});

async function buildBroadcastPreview(audience, userIds = null) {
  const recipients = await getBroadcastRecipients(audience, userIds);
  const telegramIds = uniqueRecipientIds(recipients.rows, 'telegram_id');
  const vkIds = uniqueRecipientIds(recipients.rows, 'vk_id');
  // Everyone in the audience who accepted the rules, opted out or not, so the panel can say "N of M".
  const active = await pool.query(
    `SELECT COUNT(*)::int AS n FROM users u
     WHERE u.merged_into_user_id IS NULL AND u.deleted_at IS NULL AND u.terms_accepted_at IS NOT NULL
       AND ($1::text = 'all' OR u.role = 'client')
       AND ($2::bigint[] IS NULL OR u.id = ANY($2::bigint[]))`,
    [audience, userIds]
  );
  return {
    audience,
    totalUsers: recipients.rows.length,
    activeUsers: Number(active.rows[0]?.n || 0),
    truncated: recipients.truncated,
    telegramRecipients: telegramIds.length,
    vkRecipients: vkIds.length,
    telegramConfigured: Boolean(botToken),
    vkConfigured: Boolean(vkCommunityId && vkCommunityToken),
    maxRecipients: BROADCAST_MAX_RECIPIENTS
  };
}

// Shared by the in-app admin and PIVNIK Business. Returns { status, body } for the HTTP response.
async function runBroadcast({ actorUserId, channel: rawChannel, audience: rawAudience, message: rawMessage, source, userIds = null, segment = '' }) {
  let campaignId = null;
  try {
    const channel = normalizeBroadcastChannel(rawChannel);
    const audience = normalizeBroadcastAudience(rawAudience);
    const message = String(rawMessage || '').trim();
    if (!channel) return { status: 400, body: { error: 'Выберите канал рассылки.' } };
    if (!audience) return { status: 400, body: { error: 'Недопустимая аудитория рассылки.' } };
    if (!message) return { status: 400, body: { error: 'Введите текст рассылки.' } };
    if (message.length > BROADCAST_MAX_TEXT) {
      return { status: 400, body: { error: `Сообщение длиннее ${BROADCAST_MAX_TEXT} символов.` } };
    }

    const recipients = await getBroadcastRecipients(audience, userIds);
    const telegramIds = uniqueRecipientIds(recipients.rows, 'telegram_id');
    const vkIds = uniqueRecipientIds(recipients.rows, 'vk_id');
    const wantsTelegram = channel === 'telegram' || channel === 'all';
    const wantsVk = channel === 'vk' || channel === 'all';

    if (channel === 'telegram' && !botToken) {
      return { status: 503, body: { error: 'TELEGRAM_BOT_TOKEN не настроен.' } };
    }
    if (channel === 'vk' && (!vkCommunityId || !vkCommunityToken)) {
      return { status: 503, body: { error: 'Для VK нужны VK_COMMUNITY_ID и VK_COMMUNITY_TOKEN.' } };
    }

    const claim = await broadcastCampaignStore.claim({
      actorUserId,
      channel,
      audience,
      message,
      segment,
      totalUsers: recipients.rows.length,
      truncated: recipients.truncated
    });
    campaignId = claim.campaign.id;

    if (!claim.created) {
      if (claim.campaign.status === 'completed') {
        return {
          status: 200,
          body: {
            ok: true,
            deduplicated: true,
            campaignId: claim.campaign.id,
            channel,
            audience,
            totalUsers: claim.campaign.totalUsers,
            truncated: claim.campaign.truncated,
            telegram: claim.campaign.telegram,
            vk: claim.campaign.vk
          }
        };
      }
      return {
        status: 409,
        body: {
          error: claim.campaign.status === 'processing'
            ? 'Такая рассылка уже выполняется. Повторная отправка заблокирована.'
            : 'Такая рассылка недавно завершилась с ошибкой. Повтор автоматически заблокирован, чтобы не отправить сообщение дважды.',
          campaignId: claim.campaign.id
        }
      };
    }

    const telegram = wantsTelegram && botToken
      ? await deliverBroadcast(
          telegramIds,
          (id) => sendTelegramMessage(id, message),
          40
        )
      : { attempted: 0, delivered: 0, failed: 0, skipped: wantsTelegram ? 'not_configured' : 'not_selected', errors: [] };

    const vk = wantsVk && vkCommunityId && vkCommunityToken
      ? await deliverBroadcast(
          vkIds,
          (id) => sendVkCommunityMessage(id, message),
          70
        )
      : { attempted: 0, delivered: 0, failed: 0, skipped: wantsVk ? 'not_configured' : 'not_selected', errors: [] };

    await broadcastCampaignStore.complete(campaignId, { telegram, vk });

    console.info('Admin broadcast completed', {
      campaignId,
      actor: String(actorUserId),
      source,
      channel,
      audience,
      segment: segment || undefined,
      telegram: { attempted: telegram.attempted, delivered: telegram.delivered, failed: telegram.failed },
      vk: { attempted: vk.attempted, delivered: vk.delivered, failed: vk.failed },
      truncated: recipients.truncated
    });

    return {
      status: 200,
      body: {
        ok: true,
        deduplicated: false,
        campaignId,
        channel,
        audience,
        totalUsers: recipients.rows.length,
        truncated: recipients.truncated,
        telegram,
        vk
      }
    };
  } catch (error) {
    if (campaignId) {
      await broadcastCampaignStore.fail(campaignId, error).catch((auditError) => {
        console.error('Broadcast campaign audit failure:', auditError.message);
      });
    }
    throw error;
  }
}

app.get('/api/admin/broadcast/preview', authRequired, requireRole('admin'), async (req, res, next) => {
  try {
    const audience = normalizeBroadcastAudience(req.query?.audience);
    if (!audience) return res.status(400).json({ error: 'Недопустимая аудитория рассылки.' });
    res.json(await buildBroadcastPreview(audience));
  } catch (error) {
    next(error);
  }
});

app.post('/api/admin/broadcast', authRequired, requireRole('admin'), async (req, res, next) => {
  try {
    const result = await runBroadcast({ ...req.body, actorUserId: req.user.id, source: 'app-admin' });
    res.status(result.status).json(result.body);
  } catch (error) {
    next(error);
  }
});

// PIVNIK Business (admin-pilot) sends broadcasts through the guest app, which holds the bot tokens.
// Off unless BUSINESS_INTERNAL_TOKEN is set on both services; the campaign is recorded under the owner's app account.
function requireBusinessService(req, res, next) {
  const expected = String(process.env.BUSINESS_INTERNAL_TOKEN || '');
  const given = String(req.get('x-business-token') || '');
  if (expected.length < 32) return res.status(404).json({ error: 'Not found' });
  const a = crypto.createHash('sha256').update(given).digest();
  const b = crypto.createHash('sha256').update(expected).digest();
  if (!crypto.timingSafeEqual(a, b)) return res.status(401).json({ error: 'Нет доступа.' });
  next();
}

async function businessBroadcastActorId() {
  const configured = String(process.env.BUSINESS_BROADCAST_ACTOR_USER_ID || '').trim();
  if (/^\d+$/.test(configured)) return configured;
  const owner = await pool.query(
    `SELECT id FROM users WHERE role = 'admin' AND merged_into_user_id IS NULL AND deleted_at IS NULL ORDER BY id LIMIT 1`
  );
  if (!owner.rowCount) throw Object.assign(new Error('Нет администратора приложения для записи рассылки.'), { statusCode: 503 });
  return String(owner.rows[0].id);
}

app.get('/api/internal/business/broadcast/preview', requireBusinessService, async (req, res, next) => {
  try {
    const audience = normalizeBroadcastAudience(req.query?.audience);
    if (!audience) return res.status(400).json({ error: 'Недопустимая аудитория рассылки.' });
    res.json(await buildBroadcastPreview(audience));
  } catch (error) {
    next(error);
  }
});

// A Business guest segment arrives as its name and the guests' app user ids.
function businessSegment(body) {
  const segment = String(body?.segment || '');
  if (!segment) return { segment: '', userIds: null };
  const ids = Array.isArray(body?.userIds) ? body.userIds.map(String) : null;
  if (!/^[a-z_]{1,32}$/.test(segment) || !ids || ids.length > 5000 || !ids.every((id) => /^\d{1,18}$/.test(id))) {
    throw Object.assign(new Error('Некорректный сегмент рассылки.'), { statusCode: 400 });
  }
  return { segment, userIds: ids };
}

app.post('/api/internal/business/broadcast/preview', requireBusinessService, async (req, res, next) => {
  try {
    const { userIds } = businessSegment(req.body);
    res.json(await buildBroadcastPreview('clients', userIds || []));
  } catch (error) {
    if (error.statusCode) return res.status(error.statusCode).json({ error: error.message });
    next(error);
  }
});

app.post('/api/internal/business/broadcast', requireBusinessService, async (req, res, next) => {
  try {
    const { segment, userIds } = businessSegment(req.body);
    const result = await runBroadcast({
      channel: req.body?.channel,
      audience: segment ? 'clients' : req.body?.audience,
      message: req.body?.message,
      actorUserId: await businessBroadcastActorId(),
      source: 'business',
      segment,
      userIds
    });
    res.status(result.status).json(result.body);
  } catch (error) {
    if (error.statusCode) return res.status(error.statusCode).json({ error: error.message });
    next(error);
  }
});

// PIVNIK Business: the achievement catalog, frames, and giving them to a guest by hand.
const ACHIEVEMENT_SETTINGS_KEY = 'achievements';
onRuntimeConfig(ACHIEVEMENT_SETTINGS_KEY, configureAchievements);

function businessError(res, error, next) {
  if (error.statusCode) return res.status(error.statusCode).json({ error: error.message });
  return next(error);
}

async function businessGuest(rawId, db = pool) {
  const id = String(rawId || '');
  if (!/^\d{1,18}$/.test(id)) throw Object.assign(new Error('Некорректный гость.'), { statusCode: 400 });
  const result = await db.query(
    `SELECT id, profile_frame FROM users WHERE id = $1::bigint AND merged_into_user_id IS NULL AND deleted_at IS NULL`,
    [id]
  );
  if (!result.rowCount) throw Object.assign(new Error('Гость не найден.'), { statusCode: 404 });
  return result.rows[0];
}

async function businessRewardsOverview() {
  const [achievementCounts, frameCounts, meta] = await Promise.all([
    pool.query(
      `SELECT achievement_code, COUNT(DISTINCT user_id)::int AS guests FROM reward_grants
       WHERE source = 'achievement' AND achievement_code IS NOT NULL GROUP BY achievement_code`
    ),
    pool.query('SELECT frame_id, COUNT(*)::int AS guests FROM user_frames GROUP BY frame_id'),
    readRuntimeConfigMeta(pool, ACHIEVEMENT_SETTINGS_KEY)
  ]);
  const achievementGuests = new Map(achievementCounts.rows.map((row) => [row.achievement_code, row.guests]));
  const frameGuests = new Map(frameCounts.rows.map((row) => [row.frame_id, row.guests]));
  const defaults = new Map(ACHIEVEMENT_CATALOG.map((item) => [item.code, item]));
  return {
    achievements: activeAchievementCatalog().map((item) => ({
      code: item.code,
      title: item.title,
      description: item.description,
      rarity: item.rarity,
      metric: item.metric,
      target: item.target,
      unit: item.unit,
      recurring: item.recurring || null,
      rewardBonus: Number(item.rewardBonus || 0),
      rewardBeerMl: Number(item.rewardBeerMl || 0),
      defaultRewardBonus: defaults.has(item.code) ? Number(defaults.get(item.code).rewardBonus || 0) : null,
      enabled: item.enabled !== false,
      manual: Boolean(item.manual),
      guests: achievementGuests.get(item.code) || 0
    })),
    frames: GRANTABLE_FRAMES.map((frame) => ({ ...frame, guests: frameGuests.get(frame.code) || 0 })),
    updatedAt: meta?.updatedAt || null,
    updatedBy: meta?.updatedBy || null
  };
}

app.get('/api/internal/business/rewards', requireBusinessService, async (req, res, next) => {
  try {
    res.json(await businessRewardsOverview());
  } catch (error) {
    businessError(res, error, next);
  }
});

app.put('/api/internal/business/rewards/achievements', requireBusinessService, async (req, res, next) => {
  try {
    const settings = normalizeAchievementSettings(req.body?.settings);
    // An achievement that guests already have can be switched off, not deleted.
    const kept = new Set(settings.custom.map((item) => item.code));
    const removed = achievementSettingsSnapshot().custom.map((item) => item.code).filter((code) => !kept.has(code));
    if (removed.length) {
      const owned = await pool.query(
        `SELECT 1 FROM reward_grants WHERE source = 'achievement' AND achievement_code = ANY($1::text[]) LIMIT 1`,
        [removed]
      );
      if (owned.rowCount) throw Object.assign(new Error('Это достижение уже есть у гостей, его нельзя удалить.'), { statusCode: 409 });
    }
    await saveRuntimeConfig(pool, ACHIEVEMENT_SETTINGS_KEY, settings, String(req.body?.updatedBy || '').slice(0, 120));
    res.json(await businessRewardsOverview());
  } catch (error) {
    businessError(res, error, next);
  }
});

// Status levels and the welcome bonus (loyalty-config.js).
const LOYALTY_SETTINGS_KEY = 'loyalty';
onRuntimeConfig(LOYALTY_SETTINGS_KEY, configureLoyalty);

async function businessLoyaltyOverview() {
  const levels = statusLevels();
  // Guests per level by the same 12-month spend the app uses for a guest's status.
  const spend = await pool.query(
    `SELECT COALESCE(s.spend, 0)::bigint AS spend, COUNT(*)::int AS guests
     FROM users u
     LEFT JOIN (
       SELECT client_id, SUM(cash_paid_cents) AS spend FROM transactions
       WHERE status = 'completed' AND mode IN ('accrue','redeem') AND created_at >= NOW() - INTERVAL '12 months'
       GROUP BY client_id
     ) s ON s.client_id = u.id
     WHERE u.role = 'client' AND u.merged_into_user_id IS NULL AND u.deleted_at IS NULL
     GROUP BY 1`
  );
  const guests = levels.map(() => 0);
  for (const row of spend.rows) {
    const value = Number(row.spend);
    let index = 0;
    levels.forEach((level, i) => { if (value >= level.minCents) index = i; });
    guests[index] += row.guests;
  }
  const meta = await readRuntimeConfigMeta(pool, LOYALTY_SETTINGS_KEY);
  return {
    levels: levels.map((level, index) => ({
      name: level.name,
      minCents: level.minCents,
      bonusPercent: level.bonusPercent,
      discountPercent: level.discountPercent,
      guests: guests[index]
    })),
    welcomeBonus: welcomeBonusAmount(),
    updatedAt: meta?.updatedAt || null,
    updatedBy: meta?.updatedBy || null
  };
}

app.get('/api/internal/business/loyalty', requireBusinessService, async (req, res, next) => {
  try {
    res.json(await businessLoyaltyOverview());
  } catch (error) {
    businessError(res, error, next);
  }
});

app.put('/api/internal/business/loyalty', requireBusinessService, async (req, res, next) => {
  try {
    const settings = normalizeLoyaltySettings(req.body?.settings);
    await saveRuntimeConfig(pool, LOYALTY_SETTINGS_KEY, settings, String(req.body?.updatedBy || '').slice(0, 120));
    res.json(await businessLoyaltyOverview());
  } catch (error) {
    businessError(res, error, next);
  }
});

// Wheel chances, paid spin prices and the free spin interval (wheel.js).
const WHEEL_SETTINGS_KEY = 'wheel';
onRuntimeConfig(WHEEL_SETTINGS_KEY, configureWheel);

async function businessWheelOverview() {
  let stats = { spins: 0, paidSpins: 0, bonusSpent: 0, bonusAwarded: 0, beerAwardedMl: 0, guests: 0 };
  try {
    const result = await pool.query(
      `SELECT COUNT(*)::int AS spins, COUNT(*) FILTER (WHERE kind <> 'free')::int AS paid_spins,
              COALESCE(SUM(charged_bonus_cost), 0)::bigint AS bonus_spent, COALESCE(SUM(bonus_awarded), 0)::bigint AS bonus_awarded,
              COALESCE(SUM(beer_awarded_ml), 0)::bigint AS beer_awarded_ml, COUNT(DISTINCT user_id)::int AS guests
       FROM wheel_spins WHERE created_at >= NOW() - INTERVAL '30 days'`
    );
    const row = result.rows[0] || {};
    stats = {
      spins: Number(row.spins || 0),
      paidSpins: Number(row.paid_spins || 0),
      bonusSpent: Number(row.bonus_spent || 0),
      bonusAwarded: Number(row.bonus_awarded || 0),
      beerAwardedMl: Number(row.beer_awarded_ml || 0),
      guests: Number(row.guests || 0)
    };
  } catch (error) {
    if (error?.code !== '42P01') throw error;
  }
  const meta = await readRuntimeConfigMeta(pool, WHEEL_SETTINGS_KEY);
  return {
    settings: wheelSettingsSnapshot(),
    prizes: wheelPrizeChances(),
    last30Days: stats,
    updatedAt: meta?.updatedAt || null,
    updatedBy: meta?.updatedBy || null
  };
}

app.get('/api/internal/business/wheel', requireBusinessService, async (req, res, next) => {
  try {
    res.json(await businessWheelOverview());
  } catch (error) {
    businessError(res, error, next);
  }
});

app.put('/api/internal/business/wheel', requireBusinessService, async (req, res, next) => {
  try {
    const settings = normalizeWheelSettings(req.body?.settings);
    await saveRuntimeConfig(pool, WHEEL_SETTINGS_KEY, settings, String(req.body?.updatedBy || '').slice(0, 120));
    res.json(await businessWheelOverview());
  } catch (error) {
    businessError(res, error, next);
  }
});

async function businessGuestRewards(userId) {
  const guest = await businessGuest(userId);
  const [achievements, frames] = await Promise.all([
    pool.query(
      `SELECT achievement_code, MAX(created_at) AS granted_at, COUNT(*)::int AS times FROM reward_grants
       WHERE user_id = $1::bigint AND source = 'achievement' AND achievement_code IS NOT NULL
       GROUP BY achievement_code ORDER BY MAX(created_at) DESC`,
      [guest.id]
    ),
    pool.query('SELECT frame_id, acquired_source, acquired_at FROM user_frames WHERE user_id = $1::bigint ORDER BY acquired_at', [guest.id])
  ]);
  const titles = new Map(activeAchievementCatalog().map((item) => [item.code, item.title]));
  const frameTitles = new Map(GRANTABLE_FRAMES.map((frame) => [frame.code, frame.title]));
  return {
    selectedFrame: guest.profile_frame || 'none',
    achievements: achievements.rows.map((row) => ({
      code: row.achievement_code,
      title: titles.get(row.achievement_code) || row.achievement_code,
      grantedAt: row.granted_at,
      times: row.times
    })),
    frames: frames.rows.map((row) => ({
      code: row.frame_id,
      title: frameTitles.get(row.frame_id) || row.frame_id,
      source: row.acquired_source,
      acquiredAt: row.acquired_at,
      removable: row.acquired_source === 'business'
    }))
  };
}

app.get('/api/internal/business/users/:id/rewards', requireBusinessService, async (req, res, next) => {
  try {
    res.json(await businessGuestRewards(req.params.id));
  } catch (error) {
    businessError(res, error, next);
  }
});

app.post('/api/internal/business/users/:id/achievements', requireBusinessService, async (req, res, next) => {
  try {
    const guest = await businessGuest(req.params.id);
    const granted = await grantAchievementManually(pool, guest.id, req.body?.code);
    res.json({ granted, rewards: await businessGuestRewards(guest.id) });
  } catch (error) {
    businessError(res, error, next);
  }
});

app.post('/api/internal/business/users/:id/frames', requireBusinessService, async (req, res, next) => {
  try {
    const code = String(req.body?.code || '');
    if (!GRANTABLE_FRAME_CODES.has(code)) throw Object.assign(new Error('Такой рамки нет.'), { statusCode: 400 });
    const guest = await businessGuest(req.params.id);
    const inserted = await pool.query(
      `INSERT INTO user_frames (user_id, frame_id, acquired_source) VALUES ($1::bigint, $2, 'business')
       ON CONFLICT (user_id, frame_id) DO NOTHING RETURNING id`,
      [guest.id, code]
    );
    if (!inserted.rowCount) throw Object.assign(new Error('У гостя уже есть эта рамка.'), { statusCode: 409 });
    res.json(await businessGuestRewards(guest.id));
  } catch (error) {
    businessError(res, error, next);
  }
});

// Only frames given from Business can be taken back; a guest wearing it goes back to no frame.
app.delete('/api/internal/business/users/:id/frames/:code', requireBusinessService, async (req, res, next) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const guest = await businessGuest(req.params.id, client);
    const code = String(req.params.code || '');
    const removed = await client.query(
      `DELETE FROM user_frames WHERE user_id = $1::bigint AND frame_id = $2 AND acquired_source = 'business' RETURNING id`,
      [guest.id, code]
    );
    if (!removed.rowCount) throw Object.assign(new Error('Эту рамку выдали не из панели, её нельзя забрать.'), { statusCode: 409 });
    await client.query(
      `UPDATE users SET profile_frame = 'none', updated_at = NOW() WHERE id = $1::bigint AND profile_frame = $2`,
      [guest.id, code]
    );
    await client.query('COMMIT');
    res.json(await businessGuestRewards(guest.id));
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    businessError(res, error, next);
  } finally {
    client.release();
  }
});

app.get('/api/admin/users', authRequired, requireRole('viewer', 'admin'), async (req, res, next) => {
  try {
    const directory = await queryAdminUserDirectory(pool, req.query);
    res.json({
      users: directory.rows.map((row) => ({
        id: String(row.id),
        telegramId: row.telegram_id === null ? null : String(row.telegram_id),
        vkId: row.vk_id === null ? null : String(row.vk_id),
        username: adminUserDisplayUsername(row.username),
      name: adminUserDisplayName(row),
        role: row.role,
        balance: hasUnlimitedBonus(row) ? UNLIMITED_BONUS_BALANCE : Number(row.balance || 0),
        unlimitedBonus: hasUnlimitedBonus(row),
        profileFrame: profileFrameFromRow(row),
        qrShortCode: row.qr_short_code,
        beerPaidLitersTotal: litersFromMl(row.paid_ml_total),
        beerGiftLitersBalance: litersFromMl(row.gift_ml_balance),
        pinConfigured: Boolean(row.pin_configured),
        linkedPlatforms: row.linked_platforms || [],
        createdAt: row.created_at,
        lastActivityAt: row.last_activity_at,
        operationsCount: Number(row.operations_count || 0),
        crmStatus: adminUserCrmStatus(row)
      })),
      pagination: directory.pagination,
      filters: directory.filters
    });
  } catch (error) {
    next(error);
  }
});

app.get('/api/admin/transactions', authRequired, requireRole('viewer', 'admin'), async (req, res, next) => {
  try {
    const limit = Math.max(5, Math.min(300, Number(req.query.limit || 200)));
    const q = String(req.query.q || '').trim();
    const mode = String(req.query.mode || '').trim();
    const params = [];
    const where = [];
    if (q) {
      params.push(`%${q}%`);
      where.push(`(CONCAT_WS(' ', c.first_name, c.last_name) ILIKE $${params.length} OR c.telegram_id::text ILIKE $${params.length} OR COALESCE(c.username,'') ILIKE $${params.length})`);
    }
    if (mode && ['accrue','redeem','adjustment','beer_gift','welcome','shop'].includes(mode)) { params.push(mode); where.push(`t.mode = $${params.length}`); }
    params.push(limit);
    const result = await pool.query(
      `SELECT t.*, CONCAT_WS(' ', c.first_name, c.last_name) AS client_name, CONCAT_WS(' ', s.first_name, s.last_name) AS staff_name
       FROM transactions t JOIN users c ON c.id=t.client_id LEFT JOIN users s ON s.id=t.staff_id
       ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
       ORDER BY t.created_at DESC LIMIT $${params.length}`,
      params
    );
    res.json({ transactions: result.rows.map(transactionResponse) });
  } catch (error) { next(error); }
});

app.get('/api/admin/inquiries', authRequired, requireRole('viewer', 'admin'), async (req, res, next) => {
  try {
    const limit = Math.max(5, Math.min(300, Number(req.query.limit || 200)));
    const result = await pool.query(
      `SELECT i.*, u.telegram_id, u.username, u.first_name, u.last_name,
              (SELECT ui.provider_username
               FROM user_identities ui
               WHERE ui.user_id = u.id AND ui.provider = 'telegram'
               LIMIT 1) AS telegram_username,
              (SELECT ui.provider_user_id
               FROM user_identities ui
               WHERE ui.user_id = u.id AND ui.provider = 'vk'
               LIMIT 1) AS vk_id,
              (SELECT ui.provider_username
               FROM user_identities ui
               WHERE ui.user_id = u.id AND ui.provider = 'vk'
               LIMIT 1) AS vk_username
       FROM shop_inquiries i JOIN users u ON u.id=i.user_id
       ORDER BY i.created_at DESC LIMIT $1`,
      [limit]
    );
    res.json({ inquiries: result.rows.map((row) => ({
      id: String(row.id), userId: String(row.user_id), itemCode: row.item_code, itemTitle: row.item_title,
      message: row.message, status: row.status, createdAt: row.created_at, updatedAt: row.updated_at,
      telegramId: row.telegram_id === null ? null : String(row.telegram_id),
      vkId: row.vk_id === null ? null : String(row.vk_id),
      telegramUsername: row.telegram_username || null,
      vkUsername: row.vk_username || null,
      username: row.username,
      name: [row.first_name,row.last_name].filter(Boolean).join(' ')
    })) });
  } catch (error) { next(error); }
});

app.patch('/api/admin/inquiries/:id', authRequired, requireRole('admin'), async (req, res, next) => {
  try {
    const status = String(req.body?.status || '');
    if (!['new','answered','order'].includes(status)) return res.status(400).json({ error: 'Недопустимый статус обращения.' });
    const result = await pool.query('UPDATE shop_inquiries SET status=$1, updated_at=NOW() WHERE id=$2 RETURNING id', [status, req.params.id]);
    if (!result.rowCount) return res.status(404).json({ error: 'Обращение не найдено.' });
    res.json({ ok: true });
  } catch (error) { next(error); }
});

app.post('/api/admin/users/:id/role', authRequired, requireRole('admin'), async (req, res, next) => {
  try {
    const role = String(req.body?.role || 'client');
    if (!['client', 'staff', 'viewer'].includes(role)) return res.status(400).json({ error: 'Недопустимая роль.' });
    const target = await pool.query(
      'SELECT telegram_id FROM users WHERE id = $1::bigint AND merged_into_user_id IS NULL',
      [req.params.id]
    );
    if (!target.rowCount) return res.status(404).json({ error: 'Пользователь не найден.' });
    if (String(target.rows[0].telegram_id) === ownerTelegramId) return res.status(400).json({ error: 'Роль владельца менять нельзя.' });
    await pool.query(
      `UPDATE users SET
         role = $1,
         unlimited_bonus = CASE WHEN $1 = 'viewer' THEN TRUE ELSE FALSE END,
         profile_frame = CASE WHEN $1 = 'viewer' THEN 'fire' ELSE 'none' END,
         session_version = session_version + 1,
         updated_at = NOW()
       WHERE id = $2::bigint AND merged_into_user_id IS NULL`,
      [role, req.params.id]
    );
    res.json({ ok: true });
  } catch (error) {
    next(error);
  }
});

app.post('/api/admin/users/:id/pin', authRequired, requireRole('admin'), async (req, res, next) => {
  try {
    const pin = normalizeStaffPin(req.body?.pin);
    if (!pin) return res.status(400).json({ error: 'PIN должен содержать 4–6 цифр.' });
    const target = await pool.query(
      'SELECT id, role FROM users WHERE id = $1::bigint AND merged_into_user_id IS NULL',
      [req.params.id]
    );
    if (!target.rowCount) return res.status(404).json({ error: 'Пользователь не найден.' });
    if (!['staff','admin'].includes(target.rows[0].role)) return res.status(400).json({ error: 'PIN можно назначить только сотруднику.' });
    const { salt, hash } = createStaffPinHash(pin);
    await pool.query(
      `UPDATE users
       SET staff_pin_hash = $1, staff_pin_salt = $2,
           staff_pin_updated_at = NOW(),
           session_version = session_version + 1,
           updated_at = NOW()
       WHERE id = $3::bigint AND merged_into_user_id IS NULL`,
      [hash, salt, req.params.id]
    );
    res.json({ ok: true });
  } catch (error) {
    next(error);
  }
});

app.post('/api/admin/users/:id/reissue-qr', authRequired, requireRole('admin'), async (req, res, next) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock($1::bigint)', [req.params.id]);
    const qr = await ensurePersonalQr(client, req.params.id, true);
    await client.query('COMMIT');
    res.json({ ok: true, shortCode: qr.qr_short_code });
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch {}
    next(error);
  } finally {
    client.release();
  }
});

app.post('/api/admin/users/:id/adjust', authRequired, requireRole('admin'), async (req, res, next) => {
  const amount = Math.trunc(Number(req.body?.amount || 0));
  const reason = String(req.body?.reason || '').trim();
  const requestKey = normalizeRequestKey(req.body?.requestKey);
  if (!amount || !reason) return res.status(400).json({ error: 'Укажите сумму и причину.' });
  if (!requestKey) return res.status(400).json({ error: 'Некорректный requestKey корректировки.' });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await lockRequestKey(client, requestKey);
    const targetResult = await client.query(
      `SELECT id, telegram_id, role, unlimited_bonus
       FROM users
       WHERE id = $1::bigint AND merged_into_user_id IS NULL
       FOR UPDATE`,
      [req.params.id]
    );
    const walletResult = await client.query('SELECT balance FROM wallets WHERE user_id = $1 FOR UPDATE', [req.params.id]);
    if (!targetResult.rowCount || !walletResult.rowCount) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Пользователь не найден.' });
    }
    const existing = await client.query(
      'SELECT * FROM transactions WHERE request_key = $1',
      [requestKey]
    );
    if (existing.rowCount) {
      assertMatchingTransaction(existing.rows[0], {
        clientId: targetResult.rows[0].id,
        staffId: req.user.id,
        mode: 'adjustment',
        adjustmentAmount: amount,
        reason
      });
      await client.query('COMMIT');
      return res.json({
        ok: true,
        balance: Number(existing.rows[0].balance_after || 0),
        replayed: true
      });
    }
    if (hasUnlimitedBonus(targetResult.rows[0])) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'У этого профиля включён постоянный безлимит бонусов.' });
    }
    const oldBalance = Number(walletResult.rows[0].balance || 0);
    const newBalance = oldBalance + amount;
    if (newBalance < 0) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'Баланс не может стать отрицательным.' });
    }
    await client.query('UPDATE wallets SET balance = $1, updated_at = NOW() WHERE user_id = $2', [newBalance, req.params.id]);
    const persistAdjustment = createAdminAdjustmentPersistence({
      query: client.query.bind(client)
    });
    await persistAdjustment({
      transaction: {
        request_key: requestKey,
        client_id: req.params.id,
        staff_id: req.user.id,
        mode: 'adjustment',
        status: 'completed',
        bonus_spent: amount < 0 ? Math.abs(amount) : 0,
        bonus_earned: amount > 0 ? amount : 0,
        balance_after: newBalance,
        reason
      }
    });
    await client.query('COMMIT');
    res.json({ ok: true, balance: newBalance });
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch {}
    next(error);
  } finally {
    client.release();
  }
});

app.post('/api/admin/transactions/:id/cancel', authRequired, requireRole('admin'), async (req, res, next) => {
  const reason = String(req.body?.reason || '').trim();
  const requestKey = normalizeRequestKey(req.body?.requestKey);
  if (reason.length < 3) return res.status(400).json({ error: 'Укажите причину отмены.' });
  if (!requestKey) return res.status(400).json({ error: 'Некорректный requestKey отмены.' });
  let committedTransaction = null;
  let client;
  try {
    client = await pool.connect();
    await client.query('BEGIN');
    const tx = await cancelCompletedTransaction(
      client,
      req.params.id,
      req.user.id,
      reason,
      requestKey
    );
    await client.query('COMMIT');
    committedTransaction = tx;
    const profile = await getProfile(tx.client_id);
    if (!tx.__idempotentReplay) await sendTelegramMessage(profile.telegramId, `Операция в баре «Пивник» отменена владельцем.
Причина: ${reason}
Текущий баланс: ${profile.balance} бонусов.`);
    res.json({ ok: true, transaction: transactionResponse(tx), client: profile });
  } catch (error) {
    if (committedTransaction) {
      console.error('Cancellation response failed after commit:', error?.code || 'internal_error');
      return res.status(503).json({
        error: 'Операция уже отменена. Не удалось обновить данные клиента. Обновите список операций.',
        code: 'cancellation_committed',
        cancelled: true,
        transaction: transactionResponse(committedTransaction)
      });
    }
    if (client) {
      try { await client.query('ROLLBACK'); } catch {}
    }
    if (error.statusCode) return res.status(error.statusCode).json({ error: error.message });
    next(error);
  } finally {
    client?.release();
  }
});

app.post('/api/admin/users/:id/cancel-limit/reset', authRequired, requireRole('admin'), async (req, res, next) => {
  try {
    const shift = await getCurrentShift();
    if (!shift) return res.status(400).json({ error: 'Сейчас нет активной смены.' });
    if (!shift.members.some((member) => String(member.id) === String(req.params.id))) {
      return res.status(400).json({ error: 'Сотрудник не входит в текущую смену.' });
    }
    await pool.query(
      'INSERT INTO cancel_quota_resets (shift_id, user_id, reset_by) VALUES ($1,$2,$3)',
      [shift.id, req.params.id, req.user.id]
    );
    res.json({ ok: true, quota: await getCancellationQuota(req.params.id) });
  } catch (error) {
    next(error);
  }
});

app.get('/api/admin/content', authRequired, requireRole('viewer', 'admin'), async (_req, res, next) => {
  try {
    const [promotions, shopItems] = await Promise.all([
      pool.query('SELECT * FROM promotions ORDER BY sort_order, id'),
      pool.query('SELECT * FROM shop_items ORDER BY sort_order, id')
    ]);
    res.json({ promotions: promotions.rows.map(promotionResponse), shopItems: shopItems.rows.map(shopItemResponse) });
  } catch (error) {
    next(error);
  }
});

app.post('/api/admin/promotions', authRequired, requireRole('admin'), async (req, res, next) => {
  try {
    const title = contentText(req.body?.title, 120);
    if (!title) return res.status(400).json({ error: 'Укажите название акции.' });
    const description = contentText(req.body?.description, 500);
    const badge = contentText(req.body?.badge, 40);
    const imageSrc = normalizeContentImage(req.body?.imageSrc);
    const active = req.body?.active !== false;
    const sortOrder = Math.max(-9999, Math.min(9999, Math.trunc(Number(req.body?.sortOrder || 0))));
    const result = await pool.query(
      `INSERT INTO promotions (code,title,description,badge,image_src,active,sort_order,updated_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
      [makeContentCode('promo'), title, description, badge, imageSrc, active, sortOrder, req.user.id]
    );
    res.json({ promotion: promotionResponse(result.rows[0]) });
  } catch (error) {
    if (error.statusCode) return res.status(error.statusCode).json({ error: error.message });
    next(error);
  }
});

app.put('/api/admin/promotions/:id', authRequired, requireRole('admin'), async (req, res, next) => {
  try {
    const title = contentText(req.body?.title, 120);
    if (!title) return res.status(400).json({ error: 'Укажите название акции.' });
    const imageSrc = normalizeContentImage(req.body?.imageSrc);
    const result = await pool.query(
      `UPDATE promotions SET title=$1, description=$2, badge=$3, image_src=$4, active=$5, sort_order=$6, updated_by=$7, updated_at=NOW()
       WHERE id=$8 RETURNING *`,
      [title, contentText(req.body?.description, 500), contentText(req.body?.badge, 40), imageSrc,
       req.body?.active !== false, Math.max(-9999, Math.min(9999, Math.trunc(Number(req.body?.sortOrder || 0)))), req.user.id, req.params.id]
    );
    if (!result.rowCount) return res.status(404).json({ error: 'Акция не найдена.' });
    res.json({ promotion: promotionResponse(result.rows[0]) });
  } catch (error) {
    if (error.statusCode) return res.status(error.statusCode).json({ error: error.message });
    next(error);
  }
});

app.delete('/api/admin/promotions/:id', authRequired, requireRole('admin'), async (req, res, next) => {
  try {
    const result = await pool.query('DELETE FROM promotions WHERE id=$1 RETURNING id', [req.params.id]);
    if (!result.rowCount) return res.status(404).json({ error: 'Акция не найдена.' });
    res.json({ ok: true });
  } catch (error) { next(error); }
});

app.post('/api/admin/shop-items', authRequired, requireRole('admin'), async (req, res, next) => {
  try {
    const title = contentText(req.body?.title, 120);
    const category = normalizeShopCategory(req.body?.category);
    const priceType = normalizeShopPriceType(req.body?.priceType);
    const bonusPrice = Math.trunc(Number(req.body?.bonusPrice || 0));
    const cashPrice = Math.trunc(Number(req.body?.cashPrice || 0));
    if (!title) return res.status(400).json({ error: 'Укажите название товара.' });
    if (priceType === 'bonus' && (bonusPrice < 1 || bonusPrice > 1_000_000)) return res.status(400).json({ error: 'Цена должна быть от 1 до 1 000 000 бонусов.' });
    if (priceType === 'rub' && (cashPrice < 1 || cashPrice > 1_000_000)) return res.status(400).json({ error: 'Цена должна быть от 1 до 1 000 000 рублей.' });
    const imageSrc = normalizeContentImage(req.body?.imageSrc);
    const result = await pool.query(
      `INSERT INTO shop_items (code,title,subtitle,category,price_type,bonus_price,cash_price,image_src,active,sort_order,updated_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
      [makeContentCode('item'), title, contentText(req.body?.subtitle, 500), category, priceType,
       priceType === 'bonus' ? bonusPrice : 0, priceType === 'rub' ? cashPrice : 0, imageSrc,
       req.body?.active !== false, Math.max(-9999, Math.min(9999, Math.trunc(Number(req.body?.sortOrder || 0)))), req.user.id]
    );
    res.json({ item: shopItemResponse(result.rows[0]) });
  } catch (error) {
    if (error.statusCode) return res.status(error.statusCode).json({ error: error.message });
    next(error);
  }
});

app.put('/api/admin/shop-items/:id', authRequired, requireRole('admin'), async (req, res, next) => {
  try {
    const title = contentText(req.body?.title, 120);
    const category = normalizeShopCategory(req.body?.category);
    const priceType = normalizeShopPriceType(req.body?.priceType);
    const bonusPrice = Math.trunc(Number(req.body?.bonusPrice || 0));
    const cashPrice = Math.trunc(Number(req.body?.cashPrice || 0));
    if (!title) return res.status(400).json({ error: 'Укажите название товара.' });
    if (priceType === 'bonus' && (bonusPrice < 1 || bonusPrice > 1_000_000)) return res.status(400).json({ error: 'Цена должна быть от 1 до 1 000 000 бонусов.' });
    if (priceType === 'rub' && (cashPrice < 1 || cashPrice > 1_000_000)) return res.status(400).json({ error: 'Цена должна быть от 1 до 1 000 000 рублей.' });
    const imageSrc = normalizeContentImage(req.body?.imageSrc);
    const result = await pool.query(
      `UPDATE shop_items SET title=$1, subtitle=$2, category=$3, price_type=$4, bonus_price=$5, cash_price=$6, image_src=$7, active=$8, sort_order=$9, updated_by=$10, updated_at=NOW()
       WHERE id=$11 RETURNING *`,
      [title, contentText(req.body?.subtitle, 500), category, priceType,
       priceType === 'bonus' ? bonusPrice : 0, priceType === 'rub' ? cashPrice : 0, imageSrc, req.body?.active !== false,
       Math.max(-9999, Math.min(9999, Math.trunc(Number(req.body?.sortOrder || 0)))), req.user.id, req.params.id]
    );
    if (!result.rowCount) return res.status(404).json({ error: 'Товар не найден.' });
    res.json({ item: shopItemResponse(result.rows[0]) });
  } catch (error) {
    if (error.statusCode) return res.status(error.statusCode).json({ error: error.message });
    next(error);
  }
});

app.delete('/api/admin/shop-items/:id', authRequired, requireRole('admin'), async (req, res, next) => {
  try {
    const result = await pool.query('DELETE FROM shop_items WHERE id=$1 RETURNING id', [req.params.id]);
    if (!result.rowCount) return res.status(404).json({ error: 'Товар не найден.' });
    res.json({ ok: true });
  } catch (error) { next(error); }
});

app.put('/api/admin/design/draft', authRequired, requireRole('admin'), async (req, res, next) => {
  try {
    const design = req.body?.design;
    if (!design || typeof design !== 'object') return res.status(400).json({ error: 'Некорректные настройки дизайна.' });
    await pool.query(
      'UPDATE app_settings SET draft = $1::jsonb, updated_by = $2, updated_at = NOW() WHERE id = 1',
      [JSON.stringify(design), req.user.id]
    );
    res.json({ ok: true, draft: design });
  } catch (error) {
    next(error);
  }
});

app.post('/api/admin/design/publish', authRequired, requireRole('admin'), async (req, res, next) => {
  try {
    const result = await pool.query(
      `UPDATE app_settings
       SET published = draft, updated_by = $1, updated_at = NOW()
       WHERE id = 1
       RETURNING published`,
      [req.user.id]
    );
    res.json({ ok: true, design: result.rows[0].published });
  } catch (error) {
    next(error);
  }
});

app.post('/api/admin/design/reset', authRequired, requireRole('admin'), async (req, res, next) => {
  try {
    await pool.query(
      `UPDATE app_settings SET draft = $1::jsonb, updated_by = $2, updated_at = NOW() WHERE id = 1`,
      [JSON.stringify(DEFAULT_DESIGN), req.user.id]
    );
    res.json({ ok: true, draft: DEFAULT_DESIGN });
  } catch (error) {
    next(error);
  }
});

app.get('/pos-admin.js', (_req, res) => res.set('Cache-Control', 'no-store').type('js').sendFile(path.join(__dirname, 'pos-admin.js')));
app.get('/pos-admin.css', (_req, res) => res.set('Cache-Control', 'no-store').type('css').sendFile(path.join(__dirname, 'pos-admin.css')));
app.get('/styles.css', (_req, res) => res.set('Cache-Control', 'no-cache').sendFile(path.join(__dirname, 'styles.css')));
app.get('/app.js', (_req, res) => res.set('Cache-Control', 'no-cache').sendFile(path.join(__dirname, 'app.js')));
app.get('/', (_req, res) => res.set('Cache-Control', 'no-store').sendFile(path.join(__dirname, 'index.html')));
app.use((_req, res) => res.sendFile(path.join(__dirname, 'index.html')));

app.use((error, _req, res, _next) => {
  console.error('Request failed:', error?.code || error?.statusCode || 'internal_error');
  const databaseError = Boolean(error && /^[0-9A-Z]{5}$/.test(String(error.code || '')));
  const message = databaseError
    ? 'Сервер временно не смог загрузить данные. Повторите вход.'
    : (process.env.NODE_ENV === 'production' ? 'Внутренняя ошибка сервера.' : error.message);
  res.status(500).json({ error: message });
});

try {
  const runtime = await guardSpaceverseRuntimeStartup({
    environment: process.env,
    query: (text, params) => pool.query(text, params)
  });
  if (runtime.mode === 'tenant') {
    spaceversePosHttp = createSpaceversePosHttp({ runtime, pool });
    spaceverseCustomerHttp = createSpaceverseCustomerHttp({ runtime, pool,
      sessionSecret: process.env.SESSION_SECRET || '', telegramBotToken: botToken,
      vkAppId: process.env.VK_APP_ID || '', vkAppSecret: process.env.VK_APP_SECRET || '' });
  }
} catch (error) {
  console.error('SPACEVERSE runtime preflight failed:', error?.code || 'SPACEVERSE_RUNTIME_PREFLIGHT_FAILED');
  await pool.end().catch(() => {});
  process.exit(1);
}

await initDatabase();
startRuntimeConfigRefresh(pool);
const server = app.listen(port, isChildServer ? '127.0.0.1' : '0.0.0.0', () => {
  console.log(`Pivnik app is running on port ${port}`);
  startPosBonusWorker();
});

async function shutdown(signal) {
  console.log(`${signal}: shutting down`);
  server.close(async () => {
    await pool.end();
    process.exit(0);
  });
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
