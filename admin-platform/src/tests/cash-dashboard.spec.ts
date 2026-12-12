import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe,expect,it } from 'vitest'
import { CashDashboard,type CashReport } from '../phaseC/CashDashboard'
import { isCashReport } from '../phaseC/cash-report'

const report:CashReport={connection:{state:'connected',lastSuccessAt:'2026-10-02T12:00:00Z'},all:{
  salesCents:'100001',returnsCents:'25001',netCents:'75000',averageCents:'50001',
  receiptCount:2,saleDocuments:2,returnDocuments:1,
  days:[{label:'2026-10-02',amountCents:'75000'}],payments:[{label:'CASH',amountCents:'75000'}],
}}
describe('cash register dashboard',()=>{
  it('shows opt-in period changes on the primary KPIs, without inventing customer data',()=>{
    const current={...report,app:{...report.all!,activeBuyers:1}}
    const other={...report,all:{...report.all!,netCents:'50000',receiptCount:1,averageCents:'40000'},app:{...report.all!,activeBuyers:2}}
    const comparisonSnapshot={report:other,periodLabel:'01.10.2026 — 02.10.2026'}
    const before=renderToStaticMarkup(createElement(CashDashboard,{report:current}))
    expect(before).not.toContain('cash-kpi-trend')
    const html=renderToStaticMarkup(createElement(CashDashboard,{report:current,comparisonSnapshot}))
    expect((html.match(/class="cash-kpi-trend"/g)||[])).toHaveLength(4)
    for(const value of ['+50%','+100%','−50%','+25%'])expect(html).toContain(value)
    expect(html).toContain('01.10.2026 — 02.10.2026')
    const missing=renderToStaticMarkup(createElement(CashDashboard,{report,comparisonSnapshot}))
    expect((missing.match(/class="cash-kpi-trend"/g)||[])).toHaveLength(3)
    const stale=renderToStaticMarkup(createElement(CashDashboard,{report:{...current,connection:{...current.connection,state:'error'}},comparisonSnapshot}))
    expect(stale).not.toContain('cash-kpi-trend')
  })

  it('does not turn missing, disabled or incomplete cash data into zeros or loyalty revenue',()=>{
    for(const value of [undefined,{...report,connection:{state:'not_connected'}},{...report,connection:{state:'syncing'}}]){
      const html=renderToStaticMarkup(createElement(CashDashboard,{report:value}))
      expect(html).toContain('Нет данных')
      expect(html).not.toContain('₽ 0,00')
      expect(html).not.toContain('₽ 750,00')
    }
  })
  it('shows the last full pass as ready data while the next pass runs',()=>{
    const html=renderToStaticMarkup(createElement(CashDashboard,{report:{...report,connection:{...report.connection,state:'syncing'}}}))
    expect(html).toContain('Данные Эвотора')
    expect(html).toContain('₽ 750,00')
    expect(html).not.toContain('неполными')
    expect(html).toContain('на момент последней полной сверки')
  })
  it('shows cash sales/returns and operations without inventing customers',()=>{
    const html=renderToStaticMarkup(createElement(CashDashboard,{report}))
    expect(html).toContain('₽ 750,00')
    expect(html).toContain('Операций')
    expect(html).toContain('Продажи за вычетом возвратов')
    expect(html).not.toContain('Повторных клиентов')
    expect(html).not.toContain('Клиентов всего')
    expect((html.match(/class="kpi card live-kpi"/g)||[])).toHaveLength(3)
    expect((html.match(/class="kpi card live-kpi kpi-unavailable"/g)||[])).toHaveLength(1)
    expect((html.match(/class="kpi card live-kpi(?: kpi-unavailable)?"/g)||[])).toHaveLength(4)
    expect(html).toContain('Чеков продажи')
    expect(html).toContain('Клиентов PIVNIK')
    expect(html).toContain('Дополнительные показатели кассы')
    expect(html).toContain('Состав выручки')
    expect(html).toContain('aria-label="Дополнительные показатели кассы"')
    expect(html).not.toContain('<details class="card cash-secondary-metrics">')
    expect(html).toContain('Клиентов PIVNIK</span>')
    expect(html).toContain('Только покупатели со связанными с приложением SELL')
    expect(html).toContain('<section class="card cash-calculation-details" aria-label="Состав выручки">')
    expect(html).not.toContain('<details class="card cash-calculation-details">')
    expect(html).toContain('Подтверждённые чеки продажи')
    expect(html).toContain('Выручка = продажи − возвраты')
    const unknown=renderToStaticMarkup(createElement(CashDashboard,{report:{...report,all:{...report.all!,receiptCount:null,averageCents:null}}}))
    expect(unknown).toContain('Нет данных')
  })

  it('prioritizes confirmed receipts without manufacturing total unique cash customers',()=>{
    const html=renderToStaticMarkup(createElement(CashDashboard,{report}))
    const primary=html.split('<div class="kpi-grid cash-primary-kpis"')[1]?.split('</div><p class="cash-insight-period">')[0]||''
    expect(primary).toContain('Чеков продажи')
    expect(primary).toContain('Клиентов PIVNIK')
    expect(primary).toContain('Нет данных')
    expect(primary.indexOf('Выручка')).toBeLessThan(primary.indexOf('Чеков продажи'))
    expect(primary.indexOf('Чеков продажи')).toBeLessThan(primary.indexOf('Клиентов PIVNIK'))
    expect(primary.indexOf('Клиентов PIVNIK')).toBeLessThan(primary.indexOf('Средний чек'))
    const withLinked={...report,app:{...report.all!,activeBuyers:1}}
    const linkedHtml=renderToStaticMarkup(createElement(CashDashboard,{report:withLinked}))
    expect(linkedHtml).toContain('Только покупатели со связанными с приложением SELL')
    expect(linkedHtml).toContain('Клиентов PIVNIK')
    expect(linkedHtml).toContain('>1</div>')
  })
  it('uses only already-synchronized POS hours and items, including returns and fractional quantities',()=>{
    const detailed:CashReport={...report,all:{...report.all!,
      hours:[{label:'09',amountCents:'75050'},{label:'10',amountCents:'-50'}],
      products:[
        {name:'Лагер <сезон>',measure:'л',quantityMillis:'1500',salesCents:'90001',returnCents:'25001',netCents:'65000'},
        {name:'Сидр',measure:'шт',quantityMillis:'1000',salesCents:'10000',returnCents:'0',netCents:'10000'},
      ],
    }}
    const html=renderToStaticMarkup(createElement(CashDashboard,{report:detailed}))
    expect(html).toContain('Выручка по часам')
    expect(html).toContain('09:00')
    expect(html).toContain('10:00')
    expect(html).toContain('−₽ 0,50')
    expect((html.match(/data-cash-hour=/g)||[])).toHaveLength(24)
    expect(html).toContain('00:00–00:59 · ₽ 0,00')
    expect(html).toContain('Сумма за одинаковые часы')
    expect(html).toContain('Продажи по товарам')
    expect(html).toContain('Лагер &lt;сезон&gt;')
    expect(html).toContain('1,5 л')
    expect(html).toContain('₽ 650,00')
    expect(html.indexOf('Лагер &lt;сезон&gt;')).toBeLessThan(html.indexOf('Сидр'))
    expect(isCashReport(detailed)).toBe(true)
  })
  it('distinguishes a single Moscow day from summed hours across a period and keeps chart labels exact',()=>{
    const single={...report,period:{from:'2026-10-01T21:00:00Z',until:'2026-10-02T21:00:00Z',timeZone:'Europe/Moscow'},all:{...report.all!,hours:[{label:'09',amountCents:'9007199254740993123'}]}}
    const html=renderToStaticMarkup(createElement(CashDashboard,{report:single}))
    expect(html).toContain('За 02.10.2026 · один календарный день')
    expect(html).toContain('09:00–09:59 · ₽ 90\u00a0071\u00a0992\u00a0547\u00a0409\u00a0931,23')
    const multi=renderToStaticMarkup(createElement(CashDashboard,{report:{...single,period:{...single.period,until:'2026-10-03T21:00:00Z'}}}))
    expect(multi).toContain('02.10.2026 — 03.10.2026 · сумма за одинаковые часы всех дней периода')
  })
  it('does not invent POS projections when they are unavailable or leak them into an unavailable app cohort',()=>{
    const html=renderToStaticMarkup(createElement(CashDashboard,{report}))
    expect(html).toContain('Нет данных о продажах по часам')
    expect(html).toContain('Нет данных о товарных позициях')
    const app=renderToStaticMarkup(createElement(CashDashboard,{report,mode:'app'}))
    expect(app).not.toContain('Выручка по часам')
    expect(app).not.toContain('Продажи по товарам')
    expect(html).not.toContain('₽ 0,00')
  })
  it('shows only confirmed linked POS products and hours inside the PIVNIK purchase view',()=>{
    const app={
      ...report.all!,salesCents:'40000',returnsCents:'10000',netCents:'30000',receiptCount:1,
      averageCents:'40000',saleDocuments:1,returnDocuments:1,
      days:[{label:'2026-10-02',amountCents:'30000'}],
      hours:[{label:'08',amountCents:'30000'}],
      products:[{name:'Крафт PIVNIK',measure:'л',quantityMillis:'500',salesCents:'40000',returnCents:'10000',netCents:'30000'}],
    }
    const total={...report.all!,products:[
      {name:'Крафт PIVNIK',measure:'л',quantityMillis:'500',salesCents:'40000',returnCents:'10000',netCents:'30000'},
      {name:'Только общий ассортимент',measure:'шт',quantityMillis:'1000',salesCents:'60001',returnCents:'15001',netCents:'45000'},
    ]}
    const linked:CashReport={...report,all:total,app}
    expect(isCashReport(linked)).toBe(true)
    const html=renderToStaticMarkup(createElement(CashDashboard,{report:linked,mode:'app'}))
    expect(html).toContain('Продажи по товарам · PIVNIK')
    expect(html).toContain('Выручка по часам · PIVNIK')
    expect(html).toContain('Крафт PIVNIK')
    expect(html).toContain('08:00')
    expect(html).toContain('Только чеки с подтверждённой связью PIVNIK')
    expect(html).not.toContain('Только общий ассортимент')
    const overall=renderToStaticMarkup(createElement(CashDashboard,{report:linked,mode:'all'}))
    expect(overall).toContain('Только общий ассортимент')
  })
  it('rejects malformed or inconsistent optional Evotor hour/product projections',()=>{
    const base=report.all!
    const valid={...report,all:{...base,hours:[{label:'09',amountCents:'-1'}],
      products:[{name:'Товар',measure:'шт',quantityMillis:'-500',salesCents:'100',returnCents:'200',netCents:'-100'}]}}
    expect(isCashReport(valid)).toBe(true)
    for(const bad of [
      {hours:[{label:'24',amountCents:'1'}]},
      {hours:[{label:'09',amountCents:'NaN'}]},
      {products:[{...valid.all.products[0],quantityMillis:'1.5'}]},
      {products:[{...valid.all.products[0],netCents:'100'}]},
      {products:[{...valid.all.products[0],measure:42}]},
    ])expect(isCashReport({...valid,all:{...valid.all,...bad}})).toBe(false)
  })

  it('keeps exact cents beyond floating-point precision and renders stale totals with a warning',()=>{
    const html=renderToStaticMarkup(createElement(CashDashboard,{report:{...report,all:{...report.all!,netCents:'9007199254740993123',averageCents:'-1'},connection:{...report.connection,state:'error',errorCode:'network'}}}))
    expect(html).toContain('₽ 90\u00a0071\u00a0992\u00a0547\u00a0409\u00a0931,23')
    expect(html).toContain('−₽ 0,01')
    expect(html).toContain('Не удалось обновить кассу')
    expect(html).toContain('₽ 750,00')
  })
})
