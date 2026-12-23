import fs from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'
import { hashPassword } from '../security.js'

export const fixturePassword='Synthetic-Onboarding-Only-2026!'
export async function onboardingFixture() {
  return seedOnboardingFixture(new PGlite())
}

export async function platformContactsFixture(db:PGlite) {
  await db.exec(`
    CREATE TABLE users(id BIGINT PRIMARY KEY,role TEXT,merged_into_user_id BIGINT,deleted_at TIMESTAMPTZ,
      first_name TEXT,last_name TEXT,username TEXT,photo_url TEXT,phone_e164 TEXT,created_at TIMESTAMPTZ DEFAULT NOW());
    CREATE TABLE bar_customers(bar_id BIGINT,user_id BIGINT,status TEXT);
    CREATE TABLE user_identities(user_id BIGINT,provider TEXT,provider_user_id TEXT,provider_username TEXT,profile_url TEXT);
    CREATE TABLE beer_loyalty(user_id BIGINT,paid_ml_total BIGINT,gift_ml_balance INT);
    ALTER TABLE wallets ADD COLUMN user_id BIGINT;
    ALTER TABLE transactions ADD COLUMN client_id BIGINT,ADD COLUMN mode TEXT,ADD COLUMN status TEXT,
      ADD COLUMN completed_at TIMESTAMPTZ,ADD COLUMN created_at TIMESTAMPTZ,ADD COLUMN check_amount_cents BIGINT,
      ADD COLUMN cash_paid_cents BIGINT,ADD COLUMN bonus_spent INT,ADD COLUMN bonus_earned INT,
      ADD COLUMN reason TEXT,ADD COLUMN reward_code TEXT;
    INSERT INTO bars VALUES(2,'other-bar','Другая точка','Тестовый адрес');
    UPDATE venues SET legacy_bar_id=2 WHERE code='neighbor';
    INSERT INTO users(id,role,first_name,phone_e164) VALUES
      (101,'client','Гость тестовый','+70000000001'),(102,'client','Другой гость',NULL),(103,'client','Архив',NULL);
    INSERT INTO bar_customers VALUES(1,101,'active'),(2,101,'active'),(2,102,'active'),(1,103,'archived');
    INSERT INTO user_identities VALUES(101,'telegram','101','fixture_guest',NULL),(101,'vk','201',NULL,NULL),
      (102,'telegram','102','fixture_other',NULL);
  `)
}

// The same schema/seed runs against PGlite locally and isolated native pg in
// the opt-in CRM transport check. It never selects a production connection.
export async function seedOnboardingFixture<T extends {
  exec:(text:string)=>Promise<unknown>
  query:<Row=Record<string,unknown>>(text:string,params?:unknown[])=>Promise<{rows:Row[]}>
}>(db:T):Promise<T> {
  await db.exec(`CREATE TABLE bars(id BIGINT PRIMARY KEY,code TEXT,name TEXT,address TEXT);
    INSERT INTO bars VALUES(1,'pivnik','ПИВНИК','Тестовый адрес');`)
  for(const file of ['001_admin_core.sql','002_configuration_foundation.sql','003_phase_c_write_safety.sql','004_onboarding_drafts.sql','005_onboarding_app_config.sql','006_onboarding_scope.sql','007_onboarding_invites.sql','008_onboarding_invite_claims.sql','009_onboarding_integrations.sql','010_onboarding_provisioning.sql','011_onboarding_invitation_access.sql','012_onboarding_progress.sql','013_onboarding_schema_readiness.sql','014_onboarding_runtime_bundle.sql','015_onboarding_pos_proxy.sql','016_crm_activation_check.sql','017_onboarding_support.sql']) {
    await db.exec(await fs.readFile(new URL('../../admin-migrations/'+file,import.meta.url),'utf8'))
  }
  const passwordHash=hashPassword(fixturePassword)
  await db.exec(await fs.readFile(new URL('../../admin-migrations/027_venue_contracts.sql',import.meta.url),'utf8'))
  for(const [id,name,role] of [[1,'root','SUPER_ADMIN'],[2,'other-root','SUPER_ADMIN'],[11,'owner','VENUE_ADMIN'],[12,'trusted','VENUE_ADMIN']] as const) {
    await db.query(`INSERT INTO admin_accounts(id,email,display_name,role,password_hash) VALUES($1,$2,$3,$4,$5)`,[id,name+'@fixture.invalid',name,role,passwordHash])
  }
  // Same reason as the companies/venues setval below: explicit fixture IDs bypass the
  // serial sequence, so later auto-generated inserts (e.g. invite claims creating new
  // admin accounts) eventually collide with these fixed rows.
  await db.exec(`SELECT setval('admin_accounts_id_seq',(SELECT MAX(id) FROM admin_accounts));`)
  await db.exec(`
    INSERT INTO companies(id,code,name,active) VALUES(10,'north','Север',TRUE),(20,'south','Юг',TRUE),(30,'inactive','Закрыта',FALSE);
    INSERT INTO venues(company_id,code,name) VALUES(10,'north-1','Север 1'),(10,'north-2','Север 2'),(20,'south-1','Юг 1');
    INSERT INTO admin_company_access(admin_id,company_id,access_kind) VALUES(11,10,'owner'),(12,10,'trusted');
    -- Explicit fixture IDs above bypass the serial sequences; without this, later
    -- auto-generated inserts (e.g. onboarding scope preparation) eventually collide
    -- with these fixed rows once enough tests create companies/venues.
    SELECT setval('companies_id_seq',(SELECT MAX(id) FROM companies));
    SELECT setval('venues_id_seq',(SELECT MAX(id) FROM venues));
    CREATE TABLE wallets(id INT PRIMARY KEY,balance BIGINT);
    CREATE TABLE transactions(id INT PRIMARY KEY,amount BIGINT);
    INSERT INTO wallets VALUES(1,100);
    INSERT INTO transactions VALUES(1,1000);
  `)
  return db
}
