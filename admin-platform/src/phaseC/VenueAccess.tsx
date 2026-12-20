import { useState } from 'react'
import { KeyRound, RefreshCw } from 'lucide-react'
import { apiPost, type ApiVenue } from '../api'
import { ConfirmModal } from '../ui'
import { useResource } from './common'
import './venue-onboarding.css'

interface Contract {
  id:string; companyId:string; companyName:string; venueId:string; venueName:string
  startsAt:string; endsAt:string; status:'scheduled'|'active'|'expired'
}
interface Invitation {
  id:string; contractId:string; email:string; expiresAt:string
  status:'pending'|'accepted'|'expired'|'revoked'
}
interface Issued {linkPath:string; verificationCode:string; expiresAt:string}
interface Owner {id:string; displayName:string; email:string}
interface Confirmation {title:string; text:string; path:string; body:object}
const base='/api/admin/venue-access'
const labels={scheduled:'Ожидает активации',active:'Действует',expired:'Срок истёк',pending:'Ожидает принятия',accepted:'Принято',revoked:'Отозвано'}
const date=(value:string)=>new Date(value).toLocaleString('ru-RU',{timeZone:'Europe/Moscow',dateStyle:'short',timeStyle:'short'})
const localTime=(time:number)=>new Date(time+3*3600_000).toISOString().slice(0,16)

function oneYearLater(value:string){
  const time=new Date(value+'Z')
  const month=time.getUTCMonth()
  time.setUTCFullYear(time.getUTCFullYear()+1)
  if(time.getUTCMonth()!==month)time.setUTCDate(0)
  return time.toISOString().slice(0,16)
}

export function VenueAccess({venues,onChanged}:{venues:ApiVenue[];onChanged:()=>void}){
  const {data,error,loading,reload}=useResource<{contracts:Contract[];invitations:Invitation[];owners:Owner[]}>(base)
  const [recipientAdminId,setRecipientAdminId]=useState('')
  const [venueId,setVenueId]=useState(''),[email,setEmail]=useState('')
  const [start,setStart]=useState(()=>localTime(Date.now()))
  const [confirmed,setConfirmed]=useState(false)
  const [issued,setIssued]=useState<Issued|null>(null)
  const [confirmation,setConfirmation]=useState<Confirmation|null>(null)
  const [busy,setBusy]=useState(false),[problem,setProblem]=useState('')
  const venue=venues.find(v=>v.id===venueId)
  const contract=data?.contracts.find(item=>item.venueId===venueId)
  const period=contract?[date(contract.startsAt),date(contract.endsAt)]:start?[date(start+'+03:00'),date(oneYearLater(start)+'+03:00')]:[]
  const linked=venue?.companyCode==='pivnik'&&venue.code==='pivnik'&&venue.legacyBarId
  const features=linked?'Клиенты и история, продажи, бонусы, акции, рассылки, каталог, оформление, настройки и журнал точки.'
    :'Отчёты кассы, настройки лояльности, каталог, акции, оформление и журнал точки.'

  function prepare(){
    if(!venue||!confirmed)return
    setConfirmation({title:'Выдать доступ владельцу?',
      text:`${email} получит доступ к точке «${venue.name}» компании «${venue.companyName}» с ${period[0]} до ${period[1]} МСК. ${features}`,
      path:base,body:{email,recipientAdminId:recipientAdminId||undefined,companyId:venue.companyId,venueId,dataConfirmed:confirmed,...(contract?{contractId:contract.id}:{startsAt:start})}})
  }
  async function submit(){
    if(!confirmation||busy)return
    setBusy(true);setProblem('');setConfirmation(null);setIssued(null)
    try{
      const result=await apiPost<Issued>(confirmation.path,confirmation.body)
      if(confirmation.path===base)setIssued(result)
      setConfirmed(false);reload();onChanged()
    }catch(error){setProblem(error instanceof Error?error.message:'Не удалось изменить доступ.')}
    finally{setBusy(false)}
  }
  return <section className="card onboarding" aria-label="Доступ к CRM" id="sv-access">
    <div className="onboarding-head"><div><span className="eyebrow">ДЕЙСТВУЮЩИЕ ЗАВЕДЕНИЯ</span>
      <h2>Доступ владельца к CRM</h2><p>К одному аккаунту можно подключить несколько заведений. У каждой точки свой договор. Ссылка действует до часа.</p></div><KeyRound/></div>
    <form onSubmit={event=>{event.preventDefault();prepare()}} onChange={()=>setIssued(null)}>
      <fieldset className="onboarding-fields" disabled={busy||loading||!data||Boolean(error)}>
        <label className="field"><span>Компания и точка</span><select required value={venueId} onChange={event=>{setVenueId(event.target.value);setConfirmed(false)}}>
          <option value="">Выберите заведение</option>
          {venues.map(item=><option key={item.id} value={item.id}>{item.companyName} · {item.name} · №{item.id}</option>)}
        </select></label>
        <label className="field"><span>Получатель доступа</span><select value={recipientAdminId} onChange={event=>{
          const id=event.target.value
          setRecipientAdminId(id);setEmail(data?.owners.find(owner=>owner.id===id)?.email||'');setConfirmed(false)
        }}>
          <option value="">Новый владелец</option>
          {data?.owners.map(owner=><option key={owner.id} value={owner.id}>{owner.displayName} · {owner.email}</option>)}
        </select></label>
        <label className="field"><span>Email владельца</span><input type="email" required maxLength={254} readOnly={Boolean(recipientAdminId)} value={email} onChange={event=>{setEmail(event.target.value);setConfirmed(false)}}/></label>
        {!contract&&<label className="field"><span>Активация по акту, МСК</span><input type="datetime-local" value={start} required onChange={event=>setStart(event.target.value)}/></label>}
        {venue&&<div className="field"><span>{contract?'Текущий договор':'12 месяцев обслуживания'}</span><b>{period.join(' — ')} МСК</b></div>}
      </fieldset>
      {venue&&<>
        <div className="onboarding-feedback"><b>{venue.companyName} · {venue.name} · №{venue.id}</b>
          <p>{features} Операции доступны в пределах подключённых функций. Права на другие точки не изменятся. Платформа и управление VK закрыты.</p>
          <p>Срок ограничивает доступ к CRM этой точки для всех пользователей, кроме главного администратора.</p>
        </div>
        <label className="onboarding-check"><input type="checkbox" required checked={confirmed} onChange={event=>setConfirmed(event.target.checked)}/>
          <span><b>Получатель и основание передачи истории гостей и бонусов проверены</b><small>Без подтверждения используйте демо.</small></span></label>
        <div className="onboarding-actions"><button className="btn" disabled={busy||loading||!data||Boolean(error)||!confirmed||contract?.status==='expired'}>{recipientAdminId?'Добавить заведение владельцу':'Выдать доступ к CRM'}</button></div>
      </>}
    </form>
    {(error||problem)&&<p role="alert" className="onboarding-feedback error">{error||problem}</p>}
    {issued&&<div className="onboarding-feedback">
      <b>Ссылка для {email} до {date(issued.expiresAt)} МСК</b>
      <div className="onboarding-invite-link"><label className="field"><span>Ссылка владельца</span>
        <input readOnly onFocus={event=>event.target.select()} value={new URL(issued.linkPath,window.location.origin).href}/></label>
        <label className="field"><span>Код для отдельного канала</span><input readOnly onFocus={event=>event.target.select()} value={issued.verificationCode}/></label></div>
      <p>Передайте ссылку на проверенный email, а код сообщите отдельно. Они показаны один раз. Автоматической отправки нет.</p>
    </div>}
    <div className="onboarding-list-head"><b>Договоры обслуживания</b><button className="btn secondary" disabled={loading||busy} onClick={()=>{reload();onChanged()}}><RefreshCw size={14}/>Обновить</button></div>
    {data?.contracts.map(item=><div key={item.id} className="onboarding-feedback">
      <b>{item.companyName} · {item.venueName} · №{item.venueId}</b>
      <p>{labels[item.status]} · {date(item.startsAt)} — {date(item.endsAt)} МСК</p>
      <ul className="onboarding-list">{data.invitations.filter(invite=>invite.contractId===item.id).map(invite=>
        <li key={invite.id}><div><b>{invite.email}</b><small>{labels[invite.status]}{invite.status==='pending'&&' до '+date(invite.expiresAt)+' МСК'}</small></div>
          {['accepted','pending'].includes(invite.status)&&<button disabled={busy} className="btn secondary" onClick={()=>setConfirmation({
            title:'Отозвать персональный доступ?',text:`${invite.email} потеряет доступ к точке «${item.venueName}». Если есть другие действующие точки, вход в них сохранится.`,
            path:base+'/'+invite.id+'/revoke-invitation',body:{}})}>Отозвать доступ</button>}</li>)}</ul>
      <form className="onboarding-actions" onSubmit={event=>{
        event.preventDefault()
        const endsAt=String(new FormData(event.currentTarget).get('endsAt'))
        setConfirmation({title:'Продлить договор?',text:`Доступ к CRM точки «${item.venueName}» продлится до ${date(endsAt+'+03:00')} МСК.`,
          path:base+'/'+item.id+'/renew',body:{endsAt}})
      }}>
        <label className="field"><span>Продлить до, МСК</span><input key={item.endsAt} required name="endsAt" type="datetime-local" defaultValue={oneYearLater(localTime(Date.parse(item.endsAt)))}/></label>
        <button className="btn secondary" disabled={busy}>Продлить</button>
        <button className="btn secondary" type="button" disabled={busy} onClick={()=>setConfirmation({title:'Отозвать договор?',
          text:`Все приглашения и доступы по договору точки «${item.venueName}» будут отозваны. Касса и гостевое приложение продолжат работу.`,
          path:base+'/'+item.id+'/revoke',body:{}})}>Отозвать договор</button>
      </form>
    </div>)}
    {confirmation&&<ConfirmModal title={confirmation.title} text={confirmation.text} onCancel={()=>setConfirmation(null)} onConfirm={()=>void submit()}/>}
  </section>
}
