import { useEffect,useMemo,useRef,useState } from 'react'
import {
  ArrowUpRight,BarChart3,Coins,Database,ShieldCheck,Store,X,
} from 'lucide-react'
import type { ApiVenue } from '../api'
import type { Period } from './Layout'
import { CardTitle,Detail,PageHead,Status,rub } from '../ui'
import { ErrorCard,LivePill,LoadingCard,SourceNote,dt,useResource } from './common'
import { auditValueSummary,businessLabel } from './labels'
import { SortTh,sortTableRows,type SortDirection } from './TableSort'

const days=(p:Period)=>p==='Сегодня'?1:p==='7 дней'?7:p==='30 дней'?30:p==='3 месяца'?90:365

interface OperationRow {
  id:string;user_id:string;first_name:string|null;last_name:string|null;username?:string|null;
  occurred_at:string;mode:string;status:string;checkAmount:number|null;cashPaid:number|null;
  discount?:number|null;bonusEarned:number;bonusSpent:number;balance_after?:number|string|null;
  reason:string|null;reward_code:string|null;is_suspicious:boolean;
}
const operationCustomer=(r:OperationRow)=>[r.first_name,r.last_name].filter(Boolean).join(' ')||'Без имени'
const operationMoney=(n:number|null|undefined)=>n==null?'—':new Intl.NumberFormat('ru-RU',{style:'currency',currency:'RUB'}).format(n)
function OperationDetails({row,venue,onClose}:{row:OperationRow;venue:ApiVenue;onClose:()=>void}){
  const ref=useRef<HTMLDialogElement>(null)
  useEffect(()=>{const dialog=ref.current;if(dialog&&!dialog.open)dialog.showModal()},[])
  return <dialog ref={ref} className="modal editor-modal" aria-label="Детали операции"
    style={{position:'fixed',inset:0,margin:'auto',transform:'none',color:'inherit',width:'min(520px,calc(100% - 28px))',maxHeight:'88vh'}}
    onCancel={event=>{event.preventDefault();onClose()}}>
    <div className="modal-head"><div><span className="eyebrow">ОПЕРАЦИЯ #{row.id}</span><h2>Детали операции</h2><p>{venue.companyName} → {venue.name}</p></div><button type="button" className="icon-btn" aria-label="Закрыть операцию" onClick={onClose}><X/></button></div>
    <div className="modal-body" style={{overflowWrap:'anywhere'}}>
      <h3>Клиент: {operationCustomer(row)}</h3>
      <div className="detail-grid">
        <Detail label="ID клиента" value={row.user_id}/>
        <Detail label="Имя пользователя" value={row.username?'@'+row.username.replace(/^@/,''):'—'}/>
        <Detail label="Дата и время" value={dt(row.occurred_at)}/>
        <Detail label="Тип" value={businessLabel(row.mode)}/>
        <Detail label="Статус" value={businessLabel(row.status)}/>
        <Detail label="Чек" value={operationMoney(row.checkAmount)}/>
        <Detail label="Оплачено" value={operationMoney(row.cashPaid)}/>
        <Detail label="Скидка" value={operationMoney(row.discount)}/>
        <Detail label="Начислено бонусов" value={rub.format(row.bonusEarned)}/>
        <Detail label="Списано бонусов" value={rub.format(row.bonusSpent)}/>
        <Detail label="Баланс после операции" value={row.balance_after==null?'—':String(row.balance_after)}/>
        <Detail label="Требует внимания" value={row.is_suspicious?'Да':'Нет'}/>
        <Detail label="Комментарий" value={row.reason||'—'}/>
        <Detail label="Код награды" value={row.reward_code||'—'}/>
      </div>
    </div>
    <div className="modal-actions"><button type="button" className="btn secondary" onClick={onClose}>Закрыть</button></div>
  </dialog>
}

export function ProductionOperations({venue}:{venue:ApiVenue}){
  return <VenueOperations key={venue.companyId+':'+venue.id} venue={venue}/>
}
function VenueOperations({venue}:{venue:ApiVenue}){
  const [selected,setSelected]=useState<OperationRow|null>(null)
  const [sort,setSort]=useState('date'),[direction,setDirection]=useState<SortDirection>('desc')
  const changeSort=(key:string,dir:SortDirection)=>{setSort(key);setDirection(dir)}
  const {data,error,loading,reload}=useResource<{rows:OperationRow[]}>(`/api/admin/venues/${venue.id}/operations?limit=150&sort=${sort}&direction=${direction}`)
  return <div className="page">
    <PageHead eyebrow="ИСТОРИЯ ОПЕРАЦИЙ" title="Операции" sub={`${venue.companyName} → ${venue.name}`} actions={<LivePill/>}/>
    {error&&<ErrorCard error={error} onRetry={reload}/>}
    {loading&&!data&&<LoadingCard/>}
    {data&&<>
      <div className="summary-strip card">
        <div><Database/><span>Операций</span><b>{data.rows.length}</b></div>
        <div><Coins/><span>Начислено бонусов</span><b>{rub.format(data.rows.reduce((s,r)=>s+Number(r.bonusEarned||0),0))}</b></div>
        <div><Coins/><span>Списано бонусов</span><b>{rub.format(data.rows.reduce((s,r)=>s+Number(r.bonusSpent||0),0))}</b></div>
        <div className={data.rows.some(r=>r.is_suspicious)?'warning':''}><ShieldCheck/><span>Требуют внимания</span><b>{data.rows.filter(r=>r.is_suspicious).length}</b></div>
      </div>
      <div className="table-card card"><div className="table-scroll"><table>
        <thead><tr><SortTh label="Дата" column="date" sort={sort} direction={direction} onSort={changeSort}/><SortTh label="Клиент" column="customer" sort={sort} direction={direction} onSort={changeSort} initialDirection="asc"/><SortTh label="Тип" column="mode" sort={sort} direction={direction} onSort={changeSort} initialDirection="asc"/><SortTh label="Статус" column="status" sort={sort} direction={direction} onSort={changeSort} initialDirection="asc"/><SortTh label="Чек" column="check" sort={sort} direction={direction} onSort={changeSort}/><SortTh label="Оплачено" column="paid" sort={sort} direction={direction} onSort={changeSort}/><SortTh label="Бонусы" column="bonus" sort={sort} direction={direction} onSort={changeSort}/><SortTh label="Комментарий" column="comment" sort={sort} direction={direction} onSort={changeSort} initialDirection="asc"/></tr></thead>
        <tbody>{data.rows.map(r=><tr key={r.id} onClick={()=>setSelected(r)} style={{cursor:'pointer'}}><td><button type="button" className="btn secondary" aria-label={`Открыть операцию ${r.id}`} onClick={event=>{event.stopPropagation();setSelected(r)}}>{dt(r.occurred_at)} <ArrowUpRight size={14}/></button></td><td><b>{operationCustomer(r)}</b><br/><small>клиент #{r.user_id}</small></td>
          <td>{businessLabel(r.mode)}</td><td><Status value={businessLabel(r.status)}/></td><td>₽ {rub.format(Math.round(r.checkAmount||0))}</td><td>₽ {rub.format(Math.round(r.cashPaid||0))}</td>
          <td><div className="bonus-flow"><span className="bonus-plus">+{r.bonusEarned||0} Б</span><span className="bonus-minus">−{r.bonusSpent||0} Б</span></div></td><td>{r.reason||r.reward_code||'—'}</td></tr>)}</tbody>
      </table></div></div>
    </>}
    {selected&&<OperationDetails key={selected.id} row={selected} venue={venue} onClose={()=>setSelected(null)}/>}
  </div>
}

interface DashboardLike {
  metrics:Record<string,{value:number|null;available:boolean;reason?:string;source?:string}>
  unavailableMetrics:Array<{key:string;reason:string;requiredEvent:string}>
}
export function ProductionAnalytics({venue,period}:{venue:ApiVenue;period:Period}){
  const {data,error,loading,reload}=useResource<DashboardLike>(`/api/admin/venues/${venue.id}/dashboard?days=${days(period)}`)
  const facts=useMemo(()=>data?[
    ['Сумма операций приложения',data.metrics.trackedRevenue,'money'],['Средняя сумма записи',data.metrics.averageCheck,'money'],
    ['Начислено по программе',data.metrics.bonusEarned,'number'],['Списано клиентами',data.metrics.bonusRedeemed,'number'],
    ['Бонусы в обращении',data.metrics.outstandingBonusBalance,'number'],['Использование бонусов',data.metrics.redemptionRate,'percent'],
  ] as const:[],[data])
  const fmt=(m:any,k:string)=>!m.available||m.value===null?'Пока недостаточно данных':k==='money'?`₽ ${rub.format(Math.round(m.value))}`:k==='percent'?`${Number(m.value).toFixed(1)}%`:rub.format(Math.round(m.value))
  return <div className="page">
    <PageHead eyebrow="АНАЛИТИКА ЗАВЕДЕНИЯ" title="Аналитика" sub="Только достоверные показатели за выбранный период" actions={<LivePill/>}/>
    {error&&<ErrorCard error={error} onRetry={reload}/>}
    {loading&&!data&&<LoadingCard/>}
    {data&&<>
      <div className="analytics-grid">{facts.map(([label,m,k])=><div className="card mini-insight" key={label}><div><span>{label}</span><b>{fmt(m,k)}</b><small>{m.source||m.reason||'—'}</small></div><div className="mini-viz"><BarChart3/></div></div>)}</div>
      <section className="card editor-card"><CardTitle title="Недостающие события"/>
        <div className="metric-definition-list">{data.unavailableMetrics.map(x=><div key={x.key}><div><b>{x.key}</b><span>Пока недостаточно данных</span></div><p>{x.reason}</p><small>Показатель появится автоматически после накопления достаточной истории.</small></div>)}</div>
      </section>
      <SourceNote>Суммы операций приложения не являются подтверждённой кассовой выручкой и не складываются с данными Эвотора. Сбор аналитики работает независимо и не мешает гостям пользоваться приложением.</SourceNote>
    </>}
  </div>
}

interface PlatformData {
  companies:Array<{company_id:string;company_code:string;company_name:string;venue_id:string|null;venue_code:string|null;venue_name:string|null;legacy_bar_id:string|null;customers:number}>
  owners:Array<{id:string;displayName:string;email:string;phone?:string;telegram?:string;vk?:string;venueIds:string[]}>
  totalGuests:number
  metrics:Record<string,{value:null;reason:string}>
}
export function ProductionPlatform({mode,venues,onOpenVenue,onOpenClients}:{mode:'platform'|'companies'|'venues';venues:ApiVenue[];onOpenVenue:(id:string)=>void;onOpenClients?:(id:string)=>void}){
  const [sort,setSort]=useState('company'),[direction,setDirection]=useState<SortDirection>('asc')
  const changeSort=(key:string,dir:SortDirection)=>{setSort(key);setDirection(dir)}
  const {data,error,loading,reload}=useResource<PlatformData>('/api/admin/platform')
  const grouped=useMemo(()=>{const map=new Map<string,{name:string;venues:any[];customers:number}>();for(const row of data?.companies||[]){const e=map.get(row.company_id)||{name:row.company_name,venues:[],customers:0};if(row.venue_id)e.venues.push(row);e.customers+=Number(row.customers||0);map.set(row.company_id,e)}return [...map.entries()]},[data])
  const companies=sortTableRows(grouped,([,v])=>sort==='venues'?v.venues.length:sort==='customers'?v.customers:v.name,direction)
  const title=mode==='platform'?'Платформа':mode==='companies'?'Компании':'Заведения'
  return <div className="page">
    <PageHead eyebrow="УПРАВЛЕНИЕ СЕТЬЮ" title={title} sub="Компании, заведения и ключевые показатели на одном экране" actions={<LivePill/>}/>
    {error&&<ErrorCard error={error} onRetry={reload}/>}
    {loading&&!data&&<LoadingCard/>}
    {data&&mode==='platform'&&<>
      <div className="platform-kpis platform-summary">
        <div className="card platform-kpi"><span>Владельцы</span><b>{data.owners.length}</b><strong>с доступом</strong></div>
        <div className="card platform-kpi"><span>Компании</span><b>{grouped.length}</b><strong>активно</strong></div>
        <div className="card platform-kpi"><span>Заведения</span><b>{venues.length}</b><strong>активно</strong></div>
        <div className="card platform-kpi"><span>Гости</span><b>{rub.format(data.totalGuests)}</b><strong>в подключённых базах</strong></div>
      </div>
      <section className="card editor-card" aria-label="Владельцы заведений"><CardTitle title="Владельцы заведений"/>
        {!data.owners.length&&<p>Пока нет владельцев с действующим доступом.</p>}
        {data.owners.map(owner=><div key={owner.id} className="platform-owner">
          <div><b>{owner.displayName}</b><div className="platform-contacts">
            <a href={'mailto:'+owner.email}>{owner.email}</a>
            {owner.phone&&<a href={'tel:'+owner.phone}>{owner.phone}</a>}
            {owner.telegram&&<a href={'https://t.me/'+owner.telegram} target="_blank" rel="noreferrer">Telegram @{owner.telegram}</a>}
            {owner.vk&&<a href={'https://vk.com/'+owner.vk} target="_blank" rel="noreferrer">VK · {owner.vk}</a>}
          </div></div>
          <div className="platform-owner-venues">{owner.venueIds.map(id=>{
            const venue=data.companies.find(v=>v.venue_id===id)
            return venue&&<button key={id} className="btn secondary" onClick={()=>onOpenVenue(id)}>{venue.company_name} · {venue.venue_name}<ArrowUpRight size={15}/></button>
          })}</div>
        </div>)}
      </section>
      <section className="card editor-card"><CardTitle title="Заведения платформы"/>
        {venues.map(v=><div className="platform-location" key={v.id}>
          <button className="platform-venue-row" onClick={()=>onOpenVenue(v.id)}><div><Store/><span><b>{v.name}</b><small>{v.companyName} · ID {v.id}</small></span></div><ArrowUpRight/></button>
          {v.companyCode==='pivnik'&&v.legacyBarId&&onOpenClients&&<button className="btn secondary" onClick={()=>onOpenClients(v.id)}>
            Гости · {rub.format(data.companies.find(row=>row.venue_id===v.id)?.customers||0)}
          </button>}
        </div>)}
      </section>
    </>}
    {data&&mode==='companies'&&<div className="table-card card"><div className="table-scroll"><table><thead><tr><SortTh label="Компания" column="company" sort={sort} direction={direction} onSort={changeSort} initialDirection="asc"/><SortTh label="Заведений" column="venues" sort={sort} direction={direction} onSort={changeSort}/><SortTh label="Клиентов" column="customers" sort={sort} direction={direction} onSort={changeSort}/><th>Источник</th></tr></thead><tbody>
      {companies.map(([id,v])=><tr key={id}><td><b>{v.name}</b></td><td>{v.venues.length}</td><td>{rub.format(v.customers)}</td><td>Подключено</td></tr>)}
    </tbody></table></div></div>}
    {data&&mode==='venues'&&<div className="venue-grid">{venues.map(v=>{const row=data.companies.find(x=>x.venue_id===v.id);return <article className="card venue-card" key={v.id}>
      <div className="venue-thumb"><Store/></div><div><Status value="Активно"/><h3>{v.name}</h3><p>{v.address||'Адрес не задан'}</p><div className="venue-stats"><span><b>{rub.format(Number(row?.customers||0))}</b> клиентов</span><span><b>ID {v.id}</b> заведение</span></div>
      <button className="btn secondary" onClick={()=>onOpenVenue(v.id)}>Открыть заведение <ArrowUpRight/></button></div></article>})}</div>}
  </div>
}

export function ProductionAudit({venue,superAdmin}:{venue:ApiVenue;superAdmin:boolean}){
  const [sort,setSort]=useState('date'),[direction,setDirection]=useState<SortDirection>('desc')
  const changeSort=(key:string,dir:SortDirection)=>{setSort(key);setDirection(dir)}
  const path=(superAdmin?'/api/admin/audit?limit=180':`/api/admin/venues/${venue.id}/audit?limit=180`)+`&sort=${sort}&direction=${direction}`
  const {data,error,loading,reload}=useResource<{rows:Array<any>}>(path)
  return <div className="page">
    <PageHead eyebrow="ЖУРНАЛ ДЕЙСТВИЙ" title="Журнал" sub="Кто, что и когда изменил" actions={<LivePill/>}/>
    {error&&<ErrorCard error={error} onRetry={reload}/>}
    {loading&&!data&&<LoadingCard/>}
    {data&&<div className="table-card card"><div className="table-scroll"><table>
      <thead><tr><SortTh label="Дата" column="date" sort={sort} direction={direction} onSort={changeSort}/><SortTh label="Администратор" column="admin" sort={sort} direction={direction} onSort={changeSort} initialDirection="asc"/><SortTh label="Роль" column="role" sort={sort} direction={direction} onSort={changeSort} initialDirection="asc"/><SortTh label="Компания" column="company" sort={sort} direction={direction} onSort={changeSort} initialDirection="asc"/><SortTh label="Заведение" column="venue" sort={sort} direction={direction} onSort={changeSort} initialDirection="asc"/><SortTh label="Действие" column="action" sort={sort} direction={direction} onSort={changeSort} initialDirection="asc"/><SortTh label="Объект" column="object" sort={sort} direction={direction} onSort={changeSort} initialDirection="asc"/><SortTh label="Причина" column="reason" sort={sort} direction={direction} onSort={changeSort} initialDirection="asc"/><th>Было → Стало</th></tr></thead>
      <tbody>{data.rows.map(r=><tr key={r.id}><td>{dt(r.created_at)}</td><td><b>{r.admin_name||r.admin_email||'system'}</b></td><td>{r.admin_role||'—'}</td><td>{r.company_name||'—'}</td><td>{r.venue_name||'—'}</td>
        <td>{businessLabel(r.action)}</td><td>{businessLabel(r.entity_type)}{r.entity_id?` #${r.entity_id}`:''}</td><td>{r.reason||'—'}</td><td className="audit-json">{auditValueSummary(r.before_value)} → {auditValueSummary(r.after_value)}</td></tr>)}</tbody>
    </table></div></div>}
  </div>
}

export function ProductionCapabilities({venue}:{venue:ApiVenue}){
  const {data,error,loading,reload}=useResource<any>(`/api/admin/venues/${venue.id}/capabilities`)
  return <div className="page">
    <PageHead eyebrow="SYSTEM BOUNDARY" title="Настройки" sub={`${venue.companyName} → ${venue.name}`}/>
    {error&&<ErrorCard error={error} onRetry={reload}/>}
    {loading&&!data&&<LoadingCard/>}
    {data&&<div className="settings-grid">
      <section className="card editor-card"><CardTitle title="Production schema capabilities"/><div className="capability-grid">
        {Object.entries(data.productionSchema).map(([k,v])=><div key={k}><span className={v?'health-dot':'health-dot warm'}/><b>{k}</b><small>{v?'available':'missing'}</small></div>)}
      </div></section>
      <section className="card editor-card"><CardTitle title="Safety gates"/>
        <div className="setting-row"><div><b>Config writes</b><span>Admin-owned tables only</span></div><strong>{data.writeOperations.configWritesEnabled?'ON':'OFF'}</strong></div>
        <div className="setting-row"><div><b>Production bonus writes</b><span>least-privilege writer + explicit pilot env</span></div><strong className={data.writeOperations.productionBonusWritesEnabled?'safe-word':'read-only-word'}>{data.writeOperations.productionBonusWritesEnabled?'ON':'OFF'}</strong></div>
        <div className="setting-row"><div><b>Customer runtime dependency</b><span>VK/TG do not call Admin service</span></div><strong className="safe-word">NONE</strong></div>
      </section>
    </div>}
  </div>
}


export function CompanyVenuesOverview({venues,onOpenVenue}:{venues:ApiVenue[];onOpenVenue:(id:string)=>void}){
  const singleCompany=venues.every(v=>v.companyId===venues[0]?.companyId)
  const company=singleCompany?venues[0]?.companyName||'Компания':'Все заведения'
  return <div className="page">
    <PageHead eyebrow="МОИ ЗАВЕДЕНИЯ" title={company} sub={singleCompany?'Все доступные заведения компании':'Выберите нужную компанию и точку'}/>
    <div className="venue-grid">{venues.map(v=><article className="card venue-card" key={v.id}>
      <div className="venue-thumb"><Store/></div><div><Status value="Доступно"/><h3>{!singleCompany&&v.companyName+' · '}{v.name}</h3><p>{v.address||'Адрес не задан'}</p>
        <div className="venue-stats"><span><b>{v.legacyBarId?'Подключено':'Готово'}</b> состояние</span><span><b>{v.code}</b> код заведения</span></div>
        <button className="btn secondary" onClick={()=>onOpenVenue(v.id)}>Открыть заведение <ArrowUpRight/></button>
      </div>
    </article>)}</div>
    <SourceNote>Общие показатели отображаются только там, где данные можно корректно объединить.</SourceNote>
  </div>
}
