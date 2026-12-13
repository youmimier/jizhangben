/**
 * 零配置自动识账（一键配齐账户 + Android 系统分享自动入账 + 通知批量识别 + 智能总结）端到端验收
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
  // 1. 首页点「一键配齐」零表单创建 支付宝 / 微信零钱 / 银行卡
  await page.goto(`${baseUrl}/`, { waitUntil: 'networkidle' })
  await page.waitForSelector('section.page[data-ready="true"]')
  await page.click('.account-tile--kit')
  await page.waitForSelector('.account-tile:has-text("支付宝")')
  await page.waitForSelector('.account-tile:has-text("微信零钱")')
  await page.waitForSelector('.account-tile:has-text("银行卡")')

  // 2. 模拟 Android 原生「系统分享 → Money Flow」（无需 capture=1 参数，直接 ?text=...）
  const sms = encodeURIComponent('【招商银行】您储蓄卡于12月13日14:20在星巴克快捷支付消费人民币38.50元，余额9,961.50元。')
  await page.goto(`${baseUrl}/?text=${sms}`, { waitUntil: 'networkidle' })
  await page.waitForSelector('section.page[data-ready="true"]')

  assert.equal(page.url().includes('text='), false, '系统分享自动入账后应清理 URL 参数')
  const summaryText = (await page.textContent('.summary-insight-card')) ?? ''
  assert.match(summaryText, /¥38\.50/, `智能总结应实时统计自动入账消费：${summaryText}`)
  assert.match(summaryText, /餐饮/, `星巴克应自动归类为餐饮：${summaryText}`)

  // 3. 打开极简自动识账面板，批量点样例并入账
  await page.click('button[aria-label="自动记账"]')
  await page.waitForSelector('.sheet__panel')
  await page.click('.sample-chip:has-text("支付宝付款")')
  await page.click('.sample-chip:has-text("微信支付")')
  await page.waitForSelector('.preview-card')
  await page.waitForTimeout(250)
  await page.screenshot({ path: 'scripts/screenshots/autocapture-parse.png' })

  await page.click('button:has-text("一键全部入账")')
  await page.waitForSelector('.sheet__panel', { state: 'detached' })

  await page.waitForTimeout(250)
  const finalSummary = (await page.textContent('.summary-insight-card')) ?? ''
  assert.match(finalSummary, /共消费 3 笔/, `应汇总 3 笔消费：${finalSummary}`)
  assert.match(finalSummary, /¥100\.40/, `总额应为 ¥100.40：${finalSummary}`)

  const alipayTile = await page.textContent('.account-tile:has-text("支付宝")')
  assert.match(alipayTile ?? '', /-¥19\.90/, `支付宝余额应扣减 19.90：${alipayTile}`)
  const wxTile = await page.textContent('.account-tile:has-text("微信零钱")')
  assert.match(wxTile ?? '', /-¥42\.00/, `微信零钱余额应扣减 42.00：${wxTile}`)

  await page.screenshot({ path: 'scripts/screenshots/autocapture-home-summary.png', fullPage: true })
} catch (error) {
  await page.screenshot({ path: 'scripts/screenshots/autocapture-failure.png', fullPage: true })
  console.error('AUTOCAPTURE E2E FAILED:', error.message)
  console.error('console errors:', errors)
  await browser.close()
  process.exit(1)
}

await browser.close()
if (errors.length) {
  console.error('AUTOCAPTURE E2E console errors:', errors)
  process.exit(1)
}
console.log('E2E AUTOCAPTURE OK')
