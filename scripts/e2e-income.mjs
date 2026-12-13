/**
 * 周期收入端到端验收：
 *   新增周期收入（工资）→ 生成待确认收入计划 → 确认 → 变成真实收入、不占预算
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
  // 1. 新增周期收入
  await page.goto(`${baseUrl}/transactions?tab=rules`, { waitUntil: 'networkidle' })
  await page.click('button:has-text("新增周期")')
  await page.waitForSelector('.sheet__panel')
  await page.click('.sheet__panel .segmented button:has-text("收入")')
  await page.fill('input[placeholder*="房租"]', '工资')
  await page.fill('input[aria-label="每期金额"]', '8000')
  await page.click('.category-option:has-text("工资")')
  await page.click('button:has-text("保存周期账单")')
  await page.waitForSelector('.sheet__panel', { state: 'detached' })

  const ruleText = (await page.textContent('.rules .list'))?.replace(/\s+/g, ' ')
  assert.match(ruleText, /工资/, `周期列表应显示工资：${ruleText}`)
  assert.match(ruleText, /收入/, `周期列表应标记收入：${ruleText}`)
  assert.match(ruleText, /\+8,000\.00/, `周期收入金额应带 +：${ruleText}`)

  // 2. 到期生成待确认收入计划
  await page.click('button[role="tab"]:has-text("计划")')
  await page.waitForSelector('.plans .list-item')
  const planText = (await page.textContent('.plans'))?.replace(/\s+/g, ' ')
  assert.match(planText, /工资/, `计划列表应显示工资：${planText}`)
  assert.match(planText, /收入/, `计划应标记收入：${planText}`)
  assert.match(planText, /占用预算\s*¥0\.00/, `收入计划不应占用预算：${planText}`)
  assert.match(planText, /待确认收入\s*¥8,000\.00/, `应显示待确认收入：${planText}`)

  // 3. 确认收入计划
  await page.click('.plans .plan-row:has-text("工资") button:has-text("确认")')
  await page.waitForSelector('.sheet__panel')
  const sheetTitle = (await page.textContent('.sheet__panel'))?.replace(/\s+/g, ' ')
  assert.match(sheetTitle, /确认这笔收入/, `确认弹层标题不对：${sheetTitle}`)
  await page.click('button:has-text("确认并记账")')
  await page.waitForSelector('.sheet__panel', { state: 'detached' })

  // 4. 首页：收入进入资金，支出与预算占用仍为 0
  await page.goto(`${baseUrl}/`, { waitUntil: 'networkidle' })
  await page.waitForSelector('section.page[data-ready="true"]')
  const grid = (await page.textContent('.core-grid'))?.replace(/\s+/g, ' ')
  assert.match(grid, /实际支出¥0\.00/, `确认收入不应产生支出：${grid}`)
  assert.match(grid, /计划支出¥0\.00/, `确认后应释放计划占用：${grid}`)
  const assets = (await page.textContent('.assets-row'))?.replace(/\s+/g, ' ')
  assert.match(assets, /可用资金\s*¥8,000\.00/, `收入应进入可用资金：${assets}`)

  await page.screenshot({ path: 'scripts/screenshots/e2e-income.png', fullPage: true })
} catch (error) {
  await page.screenshot({ path: 'scripts/screenshots/e2e-income-failure.png', fullPage: true })
  console.error('E2E INCOME FAILED:', error.message)
  console.error('console errors:', errors)
  await browser.close()
  process.exit(1)
}

await browser.close()
if (errors.length) {
  console.error('E2E console errors:', errors)
  process.exit(1)
}
console.log('E2E INCOME OK')
