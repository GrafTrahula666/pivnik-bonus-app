import { useEffect, useRef, useState } from 'react'
import {
  Activity, ArrowUpRight, BarChart3, Building2, ChevronDown, ClipboardList, Compass, Crown,
  Database, Gift, LayoutDashboard, LogOut, Megaphone, Menu, Settings, ShieldCheck,
  ShoppingBag, Sparkles, Store, TerminalSquare, TicketPercent, Trophy, Users, WalletCards,
  PackagePlus, Boxes, Search, X, type LucideIcon,
} from 'lucide-react'
import { SPACEVERSE_BRAND } from '../branding'
import type { Page } from '../appTypes'
import type { AdminRole, ApiVenue } from '../api'
import { cn } from '../ui'
import { DemoWatermark } from './DemoMode'

type Link = [id: Page, title: string, icon: LucideIcon, hint: string]
const sections: [string, Link[]][] = [
  ['Заведение', [
    ['overview','Обзор',LayoutDashboard,'Посмотреть продажи и основные показатели'],
    ['clients','Клиенты',Users,'Найти гостя, посмотреть историю и баланс'],
    ['operations','Операции',WalletCards,'Проверить покупки, начисления и списания'],
    ['analytics','Аналитика',BarChart3,'Изучить показатели за выбранный период'],
  ]],
  ['Программа лояльности', [
    ['loyalty','Лояльность',Crown,'Настроить кэшбэк, бонусы и уровни'],
    ['wheel','Колесо',Gift,'Посмотреть призы и шансы выигрыша'],
    ['achievements','Достижения',Trophy,'Проверить условия и награды'],
    ['shop','Магазин',ShoppingBag,'Открыть каталог и проверить остатки'],
    ['promotions','Акции',TicketPercent,'Проверить условия и сроки акций'],
    ['broadcast','Рассылки',Megaphone,'Перейти к сообщениям для гостей'],
  ]],
  ['Склад', [
    ['inventory','Остатки пива',Boxes,'Посмотреть запасы по сортам'],
    ['intake','Приход пива',PackagePlus,'Оформить поступление на склад'],
  ]],
  ['Управление', [
    ['brand','Оформление',Store,'Настроить оформление, контакты, реквизиты и правила заведения'],
    ['settings','Настройки',Settings,'Открыть параметры заведения и аккаунта'],
    ['audit','Журнал',ClipboardList,'Проверить, кто и что изменил'],
  ]],
  ['Управление сетью', [
    ['platform','Платформа',Activity,'Посмотреть состояние сети'],
    ['companies','Компании',Building2,'Найти организацию'],
    ['venues','Заведения',Store,'Выбрать точку и перейти в её панель'],
    ['developer','Разработчик',TerminalSquare,'Проверить состояние сервисов'],
  ]],
]
export const periods = ['Сегодня','7 дней','30 дней','3 месяца','Год'] as const
export type Period = (typeof periods)[number]
export type AppMode = 'production' | 'demo'
const trustedHiddenPages = new Set<Page>(['loyalty','wheel','achievements','shop','brand','intake','inventory'])
const networkPages = new Set<Page>(['platform','companies','venues','developer'])

function normalizeSearch(text: string) {
  return text.toLowerCase().trim().replaceAll('ё', 'е').replaceAll('э', 'е')
}

function Guide({links, onPage}: {links: Link[]; onPage: (page: Page) => void}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [query, setQuery] = useState('')
  const [intro, setIntro] = useState(false)
  const search = normalizeSearch(query)
  const results = links.filter(([,title,,hint]) => normalizeSearch(title + ' ' + hint).includes(search))
  function open(guide: boolean) {
    setQuery('')
    setIntro(guide)
    dialog.current?.showModal()
    dialog.current?.querySelector('input')?.focus()
  }
  useEffect(() => {
    function keyboard(event: KeyboardEvent) {
      if (!(event.metaKey || event.ctrlKey) || event.code !== 'KeyK') return
      if (document.querySelector('dialog[open], .drawer-layer, .modal-layer')) return
      event.preventDefault()
      open(false)
    }
    window.addEventListener('keydown', keyboard)
    return () => window.removeEventListener('keydown', keyboard)
  }, [])
  function navigate(id: Page) {
    dialog.current?.close()
    onPage(id)
  }
  return <>
    <button className="find-page" aria-haspopup="dialog" onClick={() => open(false)}>
      <Search size={16}/>Найти раздел<kbd>Ctrl K</kbd>
    </button>
    <div className="sidebar-foot">
      <button className="open-guide" onClick={() => open(true)} aria-haspopup="dialog">
        <Compass size={20}/>С чего начать?<ArrowUpRight size={16}/>
      </button>
    </div>
    <dialog ref={dialog} className="guide" aria-labelledby="guide-title"
      onClick={event => { if (event.target === dialog.current) dialog.current.close() }}>
      <div>
        <div className="guide-head">
          <img alt="" src={SPACEVERSE_BRAND.logo}/>
          <h2 id="guide-title">{intro ? 'С чего начать?' : 'Найти раздел'}</h2>
          <button className="icon-btn" onClick={() => dialog.current?.close()} aria-label="Закрыть поиск"><X/></button>
        </div>
        {intro && <p>Выберите задачу для своего заведения. В списке только те разделы, которые доступны вашему аккаунту.</p>}
        <label className="search"><Search size={18}/><input aria-label="Поиск по разделам" type="search" value={query} placeholder="Название или задача"
          onKeyDown={event => {
            if (event.key !== 'Enter' || event.nativeEvent.isComposing || !results.length) return
            // Closing a native dialog returns focus to its trigger before the default click.
            event.preventDefault()
            navigate(results[0][0])
          }}
          onChange={event => setQuery(event.target.value)}/></label>
        <div className="guide-links">
          {results.map(([id,title,Icon,hint]) => <button key={id} onClick={() => navigate(id)}>
            <Icon size={20}/><span><b>{title}</b><small>{hint}</small></span><ArrowUpRight size={17}/>
          </button>)}
          {!results.length && <p role="status">Такого раздела нет. Попробуйте другое название или очистите поиск.</p>}
        </div>
      </div>
    </dialog>
  </>
}

interface NavigationProps {
  venueOwner?: boolean
  page: Page; role: AdminRole; mode: AppMode; open: boolean; onClose: () => void; onPage: (p: Page) => void
  restricted?: boolean; setupOnly?: boolean; spaceverse?: boolean; intakeEnabled?: boolean; inventoryEnabled?: boolean; directorMarketing?: boolean
}

export function PhaseCSidebar({page, role, mode, open, onClose, onPage, restricted, setupOnly, spaceverse, intakeEnabled, inventoryEnabled, directorMarketing, venueOwner}: NavigationProps) {
  function visible([id]: Link) {
    if (networkPages.has(id)) return role === 'SUPER_ADMIN'
    if (id === 'brand') return Boolean(venueOwner)
    if (spaceverse && ['wheel','achievements','broadcast','brand'].includes(id) && !(id === 'broadcast' && directorMarketing)) return false
    if (id === 'inventory' && !(mode === 'production' && inventoryEnabled)) return false
    if (id === 'intake' && !(spaceverse && mode === 'production' && intakeEnabled)) return false
    if (setupOnly) return id === 'overview'
    return mode === 'demo' || !restricted || !trustedHiddenPages.has(id)
  }
  function describe(link: Link): Link {
    const [id,,icon] = link
    if (setupOnly && id === 'overview') return [id,'Подключение',icon,'Перейти к настройке заведения']
    if (restricted && mode === 'production' && id === 'settings') return [id,'Мой пароль',icon,'Изменить пароль для входа']
    return link
  }
  const groups = sections.map(([title,items]) => ({title, links: items.filter(visible).map(describe)}))
  const menu = useRef<HTMLElement>(null)
  useEffect(() => {
    if (!open) return
    const trigger = document.activeElement
    menu.current?.querySelector<HTMLButtonElement>('.close-menu')?.focus()
    const viewport = window.matchMedia('(max-width: 860px)')
    const collapse = () => { if (!viewport.matches) onClose() }
    viewport.addEventListener('change',collapse)
    return () => {
      viewport.removeEventListener('change',collapse)
      if (trigger instanceof HTMLElement) trigger.focus({preventScroll:true})
    }
  }, [open, onClose])

  return <>
    {open && <button className="scrim" onClick={onClose} tabIndex={-1} aria-label="Скрыть меню"/>}
    <aside ref={menu} className={cn('sidebar', open && 'open')} id="main-navigation"
      onKeyDown={event => { if (open && event.key === 'Escape' && !document.querySelector('dialog[open]')) onClose() }}>
      <div className="brand">
        <img src={SPACEVERSE_BRAND.logo} alt="" className="brand-mark"/><b>{SPACEVERSE_BRAND.name}</b>
        <button className="icon-btn close-menu" aria-label="Закрыть меню" onClick={onClose}><X/></button>
      </div>
      <Guide links={groups.flatMap(group => group.links)} onPage={onPage}/>
      <nav className="nav" aria-label="Разделы панели">
        {groups.map(({title,links}) => links.length > 0 && <div key={title}>
          <div className="nav-separator">{title}</div>
          {links.map(([id,label,Icon]) => <button key={id} aria-current={page === id ? 'page' : undefined}
            className={cn('nav-item',page === id && 'active')} onClick={() => onPage(id)}>
            <Icon size={18}/><span>{label}</span>
          </button>)}
        </div>)}
      </nav>
    </aside>
  </>
}

function Profile({name, role, demoOnly, onLogout}: {name: string; role: string; demoOnly: boolean; onLogout: () => void}) {
  const [state, setState] = useState<'closed'|'hover'|'open'>('closed')
  const open = state !== 'closed'
  const container = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const close = (e: PointerEvent) => { if (!container.current?.contains(e.target as Node)) setState('closed') }
    document.addEventListener('pointerdown', close)
    return () => document.removeEventListener('pointerdown', close)
  }, [open])
  return <div ref={container} className="profile-menu"
    onPointerEnter={event => { if (event.pointerType === 'mouse' && !open) setState('hover') }}
    onPointerLeave={() => { if (state === 'hover') setState('closed') }}
    onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setState('closed') }}
    onKeyDown={event => { if (event.key === 'Escape') { setState('closed'); container.current?.querySelector('button')?.focus() } }}>
    <button className="profile-button" aria-expanded={open} aria-label={'Аккаунт · ' + name} onClick={() => setState(state === 'open' ? 'closed' : 'open')}>
      <div className="avatar small">{name.split(' ').map(x => x[0]).slice(0,2).join('').toUpperCase()}</div>
      <div><b>{name}</b><span>{role}</span></div><ChevronDown size={15}/>
    </button>
    {open && <div className="profile-popover">
      <b>{name}</b><span>{role}</span>
      <button onClick={onLogout}><LogOut size={16}/>{demoOnly ? 'Выйти из демо' : 'Выйти'}</button>
    </div>}
  </div>
}

export function PhaseCTopbar({
  role,adminName,mode,venues,venueId,period,compare,onMenu,onVenue,onPeriod,onCompare,onMode,onLogout,demoOnly=false,hidePeriodControls=false,restricted=false,roleLabel,demoEnabled=true,
}:{
  role:AdminRole;adminName:string;mode:AppMode;venues:ApiVenue[];venueId:string;period:Period;compare:boolean;
  onMenu:()=>void;onVenue:(id:string)=>void;onPeriod:(p:Period)=>void;onCompare:(v:boolean)=>void;onMode:(m:AppMode)=>void;onLogout:()=>void;demoOnly?:boolean;hidePeriodControls?:boolean;restricted?:boolean;roleLabel?:string;demoEnabled?:boolean
}){
  return <>
    <header className="topbar">
      <button className="icon-btn mobile-menu" aria-controls="main-navigation" aria-label="Открыть меню" onClick={onMenu}><Menu size={20}/></button>
      <div className="tenant-select-wrap">
        <Store className="store-icon" size={18}/>
        <select className="tenant-select" aria-label="Заведение" value={venueId} onChange={e=>onVenue(e.target.value)} disabled={mode==='demo'||!venues.length}>
          {mode==='demo'?<option value="demo-pivnik">Демо · Заведение</option>:<>
            {!venues.length && <option value="">Нет заведений</option>}
            {role==='VENUE_ADMIN'&&venues.length>1&&<option value="__all__">ВСЕ ЗАВЕДЕНИЯ{venues.every(v=>v.companyId===venues[0]?.companyId)&&' · '+venues[0]?.companyName}</option>}
            {venues.map(v=><option key={v.id} value={v.id}>{v.companyName} · {v.name}</option>)}
          </>}
        </select>{mode!=='demo' && <ChevronDown size={15}/>}
      </div>
      <div className="topbar-grow"/>
      {!demoOnly && demoEnabled && <div className="mode-switch segmented">
        <button aria-pressed={mode==='production'} className={mode==='production'?'active':''} onClick={()=>onMode('production')}><Database size={14}/>Рабочий режим</button>
        <button aria-pressed={mode==='demo'} className={mode==='demo'?'active':''} onClick={()=>onMode('demo')}><Sparkles size={14}/>Демо</button>
      </div>}
      <Profile name={adminName} role={demoOnly?'Демо-режим':roleLabel||(role==='SUPER_ADMIN'?'Главный администратор':restricted?'Директор':'Владелец')} onLogout={onLogout} demoOnly={demoOnly}/>
      {mode==='demo'&&<DemoWatermark/>}
    </header>
    {!hidePeriodControls&&<div className="period-row">
      <div className="periods" role="group" aria-label="Период отчёта">
        {periods.map(p=><button key={p} aria-pressed={period===p} className={period===p?'active':''} onClick={()=>onPeriod(p)}>{p}</button>)}
      </div>
      {mode==='demo'&&<label className="compare"><input type="checkbox" checked={compare} onChange={e=>onCompare(e.target.checked)}/><span/>Сравнение</label>}
    </div>}
  </>
}

export function TenantDangerContext({role,mode,venue,onBack}:{role:AdminRole;mode:AppMode;venue:ApiVenue|null;onBack:()=>void}){
  if(mode==='demo'||!venue)return null
  return <div className="admin-context">
    <ShieldCheck size={16}/>{role==='SUPER_ADMIN'?'Главный администратор':venue.accessKind==='viewer'?'Директор «Пивника»':venue.accessKind==='trusted'?'Директор':'Владелец'} → {venue.companyName} → {venue.name}
    {role==='SUPER_ADMIN'&&<button onClick={onBack}>Вернуться к платформе</button>}
  </div>
}
