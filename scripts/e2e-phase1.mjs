/**
 * 第一阶段端到端验收（真实浏览器 + 真实 IndexedDB）：
 *   设月预算 → 记一笔支出 → 首页数字正确 → 刷新仍在 → 改金额 → 删除 → 归零
 *
 * 用法：
 *   1. npm run build
 *   2. npx vite preview --host 127.0.0.1 --port 8099
 *   3. node scripts/e2e-phase1.mjs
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

async function coreGrid() {
  return (await page.textContent('.core-grid'))?.replace(/\s+/g, ' ') ?? ''
}

try {
  // 1. 设置月预算
  await page.goto(`${baseUrl}/budget`, { waitUntil: 'networkidle' })
  await page.waitForSelector('input[aria-label="本月预算"]')
  await page.fill('input[aria-label="本月预算"]', '6000')
  await page.click('button:has-text("保存月预算")')
  await page.waitForSelector('.flash-flash', { timeout: 5000 })
  assert.match(await page.textContent('.flash-flash'), /本月预算已保存/)

  // 周预算按天自动分配，合计应等于 6000
  await page.click('button[role="tab"]:has-text("周度")')
  await page.waitForSelector('.week-item')
  const weekValues = await page.$$eval('.week-item input', (inputs) =>
    inputs.map((input) => Number(input.value || 0)),
  )
  const weekSum = weekValues.reduce((sum, v) => sum + Math.round(v * 100), 0)
  assert.equal(weekSum, 600000, `周预算合计应为 6000 元，实际 ${weekSum / 100}`)

  // 2. 记一笔支出
  await page.goto(`${baseUrl}/transactions?new=expense`, { waitUntil: 'networkidle' })
  await page.waitForSelector('.sheet__panel')
  await page.fill('input[aria-label="金额"]', '12.34')
  await page.click('.category-option:has-text("餐饮")')
  await page.fill('input[placeholder*="午饭"]', '午饭')
  await page.click('.form__actions button[type="submit"]')
  await page.waitForSelector('.sheet__panel', { state: 'detached', timeout: 5000 })
  await page.waitForSelector('.list-item:has-text("午饭")')

  // 3. 首页口径
  await page.goto(`${baseUrl}/`, { waitUntil: 'networkidle' })
  await page.waitForSelector('section.page[data-ready="true"]')
  let grid = await coreGrid()
  assert.match(grid, /实际支出¥12\.34/, `首页实际支出不对：${grid}`)
  assert.match(grid, /预算剩余¥5,987\.66/, `首页预算剩余不对：${grid}`)
  const available = await page.textContent('.money-card--hero .money-card__amount')
  assert.equal(available?.trim(), '¥5,987.66')
  assert.match(await page.textContent('.week-card'), /本周预算/)

  // 4. 刷新后仍在
  await page.reload({ waitUntil: 'networkidle' })
  grid = await coreGrid()
  assert.match(grid, /实际支出¥12\.34/)

  // 5. 修改金额 -> 统计实时更新
  await page.goto(`${baseUrl}/transactions`, { waitUntil: 'networkidle' })
  await page.click('.list-item:has-text("午饭")')
  await page.waitForSelector('.sheet__panel')
  await page.fill('input[aria-label="金额"]', '20')
  await page.click('.form__actions button[type="submit"]')
  await page.waitForSelector('.sheet__panel', { state: 'detached' })
  await page.goto(`${baseUrl}/`, { waitUntil: 'networkidle' })
  grid = await coreGrid()
  assert.match(grid, /实际支出¥20\.00/, `修改后首页未更新：${grid}`)

  // 6. 删除 -> 归零
  await page.goto(`${baseUrl}/transactions`, { waitUntil: 'networkidle' })
  await page.click('.list-item:has-text("午饭")')
  await page.waitForSelector('.sheet__panel')
  await page.click('.form__actions button:has-text("删除")')
  await page.waitForSelector('.confirm')
  await page.click('.confirm__actions button:has-text("删除")')
  await page.waitForSelector('.sheet__panel', { state: 'detached' })
  await page.goto(`${baseUrl}/`, { waitUntil: 'networkidle' })
  grid = await coreGrid()
  assert.match(grid, /实际支出¥0\.00/, `删除后首页未归零：${grid}`)

  // 7. 分类管理：新增分类并出现在记账选择中
  await page.goto(`${baseUrl}/settings`, { waitUntil: 'networkidle' })
  const before = await page.$$eval('.category-item', (n) => n.length)
  await page.click('.card:has-text("支出分类") button:has-text("新增")')
  await page.waitForSelector('.sheet__panel')
  await page.fill('.sheet__panel input.input', '咖啡')
  await page.click('.form__actions button[type="submit"]')
  await page.waitForSelector('.sheet__panel', { state: 'detached' })
  const after = await page.$$eval('.category-item', (n) => n.length)
  assert.equal(after, before + 1, '新增分类后列表数量应 +1')

  await page.goto(`${baseUrl}/transactions?new=expense`, { waitUntil: 'networkidle' })
  await page.waitForSelector('.category-option:has-text("咖啡")')

  await page.screenshot({ path: 'scripts/screenshots/e2e-final.png', fullPage: true })
} catch (error) {
  await page.screenshot({ path: 'scripts/screenshots/e2e-failure.png', fullPage: true })
  console.error('E2E FAILED:', error.message)
  console.error('console errors:', errors)
  await browser.close()
  process.exit(1)
}

await browser.close()
if (errors.length) {
  console.error('E2E console errors:', errors)
  process.exit(1)
}
console.log('E2E PHASE 1 OK')
