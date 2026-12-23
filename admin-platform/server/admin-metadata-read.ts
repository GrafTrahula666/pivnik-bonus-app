import { pool, readPool } from './db.js'
import { config } from './config.js'
import type { VenueScope } from './types.js'

function boundedLimit(value:unknown,fallback=100,minimum=1,maximum=200):number{
  const parsed=Number(value)
  if(!Number.isFinite(parsed)) return fallback
  return Math.min(maximum,Math.max(minimum,Math.trunc(parsed)))
}

const unavailable=(reason:string)=>({value:null,available:false,reason})
const noActivity='В production БД нет отдельного события открытия приложения/визита; метрика не вычисляется по косвенным признакам.'

export async function getAdminAudit(scope:VenueScope|null,limit=100,sort='date',direction='desc'){
  const safeLimit=boundedLimit(limit)
  const order = direction === 'asc' ? 'ASC' : 'DESC'
  const orderBy = ({
    date: 'al.created_at',
    admin: "LOWER(COALESCE(aa.display_name,aa.email,'system'))",
    role: 'al.admin_role',
    company: 'c.name',
    venue: 'v.name',
    action: 'al.action',
    object: 'al.entity_type',
    reason: 'al.reason',
  } as Record<string,string>)[sort] || 'al.created_at'
  const params:Array<string|number>=[safeLimit]
  let tenantClause=''
  if(scope){
    params.push(scope.companyId,scope.id)
    tenantClause='WHERE al.company_id=$2::bigint AND al.venue_id=$3::bigint'
  }
  const result=await pool.query(
    `SELECT
       al.id::text,al.action,al.entity_type,al.entity_id,
       al.before_value,al.after_value,al.reason,al.admin_role,al.metadata,al.created_at,
       aa.display_name AS admin_name,aa.email AS admin_email,
       c.name AS company_name,v.name AS venue_name
     FROM admin_audit_log al
     LEFT JOIN admin_accounts aa ON aa.id=al.admin_id
     LEFT JOIN companies c ON c.id=al.company_id
     LEFT JOIN venues v ON v.id=al.venue_id
     ${tenantClause}
     ORDER BY ${orderBy} ${order} NULLS LAST, al.id DESC
     LIMIT $1`,
    params,
  )
  return {rows:result.rows}
}

export async function getAdminPlatformSummary(){
  const metadata=await pool.query<{
    company_id:string
    company_code:string
    company_name:string
    venue_id:string|null
    venue_code:string|null
    venue_name:string|null
    legacy_bar_id:string|null
  }>(
    `SELECT
       c.id::text AS company_id,c.code AS company_code,c.name AS company_name,
       v.id::text AS venue_id,v.code AS venue_code,v.name AS venue_name,v.legacy_bar_id::text
     FROM companies c
     LEFT JOIN venues v ON v.company_id=c.id AND v.active=TRUE
     WHERE c.active=TRUE
     ORDER BY c.name,v.name`,
  )
  const owners=await pool.query(`WITH assigned AS (
      SELECT aca.admin_id,v.id AS venue_id FROM admin_company_access aca
      JOIN venues v ON v.company_id=aca.company_id
      WHERE aca.access_kind='owner'
      ${config.enableVenueAccess ? `AND NOT EXISTS (SELECT 1 FROM admin_venue_invitations i WHERE i.admin_id=aca.admin_id)
        AND (NOT EXISTS (SELECT 1 FROM admin_venue_contracts s WHERE s.venue_id=v.id)
          OR EXISTS (SELECT 1 FROM admin_active_venue_contracts s WHERE s.venue_id=v.id))
      UNION ALL
      SELECT i.admin_id,s.venue_id FROM admin_venue_invitations i
        JOIN admin_active_venue_contracts s ON s.id=i.contract_id
        WHERE i.accepted_at IS NOT NULL AND i.revoked_at IS NULL` : ''}
    )
    SELECT a.id::text, a.display_name AS "displayName", a.email,
      ${config.enableVenueAccess ? 'contact.phone,contact.telegram,contact.vk,' : ''}
      array_agg(v.id::text ORDER BY c.name,v.name) AS "venueIds"
    FROM assigned JOIN admin_accounts a ON a.id=assigned.admin_id
    JOIN venues v ON v.id=assigned.venue_id AND v.active
    JOIN companies c ON c.id=v.company_id AND c.active
    ${config.enableVenueAccess ? 'LEFT JOIN admin_venue_owner_contacts contact ON contact.admin_id=a.id' : ''}
    WHERE a.active AND a.role='VENUE_ADMIN' AND a.id::text<>$1
    GROUP BY a.id ${config.enableVenueAccess ? ',contact.admin_id' : ''}
    ORDER BY a.display_name,a.id`,[config.readonlyDirectorId])
  const barIds=[...new Set(metadata.rows.map(row=>row.legacy_bar_id).filter((id):id is string=>Boolean(id)))]
  const counts=new Map<string,number>()
  let totalGuests=0
  if(barIds.length){
    const production=await readPool.query<{bar_id:string|null;customers:string}>(
      `SELECT bc.bar_id::text AS bar_id,COUNT(DISTINCT u.id)::bigint::text AS customers
       FROM bar_customers bc
       JOIN users u ON u.id=bc.user_id
       WHERE bc.bar_id=ANY($1::bigint[])
         AND bc.status='active'
         AND u.merged_into_user_id IS NULL
         AND u.deleted_at IS NULL
         AND u.role='client'
       GROUP BY GROUPING SETS ((bc.bar_id),())`,
      [barIds],
    )
    for(const row of production.rows){
      if(row.bar_id===null)totalGuests=Number(row.customers)
      else counts.set(row.bar_id,Number(row.customers))
    }
  }
  return {
    owners:owners.rows,totalGuests,
    companies:metadata.rows.map(row=>({...row,customers:row.legacy_bar_id?counts.get(row.legacy_bar_id)||0:0})),
    metrics:{
      dau:unavailable(noActivity),
      wau:unavailable(noActivity),
      mau:unavailable(noActivity),
    },
  }
}
