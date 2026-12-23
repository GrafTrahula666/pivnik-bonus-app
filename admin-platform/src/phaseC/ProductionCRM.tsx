import { useEffect,useState } from 'react'
import { createPortal } from 'react-dom'
import {
  Coins,Gift,Megaphone,MoreHorizontal,MoveHorizontal,Search,ShieldCheck,
  SlidersHorizontal,Trophy,X,
} from 'lucide-react'
import type { AdminSession,ApiVenue } from '../api'
import { apiGet,apiPost,apiPut,makeIdempotencyKey } from '../api'
import {
  ConfirmModal,Detail,EditorModal,EmptyState,Field,LevelBadge,PageHead,PlatformTag,Status,rub,
} from '../ui'
import { ErrorCard,LivePill,LoadingCard,SourceNote,WriteGatePill,dt,useResource } from './common'
import { businessLabel } from './labels'
import { isPivnikAppVenue } from './AppContentManagers'
import { GuestRewardsPanel } from './AppRewardsManagers'
import { SortTh, type SortDirection } from './TableSort'

interface Client {
  id:string;name:string;username:string|null;registeredAt:string;membershipStatus:string;balance:number;
  lifetimeSpend:number;averageCheck:number|null;operationCount:number;lastActivityAt:string|null;
  bonusEarned:number;bonusRedeemed:number;platform:string;level:string;cashbackPercent:number;
  visitCount:null;visitCountReason:string;segment?:Segment
}
type Segment='new'|'regular'|'active'|'lapsing'|'gone'|'never'
const SEGMENTS:Array<[Segment,string,string]>=[
  ['new','Новые','Зарегистрировались за 14 дней'],
  ['regular','Постоянные','3+ покупки за 60 дней, последняя — до 21 дня назад'],
  ['active','Заходят','Последняя покупка до 21 дня назад'],
  ['lapsing','Пропадают','Не были 21–60 дней: пора позвать обратно'],
  ['gone','Ушли','Не были больше 60 дней'],
  ['never','Не покупали','Зарегистрировались, но ни одной покупки'],
]
const segmentLabel=(s?:Segment)=>SEGMENTS.find(([k])=>k===s)?.[1]||'—'
interface ListResponse {total:number;rows:Client[]}
interface DetailResponse extends Client {
  phone?:string
  maxCheck:number|null;firstActivityAt:string|null;paidMlTotal:number;giftMlBalance:number;
  identities:Array<{provider:string;provider_user_id:string;provider_username:string|null;profile_url?:string|null}>
  timeline:Array<{id:string;mode:string;status:string;occurred_at:string;checkAmount:number;cashPaid:number;bonusEarned:number;bonusSpent:number;reason?:string|null}>
  achievements:Array<Record<string,unknown>>;wheelHistory:Array<Record<string,unknown>>;shopPurchases:Array<Record<string,unknown>>
}
function ContactProfile({identity}:{identity:DetailResponse['identities'][number]}){
  const {provider,provider_user_id:id,provider_username,profile_url}=identity
  const name=provider_username?.replace(/^@/,'')
  const vk=provider==='vk'
  const profile=vk?/^https:\/\/vk\.com\/([a-z0-9_][a-z0-9_.-]{2,63})\/?$/i:/^https:\/\/t\.me\/([a-z0-9_]{4,32})\/?$/i
  const handle=vk&&/^\d+$/.test(id)?'id'+id:name||profile_url?.match(profile)?.[1]
  const url=(vk?'https://vk.com/':'https://t.me/')+handle
  return <div><PlatformTag value={vk?'VK':'TG'}/>
    {handle&&profile.test(url)?<a href={url} target="_blank" rel="noreferrer">{name?'@'+name:handle}</a>:<b>{name||'ID '+id}</b>}
    <span>{id}</span></div>
}
interface AchievementConfigResponse {items:Array<{code:string;title:string}>}
const CLIENT_PAGE_SIZE=100
const MAX_CLIENT_OFFSET=1_000_000

// Bind visible rows to the exact request; filters/pages must not display an older result.
function useClientPage(path:string){
  const [result,setResult]=useState<{path:string;data:ListResponse}|null>(null)
  const [failure,setFailure]=useState<{path:string;message:string}|null>(null)
  const [pending,setPending]=useState(true),[revision,setRevision]=useState(0)
  useEffect(()=>{
    let cancelled=false
    setPending(true);setFailure(null)
    apiGet<ListResponse>(path).then(data=>{if(!cancelled)setResult({path,data})})
      .catch(error=>{if(!cancelled)setFailure({path,message:error instanceof Error?error.message:'Ошибка загрузки'})})
      .finally(()=>{if(!cancelled)setPending(false)})
    return()=>{cancelled=true}
  },[path,revision])
  const data=result?.path===path?result.data:null
  const error=failure?.path===path?failure.message:''
  return {data,error,loading:pending||(!data&&!error),reload:()=>setRevision(v=>v+1)}
}

export function ProductionCRM({venue,session,onBroadcast}:{venue:ApiVenue;session:AdminSession;onBroadcast?:(segment:string)=>void}){
  const [query,setQuery]=useState(''),[sort,setSort]=useState('lastActivity'),[direction,setDirection]=useState<SortDirection>('desc'),[selected,setSelected]=useState<string|null>(null),[segment,setSegment]=useState<Segment|''>('')
  const [offset,setOffset]=useState(0)
  const changeSort=(column:string,next:SortDirection)=>{setSort(column);setDirection(next);setOffset(0)}
  const path=`/api/admin/venues/${venue.id}/clients?q=${encodeURIComponent(query)}&sort=${sort}&direction=${direction}&limit=${CLIENT_PAGE_SIZE}&offset=${offset}${segment?`&segment=${segment}`:''}`
  const {data,error,loading,reload}=useClientPage(path)
  const segments=useResource<{segments:Record<Segment,number>}>(`/api/admin/venues/${venue.id}/clients/segments`)
  return <div className="page">
    <PageHead eyebrow="БАЗА КЛИЕНТОВ" title="Клиенты" sub={error?'Не удалось загрузить список клиентов':data?`${rub.format(data.total)} клиентов в выбранном заведении`:'Загрузка клиентской базы'}
      actions={<>{data&&!error&&!loading&&<LivePill/>}{venue.accessKind!=='trusted'&&<WriteGatePill enabled={session.capabilities.productionBonusWrites} label="БОНУСЫ"/>}</>}/>
    <div className="toolbar card">
      <label className="search"><Search size={16}/><input aria-label="Поиск клиентов" value={query} onChange={e=>{setQuery(e.target.value);setOffset(0)}} placeholder="Имя, @ник или ID клиента…"/></label>
      <div className="toolbar-filters"><select aria-label="Сортировка клиентов" value={sort} onChange={e=>changeSort(e.target.value,e.target.value==='name'?'asc':'desc')}>
        <option value="lastActivity">Последняя активность</option><option value="spend">Сумма покупок</option><option value="balance">Баланс</option><option value="operations">Операции</option><option value="averageCheck">Средний чек</option><option value="name">Имя клиента</option><option value="created">Регистрация</option><option value="segment">Сегмент</option><option value="channel">Канал</option><option value="status">Статус</option>
      </select></div>
    </div>
    {segments.data&&<div className="segment-row">
      <button className={segment===''?'segment-chip active':'segment-chip'} onClick={()=>{setSegment('');setOffset(0)}}><b>Все</b><span>{rub.format(Object.values(segments.data.segments).reduce((a,b)=>a+b,0))}</span></button>
      {SEGMENTS.map(([key,label,hint])=><button key={key} title={hint} className={segment===key?`segment-chip seg-${key} active`:`segment-chip seg-${key}`} onClick={()=>{setSegment(segment===key?'':key);setOffset(0)}}><b>{label}</b><span>{rub.format(segments.data!.segments[key]||0)}</span></button>)}
    </div>}
    {segment&&<div className="segment-note"><SourceNote>{SEGMENTS.find(([k])=>k===segment)?.[2]}.</SourceNote>{onBroadcast&&segment!=='active'&&<button className="btn secondary" onClick={()=>onBroadcast(segment)}><Megaphone/>Написать этим гостям</button>}</div>}
    {error&&<ErrorCard error={error} onRetry={reload}/>}
    {loading&&!data&&<LoadingCard/>}
    {data&&<div className={loading?'table-card card loading-dim':'table-card card'}>
      <div className="table-swipe"><MoveHorizontal size={16}/>Листайте таблицу вбок</div>
      <div className="table-scroll"><table>
      <thead><tr><SortTh label="Клиент" column="name" sort={sort} direction={direction} onSort={changeSort} initialDirection="asc"/><SortTh label="Баланс" column="balance" sort={sort} direction={direction} onSort={changeSort}/><th>Кэшбэк</th><th>Уровень</th><SortTh label="Операции" column="operations" sort={sort} direction={direction} onSort={changeSort}/><SortTh label="Сумма покупок" column="spend" sort={sort} direction={direction} onSort={changeSort}/><SortTh label="Средний чек" column="averageCheck" sort={sort} direction={direction} onSort={changeSort}/><SortTh label="Последняя активность" column="lastActivity" sort={sort} direction={direction} onSort={changeSort}/><SortTh label="Сегмент" column="segment" sort={sort} direction={direction} onSort={changeSort} initialDirection="asc"/><SortTh label="Канал" column="channel" sort={sort} direction={direction} onSort={changeSort} initialDirection="asc"/><SortTh label="Статус" column="status" sort={sort} direction={direction} onSort={changeSort} initialDirection="asc"/><th/></tr></thead>
      <tbody>{data.rows.map(c=><tr key={c.id} tabIndex={0} onKeyDown={event=>{if(event.key==='Enter')setSelected(c.id)}} onClick={()=>setSelected(c.id)}>
        <td><div className="person"><div className="avatar">{c.name.split(' ').map(x=>x[0]).slice(0,2).join('')}</div><div><b>{c.name||'Без имени'}</b><span>{c.username?`@${c.username}`:`ID ${c.id}`}</span></div></div></td>
        <td><strong>{rub.format(c.balance)}</strong></td><td>{c.cashbackPercent}%</td><td><LevelBadge level={c.level}/></td>
        <td>{rub.format(c.operationCount)}</td><td>₽ {rub.format(Math.round(c.lifetimeSpend))}</td><td>{c.averageCheck===null?'Нет данных':`₽ ${rub.format(Math.round(c.averageCheck))}`}</td>
        <td>{dt(c.lastActivityAt)}</td><td><span className={`segment-tag seg-${c.segment||'none'}`}>{segmentLabel(c.segment)}</span></td><td><PlatformTag value={c.platform}/></td><td><Status value={c.membershipStatus==='active'?'Активен':c.membershipStatus}/></td><td><MoreHorizontal size={17}/></td>
      </tr>)}</tbody>
    </table></div></div>}
    {data&&data.rows.length===0&&<EmptyState title="Клиенты не найдены" sub="Измените поисковый запрос или сегмент."/>}
    <nav aria-label="Страницы клиентов" className="toolbar" style={{flexWrap:'wrap'}}>
      <button className="btn secondary" disabled={loading||offset===0} onClick={()=>setOffset(v=>Math.max(0,v-CLIENT_PAGE_SIZE))}>Назад</button>
      <span role="status" aria-live="polite">{loading?'Загрузка страницы…':error?'Страница не загружена':data?`${data.rows.length?offset+1:0}–${data.rows.length?offset+data.rows.length:0} из ${rub.format(data.total)}`:''}</span>
      <button className="btn secondary" disabled={loading||!!error||!data||offset>=MAX_CLIENT_OFFSET||offset+CLIENT_PAGE_SIZE>=data.total} onClick={()=>setOffset(v=>Math.min(MAX_CLIENT_OFFSET,v+CLIENT_PAGE_SIZE))}>Далее</button>
    </nav>
    {selected&&<CustomerDrawer key={`${venue.companyId}:${venue.id}:${selected}`} venue={venue} session={session} userId={selected} onClose={()=>setSelected(null)} onChanged={reload}/>}
  </div>
}

function CustomerDrawer({venue,session,userId,onClose,onChanged}:{venue:ApiVenue;session:AdminSession;userId:string;onClose:()=>void;onChanged:()=>void}){
  const [client,setClient]=useState<DetailResponse|null>(null),[error,setError]=useState(''),[reload,setReload]=useState(0)
  const [bonusMode,setBonusMode]=useState<'credit'|'debit'|null>(null),[achievementOpen,setAchievementOpen]=useState(false),[cashbackOpen,setCashbackOpen]=useState(false),[entitlementOpen,setEntitlementOpen]=useState(false)
  useEffect(()=>{
    let cancelled=false
    setClient(null);setError('')
    apiGet<DetailResponse>(`/api/admin/venues/${venue.id}/clients/${userId}`)
      .then(value=>{if(!cancelled)setClient(value)})
      .catch(error=>{if(!cancelled)setError(error instanceof Error?error.message:'Ошибка клиента')})
    return()=>{cancelled=true}
  },[venue.id,userId,reload])
  const refresh=()=>{setReload(v=>v+1);onChanged()}
  // In the PIVNIK app achievements and frames are given through the app (GuestRewardsPanel).
  const linked=isPivnikAppVenue(venue)
  return createPortal(<div className="drawer-layer">
    <button className="drawer-scrim" onClick={onClose} aria-label="Закрыть карточку"/>
    <aside className="drawer">
      <div className="drawer-head"><div><span className="eyebrow">КАРТОЧКА КЛИЕНТА</span><h2>{client?.name||'Загрузка…'}</h2><span className="drawer-sub">{venue.companyName} → {venue.name} · клиент #{userId}</span></div><button className="icon-btn" onClick={onClose}><X/></button></div>
      {error&&<div className="inline-warning">{error}</div>}
      {client&&<>
        {venue.accessKind!=='trusted'&&<div className="drawer-actions">
          <button className="btn" disabled={!session.capabilities.productionBonusWrites} onClick={()=>setBonusMode('credit')}><Coins/>Начислить</button>
          <button className="btn secondary danger-outline" disabled={!session.capabilities.productionBonusWrites} onClick={()=>setBonusMode('debit')}><Coins/>Списать</button>
          {!linked&&<>
            <button className="btn secondary" disabled={!session.capabilities.productionAchievementWrites} onClick={()=>setAchievementOpen(true)}><Trophy/>Достижение</button>
            <button className="btn secondary" disabled={!session.capabilities.writes} onClick={()=>setEntitlementOpen(true)}><Gift/>Рамка / товар</button>
            <button className="btn secondary" disabled={!session.capabilities.writes} onClick={()=>setCashbackOpen(true)}><SlidersHorizontal/>Кешбэк</button>
          </>}
        </div>}
        {venue.accessKind!=='trusted'&&!session.capabilities.productionBonusWrites&&<SourceNote>Изменение бонусного баланса сейчас доступно только для просмотра.</SourceNote>}
        <div className="detail-grid">
          <Detail label="Баланс" value={rub.format(client.balance)}/><Detail label="Сумма покупок" value={`₽ ${rub.format(Math.round(client.lifetimeSpend))}`}/>
          <Detail label="Средний чек" value={client.averageCheck===null?'Нет данных':`₽ ${rub.format(Math.round(client.averageCheck))}`}/>
          <Detail label="Операций" value={String(client.operationCount)}/><Detail label="Начислено" value={rub.format(client.bonusEarned)}/><Detail label="Списано" value={rub.format(client.bonusRedeemed)}/>
          <Detail label="Последняя активность" value={dt(client.lastActivityAt)}/><Detail label="Регистрация" value={dt(client.registeredAt)}/><Detail label="Канал" value={client.platform||'—'}/>
        </div>
        <SourceNote>Баланс показывает фактическое количество бонусов клиента. Персональные подарки сохраняются на счёте, но не искажают бизнес-KPI обзора.</SourceNote>
        <h3 className="section-title">Каналы и профили</h3>
        <div className="identity-list">
          {client.identities.map(i=><ContactProfile key={`${i.provider}:${i.provider_user_id}`} identity={i}/>)}
          {client.phone&&/^\+?[\d ().-]{7,24}$/.test(client.phone)&&<div><b>Телефон</b><a href={'tel:'+client.phone.replace(/[ ().-]/g,'')}>{client.phone}</a></div>}
        </div>
        {linked&&venue.accessKind!=='trusted'&&<GuestRewardsPanel venue={venue} session={session} userId={userId} onChanged={refresh}/>}
        <h3 className="section-title">Лояльность</h3>
        <div className="progress-card"><div><LevelBadge level={client.level}/><b>{client.cashbackPercent}% кэшбэк</b></div><span>{linked?'Уровень и процент начисления считаются приложением по сумме покупок.':'Индивидуальные условия клиента сохраняются отдельно от общих настроек заведения.'}</span></div>
        <h3 className="section-title">История операций</h3>
        <div className="timeline">{client.timeline.map(x=><div className="timeline-row" key={x.id}><i/><div><span>{dt(x.occurred_at)}</span><b>{businessLabel(x.mode)} · {businessLabel(x.status)}</b><p>Чек ₽ {rub.format(Math.round(x.checkAmount||0))} · оплачено ₽ {rub.format(Math.round(x.cashPaid||0))} · +{x.bonusEarned||0} / −{x.bonusSpent||0} Б</p>{x.reason&&<p>{x.reason}</p>}</div></div>)}</div>
      </>}
    </aside>
    {bonusMode&&client&&<BonusModal venue={venue} client={client} mode={bonusMode} onCancel={()=>setBonusMode(null)} onSaved={()=>{setBonusMode(null);refresh()}}/>}
    {achievementOpen&&client&&<AchievementGrantModal venue={venue} client={client} onCancel={()=>setAchievementOpen(false)} onSaved={()=>{setAchievementOpen(false);refresh()}}/>}
    {cashbackOpen&&client&&<CashbackModal venue={venue} client={client} onCancel={()=>setCashbackOpen(false)} onSaved={()=>{setCashbackOpen(false);refresh()}}/>}
    {entitlementOpen&&client&&<EntitlementModal venue={venue} session={session} client={client} onCancel={()=>setEntitlementOpen(false)} onSaved={()=>{setEntitlementOpen(false);refresh()}}/>}
  </div>, document.body)
}

function BonusModal({venue,client,mode,onCancel,onSaved}:{venue:ApiVenue;client:DetailResponse;mode:'credit'|'debit';onCancel:()=>void;onSaved:()=>void}){
  const [amount,setAmount]=useState(100),[reason,setReason]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false),[confirm,setConfirm]=useState(false)
  const submit=async()=>{setBusy(true);setError('');try{
    await apiPost(`/api/admin/venues/${venue.id}/clients/${client.id}/bonus-adjustments`,{type:mode,amount,reason,idempotencyKey:makeIdempotencyKey(`bonus-${mode}`)})
    onSaved()
  }catch(e){setError(e instanceof Error?e.message:'Не удалось сохранить изменение.')}finally{setBusy(false);setConfirm(false)}}
  return <>
    <div className="modal-layer"><button className="modal-scrim" onClick={onCancel}/><div className="modal editor-modal">
      <div className="modal-head"><div><span className="eyebrow">{mode==='credit'?'НАЧИСЛЕНИЕ БОНУСОВ':'СПИСАНИЕ БОНУСОВ'}</span><h2>{client.name}</h2></div><button className="icon-btn" onClick={onCancel}><X/></button></div>
      <div className="tenant-confirm-strip"><ShieldCheck/>{venue.companyName} → {venue.name} · клиент #{client.id}</div>
      <div className="modal-body"><Field label="Количество бонусов" type="number" value={amount} onChange={v=>setAmount(Number(v))}/><Field label="Причина / комментарий" value={reason} onChange={setReason}/>
        <div className="balance-preview"><span>Текущий баланс</span><b>{rub.format(client.balance)}</b><span>После операции</span><strong>{rub.format(mode==='credit'?client.balance+Math.max(0,amount):Math.max(0,client.balance-Math.max(0,amount)))}</strong></div>
        {error&&<div className="login-error">{error}</div>}
      </div>
      <div className="modal-actions"><button className="btn secondary" onClick={onCancel}>Отмена</button><button className="btn" disabled={busy||!Number.isSafeInteger(amount)||amount<=0||reason.trim().length<3} onClick={()=>mode==='debit'?setConfirm(true):void submit()}>{busy?'Сохраняем…':mode==='credit'?'Начислить':'Продолжить'}</button></div>
    </div></div>
    {confirm&&<ConfirmModal title={`Списать ${rub.format(amount)} бонусов?`} text={`Клиент: ${client.name}. Заведение: ${venue.companyName} → ${venue.name}. Операция появится в журнале действий.`} onCancel={()=>setConfirm(false)} onConfirm={()=>void submit()}/>}
  </>
}

function AchievementGrantModal({venue,client,onCancel,onSaved}:{venue:ApiVenue;client:DetailResponse;onCancel:()=>void;onSaved:()=>void}){
  const [configs,setConfigs]=useState<AchievementConfigResponse|null>(null),[selected,setSelected]=useState(''),[reason,setReason]=useState(''),[error,setError]=useState(''),[confirm,setConfirm]=useState(false)
  useEffect(()=>{apiGet<AchievementConfigResponse>(`/api/admin/venues/${venue.id}/achievements/manage`).then(v=>{setConfigs(v);setSelected(v.items[0]?.code||'')}).catch(e=>setError(e instanceof Error?e.message:'Ошибка списка'))},[venue.id])
  const submit=async()=>{try{await apiPost(`/api/admin/venues/${venue.id}/clients/${client.id}/achievements/grant`,{achievementCode:selected,reason,idempotencyKey:makeIdempotencyKey('achievement-grant')});onSaved()}catch(e){setError(e instanceof Error?e.message:'Не удалось выдать достижение.');setConfirm(false)}}
  return <>
    <div className="modal-layer"><button className="modal-scrim" onClick={onCancel}/><div className="modal editor-modal">
      <div className="modal-head"><div><span className="eyebrow">НАГРАДА КЛИЕНТУ</span><h2>Выдать достижение</h2></div><button className="icon-btn" onClick={onCancel}><X/></button></div>
      <div className="tenant-confirm-strip"><ShieldCheck/>{venue.companyName} → {venue.name} · {client.name}</div>
      <div className="modal-body"><label className="field"><span>Достижение</span><select value={selected} onChange={e=>setSelected(e.target.value)}>{configs?.items.map(x=><option key={x.code} value={x.code}>{x.title} · {x.code}</option>)}</select></label>
        <Field label="Причина" value={reason} onChange={setReason}/>{error&&<div className="login-error">{error}</div>}</div>
      <div className="modal-actions"><button className="btn secondary" onClick={onCancel}>Отмена</button><button className="btn" disabled={!selected||reason.trim().length<3} onClick={()=>setConfirm(true)}><Trophy/>Выдать</button></div>
    </div></div>
    {confirm&&<ConfirmModal title="Подтвердить выдачу?" text="Достижение и награда будут выданы один раз и появятся в журнале действий." onCancel={()=>setConfirm(false)} onConfirm={()=>void submit()}/>}
  </>
}

function CashbackModal({venue,client,onCancel,onSaved}:{venue:ApiVenue;client:DetailResponse;onCancel:()=>void;onSaved:()=>void}){
  const [value,setValue]=useState(client.cashbackPercent),[reason,setReason]=useState(''),[error,setError]=useState('')
  const submit=async()=>{try{await apiPut(`/api/admin/venues/${venue.id}/clients/${client.id}/cashback`,{cashbackPercent:value,reason,enabled:true});onSaved()}catch(e){setError(e instanceof Error?e.message:'Не удалось сохранить.')}}
  return <EditorModal title="Индивидуальный кешбэк" onCancel={onCancel} onSave={()=>void submit()}>
    <div className="tenant-confirm-strip"><ShieldCheck/>{venue.companyName} → {venue.name} · {client.name}</div>
    <Field label="Кешбэк, %" type="number" value={value} onChange={v=>setValue(Number(v))}/><Field label="Причина" value={reason} onChange={setReason}/>
    <SourceNote>Индивидуальный кэшбэк сохранится только для выбранного клиента и заведения.</SourceNote>
    {error&&<div className="login-error">{error}</div>}
  </EditorModal>
}


function EntitlementModal({venue,session,client,onCancel,onSaved}:{venue:ApiVenue;session:AdminSession;client:DetailResponse;onCancel:()=>void;onSaved:()=>void}){
  const [type,setType]=useState<'frame'|'item'|'digital_reward'>('frame'),[code,setCode]=useState(''),[reason,setReason]=useState(''),[error,setError]=useState(''),[confirm,setConfirm]=useState(false)
  const runtimeActive=type==='frame'&&session.capabilities.productionEntitlementWrites
  async function submit(){
    try{
      await apiPost(`/api/admin/venues/${venue.id}/clients/${client.id}/entitlements`,{
        entitlementType:type,entitlementCode:code,reason,idempotencyKey:makeIdempotencyKey('entitlement'),
      })
      onSaved()
    }catch(e){setError(e instanceof Error?e.message:'Не удалось выдать награду.');setConfirm(false)}
  }
  return <>
    <div className="modal-layer"><button className="modal-scrim" onClick={onCancel}/><div className="modal editor-modal">
      <div className="modal-head"><div><span className="eyebrow">НАГРАДА КЛИЕНТУ</span><h2>Рамка, товар или цифровой подарок</h2></div><button className="icon-btn" onClick={onCancel}><X/></button></div>
      <div className="tenant-confirm-strip"><ShieldCheck/>{venue.companyName} → {venue.name} · {client.name}</div>
      <div className="modal-body">
        <label className="field"><span>Тип</span><select value={type} onChange={e=>setType(e.target.value as typeof type)}><option value="frame">Рамка</option><option value="item">Товар</option><option value="digital_reward">Цифровой подарок</option></select></label>
        <Field label="Код награды" value={code} onChange={setCode}/>
        <Field label="Причина" value={reason} onChange={setReason}/>
        <SourceNote>{runtimeActive?'Рамка будет сразу выдана клиенту и появится в журнале действий.':'Награда сохранится для выбранного клиента и заведения.'}</SourceNote>
        {error&&<div className="login-error">{error}</div>}
      </div>
      <div className="modal-actions"><button className="btn secondary" onClick={onCancel}>Отмена</button><button className="btn" disabled={code.trim().length<1||reason.trim().length<3} onClick={()=>setConfirm(true)}><Gift/>Выдать</button></div>
    </div></div>
    {confirm&&<ConfirmModal title="Подтвердить выдачу?" text={`${venue.companyName} → ${venue.name} → ${client.name}. ${runtimeActive?'Рамка станет доступна сразу.':'Награда будет сохранена.'}`} onCancel={()=>setConfirm(false)} onConfirm={()=>void submit()}/>}
  </>
}
