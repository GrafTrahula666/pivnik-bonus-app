// @vitest-environment node
import http from 'node:http'
import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'
import { afterAll,afterEach,beforeAll,describe,expect,it,vi } from 'vitest'

const state=vi.hoisted(()=>({db:null as PGlite|null,failAudit:false}))
vi.mock('../db.js',()=>{
  const query=async(text:string,params?:unknown[])=>{
    if(state.failAudit&&text.startsWith('INSERT INTO admin_audit_log'))throw new Error('Synthetic sensitive store failure')
    const result=await state.db!.query(text,params)
    return {...result,rowCount:result.rows.length||result.affectedRows||0}
  }
  const pool={query,connect:async()=>({query,release(){}})}
  return {pool,readPool:pool,writePool:null,tableExists:async()=>false,productionTableExists:async()=>false}
})

describe('invitations: signed Admin sessions, actual HTTP router and canonical SQL',()=>{
  let server:http.Server,origin='',publicOrigin=''
  const sessions=new Map<string,{cookie:string;csrf:string}>()
  let password='',config:typeof import('../config.js').config
  const companyId='10'
  const base='/api/admin/onboarding/invitations'
  const key=()=>crypto.randomUUID()
  const command=(extra:Record<string,unknown>={})=>({requestKey:key(),companyId,venueId:null,role:'manager',expiresInHours:24,...extra})
  async function request(who:string|null,method:string,path:string,body?:unknown,csrf=true,requestOrigin?:string){
    const session=who?sessions.get(who):undefined
    return fetch(origin+path,{method,headers:{origin:requestOrigin??publicOrigin,'content-type':'application/json',
      ...(session?{cookie:session.cookie,...(csrf?{'x-csrf-token':session.csrf}:{})}:{}),
    },...(body===undefined?{}:{body:JSON.stringify(body)})})
  }
  async function invite(extra:Record<string,unknown>={}){
    const response=await request('owner','POST',base,command(extra))
    expect(response.status).toBe(200)
    return await response.json() as {invitation:{id:string};token:string;linkPath:string}
  }
  beforeAll(async()=>{
    process.env.ADMIN_ENABLE_WRITES='true';process.env.ADMIN_ENABLE_ONBOARDING_DRAFTS='true'
    process.env.ADMIN_ENABLE_ONBOARDING_INVITATIONS='true';process.env.ADMIN_CSRF_SECRET='synthetic-invitation-csrf-secret-1234567890'
    process.env.ADMIN_ENABLE_ONBOARDING_INTEGRATIONS='true'
    process.env.ADMIN_ONBOARDING_SECRET_ACTIVE_KEY_ID='invitation-fixture'
    process.env.ADMIN_ONBOARDING_SECRET_KEYRING=JSON.stringify({'invitation-fixture':Buffer.alloc(32,8).toString('base64')})
    process.env.ADMIN_PUBLIC_ORIGIN='https://invitations.fixture.invalid'
    const fixture=await import('./onboarding-fixture.js');password=fixture.fixturePassword;state.db=await fixture.onboardingFixture()
    config=(await import('../config.js')).config;publicOrigin=config.publicOrigin
    const {handleApi,sendApiError}=await import('../router.js')
    server=http.createServer((req,res)=>{void handleApi(req,res,new URL(req.url!,origin)).catch(error=>sendApiError(res,error,req))})
    await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve))
    origin=`http://127.0.0.1:${(server.address() as import('node:net').AddressInfo).port}`
    for(const who of ['root','other-root','owner','trusted']){
      const response=await request(null,'POST','/api/admin/auth/login',{email:who+'@fixture.invalid',password})
      expect(response.status).toBe(200)
      const body=await response.json() as {csrfToken:string}
      sessions.set(who,{cookie:response.headers.get('set-cookie')!.split(';')[0]!,csrf:body.csrfToken})
    }
  },30_000)
  // These tests cover invitation semantics, not HTTP rate limiting. Keep each
  // scenario's request budget independent, as in the other onboarding suites.
  afterEach(async()=>{
    const {__resetRateLimitBucketsForTests}=await import('../security.js')
    __resetRateLimitBucketsForTests()
  })
  afterAll(async()=>{if(server)await new Promise<void>(resolve=>server.close(()=>resolve()));await state.db?.close()})

  describe('operational venue access',()=>{
    let onboardingDb:PGlite
    const access='/api/admin/venue-access'
    const target='/api/admin/venues/1'
    const today=new Date(Date.now()+3*3600_000).toISOString().slice(0,10)+'T00:00'
    const input={companyId:'1',venueId:'1',email:'buyer@fixture.invalid',startsAt:today,dataConfirmed:true}
    beforeAll(async()=>{
      // Keep the original account sessions, isolate the extended CRM schema and new owners.
      onboardingDb=state.db!
      state.db=new PGlite({loadDataDir:await onboardingDb.dumpDataDir('none')})
      config.enableVenueAccess=true
      await state.db!.exec(`INSERT INTO venues(company_id,code,name) VALUES(1,'neighbor','Соседняя');
        CREATE TABLE promotions(id BIGSERIAL PRIMARY KEY,code TEXT,title TEXT,description TEXT,badge TEXT,
          image_src TEXT,active BOOLEAN,sort_order INT,updated_at TIMESTAMPTZ DEFAULT NOW());
        INSERT INTO promotions(title) VALUES('Акция бара')`)
      const {platformContactsFixture}=await import('./onboarding-fixture.js')
      await platformContactsFixture(state.db!)
    })
    afterAll(async()=>{
      config.enableVenueAccess=false
      if(state.db!==onboardingDb)await state.db?.close()
      state.db=onboardingDb
    })
    async function issue(body:unknown){
      const response=await request('root','POST',access,body)
      expect(response.status).toBe(200)
      const data=await response.json()
      return {...data,token:data.linkPath.split('=')[1]}
    }
    async function accept(link:{token:string;verificationCode:string},email:string,contacts:Record<string,string>={}){
      const accepted=await request(null,'POST',base+'/accept',{email,displayName:'Владелец',password,token:link.token,verificationCode:link.verificationCode,...contacts})
      expect(accepted.status).toBe(200)
      const result=await accepted.json()
      expect(result.admin).toMatchObject({role:'VENUE_ADMIN',venueOwner:true})
      sessions.set(email,{cookie:accepted.headers.get('set-cookie')!.split(';')[0]!,csrf:result.csrfToken})
      return result.admin.id
    }

    it('only reports a healthy deployment when the enabled venue schema is available',async()=>{
      await state.db!.exec('BEGIN; ALTER TABLE admin_venue_invitations RENAME TO missing_invitations')
      try{
        expect((await request(null,'GET','/api/admin/health')).status).toBe(503)
      }finally{await state.db!.exec('ROLLBACK')}
      expect((await request(null,'GET','/api/admin/health')).status).toBe(200)
    })

    it('requires platform authority, CSRF, a verified transfer and a new recipient, including collisions after issue',async()=>{
      const snapshot=async()=> (await state.db!.query('SELECT id,email,role,password_hash FROM admin_accounts ORDER BY id')).rows
      const before=await snapshot()
      expect((await request('owner','POST',access,input)).status).toBe(403)
      expect((await request('root','POST',access,input,false)).status).toBe(403)
      expect((await request('root','POST',access,{...input,companyId:'10'})).status).toBe(404)
      expect((await request('root','POST',access,{...input,role:'SUPER_ADMIN'})).status).toBe(400)
      expect((await request('root','POST',access,{...input,dataConfirmed:false})).status).toBe(400)
      expect((await request('root','POST',access,{...input,email:' ROOT@fixture.invalid '})).status).toBe(409)
      expect(await snapshot()).toEqual(before)
      const email='conflict@fixture.invalid'
      const link=await issue({...input,companyId:'20',venueId:'4',email})
      await state.db!.query("INSERT INTO admin_accounts(email,display_name,role,password_hash) VALUES($1,'Другой','VENUE_ADMIN','same')",[email])
      const existing=await snapshot()
      expect((await request(null,'POST',base+'/accept',{token:link.token,verificationCode:link.verificationCode,email,password,displayName:'Новое'})).status).toBe(409)
      expect(await snapshot()).toEqual(existing)
      await state.db!.query("UPDATE admin_venue_invitations SET expires_at=NOW()-INTERVAL '1 second' WHERE id=$1",[link.id])
      expect((await request(null,'POST',base+'/accept',{token:link.token,verificationCode:link.verificationCode,email,password,displayName:'Имя'})).status).toBe(410)
    })

    it('separates acceptance from activation, limits existing company accounts and isolates the guest application',async()=>{
      const email='north@fixture.invalid'
      const startsAt=new Date(Date.now()+86400000*2).toISOString().slice(0,10)+'T12:30'
      const link=await issue({...input,companyId:'10',venueId:'2',startsAt,email})
      expect(link.contract.startsAt).toBe(new Date(startsAt+'+03:00').toISOString())
      expect((await state.db!.query("SELECT 1 FROM admin_venue_contracts WHERE id=$1 AND ends_at=starts_at+INTERVAL '1 year'",[link.contract.id])).rows).toHaveLength(1)
      await accept(link,email)
      const settings='/api/admin/venues/2/branding/manage'
      for(const actor of [email,'owner','trusted'])expect((await request(actor,'GET',settings)).status).toBe(404)
      expect((await request('owner','GET','/api/admin/venues/3/branding/manage')).status).toBe(200)
      expect((await request('root','GET',settings)).status).toBe(200)
      await state.db!.query("UPDATE admin_venue_contracts SET starts_at=NOW() WHERE id=$1",[link.contract.id])
      for(const actor of [email,'owner'])expect((await request(actor,'GET',settings)).status).toBe(200)
      expect((await request('trusted','GET',settings)).status).toBe(403)
      for(const path of ['app/design','app/promotions','broadcast']){
        expect((await request(email,'GET','/api/admin/venues/2/'+path)).status).toBe(403)
      }
      const pending=await issue({companyId:'10',venueId:'2',contractId:link.contract.id,email:'pending@fixture.invalid',dataConfirmed:true})
      expect((await request('root','POST',access+'/'+pending.id+'/revoke-invitation',{})).status).toBe(200)
      expect((await request(null,'POST',base+'/preview',{token:pending.token})).status).toBe(410)
      expect((await request('root','POST',access+'/'+link.contract.id+'/revoke',{})).status).toBe(200)
      expect((await request('owner','GET',settings)).status).toBe(404)
      expect((await request('owner','GET','/api/admin/venues/3/branding/manage')).status).toBe(200)
    })

    it('adds a second venue to the signed-in owner without replacing credentials or coupling the two contracts',async()=>{
      const email='two-bars@fixture.invalid', stranger='other-buyer@fixture.invalid'
      const bars=await state.db!.query<{id:string}>(`INSERT INTO venues(company_id,code,name) VALUES
        (10,'first-bar','Первый бар'),(20,'second-bar','Второй бар') RETURNING id::text`)
      const first=bars.rows[0]!.id,second=bars.rows[1]!.id
      const firstLink=await issue({...input,companyId:'10',venueId:first,email})
      const recipientAdminId=await accept(firstLink,email,{phone:'+7 (000) 000-00-02',telegram:'@fixture_owner',vk:'fixture_vk'})
      await accept(await issue({companyId:'10',venueId:first,contractId:firstLink.contract.id,email:stranger,dataConfirmed:true}),stranger)
      const profile=async()=> (await state.db!.query('SELECT id,email,display_name,role,password_hash FROM admin_accounts WHERE email=$1',[email])).rows
      const original=await profile()
      const grant={...input,companyId:'20',venueId:second,email,recipientAdminId}
      const list=async()=> (await (await request(email,'GET','/api/admin/venues')).json()).venues.map((v:{id:string})=>v.id)
      const path=(venueId:string)=>'/api/admin/venues/'+venueId+'/branding/manage'
      const owners=(await (await request('root','GET',access)).json()).owners
      expect(owners).toContainEqual(expect.objectContaining({id:recipientAdminId,email}))
      expect(owners.map((o:{email:string})=>o.email)).not.toContain('root@fixture.invalid')
      expect((await request('root','POST',access,{...grant,recipientAdminId:undefined})).status).toBe(409)
      expect((await request('root','POST',access,{...grant,email:stranger})).status).toBe(403)
      expect((await request('root','POST',access,{...grant,recipientAdminId:'1',email:'root@fixture.invalid'})).status).toBe(403)
      const link=await issue(grant)
      const claim={token:link.token,verificationCode:link.verificationCode}
      const preview=await (await request(null,'POST',base+'/preview',{token:link.token})).json()
      expect(preview.invitation.requiresLogin).toBe(true)
      expect(JSON.stringify(preview)).not.toContain(email)
      expect((await request(null,'POST',base+'/accept',{...claim,email,displayName:'Другой',password})).status).toBe(401)
      expect((await request(stranger,'POST',base+'/accept',claim)).status).toBe(403)
      expect((await request(email,'POST',base+'/accept',claim,false)).status).toBe(403)
      expect((await request(email,'POST',base+'/accept',{...claim,verificationCode:'invalid'})).status).toBe(403)
      expect((await request(email,'POST',base+'/accept',{...claim,password:'replacement-password'})).status).toBe(400)
      expect(await list()).toEqual([first])
      expect((await request(email,'GET',path(second))).status).toBe(404)
      expect((await request(email,'POST',base+'/accept',claim)).status).toBe(200)
      expect((await request(email,'POST',base+'/accept',claim)).status).toBe(410)
      expect(await profile()).toEqual(original)
      expect((await request('root','POST',access,{...grant,startsAt:undefined,contractId:link.contract.id})).status).toBe(409)
      expect((await list()).sort()).toEqual([first,second].sort())
      const summary=await (await request('root','GET','/api/admin/platform')).json()
      expect(summary.owners.filter((owner:{id:string})=>owner.id===recipientAdminId)).toEqual([
        expect.objectContaining({email,phone:'+70000000002',telegram:'fixture_owner',vk:'fixture_vk',venueIds:expect.arrayContaining([first,second])})])
      expect(JSON.stringify(summary)).not.toContain('fixture_guest')
      expect(summary.totalGuests).toBe(2)
      const guest=await (await request('root','GET',target+'/clients/101')).json()
      expect(guest).toMatchObject({phone:'+70000000001',identities:[{provider:'telegram',provider_username:'fixture_guest'},{provider:'vk',provider_user_id:'201'}]})
      expect((await request('root','GET',target+'/clients/102')).status).toBe(404)
      expect((await request(email,'GET',target+'/clients/101')).status).toBe(404)
      for(const id of [first,second])expect((await request(email,'PUT',path(id),{phone:id})).status).toBe(200)
      for(const id of [first,second])expect(await (await request(email,'GET',path(id))).json()).toMatchObject({phone:id})
      expect((await request(stranger,'GET',path(second))).status).toBe(404)
      expect((await request(email,'GET',path('3'))).status).toBe(404)
      expect((await request(email,'GET','/api/admin/platform')).status).toBe(403)
      await state.db!.query("UPDATE admin_venue_contracts SET starts_at=NOW()-INTERVAL '1 year', ends_at=NOW() WHERE id=$1",[link.contract.id])
      expect(await list()).toEqual([first])
      expect((await request(email,'PUT',path(second),{phone:first})).status).toBe(404)
      const endsAt=new Date(Date.now()+86400000*366).toISOString().slice(0,16)
      expect((await request('root','POST',access+'/'+link.contract.id+'/renew',{endsAt})).status).toBe(200)
      expect(await (await request(email,'GET',path(second))).json()).toMatchObject({phone:second})
      expect((await request('root','POST',access+'/'+link.id+'/revoke-invitation',{})).status).toBe(200)
      expect(await list()).toEqual([first])
      const reissue=await issue({...grant,startsAt:undefined,contractId:link.contract.id})
      expect((await request(email,'POST',base+'/accept',{token:reissue.token,verificationCode:reissue.verificationCode})).status).toBe(200)
      expect((await request('root','POST',access+'/'+link.contract.id+'/revoke',{})).status).toBe(200)
      expect(await list()).toEqual([first])
      expect((await request(email,'GET',path(second))).status).toBe(404)
      expect((await request('root','POST',access+'/'+firstLink.contract.id+'/revoke',{})).status).toBe(200)
      expect((await request(email,'GET',path(first))).status).toBe(401)
    })

    it('redeems once, restricts the live CRM to the sold venue and enforces term, renewal and both revocations',async()=>{
      const link=await issue(input)
      const buyer=input.email
      const claim={token:link.token,verificationCode:link.verificationCode,email:buyer,password,displayName:'Владелец'}
      const preview=await request(null,'POST',base+'/preview',{token:link.token})
      expect(preview.status).toBe(200)
      const info=await preview.json()
      expect(info.invitation).toMatchObject({companyName:'ПИВНИК',venueName:'ПИВНИК',role:'owner'})
      expect(JSON.stringify(info)).not.toContain(buyer)
      expect((await request('root','POST',base+'/accept',claim)).status).toBe(403)
      expect((await request(null,'POST',base+'/accept',{...claim,role:'SUPER_ADMIN'})).status).toBe(400)
      expect((await request(null,'POST',base+'/accept',{...claim,email:'other@fixture.invalid'})).status).toBe(403)
      expect((await request(null,'POST',base+'/accept',{...claim,verificationCode:'wrong'})).status).toBe(403)
      const account=await accept(link,buyer.toUpperCase())
      sessions.set(buyer,sessions.get(buyer.toUpperCase())!)
      expect((await request(null,'POST',base+'/accept',claim)).status).toBe(410)
      expect((await request(null,'POST',base+'/preview',{token:link.token})).status).toBe(410)
      expect((await state.db!.query('SELECT 1 FROM admin_company_access WHERE admin_id=$1 UNION ALL SELECT 1 FROM admin_onboarding_access WHERE admin_id=$1',[account])).rows).toEqual([])
      const other='second@fixture.invalid'
      const otherLink=await issue({companyId:'1',venueId:'1',contractId:link.contract.id,email:other,dataConfirmed:true})
      await accept(otherLink,other)
      await state.db!.exec(`INSERT INTO venues(company_id,code,name) VALUES(1,'later','Будущая');
        UPDATE admin_venue_invitations SET expires_at=NOW()-INTERVAL '1 second' WHERE accepted_at IS NOT NULL`)
      const list=async(who:string)=>(await (await request(who,'GET','/api/admin/venues')).json()).venues
      expect(await list(buyer)).toEqual([expect.objectContaining({id:'1',accessKind:'owner'})])
      const all=await list('root')
      for(const venue of all.filter((v:{id:string})=>v.id!=='1')){
        for(const method of ['GET','PUT'])expect((await request(buyer,method,'/api/admin/venues/'+venue.id+'/branding/manage')).status).toBe(404)
      }
      for(const path of ['audit','platform','developer','onboarding/venues','onboarding/invitations','venue-access']){
        expect((await request(buyer,'GET','/api/admin/'+path)).status).toBe(403)
      }
      expect((await request(buyer,'POST',access+'/'+link.contract.id+'/renew',{})).status).toBe(403)
      expect((await request(buyer,'GET',target+'/app/promotions')).status).toBe(200)
      const guest=await request(buyer,'GET',target+'/clients/101')
      expect(guest.status).toBe(200)
      expect(await guest.json()).not.toHaveProperty('phone')
      const branding={legalName:'ООО Север',taxId:'0123456789',rules:'Только в этом баре'}
      const saved=await request(buyer,'PUT',target+'/branding/manage',{branding,phone:'000'})
      expect(await saved.json()).toMatchObject({branding,phone:'000'})
      expect(await (await request('root','GET','/api/admin/venues/2/branding/manage')).json()).toMatchObject({branding:{},phone:null})
      const contracts=await (await request('root','GET',access)).json()
      expect(JSON.stringify(contracts)).not.toContain(link.token)
      expect(contracts.invitations.filter((i:{contractId:string})=>i.contractId===link.contract.id)).toHaveLength(2)
      await state.db!.query(`UPDATE admin_venue_contracts SET starts_at=NOW()-INTERVAL '1 year',ends_at=NOW() WHERE id=$1`,[link.contract.id])
      for(const who of [buyer,other]){
        expect(await list(who)).toEqual([])
        expect((await request(who,'GET',target+'/app/promotions')).status).toBe(404)
        expect((await request(who,'PUT',target+'/branding/manage',{branding:{}})).status).toBe(404)
      }
      expect((await request('root','GET',target+'/app/promotions')).status).toBe(200)
      const path=access+'/'+link.contract.id
      expect((await request('root','POST',path+'/renew',{endsAt:today})).status).toBe(400)
      expect((await request('root','POST',path+'/renew',{endsAt:new Date(Date.now()+86400000*366).toISOString().slice(0,16)})).status).toBe(200)
      for(const who of [buyer,other])expect((await request(who,'GET',target+'/app/promotions')).status).toBe(200)
      expect((await request('root','POST',access+'/'+link.id+'/revoke-invitation',{})).status).toBe(200)
      expect((await request(buyer,'GET',target+'/app/promotions')).status).toBe(401)
      expect((await request(other,'GET',target+'/app/promotions')).status).toBe(200)
      expect((await request('root','POST',path+'/revoke',{})).status).toBe(200)
      expect((await request(other,'GET',target+'/app/promotions')).status).toBe(401)
      expect((await request('root','GET',target+'/app/promotions')).status).toBe(200)
      const log=(await state.db!.query("SELECT * FROM admin_audit_log WHERE action LIKE 'venue.%'")).rows
      expect(log.map(entry=>entry.action)).toEqual(expect.arrayContaining(['venue.invite_accept','venue.contract_renew','venue.invite_revoke','venue.contract_revoke']))
      expect(JSON.stringify(log)).not.toContain(link.token)
      expect(JSON.stringify(log)).not.toContain(link.verificationCode)
    })
  })

  it('manual migration is additive and repeatable without touching PIVNIK rows',async()=>{
    const before=await state.db!.query('SELECT * FROM wallets UNION ALL SELECT id,amount FROM transactions')
    const sql=await fs.readFile(new URL('../../admin-migrations/011_onboarding_invitation_access.sql',import.meta.url),'utf8')
    expect(sql).not.toMatch(/(?:^|\n)\s*(?:INSERT|UPDATE|DELETE|TRUNCATE|DROP)\b/i)
    expect(sql).not.toMatch(/ALTER TABLE\s+(?:users|wallets|purchases)/i)
    await state.db!.exec(sql)
    expect(await state.db!.query('SELECT * FROM wallets UNION ALL SELECT id,amount FROM transactions')).toEqual(before)
  })
  it('owner gets a stable replayable link; server rejects changed payload, foreign scope and missing CSRF',async()=>{
    const body=command()
    const created=await request('owner','POST',base,body)
    const first=await created.json() as {token:string;invitation:{id:string};linkPath:string}
    expect(created.status).toBe(200);expect(first.token).toMatch(/^SVI-/);expect(first.linkPath).toContain('#invite=')
    const repeat=await request('owner','POST',base,body)
    expect(repeat.status).toBe(200);expect(await repeat.json()).toEqual(first)
    expect((await request('owner','POST',base,{...body,role:'owner'})).status).toBe(409)
    expect((await request('owner','POST',base,command({companyId:'20'}))).status).toBe(403)
    expect((await request('trusted','POST',base,command())).status).toBe(403)
    expect((await request('owner','POST',base,command(),false)).status).toBe(403)
    expect((await request('owner','POST',base,command(),true,'https://foreign.invalid')).status).toBe(403)
    expect((await request('owner','POST',base,command({tenantId:'20'}))).status).toBe(400)
    expect((await request(null,'POST','/api/admin/onboarding/invite/claim',{token:first.token,email:'legacy@fixture.invalid',displayName:'Legacy',password})).status).toBe(410)
    const listed=await request('owner','GET',base);const list=await listed.json()
    expect(JSON.stringify(list)).not.toContain(first.token);expect(JSON.stringify(list)).not.toContain('token_hash')
    const logs=await state.db!.query<{metadata:unknown}>('SELECT metadata FROM admin_audit_log')
    expect(JSON.stringify(logs.rows)).not.toContain(first.token)
  })
  it('new recipient enters only invited organization; one use, exact signed retry and revoke are enforced',async()=>{
    const created=await invite()
    const beforePasswords=await state.db!.query('SELECT id,password_hash FROM admin_accounts ORDER BY id')
    const accepted=await request(null,'POST',base+'/accept',{token:created.token,email:'manager-one@fixture.invalid',displayName:'Управляющий',password})
    expect(accepted.status).toBe(200)
    const body=await accepted.json() as {admin:{id:string;role:string};csrfToken:string;companyId:string;capabilities:{onboardingAccess:boolean;onboardingWrite:boolean}}
    expect(body.admin.role).toBe('VENUE_ADMIN');expect(body.companyId).toBe('10')
    expect(body.capabilities).toMatchObject({onboardingAccess:true,onboardingWrite:true})
    sessions.set('manager',{cookie:accepted.headers.get('set-cookie')!.split(';')[0]!,csrf:body.csrfToken})
    const unchanged=await state.db!.query('SELECT id,password_hash FROM admin_accounts WHERE id IN(1,2,11,12) ORDER BY id')
    expect(unchanged.rows).toEqual(beforePasswords.rows)
    expect((await request('manager','POST',base+'/accept',{token:created.token})).status).toBe(200)
    expect((await request('trusted','POST',base+'/accept',{token:created.token})).status).toBe(409)
    const index=await request('manager','GET','/api/admin/onboarding/drafts')
    expect(index.status).toBe(200);expect((await index.json()).companies.map((row:{id:string})=>row.id)).toEqual(['10'])
    const data={companyId:'10',companyName:'',venueName:'Новое кафе',address:'Тестовый адрес',timeZone:'Europe/Moscow',venueType:'cafe',ownerEmail:''}
    const ownDraft=await request('manager','POST','/api/admin/onboarding/drafts',{requestKey:key(),data})
    expect(ownDraft.status).toBe(200);const draft=await ownDraft.json() as {id:string}
    expect((await request('manager','POST','/api/admin/onboarding/drafts',{requestKey:key(),data:{...data,companyId:'20'}})).status).toBe(403)
    expect((await request('manager','POST','/api/admin/onboarding/drafts',{requestKey:key(),data:{...data,companyId:null,companyName:'Чужая'}})).status).toBe(403)
    expect((await request('other-root','POST',base+'/'+created.invitation.id+'/revoke',{})).status).toBe(404)
    expect((await request('owner','POST',base+'/'+created.invitation.id+'/revoke',{})).status).toBe(200)
    expect((await request('manager','POST',base+'/accept',{token:created.token})).status).toBe(410)
    expect((await request('manager','GET','/api/admin/onboarding/drafts/'+draft.id)).status).toBe(403)
    const otherInvite=await request('other-root','POST',base,command({companyId:'20'}))
    expect(otherInvite.status).toBe(200)
    const other=await otherInvite.json() as {token:string}
    expect((await request('manager','POST',base+'/accept',{token:other.token})).status).toBe(200)
    expect((await request('manager','GET','/api/admin/onboarding/drafts/'+draft.id)).status).toBe(404)
    expect((await state.db!.query('SELECT balance FROM wallets WHERE id=1')).rows[0]).toEqual({balance:100})
  })
  it('expired and revoked invitations are honest failures; failures leave no new accounts or grants',async()=>{
    const expired=await invite();await state.db!.query("UPDATE admin_onboarding_invites SET expires_at=NOW()-INTERVAL '1 second' WHERE id=$1::uuid",[expired.invitation.id])
    const response=await request('trusted','POST',base+'/accept',{token:expired.token})
    expect(response.status).toBe(410);expect(await response.json()).toMatchObject({code:'INVITATION_EXPIRED'})
    const revoked=await invite();await request('owner','POST',base+'/'+revoked.invitation.id+'/revoke',{})
    expect((await request(null,'POST',base+'/accept',{token:revoked.token,email:'never@fixture.invalid',displayName:'Новый',password})).status).toBe(410)
    expect((await state.db!.query("SELECT id FROM admin_accounts WHERE email='never@fixture.invalid'")).rows).toEqual([])
    const failed=await invite();const before=await state.db!.query('SELECT count(*)::int AS n FROM admin_accounts')
    state.failAudit=true
    try{expect((await request(null,'POST',base+'/accept',{token:failed.token,email:'audit-fail@fixture.invalid',displayName:'Новый',password})).status).toBe(503)}finally{state.failAudit=false}
    expect((await state.db!.query('SELECT count(*)::int AS n FROM admin_accounts')).rows).toEqual(before.rows)
    expect((await state.db!.query('SELECT claimed_at AS accepted_at FROM admin_onboarding_invites WHERE id=$1::uuid',[failed.invitation.id])).rows[0]).toEqual({accepted_at:null})
  })
  it('revoking an upstream owner grant invalidates delegated pending invitations without new accounts or grants',async()=>{
    const rootIssued=await request('root','POST',base,command({role:'owner',expiresInHours:1}))
    expect(rootIssued.status).toBe(200)
    const upstream=await rootIssued.json() as {token:string;invitation:{id:string}}
    const accepted=await request(null,'POST',base+'/accept',{token:upstream.token,
      email:'temporary-network-owner@fixture.invalid',displayName:'Временный владелец',password})
    expect(accepted.status).toBe(200)
    const session=await accepted.json() as {csrfToken:string;admin:{id:string}}
    sessions.set('temporary-owner',{cookie:accepted.headers.get('set-cookie')!.split(';')[0]!,csrf:session.csrfToken})
    const delegatedResponse=await request('temporary-owner','POST',base,command({role:'manager',expiresInHours:24}))
    expect(delegatedResponse.status).toBe(200)
    const delegated=await delegatedResponse.json() as {token:string;invitation:{id:string}}
    const outstanding=await state.db!.query<{n:string}>('SELECT COUNT(*)::text AS n FROM admin_onboarding_access WHERE invitation_id=$1::uuid',[delegated.invitation.id])
    expect(Number(outstanding.rows[0]?.n)).toBe(0)

    expect((await request('root','POST',base+'/'+upstream.invitation.id+'/revoke',{})).status).toBe(200)
    expect((await request('root','POST',base+'/'+upstream.invitation.id+'/revoke',{})).status).toBe(200)
    const revokedGrant=await state.db!.query<{revoked_at:string|null}>(
      'SELECT revoked_at::text FROM admin_onboarding_access WHERE invitation_id=$1::uuid',[upstream.invitation.id])
    expect(revokedGrant.rows).toHaveLength(1)
    expect(revokedGrant.rows[0]?.revoked_at).not.toBeNull()
    const baseline=await Promise.all([
      state.db!.query('SELECT id FROM admin_accounts ORDER BY id'),
      state.db!.query('SELECT * FROM admin_onboarding_access ORDER BY invitation_id'),
    ])
    const attempted=await request(null,'POST',base+'/accept',{token:delegated.token,
      email:'blocked-delegate@fixture.invalid',displayName:'Заблокированный управляющий',password})
    expect(attempted.status).toBe(403)
    expect(await attempted.json()).toMatchObject({code:'INVITATION_OWNER_REQUIRED'})
    expect((await request('temporary-owner','POST',base,command({role:'manager'}))).status).toBe(403)
    const after=await Promise.all([
      state.db!.query('SELECT id FROM admin_accounts ORDER BY id'),
      state.db!.query('SELECT * FROM admin_onboarding_access ORDER BY invitation_id'),
    ])
    expect(after.map(result=>result.rows)).toEqual(baseline.map(result=>result.rows))
    const next=await state.db!.query<{claimed_at:string|null}>(
      'SELECT claimed_at::text FROM admin_onboarding_invites WHERE id=$1::uuid',[delegated.invitation.id])
    expect(next.rows[0]?.claimed_at).toBeNull()
    const capabilities=await request('temporary-owner','GET','/api/admin/auth/session')
    expect(await capabilities.json()).toMatchObject({capabilities:{onboardingAccess:false}})
  })
  it('rejects out-of-range invitation lifetimes without storing a new invitation',async()=>{
    const before=await state.db!.query<{n:string}>('SELECT COUNT(*)::text AS n FROM admin_onboarding_invites')
    for(const hours of [0,-1,169,1.5,24.1]){
      const response=await request('owner','POST',base,command({expiresInHours:hours}))
      expect(response.status).toBe(400)
      expect(await response.json()).toMatchObject({code:'INVITATION_INVALID'})
    }
    const after=await state.db!.query<{n:string}>('SELECT COUNT(*)::text AS n FROM admin_onboarding_invites')
    expect(after.rows).toEqual(before.rows)
  })
  it('a prepared new organization uses canonical scope for owner access and additional pending points',async()=>{
    const data={companyId:null,companyName:'Новая сеть',venueName:'Первое кафе',address:'',timeZone:'Europe/Moscow',venueType:'cafe',ownerEmail:''}
    const created=await request('root','POST','/api/admin/onboarding/drafts',{requestKey:key(),data})
    expect(created.status).toBe(200);const draft=await created.json() as {id:string;revision:number}
    const app=await request('root','PUT',`/api/admin/onboarding/drafts/${draft.id}/application`,{revision:0,config:{displayName:'Новая сеть',theme:'light',primaryColor:'#112233',secondaryColor:'#445566',shopEnabled:false,loyaltyEnabled:true}})
    expect(app.status).toBe(200);const application=await app.json() as {revision:number}
    const prepared=await request('root','PUT',`/api/admin/onboarding/drafts/${draft.id}/scope`,{draftRevision:draft.revision,applicationRevision:application.revision})
    expect(prepared.status).toBe(200);const scope=await prepared.json() as {company:{id:string};venue:{id:string}}
    const issued=await request('root','POST',base,command({companyId:scope.company.id,role:'owner'}))
    expect(issued.status).toBe(200);const invitation=await issued.json() as {token:string;invitation:{id:string}}
    const accepted=await request(null,'POST',base+'/accept',{token:invitation.token,email:'new-network-owner@fixture.invalid',displayName:'Владелец новой сети',password})
    expect(accepted.status).toBe(200);const session=await accepted.json() as {csrfToken:string}
    sessions.set('network-owner',{cookie:accepted.headers.get('set-cookie')!.split(';')[0]!,csrf:session.csrfToken})
    const opened=await request('network-owner','GET','/api/admin/onboarding/drafts/'+draft.id)
    expect(opened.status).toBe(200);expect(await opened.json()).toMatchObject({data:{companyId:null},permissions:{role:'owner',canWrite:true}})
    const targets=await request('network-owner','GET',base)
    expect(targets.status).toBe(200);expect((await targets.json()).companies).toContainEqual({id:scope.company.id,name:'Новая сеть'})
    const next=await request('network-owner','POST','/api/admin/onboarding/drafts',{requestKey:key(),data:{...data,companyId:scope.company.id,companyName:'',venueName:'Второе кафе'}})
    expect(next.status).toBe(200)
    const pointInvite=await request('network-owner','POST',base,command({companyId:scope.company.id,venueId:scope.venue.id}))
    expect(pointInvite.status).toBe(200)
    expect((await request('other-root','POST',base,command({companyId:scope.company.id}))).status).toBe(404)
    expect((await state.db!.query('SELECT active FROM companies WHERE id=$1::bigint',[scope.company.id])).rows[0]).toEqual({active:false})
    expect((await state.db!.query('SELECT active FROM venues WHERE id=$1::bigint',[scope.venue.id])).rows[0]).toEqual({active:false})
    await request('root','POST',base+'/'+invitation.invitation.id+'/revoke',{})
    expect((await request('network-owner','GET','/api/admin/onboarding/drafts/'+draft.id)).status).toBe(403)
  })
  it('viewer has read-only draft access; point invitation cannot reveal another point in the same company',async()=>{
    const data={companyId:'10',companyName:'',venueName:'Точка по приглашению',address:'',timeZone:'Europe/Moscow',venueType:'bar',ownerEmail:''}
    async function prepared(name:string){
      const draftResponse=await request('owner','POST','/api/admin/onboarding/drafts',{requestKey:key(),data:{...data,venueName:name}})
      expect(draftResponse.status).toBe(200);const draft=await draftResponse.json() as {id:string;revision:number}
      const app=await request('owner','PUT',`/api/admin/onboarding/drafts/${draft.id}/application`,{revision:0,config:{displayName:name,theme:'light',primaryColor:'#112233',secondaryColor:'#445566',shopEnabled:false,loyaltyEnabled:true}})
      expect(app.status).toBe(200);const application=await app.json() as {revision:number}
      const scope=await request('owner','PUT',`/api/admin/onboarding/drafts/${draft.id}/scope`,{draftRevision:draft.revision,applicationRevision:application.revision})
      expect(scope.status).toBe(200);return {draft,scope:await scope.json() as {venue:{id:string}}}
    }
    const a=await prepared('Точка A'),b=await prepared('Точка B')
    const created=await invite({venueId:a.scope.venue.id,role:'viewer'})
    expect((await request('trusted','POST',base+'/accept',{token:created.token})).status).toBe(200)
    expect((await request('trusted','GET','/api/admin/onboarding/drafts/'+a.draft.id)).status).toBe(200)
    expect((await request('trusted','GET','/api/admin/onboarding/drafts/'+b.draft.id)).status).toBe(404)
    const providerPath='/api/admin/onboarding/drafts/'+a.draft.id+'/integrations/evotor'
    expect((await request('trusted','GET',providerPath)).status).toBe(200)
    expect((await request('trusted','PUT',providerPath,{requestKey:key(),revision:0,storeId:'synthetic-store',token:'synthetic-provider-token'})).status).toBe(403)
    expect((await request('trusted','POST',providerPath+'/verify',{revision:1})).status).toBe(403)
    expect((await request('trusted','PUT','/api/admin/onboarding/drafts/'+a.draft.id,{revision:1,data})).status).toBe(403)
    const viewed=await request('trusted','GET','/api/admin/onboarding/drafts/'+a.draft.id)
    expect(await viewed.json()).toMatchObject({permissions:{canWrite:false,role:'viewer'}})
    const session=await request('trusted','GET','/api/admin/auth/session')
    expect(await session.json()).toMatchObject({capabilities:{onboardingAccess:true,onboardingWrite:false}})
  })
})
