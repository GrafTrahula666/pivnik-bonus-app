import { createHmac, randomInt, randomUUID } from 'node:crypto'
import type { PoolClient } from 'pg'
import { recordAudit } from './audit.js'
import { config } from './config.js'
import { pool } from './db.js'
import { hashPassword, normalizeEmail, randomToken, safeEqual, sha256 } from './security.js'
import { requireSuperAdmin } from './tenant.js'
import { HttpError, type AdminPrincipal } from './types.js'

interface Contract {
  id: string
  companyId: string
  venueId: string
  startsAt: Date
  endsAt: Date
}
const columns = 's.id, s.company_id::text AS "companyId", s.venue_id::text AS "venueId", s.starts_at AS "startsAt", s.ends_at AS "endsAt"'
const scope = (s: Contract) => ({ companyId: s.companyId, id: s.venueId })
const invalid = () => new HttpError(400, 'VENUE_ACCESS_INVALID', 'Проверьте точку, получателя и даты обслуживания.')
const unavailable = () => new HttpError(410, 'VENUE_LINK_UNAVAILABLE', 'Ссылка уже использована, отозвана или истекла. Войдите в CRM или запросите новую ссылку.')
const collision = () => new HttpError(409, 'VENUE_ACCOUNT_EXISTS', 'Email уже занят. Для второй точки выберите существующего владельца из списка.')
const eligibleOwners = `FROM admin_accounts a WHERE a.active AND a.role='VENUE_ADMIN' AND a.id::text<>$1
  AND EXISTS (SELECT 1 FROM admin_venue_invitations i WHERE i.admin_id=a.id AND i.accepted_at IS NOT NULL)`
const codeHash = (token: string, code: string) => createHmac('sha256', config.csrfSecret).update(token + ':' + code).digest('hex')

function enabled() {
  if (!config.enableVenueAccess || !config.enableWrites) throw new HttpError(403, 'VENUE_ACCESS_DISABLED', 'Выдача доступа к CRM выключена.')
  if (config.csrfSecret.length < 32) throw new HttpError(503, 'VENUE_ACCESS_KEY_REQUIRED', 'Защита приглашений не настроена.')
}

function fields(raw: unknown, keys: string[]) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || Object.keys(raw).some(key => !keys.includes(key))) throw invalid()
  return raw as Record<string, unknown>
}

function emailOf(raw: unknown) {
  const email = normalizeEmail(raw)
  if (typeof raw !== 'string' || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw invalid()
  return email
}

function contact(raw: unknown, pattern: RegExp) {
  if (raw === undefined || raw === '') return null
  if (typeof raw !== 'string' || !pattern.test(raw.trim())) {
    throw new HttpError(400, 'VENUE_CONTACT_INVALID', 'Проверьте телефон и имена профилей Telegram и VK.')
  }
  return raw.trim().replace(/^@/, '')
}

function moscowTime(raw: unknown) {
  if (typeof raw !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(raw)) throw invalid()
  const date = new Date(raw + 'Z')
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 16) !== raw) throw invalid()
  return raw + ':00+03:00'
}

async function transaction<T>(work: (client: PoolClient) => Promise<T>) {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const result = await work(client)
    await client.query('COMMIT')
    return result
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined)
    throw error
  } finally { client.release() }
}

export async function listVenueAccess(admin: AdminPrincipal) {
  requireSuperAdmin(admin)
  enabled()
  const contracts = await pool.query(`SELECT ${columns}, v.name AS "venueName", c.name AS "companyName",
    CASE WHEN s.starts_at>NOW() THEN 'scheduled' WHEN s.ends_at<=NOW() THEN 'expired' ELSE 'active' END AS status
    FROM admin_venue_contracts s JOIN venues v ON v.id=s.venue_id JOIN companies c ON c.id=s.company_id
    WHERE s.revoked_at IS NULL ORDER BY c.name, v.name`)
  const invitations = await pool.query(`SELECT i.id, i.contract_id AS "contractId", i.recipient_email AS email,
    i.expires_at AS "expiresAt", CASE WHEN i.revoked_at IS NOT NULL THEN 'revoked'
      WHEN i.accepted_at IS NOT NULL THEN 'accepted' WHEN i.expires_at<=NOW() THEN 'expired' ELSE 'pending' END AS status
    FROM admin_venue_invitations i JOIN admin_venue_contracts s ON s.id=i.contract_id
    WHERE s.revoked_at IS NULL ORDER BY i.created_at DESC`)
  const owners = await pool.query(`SELECT a.id::text,a.email,a.display_name AS "displayName"
    ${eligibleOwners} ORDER BY a.display_name,a.email`, [config.readonlyDirectorId])
  return { contracts: contracts.rows, invitations: invitations.rows, owners: owners.rows }
}

export async function issueVenueAccess(admin: AdminPrincipal, raw: unknown) {
  requireSuperAdmin(admin)
  enabled()
  const body = fields(raw, ['venueId', 'companyId', 'email', 'recipientAdminId', 'startsAt', 'contractId', 'dataConfirmed'])
  const { venueId, companyId, recipientAdminId } = body
  const email = emailOf(body.email)
  if (body.dataConfirmed !== true || ![venueId, companyId].every(value =>
    typeof value === 'string' && /^[1-9]\d{0,18}$/.test(value) && BigInt(value) <= 9223372036854775807n)) throw invalid()
  return transaction(async client => {
    const target = await client.query<{legacy_bar_id: string | null}>(`SELECT v.legacy_bar_id::text FROM venues v
      JOIN companies c ON c.id=v.company_id WHERE v.id=$1 AND c.id=$2 AND v.active AND c.active
      FOR UPDATE OF v FOR SHARE OF c`, [venueId, companyId])
    if (!target.rows[0]) throw new HttpError(404, 'VENUE_NOT_FOUND', 'Действующая точка не найдена в указанной компании.')
    if (recipientAdminId !== undefined) {
      if (typeof recipientAdminId !== 'string') throw invalid()
      const owner = await client.query(`SELECT a.id ${eligibleOwners} AND a.id::text=$2 AND lower(a.email)=$3 FOR SHARE OF a`,
        [config.readonlyDirectorId, recipientAdminId, email])
      if (!owner.rows.length) throw new HttpError(403, 'VENUE_OWNER_INVALID', 'Проверьте выбранную учётную запись владельца.')
    } else if ((await client.query('SELECT 1 FROM admin_accounts WHERE lower(email)=$1', [email])).rows.length) throw collision()

    let contract = (await client.query<Contract & {matches: boolean}>(`SELECT ${columns},
        (s.company_id=$2 AND s.legacy_bar_id IS NOT DISTINCT FROM $3::bigint AND s.ends_at>NOW()) AS matches
      FROM admin_venue_contracts s WHERE s.venue_id=$1 AND s.revoked_at IS NULL FOR UPDATE`,
    [venueId, companyId, target.rows[0].legacy_bar_id])).rows[0]
    if (contract) {
      if (!contract.matches || contract.id !== body.contractId || body.startsAt !== undefined) {
        throw new HttpError(409, 'VENUE_CONTRACT_CHANGED', 'Проверьте действующий договор и срок обслуживания.')
      }
      const pending = await client.query<{accepted: boolean}>(`SELECT accepted_at IS NOT NULL AS accepted FROM admin_venue_invitations
        WHERE contract_id=$1 AND revoked_at IS NULL AND (admin_id=$3::bigint
          OR (recipient_email=$2 AND accepted_at IS NULL AND expires_at>NOW()))`,
      [contract.id, email, recipientAdminId ?? null])
      if (pending.rows.some(row => row.accepted)) throw new HttpError(409, 'VENUE_ALREADY_GRANTED', 'У владельца уже есть доступ к этой точке.')
      if (pending.rows.length) throw new HttpError(409, 'VENUE_LINK_PENDING', 'Ссылка уже выдана. Для замены отзовите её.')
    } else {
      if (body.contractId !== undefined) throw invalid()
      const start = moscowTime(body.startsAt)
      contract = (await client.query<Contract & {matches: boolean}>(`INSERT INTO admin_venue_contracts AS s
        (id, company_id, venue_id, legacy_bar_id, starts_at, ends_at, created_by)
        SELECT $1,$2,$3,$4,$5::timestamptz,finish,$6 FROM
          (SELECT (($5::timestamptz AT TIME ZONE 'Europe/Moscow') + INTERVAL '1 year') AT TIME ZONE 'Europe/Moscow' AS finish) dates
        WHERE finish>NOW() RETURNING ${columns}`, [randomUUID(), companyId, venueId, target.rows[0].legacy_bar_id, start, admin.id])).rows[0]
      if (!contract) throw invalid()
      await recordAudit({admin, scope: scope(contract), action: 'venue.contract_create', entityType: 'venue_contract',
        entityId: contract.id, after: {startsAt: contract.startsAt, endsAt: contract.endsAt}}, client)
    }
    const token = 'SVO-' + randomToken()
    const verificationCode = String(randomInt(100_000_000)).padStart(8, '0')
    const id = randomUUID()
    const result = await client.query<{expires_at: Date}>(`INSERT INTO admin_venue_invitations
      (id, contract_id, recipient_email, token_hash, code_hash, created_by, expires_at, recipient_admin_id)
      VALUES ($1,$2,$3,$4,$5,$6,LEAST(NOW()+INTERVAL '1 hour',$7::timestamptz),$8) RETURNING expires_at`,
    [id, contract.id, email, sha256(token), codeHash(token, verificationCode), admin.id, contract.endsAt, recipientAdminId ?? null])
    const expiresAt = result.rows[0]!.expires_at
    await recordAudit({admin, scope: scope(contract), action: 'venue.invite_create', entityType: 'venue_invitation',
      entityId: id, after: {contractId: contract.id, dataConfirmed: true, expiresAt}}, client)
    return {id, contract, expiresAt, linkPath: '/#invite=' + token, verificationCode}
  })
}

interface Invitation extends Contract {
  invitationId: string
  recipientAdminId: string | null
  email: string
  codeHash: string
  companyName: string
  venueName: string
  expiresAt: Date
}

async function findInvitation(db: Pick<PoolClient, 'query'>, token: unknown, lock = false) {
  enabled()
  if (typeof token !== 'string' || !/^SVO-[A-Za-z0-9_-]{43}$/.test(token)) throw unavailable()
  const invitation = (await db.query<Invitation>(`SELECT ${columns}, i.id AS "invitationId",
      i.recipient_email AS email, i.recipient_admin_id::text AS "recipientAdminId", i.code_hash AS "codeHash", i.expires_at AS "expiresAt",
      c.name AS "companyName", v.name AS "venueName"
    FROM admin_venue_contracts s JOIN admin_venue_invitations i ON i.contract_id=s.id
    JOIN admin_accounts issuer ON issuer.id=i.created_by AND issuer.active AND issuer.role='SUPER_ADMIN'
    JOIN venues v ON v.id=s.venue_id AND v.company_id=s.company_id AND v.active
      AND v.legacy_bar_id IS NOT DISTINCT FROM s.legacy_bar_id
    JOIN companies c ON c.id=v.company_id AND c.active
    WHERE i.token_hash=$1 AND i.revoked_at IS NULL AND i.accepted_at IS NULL AND i.expires_at>NOW()
      AND s.revoked_at IS NULL AND s.ends_at>NOW()
    ${lock ? 'FOR UPDATE OF s,i FOR SHARE OF v,c,issuer' : ''}`, [sha256(token)])).rows[0]
  if (!invitation) throw unavailable()
  return invitation
}

export async function previewVenueAccess(raw: unknown) {
  const {token} = fields(raw, ['token'])
  const {companyName, venueName, expiresAt, startsAt, endsAt, recipientAdminId} = await findInvitation(pool, token)
  return {invitation: {companyName, venueName, role: 'owner', status: 'active', expiresAt, startsAt, endsAt, requiresLogin: Boolean(recipientAdminId)}}
}

export async function acceptVenueAccess(current: AdminPrincipal | null, raw: unknown) {
  const body = fields(raw, current ? ['token','verificationCode'] : ['token', 'email', 'displayName', 'password', 'verificationCode', 'phone', 'telegram', 'vk'])
  return transaction(async client => {
    const row = await findInvitation(client, body.token, true)
    if (row.recipientAdminId && !current) throw new HttpError(401, 'VENUE_LOGIN_REQUIRED', 'Войдите в свою учётную запись владельца.')
    if (current && (current.role !== 'VENUE_ADMIN' || !current.venueOwner || current.id !== row.recipientAdminId)) {
      throw new HttpError(403, 'VENUE_ACCOUNT_MISMATCH', 'Приглашение предназначено для другой учётной записи.')
    }
    const email = emailOf(current ? current.email : body.email)
    if (email !== row.email || typeof body.verificationCode !== 'string' ||
        !safeEqual(row.codeHash, codeHash(String(body.token), body.verificationCode))) {
      throw new HttpError(403, 'VENUE_RECIPIENT_INVALID', 'Проверьте email получателя и код подтверждения.')
    }
    let admin = current
    if (!admin) {
      const displayName = typeof body.displayName === 'string' ? body.displayName.trim() : ''
      if (!displayName || displayName.length > 80 || /\p{Cc}/u.test(displayName) || typeof body.password !== 'string') throw invalid()
      const phone = contact(body.phone, /^\+?[\d ().-]{7,24}$/)?.replace(/[ ().-]/g, '') ?? null
      if (phone !== null && !/^\+?\d{7,15}$/.test(phone)) throw new HttpError(400, 'VENUE_PHONE_INVALID', 'Проверьте номер телефона.')
      const telegram = contact(body.telegram, /^@?[a-z0-9_]{4,32}$/i)
      const vk = contact(body.vk, /^@?[a-z0-9_][a-z0-9_.-]{2,63}$/i)
      const account = (await client.query<{id: string}>(`INSERT INTO admin_accounts(email,display_name,role,password_hash)
        VALUES ($1,$2,'VENUE_ADMIN',$3) ON CONFLICT DO NOTHING RETURNING id::text`,
      [email, displayName, hashPassword(body.password)])).rows[0]
      if (!account) throw collision()
      if (phone || telegram || vk) await client.query(`INSERT INTO admin_venue_owner_contacts(admin_id,phone,telegram,vk)
        VALUES ($1,$2,$3,$4)`, [account.id, phone, telegram, vk])
      admin = {id: account.id, email, displayName, role: 'VENUE_ADMIN', venueOwner: true}
    }
    const claimed = await client.query(`UPDATE admin_venue_invitations SET accepted_at=NOW(), admin_id=$2
      WHERE id=$1 AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at>clock_timestamp()`,
    [row.invitationId, admin.id])
    if (!claimed.rowCount) throw unavailable()
    await recordAudit({admin, scope: scope(row), action: 'venue.invite_accept', entityType: 'venue_invitation',
      entityId: row.invitationId, after: {contractId: row.id}}, client)
    return {accepted: true, companyId: row.companyId, venueId: row.venueId, draftId: null, role: 'owner', admin}
  })
}

export async function changeVenueAccess(admin: AdminPrincipal, id: string, action: string, raw: unknown) {
  requireSuperAdmin(admin)
  enabled()
  const body = fields(raw, action === 'renew' ? ['endsAt'] : [])
  if (!/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(id)) throw invalid()
  return transaction(async client => {
    const individual = action === 'revoke-invitation'
    const row = (await client.query<Contract>(`SELECT ${columns} FROM admin_venue_contracts s
      WHERE s.revoked_at IS NULL AND s.id=${individual ? '(SELECT contract_id FROM admin_venue_invitations WHERE id=$1)' : '$1'}
      FOR UPDATE`, [id])).rows[0]
    if (!row) throw new HttpError(404, 'VENUE_CONTRACT_NOT_FOUND', 'Договор не найден или уже отозван.')
    if (action === 'renew') {
      const updated = await client.query(`UPDATE admin_venue_contracts SET ends_at=$2::timestamptz
        WHERE id=$1 AND $2::timestamptz>GREATEST(ends_at,NOW())`, [id, moscowTime(body.endsAt)])
      if (!updated.rowCount) throw new HttpError(400, 'VENUE_RENEW_INVALID', 'Укажите дату позже текущего окончания договора и сегодняшнего дня.')
      await recordAudit({admin, scope: scope(row), action: 'venue.contract_renew', entityType: 'venue_contract',
        entityId: id, before: {endsAt: row.endsAt}, after: {endsAt: moscowTime(body.endsAt)}}, client)
    } else {
      if (!individual && action !== 'revoke') throw invalid()
      if (!individual) await client.query('UPDATE admin_venue_contracts SET revoked_at=NOW() WHERE id=$1', [id])
      const grants = await client.query<{admin_id: string | null}>(`UPDATE admin_venue_invitations SET revoked_at=NOW()
        WHERE ${individual ? 'id' : 'contract_id'}=$1 AND revoked_at IS NULL RETURNING admin_id::text`, [id])
      const accounts = grants.rows.map(grant => grant.admin_id).filter(Boolean)
      if (accounts.length) await client.query(`DELETE FROM admin_sessions session
        WHERE session.admin_id=ANY($1::bigint[]) AND NOT EXISTS (
          SELECT 1 FROM admin_venue_invitations i JOIN admin_active_venue_contracts s ON s.id=i.contract_id
          JOIN venues v ON v.id=s.venue_id AND v.active JOIN companies c ON c.id=s.company_id AND c.active
          WHERE i.admin_id=session.admin_id AND i.revoked_at IS NULL AND i.accepted_at IS NOT NULL
        )`, [accounts])
      await recordAudit({admin, scope: scope(row), action: individual ? 'venue.invite_revoke' : 'venue.contract_revoke',
        entityType: individual ? 'venue_invitation' : 'venue_contract', entityId: id,
        after: {revoked: true, contractId: row.id, affectedAccounts: accounts.length}}, client)
    }
    return {ok: true}
  })
}
