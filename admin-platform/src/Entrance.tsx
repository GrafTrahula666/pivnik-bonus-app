import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowLeft, ArrowRight, CircleHelp, Pause, Play, X } from 'lucide-react'
import { SPACEVERSE_BRAND } from './branding'

const slides = [
  ['Весь бизнес в одной панели', 'Следите за продажами, работайте с клиентами и управляйте программой лояльности.'],
  ['Продажи в динамике', 'Сравнивайте выручку, количество чеков и средний чек за разные периоды.'],
  ['Гости, которые возвращаются', 'Изучайте историю покупок, настраивайте бонусы и создавайте акции для гостей.'],
]

function Introduction() {
  const [index, setIndex] = useState(0)
  return <section className="introduction" aria-label="Возможности Spaceverse">
    <div aria-live="polite" aria-atomic="true">
      <h2>{slides[index][0]}</h2>
      <p>{slides[index][1]}</p>
    </div>
    <div className="intro-controls">
      <button aria-label="Предыдущий слайд" onClick={() => setIndex((index + slides.length - 1) % slides.length)}><ArrowLeft/></button>
      {slides.map(([title], i) => <button key={title} aria-label={title} className="intro-dot"
        aria-current={index === i} onClick={() => setIndex(i)}/>)}
      <button aria-label="Следующий слайд" onClick={() => setIndex((index + 1) % slides.length)}><ArrowRight/></button>
    </div>
  </section>
}

function SignInHelp({demo, invite}: {demo?: boolean; invite?: boolean}) {
  const dialog = useRef<HTMLDialogElement>(null)
  return <>
    <button className="access-help" type="button" aria-haspopup="dialog" aria-label="Помощь со входом" onClick={() => dialog.current?.showModal()}>
      <CircleHelp/><span>Помощь</span>
    </button>
    <dialog ref={dialog} className="access-dialog" aria-labelledby="access-title"
      onClick={event => { if (event.target === dialog.current) dialog.current.close() }}>
      <article>
        <button className="icon-btn" type="button" aria-label="Закрыть помощь" onClick={() => dialog.current?.close()}><X/></button>
        <h2 id="access-title">Помощь со входом</h2>
        <h3>Впервые в Spaceverse?</h3>
        <p>Попросите владельца или администратора заведения предоставить доступ.
          {invite && ' Если у вас есть код, выберите «Войти по приглашению». Ссылку из приглашения можно открыть сразу.'}</p>
        {demo && <><h3>Как попробовать без аккаунта?</h3>
          <p>Выберите «Посмотреть демо-версию». В ней можно изучить панель на примере заведения. Изменения не сохраняются.</p></>}
        <h3>Не получается войти?</h3>
        <p>Проверьте адрес почты, раскладку клавиатуры и Caps Lock. Если забыли пароль, обратитесь к администратору заведения за восстановлением доступа.</p>
        <p>Приложения ваших гостей работают независимо от панели управления.</p>
      </article>
    </dialog>
  </>
}

export function Entrance({children, demo, invite, introduction = false}: {
  children: ReactNode; demo?: boolean; invite?: boolean; introduction?: boolean
}) {
  const [paused, setPaused] = useState(() => Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches))
  const scene = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const preference = window.matchMedia?.('(prefers-reduced-motion: reduce)')
    const update = () => setPaused(preference.matches)
    preference?.addEventListener('change', update)
    return () => preference?.removeEventListener('change', update)
  }, [])

  useEffect(() => {
    const layer = scene.current
    if (!layer || paused) return
    const move = (event: PointerEvent) => {
      if (event.pointerType !== 'mouse') return
      layer.style.setProperty('--shift-x', (0.5 - event.clientX / innerWidth) * 12 + 'px')
      layer.style.setProperty('--shift-y', (0.5 - event.clientY / innerHeight) * 8 + 'px')
    }
    window.addEventListener('pointermove', move)
    return () => window.removeEventListener('pointermove', move)
  }, [paused])

  const motionLabel = paused ? 'Включить движение фона' : 'Остановить движение фона'
  return <main className={introduction ? 'login-shell spaceverse-login' : 'login-shell access-flow'}>
    <div className="orbit" ref={scene} data-paused={paused} aria-hidden="true">
      <img src={SPACEVERSE_BRAND.background} alt="" fetchPriority="high"/>
      <i/><i/><i/>
    </div>
    <header className="access-header">
      <div className="login-brand"><img src={SPACEVERSE_BRAND.logo} alt="" className="brand-mark" /><b>{SPACEVERSE_BRAND.name}</b></div>
      <button type="button" className="background-motion-toggle" aria-pressed={paused} title={motionLabel} aria-label={motionLabel} onClick={() => setPaused(!paused)}>
        {paused ? <Play/> : <Pause/>}
      </button>
      <SignInHelp demo={demo} invite={invite}/>
    </header>
    <div className="access-body">
      {introduction && <Introduction/>}
      {children}
    </div>
  </main>
}
