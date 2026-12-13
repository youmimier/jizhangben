/**
 * 第三阶段端到端验收（真实浏览器 + 真实 IndexedDB）：
 *   收入 → 建储蓄目标 → 存入（资金不足校验）→ 取出 → 固定储蓄计划 → 结余报告转存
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

const now = new Date()
const pad = (n) => String(n).padStart(2, '0')
const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
const month = today.slice(0, 7)
const monthStart = `${month}-01`
const prev = new Date(now.getFullYear(), now.getMonth() - 1, 1)
const prevMonth = `${prev.getFullYear()}-${pad(prev.getMonth() + 1)}`
const prevExpenseDate = `${prevMonth}-15`

async function addTransaction(kind, amount, category, note, date) {
  await page.goto(`${baseUrl}/transactions?new=${kind}`, { waitUntil: 'networkidle' })
  await page.waitForSelector('.sheet__panel')
  await page.fill('input[aria-label="金额"]', amount)
  await page.click(`.category-option:has-text("${category}")`)
  if (note) await page.fill('input[placeholder*="午饭"]', note)
  if (date) await page.fill('input[aria-label="日期"]', date)
  await page.click('.form__actions button[type="submit"]')
  await page.waitForSelector('.sheet__panel', { state: 'detached' })
}

async function dashboardReady() {
  await page.goto(`${baseUrl}/`, { waitUntil: 'networkidle' })
  await page.waitForSelector('section.page[data-ready="true"]')
  return (await page.textContent('.assets-row'))?.replace(/\s+/g, ' ') ?? ''
}

try {
  // 1. 收入 8000
  await addTransaction('income', '8000', '工资', '本月工资')

  // 2. 新建储蓄目标
  await page.goto(`${baseUrl}/savings`, { waitUntil: 'networkidle' })
  await page.click('button:has-text("新建目标")')
  await page.waitForSelector('.sheet__panel')
  await page.fill('.sheet__panel input[placeholder="例如：旅行基金"]', '旅行基金')
  await page.fill('input[aria-label="目标金额"]', '10000')
  await page.click('.sheet__panel button[type="submit"]')
  await page.waitForSelector('.sheet__panel', { state: 'detached' })
  await page.waitForSelector('.goal-item:has-text("旅行基金")')

  // 3. 存入 1000
  await page.click('.goal-item:has-text("旅行基金") button:has-text("存入")')
  await page.waitForSelector('.sheet__panel')
  await page.fill('input[aria-label="存取金额"]', '1000')
  await page.click('.sheet__panel button:has-text("确认存入")')
  await page.waitForSelector('.sheet__panel', { state: 'detached' })
  await page.waitForTimeout(200)

  let goalText = await page.textContent('.goal-item:has-text("旅行基金")')
  assert.match(goalText, /1,000\.00 \/ ¥10,000\.00/, `存入后目标余额不对：${goalText}`)

  let assets = await dashboardReady()
  assert.match(assets, /可用资金\s*¥7,000\.00/, `存入应减少可用资金：${assets}`)
  assert.match(assets, /储蓄\s*¥1,000\.00/, `储蓄总额不对：${assets}`)

  // 4. 取出：超过余额被拒绝，正常取出成功
  await page.goto(`${baseUrl}/savings`, { waitUntil: 'networkidle' })
  await page.click('.goal-item:has-text("旅行基金") button:has-text("取出")')
  await page.waitForSelector('.sheet__panel')
  await page.fill('input[aria-label="存取金额"]', '2000')
  await page.fill('.sheet__panel input[placeholder*="临时应急"]', '调整')
  await page.click('.sheet__panel button:has-text("确认取出")')
  await page.waitForSelector('.field__error')
  assert.match(await page.textContent('.field__error'), /超过该目标当前余额/)

  await page.fill('input[aria-label="存取金额"]', '500')
  await page.click('.sheet__panel button:has-text("确认取出")')
  await page.waitForSelector('.sheet__panel', { state: 'detached' })
  await page.waitForTimeout(200)
  goalText = await page.textContent('.goal-item:has-text("旅行基金")')
  assert.match(goalText, /500\.00 \/ ¥10,000\.00/, `取出后余额不对：${goalText}`)

  assets = await dashboardReady()
  assert.match(assets, /可用资金\s*¥7,500\.00/, `取出应返还可用资金：${assets}`)

  // 5. 固定储蓄计划 → 待确认 → 确认存入
  await page.goto(`${baseUrl}/savings`, { waitUntil: 'networkidle' })
  await page.click('button:has-text("新增计划")')
  await page.waitForSelector('.sheet__panel')
  await page.fill('input[aria-label="每月存入金额"]', '200')
  await page.fill('.sheet__panel input[placeholder="1"]', '1')
  await page.locator('.sheet__panel input[type="date"]').first().fill(monthStart)
  await page.click('.sheet__panel button:has-text("保存计划")')
  await page.waitForSelector('.sheet__panel', { state: 'detached' })
  await page.waitForSelector('.pending-row')

  await page.click('.pending-row button:has-text("存入")')
  await page.waitForTimeout(300)
  assert.equal(await page.locator('.pending-row').count(), 0, '确认后不应再有待确认存入')
  goalText = await page.textContent('.goal-item:has-text("旅行基金")')
  assert.match(goalText, /700\.00 \/ ¥10,000\.00/, `计划确认后余额不对：${goalText}`)

  // 6. 上月预算 + 支出，生成结余报告并转存
  await page.goto(`${baseUrl}/budget`, { waitUntil: 'networkidle' })
  await page.click('button[aria-label="上个月"]')
  await page.waitForTimeout(300)
  await page.fill('input[aria-label="本月预算"]', '6000')
  await page.click('button:has-text("保存月预算")')
  await page.waitForSelector('.flash-flash')

  await page.goto(`${baseUrl}/transactions`, { waitUntil: 'networkidle' })
  await page.click('button[aria-label="上个月"]')
  await page.waitForTimeout(300)
  await page.click('.fab')
  await page.waitForSelector('.sheet__panel')
  await page.fill('input[aria-label="金额"]', '4800')
  await page.click('.category-option:has-text("餐饮")')
  await page.fill('input[aria-label="日期"]', prevExpenseDate)
  await page.click('.form__actions button[type="submit"]')
  await page.waitForSelector('.sheet__panel', { state: 'detached' })

  await page.goto(`${baseUrl}/savings`, { waitUntil: 'networkidle' })
  await page.click('button:has-text("查看报告")')
  await page.waitForSelector('.sheet__panel')
  await page.waitForSelector('.metrics')
  const metrics = (await page.textContent('.metrics'))?.replace(/\s+/g, ' ')
  assert.match(metrics, /1,200\.00/, `结余应为 1200：${metrics}`)

  const allocInput = page.locator('input[aria-label="旅行基金 转存金额"]')
  await allocInput.fill('1000')
  await page.click('.sheet__panel button:has-text("确认转存")')
  await page.waitForSelector('.sheet__panel', { state: 'detached' })
  await page.waitForTimeout(300)

  goalText = await page.textContent('.goal-item:has-text("旅行基金")')
  assert.match(goalText, /1,700\.00 \/ ¥10,000\.00/, `转存后目标余额不对：${goalText}`)

  assets = await dashboardReady()
  assert.match(assets, /储蓄\s*¥1,700\.00/, `储蓄总额应包含转存：${assets}`)

  // 7. 再次打开报告：显示已确认快照，不能重复转存
  await page.goto(`${baseUrl}/savings`, { waitUntil: 'networkidle' })
  await page.click('button:has-text("查看报告")')
  await page.waitForSelector('.sheet__panel')
  assert.match(await page.textContent('.sheet__panel'), /不能重复转存/)
  await page.keyboard.press('Escape')
} catch (error) {
  await page.screenshot({ path: 'scripts/screenshots/e2e-phase3-failure.png', fullPage: true })
  console.error('E2E PHASE 3 FAILED:', error.message)
  console.error('console errors:', errors)
  await browser.close()
  process.exit(1)
}

await browser.close()
if (errors.length) {
  console.error('E2E console errors:', errors)
  process.exit(1)
}
console.log('E2E PHASE 3 OK')
