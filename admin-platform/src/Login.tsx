import { useState, type FormEvent } from 'react'
import { ArrowRight, Eye, EyeOff, KeyRound, LockKeyhole, Mail, Play } from 'lucide-react'
import { login, type AdminSession } from './api'
import { Entrance } from './Entrance'

export function Login({onAuthenticated, onDemo, onInvite, onBack}: {
  onAuthenticated: (session: AdminSession) => void; onDemo?: () => void; onInvite?: () => void; onBack?: () => void
}) {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [visible, setVisible] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (busy) return
    setBusy(true)
    setError('')
    try {
      onAuthenticated(await login(email, password))
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось войти.')
    } finally {
      setBusy(false)
    }
  }

  return <Entrance introduction demo={Boolean(onDemo)} invite={Boolean(onInvite)}>
    <section className="login-card card">
      <h1 aria-label="Вход в панель управления">Вход в панель</h1>
      <p>Используйте ваш аккаунт Spaceverse</p>
      <form onSubmit={submit}>
        <div className="access-field">
          <label htmlFor="access-email">Электронная почта</label>
          <div className="access-input">
            <Mail/>
            <input id="access-email" aria-label="Email" type="email" placeholder="name@company.ru" autoComplete="username"
              required value={email} onChange={event => setEmail(event.target.value)}/>
          </div>
        </div>
        <div className="access-field">
          <label htmlFor="access-password">Пароль</label>
          <div className="access-input">
            <LockKeyhole/>
            <input id="access-password" type={visible ? 'text' : 'password'} placeholder="Введите пароль" autoComplete="current-password"
              required minLength={12} value={password} onChange={event => setPassword(event.target.value)}/>
            <button type="button" aria-label={visible ? 'Скрыть пароль' : 'Показать пароль'} onClick={() => setVisible(!visible)}>
              {visible ? <EyeOff/> : <Eye/>}
            </button>
          </div>
        </div>
        {error && <div className="login-error" role="alert">{error}</div>}
        <button className="btn login-submit" disabled={busy}>{busy ? 'Проверяем…' : 'Войти'}<ArrowRight/></button>
      </form>
      {onDemo && <>
        <div className="access-divider">или</div>
        <button type="button" className="btn secondary login-demo" disabled={busy} onClick={onDemo}><Play/>Посмотреть демо-версию</button>
      </>}
      {onInvite && <button type="button" className="invitation-link" disabled={busy} onClick={onInvite}><KeyRound/>Войти по приглашению</button>}
      {onBack && <button type="button" className="invitation-link" disabled={busy} onClick={onBack}>Назад к приглашению</button>}
    </section>
  </Entrance>
}
