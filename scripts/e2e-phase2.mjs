/**
 * 第二阶段端到端验收（真实浏览器 + 真实 IndexedDB）：
 *   智能推荐 → 计划支出占预算不动钱 → 确认后变成真实支出 → 周期账单只生成待确认计划 → 预测卡片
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

const today = new Date()
const pad = (n) => String(n).padStart(2, '0')
const todayKey = `${today.getFullYear()}-${pad(today.getMonth() + 1)}-${pad(today.getDate())}`
const monthStart = `${today.getFullYear()}-${pad(today.getMonth() + 1)}-01`

async function grid() {
  return (await page.textContent('.core-grid'))?.replace(/\s+/g, ' ') ?? ''
}

async function txCount() {
  return page.evaluate(async () => {
    const db = await new Promise((resolve) => {
      const req = indexedDB.open('money-flow')
      req.onsuccess = () => resolve(req.result)
    })
    return new Promise((resolve) => {
      const req = db.transaction('transactions').objectStore('transactions').count()
      req.onsuccess = () => resolve(req.result)
    })
  })
}

try {
  // 1. 智能推荐
  await page.goto(`${baseUrl}/budget`, { waitUntil: 'networkidle' })
  await page.click('button:has-text("智能推荐")')
  await page.waitForSelector('.sheet__panel')
  await page.fill('input[aria-label="预计收入"]', '8000')
  await page.fill('input[aria-label="固定支出"]', '2000')
  await page.fill('input[aria-label="储蓄目标"]', '1800')
  await page.fill('input[aria-label="备用金"]', '600')
  await page.waitForTimeout(200)
  await page.click('.sheet__panel button:has-text("保存方案")')
  await page.waitForSelector('.sheet__panel', { state: 'detached', timeout: 5000 })

  const monthInput = await page.inputValue('input[aria-label="本月预算"]')
  assert.equal(monthInput, '5600.00', `推荐后月预算应为 5600，实际 ${monthInput}`)

  // 2. 新增计划支出（今天，300 元）
  await page.goto(`${baseUrl}/transactions?tab=plans`, { waitUntil: 'networkidle' })
  await page.click('button:has-text("新增计划")')
  await page.waitForSelector('.sheet__panel')
  await page.fill('input[aria-label="计划金额"]', '300')
  await page.click('.sheet__panel .category-option:has-text("餐饮")')
  await page.fill('input[aria-label="计划日期"]', todayKey)
  await page.click('.sheet__panel button:has-text("保存计划")')
  await page.waitForSelector('.sheet__panel', { state: 'detached' })
  await page.waitForSelector('.list-item:has-text("餐饮")')

  assert.equal(await txCount(), 0, '计划支出不应该生成真实账单')

  // 3. 首页：占用预算但不影响实际支出与资金
  await page.goto(`${baseUrl}/`, { waitUntil: 'networkidle' })
  await page.waitForSelector('section.page[data-ready="true"]')
  let text = await grid()
  assert.match(text, /实际支出¥0\.00/, `计划不应计入实际支出：${text}`)
  assert.match(text, /计划支出¥300\.00/, `首页计划占用不对：${text}`)
  assert.match(text, /预算剩余¥5,600\.00/, `预算剩余应按预算计算：${text}`)
  const available = await page.textContent('.money-card--hero .money-card__amount')
  assert.equal(available?.trim(), '¥5,300.00', '可自由支配应扣除计划占用')
  const assets = await page.textContent('.assets-row')
  assert.match(assets, /可用资金\s*¥0\.00/, `计划不应改变真实资金：${assets}`)
  assert.match(await page.textContent('.forecast-card'), /估算值/)

  // 4. 确认计划 → 变成真实支出
  await page.click('.card:has-text("即将到期") button:has-text("确认")')
  await page.waitForSelector('.sheet__panel')
  await page.click('.sheet__panel button:has-text("确认并记账")')
  await page.waitForSelector('.sheet__panel', { state: 'detached' })
  await page.waitForSelector('section.page[data-ready="true"]')

  text = await grid()
  assert.match(text, /实际支出¥300\.00/, `确认后应计入实际支出：${text}`)
  assert.match(text, /计划支出¥0\.00/, `确认后应释放计划占用：${text}`)
  assert.equal(await txCount(), 1, '确认后应恰好生成一笔真实账单')
  const assetsAfter = await page.textContent('.assets-row')
  assert.match(assetsAfter, /可用资金\s*-¥300\.00/, `确认后资金只扣一次：${assetsAfter}`)

  // 5. 重复确认不会重复记账：直接再点一次同一计划的确认入口应已消失
  const upcoming = await page.textContent('.card:has-text("即将到期")')
  assert.match(upcoming, /没有待确认的计划支出/)

  // 6. 周期账单：只生成待确认计划
  await page.goto(`${baseUrl}/transactions?tab=rules`, { waitUntil: 'networkidle' })
  await page.click('button:has-text("新增周期")')
  await page.waitForSelector('.sheet__panel')
  await page.fill('.sheet__panel input[placeholder*="房租、视频会员"]', '房租')
  await page.fill('input[aria-label="每期金额"]', '1000')
  await page.click('.sheet__panel .category-option:has-text("房租")')
  await page.fill('.sheet__panel input[placeholder="1"]', '1')
  const dateInputs = page.locator('.sheet__panel input[type="date"]')
  await dateInputs.first().fill(monthStart)
  await page.click('.sheet__panel button:has-text("保存周期账单")')
  await page.waitForSelector('.sheet__panel', { state: 'detached' })

  assert.equal(await txCount(), 1, '周期账单不能自动生成真实账单')

  await page.goto(`${baseUrl}/transactions?tab=plans`, { waitUntil: 'networkidle' })
  const plansText = await page.textContent('.plans')
  assert.match(plansText, /房租/, '周期规则应生成待确认计划')
  assert.match(plansText, /待执行/)

  await page.goto(`${baseUrl}/`, { waitUntil: 'networkidle' })
  await page.waitForSelector('section.page[data-ready="true"]')
  text = await grid()
  assert.match(text, /计划支出¥1,000\.00/, `周期计划应占用预算：${text}`)

  await page.screenshot({ path: 'scripts/screenshots/e2e-phase2.png', fullPage: true })
} catch (error) {
  await page.screenshot({ path: 'scripts/screenshots/e2e-phase2-failure.png', fullPage: true })
  console.error('E2E PHASE 2 FAILED:', error.message)
  console.error('console errors:', errors)
  await browser.close()
  process.exit(1)
}

await browser.close()
if (errors.length) {
  console.error('E2E console errors:', errors)
  process.exit(1)
}
console.log('E2E PHASE 2 OK')
