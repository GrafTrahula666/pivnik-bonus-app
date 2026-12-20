import { expect, test, type Page } from '@playwright/test'

// Browser-only fixtures for existing UI contracts. These do not enable the
// production tenant reader, authenticate real accounts or call provider APIs.
const venues = [
  { id: '101', companyId: '10', companyCode: 'pivnik', companyName: 'Компания A', code: 'a-one', name: 'Точка A1', address: null, legacyBarId: '1', accessKind: 'owner' },
  { id: '102', companyId: '10', companyCode: 'pivnik', companyName: 'Компания A', code: 'a-two', name: 'Точка A2', address: null, legacyBarId: '2', accessKind: 'owner' },
  { id: '201', companyId: '20', companyCode: 'beta', companyName: 'Компания B', code: 'b-one', name: 'Точка B1', address: null, legacyBarId: null, accessKind: 'owner' },
]
const customer = (venueId: string) => ({
  id: venueId, name: `Клиент точки ${venueId}`, username: null, registeredAt: '2026-10-01T12:00:00Z',
  membershipStatus: 'active', balance: 0, lifetimeSpend: 100, averageCheck: 100, operationCount: 1,
  lastActivityAt: '2026-10-01T12:00:00Z', bonusEarned: 0, bonusRedeemed: 0, platform: 'unknown',
  level: 'Начальный', cashbackPercent: 0, visitCount: null, visitCountReason: 'Нет событий посещения',
  segment: 'new', maxCheck: 100, firstActivityAt: '2026-10-01T12:00:00Z', paidMlTotal: 0,
  giftMlBalance: 0, identities: [], timeline: [], achievements: [], wheelHistory: [], shopPurchases: [],
})

function gate() {
  let release!: () => void
  const promise = new Promise<void>(resolve => { release = resolve })
  return { promise, release }
}

async function app(page: Page, options: { slowList?: string; listGate?: ReturnType<typeof gate>; detailGate?: ReturnType<typeof gate> } = {}) {
  await page.route('**/api/admin/**', async route => {
    const url = new URL(route.request().url())
    if (url.pathname === '/api/admin/auth/session') return route.fulfill({ json: {
      admin: { id: '11', email: 'owner@fixture.invalid', displayName: 'Тестовый владелец', role: 'VENUE_ADMIN' },
      csrfToken: 'fixture-only', capabilities: { writes: false, productionBonusWrites: false,
        productionAchievementWrites: false, productionEntitlementWrites: false, demo: false },
    } })
    if (url.pathname === '/api/admin/venues') return route.fulfill({ json: { venues } })
    if (url.pathname === '/api/admin/venues/101/operations') return route.fulfill({ json: { rows: [{
      id:'op1',occurred_at:'2026-10-01T12:00:00Z',first_name:'Клиент',last_name:'Один',
      user_id:'101',mode:'accrue',status:'completed',checkAmount:100,cashPaid:100,
      bonusEarned:5,bonusSpent:0,is_suspicious:false,reason:null,reward_code:null,username:'fixture_one',discount:0,balance_after:35,
    },{
      id:'op2',occurred_at:'2026-10-02T12:00:00Z',first_name:'Клиент',last_name:'Два',
      user_id:'102',mode:'redeem',status:'completed',checkAmount:150.50,cashPaid:140.5,
      bonusEarned:0,bonusSpent:10,is_suspicious:false,reason:'Проверка списания',reward_code:null,
    }] } })
    if (url.pathname === '/api/admin/venues/101/audit') return route.fulfill({ json: { rows: [{
      id:'audit1',created_at:'2026-10-01T12:00:00Z',admin_name:'Администратор',admin_role:'VENUE_ADMIN',
      company_name:'Компания A',venue_name:'Точка A1',action:'customer.read',entity_type:'user',
      entity_id:'101',reason:'Проверка',before_value:null,after_value:null,
    }] } })
    const clients = /^\/api\/admin\/venues\/(101|102|201)\/clients(?:\/(segments|\d+))?$/.exec(url.pathname)
    if (clients) {
      const [, venueId, child] = clients
      if (!child) {
        if (venueId === options.slowList) await options.listGate?.promise
        if (venueId === '201') return route.fulfill({ status: 409, json: {
          error: 'Клиентский источник этой компании ещё не подключён', code: 'LEGACY_ADAPTER_NOT_TENANT_SAFE',
        } })
        return route.fulfill({ json: { total: 1, rows: [customer(venueId!)] } })
      }
      if (child === 'segments') return route.fulfill({ json: { segments: { new: 1, regular: 0, active: 0, lapsing: 0, gone: 0, never: 0 } } })
      if (child !== venueId) return route.fulfill({ status: 404, json: { error: 'Клиент другой точки недоступен', code: 'CUSTOMER_NOT_FOUND' } })
      if (venueId === '101') await options.detailGate?.promise
      return route.fulfill({ json: customer(venueId!) })
    }
    return route.fulfill({ status: 503, json: { error: 'Источник не настроен в браузерной фикстуре' } })
  })
  await page.goto('/')
  await expect(page.locator('.tenant-select')).toHaveValue('101')
  if (await page.locator('.mobile-menu').isVisible()) await page.locator('.mobile-menu').click()
  await page.getByRole('button', { name: 'Клиенты', exact: true }).click()
  await expect(page.getByText('Клиент точки 101', { exact: true })).toBeVisible()
}

for (const [target, label] of [['102', 'another venue in the same company'], ['201', 'another company']] as const) {
  test(`CRM clears table and drawer immediately when switching to ${label}`, async ({ page }, info) => {
    const nextList = gate()
    await app(page, { slowList: target, listGate: nextList })
    await page.getByText('Клиент точки 101', { exact: true }).click()
    await expect(page.locator('.drawer h2')).toHaveText('Клиент точки 101')
    try {
      await page.locator('.tenant-select').selectOption(target)
      await expect(page.getByText('Клиент точки 101', { exact: true })).toHaveCount(0)
      await expect(page.locator('.drawer')).toHaveCount(0)
      await expect(page.getByText('Загрузка реальных данных…', { exact: true })).toBeVisible()
    } finally {
      nextList.release()
    }
    if (target === '201') {
      await expect(page.getByText('Клиентский источник этой компании ещё не подключён', { exact: true })).toBeVisible()
      await expect(page.getByText('Клиент точки 101', { exact: true })).toHaveCount(0)
    } else await expect(page.getByText(`Клиент точки ${target}`, { exact: true })).toBeVisible()
    await page.screenshot({ path: info.outputPath(`crm-scope-${target}.png`), fullPage: true })
  })
}

test('a delayed customer response cannot reopen data from the previous scope', async ({ page }) => {
  const oldDetail = gate()
  await app(page, { detailGate: oldDetail })
  await page.getByText('Клиент точки 101', { exact: true }).click()
  await expect(page.locator('.drawer h2')).toHaveText('Загрузка…')
  await page.locator('.tenant-select').selectOption('102')
  await expect(page.getByText('Клиент точки 102', { exact: true })).toBeVisible()
  const previousResponse = page.waitForResponse(response => response.url().endsWith('/venues/101/clients/101'))
  oldDetail.release()
  await (await previousResponse).finished()
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
  await expect(page.getByText('Клиент точки 101', { exact: true })).toHaveCount(0)
  await expect(page.locator('.drawer')).toHaveCount(0)
})

for (const viewport of [{ label: 'desktop', width: 1440, height: 900 }, { label: 'mobile', width: 390, height: 844 }]) {
  test(`customer drawer remains above its backdrop on ${viewport.label}`, async ({ page }) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height })
    await app(page)
    await page.getByText('Клиент точки 101', { exact: true }).click()
    await expect(page.locator('.drawer h2')).toHaveText('Клиент точки 101')
    // The slide-in briefly translates the drawer past the viewport edge.
    await page.locator('.drawer').evaluate(async element => {
      await Promise.all(element.getAnimations().map(animation => animation.finished))
    })

    const layers = await page.evaluate(() => {
      const layer = document.querySelector('.drawer-layer')
      const drawer = layer?.querySelector('.drawer')
      if (!layer || !drawer) return { portalled: false, drawerOnTop: false, sidebarCovered: false, fits: false }
      const rect = drawer.getBoundingClientRect()
      const foreground = document.elementFromPoint(rect.left + Math.min(36, rect.width / 2), rect.top + 100)
      const background = document.elementFromPoint(8, window.innerHeight / 2)
      return {
        portalled: layer.parentElement === document.body,
        drawerOnTop: drawer === foreground || drawer.contains(foreground),
        sidebarCovered: background?.classList.contains('drawer-scrim') ?? false,
        fits: rect.left >= 0 && rect.right <= window.innerWidth && rect.top >= 0 && rect.bottom <= window.innerHeight,
      }
    })
    expect(layers.portalled).toBe(true)
    expect(layers.drawerOnTop).toBe(true)
    expect(layers.fits).toBe(true)
    if (viewport.width > 860) expect(layers.sidebarCovered).toBe(true)

    await page.locator('.drawer-head .icon-btn').click()
    await expect(page.locator('.drawer-layer')).toHaveCount(0)
  })
}

test('CRM column heading requests a server-wide sort and reverses its direction', async ({ page }) => {
  await app(page)
  const operations = page.locator('th').filter({ has: page.getByRole('button', { name: /^Сортировать по: Операции/ }) })
  const spend = page.locator('th').filter({ has: page.getByRole('button', { name: /^Сортировать по: Сумма покупок/ }) })

  const request = (column: string, direction: string) => page.waitForRequest(r => {
    const u = new URL(r.url())
    return u.pathname.endsWith('/venues/101/clients') && u.searchParams.get('sort') === column && u.searchParams.get('direction') === direction
  })
  const first = request('operations','desc')
  await operations.locator('button').click()
  await first
  await expect(operations).toHaveAttribute('aria-sort','descending')

  const reverse = request('operations','asc')
  await operations.locator('button').click()
  await reverse
  await expect(operations).toHaveAttribute('aria-sort','ascending')

  const money = request('spend','desc')
  await spend.locator('button').click()
  await money
  await expect(spend).toHaveAttribute('aria-sort','descending')
  await expect(operations).toHaveAttribute('aria-sort','none')
})

test('operation and audit headers request sorting from the server before limiting rows', async ({ page }) => {
  await app(page)
  const request = (endpoint: string, column: string) => page.waitForRequest(r => {
    const url = new URL(r.url())
    return url.pathname.endsWith(endpoint) && url.searchParams.get('sort') === column && url.searchParams.get('direction') === 'desc'
  })
  if (await page.locator('.mobile-menu').isVisible()) await page.locator('.mobile-menu').click()
  await page.getByRole('button',{name:'Операции',exact:true}).click()
  const operations = page.getByRole('button',{name:/Сортировать по: Чек/})
  await expect(operations).toBeVisible()
  const first = request('/venues/101/operations','check')
  await operations.click()
  await first
  if (await page.locator('.mobile-menu').isVisible()) await page.locator('.mobile-menu').click()
  await page.getByRole('button',{name:'Журнал',exact:true}).click()
  const audit = page.getByRole('button',{name:/Сортировать по: Администратор/})
  await expect(audit).toBeVisible()
  const second = page.waitForRequest(r => {
    const u=new URL(r.url())
    return u.pathname.endsWith('/venues/101/audit') && u.searchParams.get('sort')==='admin' && u.searchParams.get('direction')==='asc'
  })
  await audit.click()
  await second
})

test('operations show distinct customer and transaction details by row and keyboard', async ({page})=>{
  await app(page)
  if(await page.locator('.mobile-menu').isVisible()) await page.locator('.mobile-menu').click()
  await page.getByRole('button',{name:'Операции',exact:true}).click()
  await page.getByText('Клиент Один',{exact:true}).click()
  const details=page.getByRole('dialog',{name:'Детали операции'})
  await expect(details).toBeVisible()
  await expect(details).toContainText('ОПЕРАЦИЯ #op1')
  await expect(details).toContainText('@fixture_one')
  await expect(details).toContainText('Клиент: Клиент Один')
  await expect(details).not.toContainText('Клиент Два')
  await page.keyboard.press('Escape')
  await expect(details).toHaveCount(0)
  await page.getByRole('button',{name:'Открыть операцию op2',exact:true}).press('Enter')
  await expect(details).toBeVisible()
  await expect(details).toContainText('Клиент: Клиент Два')
  await expect(details).toContainText('Проверка списания')
  await expect(details).not.toContainText('@fixture_one')
  await details.getByRole('button',{name:'Закрыть операцию'}).click()
  await expect(details).toHaveCount(0)
  await page.locator('.tenant-select').selectOption('102')
  await expect(page.getByText('Клиент Один',{exact:true})).toHaveCount(0)
  await expect(page.getByRole('button',{name:'Открыть операцию op1'})).toHaveCount(0)
})
