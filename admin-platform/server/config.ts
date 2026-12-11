import { HttpError } from './types.js'
import { onboardingSecretBox } from './onboarding-secrets.js'
import { validateOnboardingTargetRegistry } from './onboarding-database-registry.js'

const bool = (name: string, fallback=false) => {
  const raw=String(process.env[name] ?? '').trim().toLowerCase()
  return raw ? ['1','true','yes','on'].includes(raw) : fallback
}
const int = (name: string, fallback:number) => {
  const n=Number(process.env[name] ?? fallback)
  return Number.isFinite(n) ? Math.trunc(n) : fallback
}
export const config = {
  port: int('PORT', 4174),
  nodeEnv: String(process.env.NODE_ENV || 'development'),
  databaseUrl: String(process.env.ADMIN_DATABASE_URL || ''),
  readDatabaseUrl: String(process.env.ADMIN_READ_DATABASE_URL || process.env.ADMIN_DATABASE_URL || ''),
  productionWriteDatabaseUrl: String(process.env.ADMIN_PRODUCTION_WRITE_DATABASE_URL || ''),
  publicOrigin: String(process.env.ADMIN_PUBLIC_ORIGIN || '').replace(/\/+$/,''),
  csrfSecret: String(process.env.ADMIN_CSRF_SECRET || ''),
  sessionCookie: String(process.env.ADMIN_SESSION_COOKIE || (process.env.NODE_ENV==='production' ? '__Host-pivnik_admin_session' : 'pivnik_admin_session')),
  sessionTtlMs: int('ADMIN_SESSION_TTL_HOURS', 8) * 3600_000,
  secureCookies: bool('ADMIN_SECURE_COOKIES', process.env.NODE_ENV==='production'),
  trustProxy: bool('ADMIN_TRUST_PROXY', true),
  allowMigrations: bool('ADMIN_ALLOW_MIGRATIONS', false),
  enableWrites: bool('ADMIN_ENABLE_WRITES', false),
  readonlyDirectorId: String(process.env.ADMIN_READONLY_DIRECTOR_ID || '').trim(),
  readonlyDirectorVenueId: String(process.env.ADMIN_READONLY_DIRECTOR_VENUE_ID || '').trim(),
  enableOnboardingDrafts: bool('ADMIN_ENABLE_ONBOARDING_DRAFTS', false),
  enableOnboardingIntegrations: bool('ADMIN_ENABLE_ONBOARDING_INTEGRATIONS', false),
  enableOnboardingInvitations: bool('ADMIN_ENABLE_ONBOARDING_INVITATIONS', false),
  enableOnboardingProvisioning: bool('ADMIN_ENABLE_ONBOARDING_PROVISIONING', false),
  enableOnboardingDatabaseBootstrap: bool('ADMIN_ENABLE_ONBOARDING_DATABASE_BOOTSTRAP', false),
  enableOnboardingSupport: bool('ADMIN_ENABLE_ONBOARDING_SUPPORT', false),
  enableOnboardingWorkflow: bool('ADMIN_ENABLE_ONBOARDING_WORKFLOW', false),
  enableOnboardingPosProxy: bool('ADMIN_ENABLE_ONBOARDING_POS_PROXY', false),
  // Separate AI add-on, independent of CRM and guest rewards. Always off unless explicitly configured.
  enableAi: bool('ADMIN_ENABLE_AI', false),
  enableTenantCrmReads: bool('ADMIN_ENABLE_TENANT_CRM_READS', false),
  enableTenantCrmContactCreate: bool('ADMIN_ENABLE_TENANT_CRM_CONTACT_CREATE', false),
  enableTenantCrmActivationChecks: bool('ADMIN_ENABLE_TENANT_CRM_ACTIVATION_CHECKS', false),
  enableCrmOnboarding: bool('ADMIN_ENABLE_CRM_ONBOARDING', false),
  enableBeerIntake: bool('ADMIN_ENABLE_BEER_INTAKE', false),
  enableBeerInventory: bool('ADMIN_ENABLE_BEER_INVENTORY', false),
  beerInventorySyncSeconds: int('PIVNIK_POS_SYNC_SECONDS', 120),
  enableEvotorStockWrites: bool('ADMIN_ENABLE_EVOTOR_STOCK_WRITES', false),
  enableProductionBonusWrites: bool('ADMIN_ENABLE_PRODUCTION_BONUS_WRITES', false),
  enableProductionAchievementWrites: bool('ADMIN_ENABLE_PRODUCTION_ACHIEVEMENT_WRITES', false),
  enableProductionEntitlementWrites: bool('ADMIN_ENABLE_PRODUCTION_ENTITLEMENT_WRITES', false),
  demoEnabled: bool('ADMIN_DEMO_ENABLED', process.env.NODE_ENV!=='production'),
  // Guest app base URL and the shared token for its /api/internal/business routes (broadcasts).
  pivnikAppUrl: String(process.env.PIVNIK_APP_URL || '').replace(/\/+$/,''),
  businessInternalToken: String(process.env.BUSINESS_INTERNAL_TOKEN || ''),
  staticDir: String(process.env.ADMIN_STATIC_DIR || 'dist'),
}
export const isProduction = config.nodeEnv === 'production'

export function validateRuntimeConfig(): void {
  const {readonlyDirectorId,readonlyDirectorVenueId}=config
  const validId=(id:string)=>/^[1-9]\d{0,18}$/.test(id)&&BigInt(id)<=9223372036854775807n
  if ((readonlyDirectorId||readonlyDirectorVenueId)&&(!validId(readonlyDirectorId)||!validId(readonlyDirectorVenueId))) {
    throw new HttpError(500,'ADMIN_READONLY_DIRECTOR_CONFIG','Director account and venue must both be valid database IDs.')
  }
  if (!config.databaseUrl) throw new HttpError(500,'ADMIN_DATABASE_URL_MISSING','ADMIN_DATABASE_URL is required.')
  if(config.enableOnboardingIntegrations)onboardingSecretBox()
  if(config.enableOnboardingProvisioning||config.enableTenantCrmReads||config.enableTenantCrmContactCreate||config.enableTenantCrmActivationChecks)validateOnboardingTargetRegistry()
  if (isProduction) {
    if (!process.env.ADMIN_READ_DATABASE_URL) throw new HttpError(500,'ADMIN_READ_DATABASE_URL_MISSING','Dedicated production reader is required.')
    if (!config.publicOrigin) throw new HttpError(500,'ADMIN_PUBLIC_ORIGIN_MISSING','ADMIN_PUBLIC_ORIGIN is required.')
    if (config.csrfSecret.length < 32) throw new HttpError(500,'ADMIN_CSRF_SECRET_WEAK','ADMIN_CSRF_SECRET must contain at least 32 characters.')
    if (!config.secureCookies) throw new HttpError(500,'ADMIN_SECURE_COOKIES_REQUIRED','Secure cookies are required.')
    if (config.enableProductionBonusWrites && !config.productionWriteDatabaseUrl) {
      throw new HttpError(500,'ADMIN_PRODUCTION_WRITE_DATABASE_URL_MISSING','Production bonus writes need a dedicated least-privilege writer.')
    }
  }
}
