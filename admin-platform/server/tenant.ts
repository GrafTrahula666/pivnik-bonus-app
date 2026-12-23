import type { QueryResultRow } from 'pg'
import { pool } from './db.js'
import { config } from './config.js'
import { HttpError, type AdminPrincipal, type VenueScope } from './types.js'

interface VenueScopeRow extends QueryResultRow {
  id: string
  company_id: string
  company_code: string
  company_name: string
  code: string
  name: string
  address: string | null
  legacy_bar_id: string | null
  access_kind?: string
  service_ends_at?: string
}

// Never broaden a personal grant via a company membership. The venue, company
// and original bar binding must still match on each request.
function ownerJoin(actor: '$1' | '$2') {
  return `JOIN admin_active_venue_contracts service ON service.venue_id=v.id AND service.company_id=v.company_id
    JOIN admin_venue_invitations grant_row ON grant_row.contract_id=service.id
      AND grant_row.admin_id=${actor}::bigint AND grant_row.accepted_at IS NOT NULL AND grant_row.revoked_at IS NULL`
}

function serviceClause(admin: AdminPrincipal) {
  if (!config.enableVenueAccess || admin.role === 'SUPER_ADMIN' || admin.venueOwner) return ''
  return `AND (NOT EXISTS (SELECT 1 FROM admin_venue_contracts s WHERE s.venue_id=v.id)
    OR EXISTS (SELECT 1 FROM admin_active_venue_contracts s WHERE s.venue_id=v.id))`
}

// The existing admin_company_access owner/trusted distinction is also the
// authorization boundary for a trusted marketing director. Fail closed.
export function trustedDirectorCanWrite(method: string, resource: string, child: string, grandchild: string): boolean {
  if (method === 'POST' && resource === 'broadcast' && !child) return true
  if (resource === 'app' && child === 'promotions') {
    return (method === 'POST' && !grandchild) || (method === 'PUT' && Boolean(grandchild))
  }
  if (method === 'PUT' && resource === 'promotions' && child === 'manage' && !grandchild) return true
  return false
}

export function trustedDirectorCanRead(resource: string, child: string, grandchild: string): boolean {
  if (resource === 'clients') return !grandchild || grandchild === 'rewards'
  if (resource === 'broadcast') return !child || (child === 'preview' && !grandchild)
  if (resource === 'app') return child === 'promotions' && !grandchild
  if (resource === 'promotions' && child === 'manage' && !grandchild) return true
  return !child && !grandchild && ['dashboard', 'pos', 'operations', 'achievements', 'wheel', 'shop', 'promotions', 'capabilities', 'audit'].includes(resource)
}

// No company-level grant is required or permitted when provisioning this account.
// Without this configuration (including on rollback) a standalone account sees no venues.
export function isReadonlyDirector(admin: AdminPrincipal): boolean {
  return Boolean(config.readonlyDirectorId) && admin.id === config.readonlyDirectorId
}

export function readonlyDirectorCanAccessVenue(admin: AdminPrincipal, scope: VenueScope): boolean {
  return isReadonlyDirector(admin) && admin.role === 'VENUE_ADMIN' && scope.id === config.readonlyDirectorVenueId
    && scope.companyCode === 'pivnik' && scope.code === 'pivnik'
}

export function scopedDirectorCanMarket(method: string, resource: string, child: string, grandchild: string): boolean {
  return (method === 'POST' && resource === 'broadcast' && !child && !grandchild)
    || (method === 'PUT' && resource === 'app' && child === 'promotions' && /^[1-9]\d{0,18}$/.test(grandchild))
}

export async function requireVenueAccess(
  admin: AdminPrincipal, scope: VenueScope, method: string,
  resource: string, child: string, grandchild: string,
): Promise<void> {
  if (isReadonlyDirector(admin)) {
    if (readonlyDirectorCanAccessVenue(admin, scope) && (method === 'GET' || scopedDirectorCanMarket(method, resource, child, grandchild))) return
    throw new HttpError(403, 'DIRECTOR_READ_ONLY', 'Эта операция недоступна директору «Пивника».')
  }
  if (admin.role === 'SUPER_ADMIN') return
  if (admin.venueOwner) {
    // The guest app adapters operate on one legacy application. Other venues
    // can use only their own CRM settings and location-bound sales report.
    const linked = scope.companyCode === 'pivnik' && scope.code === 'pivnik' && scope.legacyBarId
    const local = ['pos', 'audit', 'capabilities'].includes(resource)
      || (child === 'manage' && ['branding', 'features', 'loyalty', 'shop', 'promotions'].includes(resource))
    const app = ['dashboard', 'clients', 'operations', 'achievements', 'wheel', 'shop', 'promotions', 'app', 'broadcast'].includes(resource)
    if (scope.accessKind === 'owner' && (local || (linked && app))) return
    throw new HttpError(403, 'VENUE_RESOURCE_FORBIDDEN', 'Раздел не подключён для этой точки.')
  }
  const result = await pool.query<{access_kind:string}>(
    'SELECT access_kind FROM admin_company_access WHERE admin_id=$1::bigint AND company_id=$2::bigint',
    [admin.id, scope.companyId],
  )
  const accessKind = result.rows[0]?.access_kind
  if (accessKind === 'owner') return
  if (accessKind === 'trusted' && (method === 'GET'
    ? trustedDirectorCanRead(resource, child, grandchild)
    : trustedDirectorCanWrite(method, resource, child, grandchild))) return
  if (method === 'GET') throw new HttpError(403, 'DIRECTOR_READ_FORBIDDEN', 'У этой учётной записи нет доступа к данному разделу.')
  throw new HttpError(403, 'DIRECTOR_WRITE_FORBIDDEN', 'У этой учётной записи нет прав на изменение данного раздела.')
}

export function parsePositiveId(raw: string, fieldName = 'id'): string {
  const value = String(raw || '').trim()
  if (!/^[1-9]\d{0,18}$/.test(value) || BigInt(value) > 9223372036854775807n) {
    throw new HttpError(400, 'INVALID_ID', `Некорректный ${fieldName}.`)
  }
  return value
}

export function buildVenueScopeQuery(
  admin: AdminPrincipal,
  rawVenueId: string,
): { text: string; params: string[] } {
  const venueId = parsePositiveId(rawVenueId, 'venue_id')
  const params: string[] = [venueId]
  let accessClause = ''
  if (isReadonlyDirector(admin)) {
    if (admin.role !== 'VENUE_ADMIN' || venueId !== config.readonlyDirectorVenueId) {
      throw new HttpError(404, 'VENUE_NOT_FOUND', 'Заведение не найдено или недоступно.')
    }
    accessClause = " AND c.code = 'pivnik' AND v.code = 'pivnik'"
  } else if (admin.venueOwner) {
    params.push(admin.id)
  } else if (admin.role !== 'SUPER_ADMIN') {
    params.push(admin.id)
    accessClause = `
      AND EXISTS (
        SELECT 1
        FROM admin_company_access aca
        WHERE aca.company_id = v.company_id
          AND aca.admin_id = $2::bigint
      )`
  }
  return {
    text: `SELECT
       v.id::text,
       v.company_id::text,
       c.code AS company_code,
       c.name AS company_name,
       v.code,
       v.name,
       v.address,
       v.legacy_bar_id::text
     FROM venues v
     JOIN companies c ON c.id = v.company_id
     ${admin.venueOwner ? ownerJoin('$2') : ''}
     WHERE v.id = $1::bigint
       AND v.active = TRUE
       AND c.active = TRUE
       ${accessClause}
       ${serviceClause(admin)}
     LIMIT 1`,
    params,
  }
}

export async function resolveVenueScope(
  admin: AdminPrincipal,
  rawVenueId: string,
): Promise<VenueScope> {
  const statement = buildVenueScopeQuery(admin, rawVenueId)
  const result = await pool.query<VenueScopeRow>(
    statement.text,
    statement.params,
  )

  const row = result.rows[0]
  if (!row) {
    throw new HttpError(404, 'VENUE_NOT_FOUND', 'Заведение не найдено или недоступно.')
  }
  return {
    id: row.id,
    companyId: row.company_id,
    companyCode: row.company_code,
    companyName: row.company_name,
    code: row.code,
    name: row.name,
    address: row.address,
    legacyBarId: row.legacy_bar_id,
    ...(admin.venueOwner ? {accessKind:'owner' as const} : {}),
    ...(isReadonlyDirector(admin) ? {accessKind:'viewer' as const} : {}),
  }
}

export async function listAuthorizedVenues(admin: AdminPrincipal): Promise<VenueScope[]> {
  if (isReadonlyDirector(admin)) {
    if (!config.readonlyDirectorVenueId) return []
    try { return [await resolveVenueScope(admin, config.readonlyDirectorVenueId)] }
    catch (error) { if (error instanceof HttpError && error.statusCode === 404) return []; throw error }
  }
  const params: string[] = []
  let accessClause = ''
  if (admin.venueOwner) {
    params.push(admin.id)
    accessClause = ownerJoin('$1')
  } else if (admin.role !== 'SUPER_ADMIN') {
    params.push(admin.id)
    accessClause = `
      JOIN admin_company_access aca
        ON aca.company_id = v.company_id
       AND aca.admin_id = $1::bigint`
  }
  const result = await pool.query<VenueScopeRow>(
    `SELECT
       v.id::text,
       v.company_id::text,
       c.code AS company_code,
       c.name AS company_name,
       v.code,
       v.name,
       v.address,
       v.legacy_bar_id::text,
       ${admin.venueOwner ? 'service.ends_at::text AS service_ends_at,' : ''}
       ${admin.role === 'SUPER_ADMIN' || admin.venueOwner ? "'owner'" : 'aca.access_kind'} AS access_kind
     FROM venues v
     JOIN companies c ON c.id = v.company_id
     ${accessClause}
     WHERE v.active = TRUE AND c.active = TRUE
     ${serviceClause(admin)}
     ORDER BY c.name, v.name`,
    params,
  )
  return result.rows.map((row) => ({
    id: row.id,
    companyId: row.company_id,
    companyCode: row.company_code,
    companyName: row.company_name,
    code: row.code,
    name: row.name,
    address: row.address,
    legacyBarId: row.legacy_bar_id,
    accessKind: row.access_kind === 'owner' ? 'owner' : 'trusted',
    ...(row.service_ends_at ? {serviceEndsAt:row.service_ends_at} : {}),
  }))
}

export function requireSuperAdmin(admin: AdminPrincipal): void {
  if (admin.role !== 'SUPER_ADMIN') {
    throw new HttpError(403, 'SUPER_ADMIN_REQUIRED', 'Доступно только SUPER ADMIN.')
  }
}

export function assertScopedUserVenue(
  expectedLegacyBarId: string | null,
  actualBarId: string | null,
): void {
  if (!expectedLegacyBarId || !actualBarId || expectedLegacyBarId !== actualBarId) {
    throw new HttpError(404, 'CUSTOMER_NOT_FOUND', 'Клиент не найден в этом заведении.')
  }
}
