import { Entrance } from '../Entrance'
import { useEffect,useState } from 'react'
import { Link,ShieldCheck } from 'lucide-react'
import { acceptInvitation,apiPost,logout,type AdminSession } from '../api'
import { Login } from '../Login'
import './venue-onboarding.css'

interface Preview{companyName:string;venueName:string|null;role:string;status:string;expiresAt:string;startsAt?:string;endsAt?:string;requiresLogin?:boolean}
const tokenFormat = /^SV[IO]-[A-Za-z0-9_-]{43}$/
const date = (value:string)=>new Date(value).toLocaleString('ru-RU',{timeZone:'Europe/Moscow',dateStyle:'short',timeStyle:'short'})

function readCode(value:string){
  const text = value.trim()
  const hash = text.indexOf('#')
  if(hash === -1) return text
  return new URLSearchParams(text.slice(hash + 1)).get('invite') ?? text
}

export function InviteAcceptance({initialToken,session,onAccepted,onClose}:{initialToken:string;session:AdminSession|null;onAccepted:(session:AdminSession,draftId:string|null)=>void;onClose:()=>void}){
  const [token,setToken]=useState(initialToken),[preview,setPreview]=useState<Preview|null>(null)
  const [touched,setTouched]=useState(Boolean(initialToken))
  const invalid = touched && Boolean(token) && !tokenFormat.test(token)
  const [email,setEmail]=useState(''),[name,setName]=useState(''),[password,setPassword]=useState('')
  const [verificationCode,setVerificationCode]=useState('')
  const [phone,setPhone]=useState(''),[telegram,setTelegram]=useState(''),[vk,setVk]=useState('')
  const venueLink=token.startsWith('SVO-')
  const addVenue=venueLink&&preview?.requiresLogin
  const [activeSession,setActiveSession]=useState(session),[loginMode,setLoginMode]=useState(false)
  const [busy,setBusy]=useState(false),[error,setError]=useState('')
  useEffect(()=>{
    let cancelled=false
    setPreview(null);setError('')
    if(tokenFormat.test(token))apiPost<{invitation:Preview}>('/api/admin/onboarding/invitations/preview',{token})
      .then(result=>{if(!cancelled)setPreview(result.invitation)}).catch(error=>{if(!cancelled)setError(error instanceof Error?error.message:'Не удалось проверить приглашение.')})
    return()=>{cancelled=true}
  },[token])
  async function accept(current=activeSession){
    if(busy)return
    if(addVenue&&!current){setLoginMode(true);return}
    setBusy(true);setError('')
    try{
      const result=await acceptInvitation({token,...(current?{}:{email,displayName:name,password}),...(venueLink?{verificationCode}:{}),
        ...(venueLink&&!current?{phone,telegram,vk}:{})})
      setPassword('');window.history.replaceState(null,'',window.location.pathname+window.location.search)
      onAccepted(result,result.draftId)
    }catch(error){setError(error instanceof Error?error.message:'Приглашение не подтверждено. Повторите вход.')}
    finally{setBusy(false)}
  }
  if(loginMode&&!activeSession)return <Login onBack={()=>setLoginMode(false)} onAuthenticated={value=>{setActiveSession(value);setLoginMode(false);if(!venueLink)void accept(value)}}/>
  return <Entrance invite><section className="login-card card">
    <div className="login-icon"><Link/></div><h1>Подключение по приглашению</h1>
    <form onSubmit={event=>{event.preventDefault();void accept()}}>
      <label className="field"><span>Код приглашения</span>
        <input required placeholder="Вставьте код или ссылку" autoComplete="off" spellCheck={false}
          value={token} onChange={event=>setToken(readCode(event.target.value))} onBlur={()=>setTouched(true)}
          aria-invalid={invalid} aria-describedby={invalid?'invite-format':undefined}
          readOnly={tokenFormat.test(initialToken)} maxLength={2048}/>
      </label>
      {invalid&&<div id="invite-format" className="login-error" role="alert">Проверьте код. Скопируйте его целиком или вставьте ссылку из приглашения.</div>}
      {preview&&<div className="onboarding-feedback"><b>{preview.companyName}{preview.venueName?' · '+preview.venueName:''}</b><p>Доступ: {preview.role==='viewer'?'только просмотр':preview.role==='owner'?'владелец выбранной области':'управляющий'}.</p>
        {venueLink&&preview.startsAt&&preview.endsAt?<p>CRM с {date(preview.startsAt)} до {date(preview.endsAt)} МСК. Ссылка действует до {date(preview.expiresAt)} МСК.</p>
        :preview.status==='active'?<p>Создайте учётную запись или войдите в существующую. Затем продолжите настройку заведения.</p>:<p>{preview.status==='consumed'?'Приглашение принято. Войдите в принявшую его учётную запись.':preview.status==='expired'?'Срок приглашения истёк. Попросите владельца создать новое.':'Приглашение отозвано. Попросите владельца создать новое.'}</p>}
      </div>}
      {activeSession?<p>Вы вошли как <b>{activeSession.admin.email}</b>. {venueLink&&!addVenue&&'Для создания личной учётной записи выйдите из панели.'}</p>:addVenue?<p>Войдите в свой аккаунт владельца, чтобы добавить заведение.</p>:(!venueLink||preview)&&<>
        <label className="field"><span>Ваше имя</span><input required maxLength={80} autoComplete="name" value={name} onChange={event=>setName(event.target.value)}/></label>
        <label className="field"><span>Email</span><input required type="email" maxLength={254} autoComplete="username" value={email} onChange={event=>setEmail(event.target.value)}/></label>
        {venueLink&&<details className="onboarding-feedback"><summary>Контакты для связи с SPACEVERSE · по желанию</summary>
          <label className="field"><span>Телефон</span><input type="tel" autoComplete="tel" maxLength={24} value={phone} onChange={event=>setPhone(event.target.value)}/></label>
          <label className="field"><span>Telegram</span><input placeholder="@username" maxLength={33} value={telegram} onChange={event=>setTelegram(event.target.value)}/></label>
          <label className="field"><span>VK</span><input placeholder="Имя профиля или id123456" maxLength={65} value={vk} onChange={event=>setVk(event.target.value)}/></label>
        </details>}
        <label className="field"><span>Новый пароль</span><input placeholder="От 12 символов" required type="password" minLength={12} maxLength={256} autoComplete="new-password" value={password} onChange={event=>setPassword(event.target.value)}/></label>
      </>}
      {venueLink&&preview&&Boolean(activeSession)===Boolean(addVenue)&&<label className="field"><span>Код подтверждения</span><input required inputMode="numeric" pattern="[0-9]{8}" maxLength={8} autoComplete="one-time-code" value={verificationCode} onChange={event=>setVerificationCode(event.target.value)}/></label>}
      {error&&<div className="login-error" role="alert">{error}</div>}
      <button className="btn login-submit" disabled={busy||!preview||Boolean(venueLink&&activeSession&&!addVenue)||['expired','revoked'].includes(preview.status)}>{busy?'Проверяем…':addVenue?activeSession?'Добавить заведение':'Войти в аккаунт владельца':venueLink?'Создать учётную запись CRM':activeSession?'Принять и открыть мастер':'Создать учётную запись и открыть мастер'}</button>
    </form>
    {!activeSession&&!venueLink&&<button className="btn secondary login-demo" onClick={()=>setLoginMode(true)}>У меня уже есть учётная запись</button>}
    {activeSession&&<button className="btn secondary login-demo" onClick={()=>void logout().then(()=>{setActiveSession(null);setLoginMode(!venueLink)})}>{venueLink?'Выйти из панели':'Войти другой учётной записью'}</button>}
    <button className="btn secondary login-demo" onClick={onClose}>Вернуться к панели</button>
    <div className="login-safety"><ShieldCheck/><span>{addVenue?'Подтвердите добавление кодом от администратора. Пароль останется прежним.':venueLink?'Введите адрес получателя и код из отдельного сообщения администратора. Пароль задайте самостоятельно.':'Приглашение не включает заведение автоматически. Статус подключения подтвердит сервер.'}</span></div>
  </section></Entrance>
}
