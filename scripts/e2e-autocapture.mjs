/**
 * Android 自动记账（URL 协议 + 通知批量识别 + 规则学习 + 智能总结）端到端验收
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
  // 1. 首页创建「招行储蓄卡」和「支付宝」两个账户
  await page.goto(`${baseUrl}/`, { waitUntil: 'networkidle' })
  await page.waitForSelector('section.page[data-ready="true"]')

  await page.click('.account-tile--add')
  await page.waitForSelector('.sheet__panel')
  await page.click('.preset-pill:has-text("银行卡")')
  await page.fill('input[aria-label="账户名称"]', '招行储蓄卡')
  await page.fill('input[aria-label="初始余额"]', '10000')
  await page.click('.sheet__panel button[type="submit"]')
  await page.waitForSelector('.sheet__panel', { state: 'detached' })

  await page.click('.account-tile--add')
  await page.waitForSelector('.sheet__panel')
  await page.click('.preset-pill:has-text("支付宝")')
  await page.fill('input[aria-label="初始余额"]', '2000')
  await page.click('.sheet__panel button[type="submit"]')
  await page.waitForSelector('.sheet__panel', { state: 'detached' })

  // 2. 模拟 Android MacroDroid 监听到一条招行短信，通过 URL 自动记账协议触发
  const sms = encodeURIComponent('【招商银行】您账户1234于12月13日14:20在星巴克快捷支付消费人民币38.50元，余额9,961.50元。')
  await page.goto(`${baseUrl}/?capture=1&auto=1&text=${sms}`, { waitUntil: 'networkidle' })
  await page.waitForSelector('section.page[data-ready="true"]')

  // 验证自动扣减了招行储蓄卡余额（10000 - 38.5 = 9961.50），且 URL 已清空防刷新重复
  assert.equal(page.url().includes('capture='), false, '自动入账后应清理 URL 参数')
  const bankTile = await page.textContent('.account-tile:has-text("招行储蓄卡")')
  assert.match(bankTile ?? '', /¥9,961\.50/, `招行余额应自动扣减：${bankTile}`)

  // 验证首页智能总结已实时更新
  const summaryText = (await page.textContent('.summary-insight-card')) ?? ''
  assert.match(summaryText, /¥38\.50/, `智能总结应实时统计自动入账消费：${summaryText}`)
  assert.match(summaryText, /餐饮/, `星巴克应自动归类为餐饮：${summaryText}`)

  // 3. 打开自动记账中心，测试粘贴多条通知批量识别 + 记住规则 + 一键入账
  await page.click('button[aria-label="自动记账"]')
  await page.waitForSelector('.sheet__panel')
  await page.click('.sample-chip:has-text("支付宝付款")')
  await page.click('.sample-chip:has-text("微信支付")')
  await page.waitForSelector('.preview-card')
  await page.waitForTimeout(300)
  await page.screenshot({ path: 'scripts/screenshots/autocapture-parse.png' })

  // 切换到 Android 监听向导截图
  await page.click('button[role="tab"]:has-text("Android 监听")')
  await page.waitForSelector('.guide-card')
  await page.screenshot({ path: 'scripts/screenshots/autocapture-android.png' })

  // 切回通知识别一键全部入账（2 笔）
  await page.click('button[role="tab"]:has-text("通知识别")')
  await page.click('button:has-text("一键全部入账")')
  await page.waitForSelector('.sheet__panel', { state: 'detached' })

  // 验证 3 笔消费总额（38.5 + 19.9 + 42 = 100.40）体现在首页智能总结与账户卡片中
  await page.waitForTimeout(250)
  const finalSummary = (await page.textContent('.summary-insight-card')) ?? ''
  assert.match(finalSummary, /共消费 3 笔/, `应汇总 3 笔消费：${finalSummary}`)
  assert.match(finalSummary, /¥100\.40/, `总额应为 ¥100.40：${finalSummary}`)

  const alipayTile = await page.textContent('.account-tile:has-text("支付宝")')
  assert.match(alipayTile ?? '', /¥1,980\.10/, `支付宝余额应扣减 19.90：${alipayTile}`)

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
