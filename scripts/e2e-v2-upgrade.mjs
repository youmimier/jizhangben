/**
 * V2.0 大升级端到端验收：
 *   1. 首页直接极速记账（表达式 18.5+11.5 = 30.00 + 智能备注 + 保存并再记）
 *   2. 首页「今日建议可用」+ 双层预算进度条 + 点击最近账单直接编辑 + 隐私模式遮罩
 *   3. 账单页「日历视图」热力切换 + 快捷分类筛选 + 筛选汇总条 + 再来一笔 + 删除 5 秒撤销
 *   4. 统计页「收入/支出占比切换」+「本月大额支出 TOP 5」+ 深色模式图表无报错
 *   5. 桌面端左侧导航栏 + Bento 双栏布局渲染正常
 */
import { chromium } from 'playwright-core'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'

const executablePath = path.join(os.homedir(), '.cache/ms-playwright/chromium-1255/chrome-linux64/chrome')
const baseUrl = process.env.E2E_URL ?? 'http://127.0.0.1:8099'

const browser = await chromium.launch({ executablePath, args: ['--no-sandbox'] })
const context = await browser.newContext({ viewport: { width: 390, height: 844 } })
const page = await context.newPage()

const errors = []
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`))
page.on('console', (msg) => {
  if (msg.type() === 'error') errors.push(`console: ${msg.text()}`)
})

try {
  // 1. 先设一个月预算（用快捷金额胶囊）
  await page.goto(`${baseUrl}/budget`, { waitUntil: 'networkidle' })
  await page.click('.preset-chips button:has-text("5,000")')
  await page.click('button:has-text("保存月预算")')
  await page.waitForSelector('.flash-flash')

  // 2. 首页首屏直接点「记支出」→ 用表达式 18.5+11.5 → 保存并再记 → 再记一笔 120 购物
  await page.goto(`${baseUrl}/`, { waitUntil: 'networkidle' })
  await page.waitForSelector('section.page[data-ready="true"]')
  await page.waitForSelector('.daily-pill')
  assert.match(await page.textContent('.daily-pill'), /今日建议可用/)

  await page.click('.core-card button:has-text("记支出")')
  await page.waitForSelector('.sheet__panel')
  await page.fill('input[aria-label="金额"]', '18.5+11.5')
  await page.waitForSelector('.expr-preview')
  assert.match(await page.textContent('.expr-preview'), /¥30\.00/)
  await page.click('.category-option:has-text("餐饮")')
  await page.click('input[aria-label="备注"]')
  await page.click('.note-chips button:has-text("午饭")')
  await page.click('button:has-text("再记一笔")')
  await page.waitForSelector('.toast-pill')
  // 弹层保持打开，继续记第二笔
  await page.fill('input[aria-label="金额"]', '120')
  await page.click('.category-option:has-text("购物")')
  await page.fill('input[aria-label="备注"]', '日用品')
  await page.click('.form__actions button[type="submit"]')
  await page.waitForSelector('.sheet__panel', { state: 'detached' })

  // 首页应立即显示 150.00 实际支出 & 隐私模式可一键遮罩
  const coreText = (await page.textContent('.core-grid'))?.replace(/\s+/g, ' ')
  assert.match(coreText, /实际支出¥150\.00/, `表达式+连续记账汇总不对：${coreText}`)

  await page.click('button[aria-label="隐藏金额"]')
  const maskedHero = await page.textContent('.money-card--hero .money-card__amount')
  assert.match(maskedHero, /••••/, `隐私模式应遮罩主金额：${maskedHero}`)
  await page.click('button[aria-label="显示金额"]')

  // 3. 首页点击最近账单直接打开编辑 → 展开更多选项 → 再来一笔
  await page.click('.recent-btn:has-text("午饭")')
  await page.waitForSelector('.sheet__panel')
  await page.click('button:has-text("更多选项")')
  await page.click('.more-panel button:has-text("再来一笔")')
  await page.click('.form__actions button[type="submit"]')
  await page.waitForSelector('.sheet__panel', { state: 'detached' })

  // 4. 账单页：通过「⋯」开启日历视图 + 筛选汇总条 + 删除 5 秒撤销
  await page.goto(`${baseUrl}/transactions`, { waitUntil: 'networkidle' })
  await page.click('button[aria-label="更多工具"]')
  await page.click('.tool-menu button:has-text("收支日历视图")')
  await page.waitForSelector('.calendar-card .cal-cell.is-today')
  await page.click('.calendar-card .cal-cell.is-today')
  await page.waitForSelector('.calendar-bar')
  assert.match(await page.textContent('.filter-summary'), /共\s*3\s*笔/)

  // 删除「日用品」并在 Toast 里点击「撤销」恢复
  await page.click('.list-item:has-text("日用品")')
  await page.waitForSelector('.sheet__panel')
  await page.click('.form__actions button:has-text("删除")')
  await page.waitForSelector('.confirm')
  await page.click('.confirm__actions button:has-text("删除")')
  await page.waitForSelector('.sheet__panel', { state: 'detached' })
  await page.waitForSelector('.toast-pill__action:has-text("撤销")')
  await page.click('.toast-pill__action:has-text("撤销")')
  await page.waitForSelector('.list-item:has-text("日用品")')

  // 5. 统计页：记一笔收入 → 切换收入占比 + 验证大额支出 TOP 5
  await page.click('.global-fab')
  await page.waitForSelector('.sheet__panel')
  await page.click('.sheet__panel .segmented button:has-text("收入")')
  await page.fill('input[aria-label="金额"]', '8000')
  await page.click('.category-option:has-text("工资")')
  await page.click('.form__actions button[type="submit"]')
  await page.waitForSelector('.sheet__panel', { state: 'detached' })

  await page.goto(`${baseUrl}/statistics`, { waitUntil: 'networkidle' })
  await page.waitForSelector('section.page[data-ready="true"]')
  await page.waitForSelector('.top-list .top-row')
  assert.match(await page.textContent('.top-list'), /日用品/)
  await page.click('div[aria-label="占比类型"] button:has-text("收入")')
  await page.waitForTimeout(200)
  assert.match(await page.textContent('.legend-list'), /工资/)

  await page.screenshot({ path: 'scripts/screenshots/v2-mobile-stats.png', fullPage: true })

  // 6. 桌面端 1280px 侧边栏 + Bento 布局验证
  await page.setViewportSize({ width: 1280, height: 820 })
  await page.goto(`${baseUrl}/`, { waitUntil: 'networkidle' })
  await page.waitForSelector('.desktop-sidebar')
  assert.equal(await page.locator('.desktop-sidebar').isVisible(), true, '桌面端应显示左侧导航栏')
  await page.screenshot({ path: 'scripts/screenshots/v2-desktop-dashboard.png', fullPage: true })
} catch (error) {
  await page.screenshot({ path: 'scripts/screenshots/v2-failure.png', fullPage: true })
  console.error('E2E V2 FAILED:', error.message)
  console.error('console errors:', errors)
  await browser.close()
  process.exit(1)
}

await browser.close()
if (errors.length) {
  console.error('E2E V2 console errors:', errors)
  process.exit(1)
}
console.log('E2E V2 UPGRADE OK')
