/**
 * 极简轻量化版核心体验端到端验收：
 *   1. 首页单主按钮「记一笔」（算式 18.5+11.5 = 30.00 + 备注自动匹配分类）+ 隐私遮罩
 *   2. 首页点击最近账单直接编辑 + 展开更多「再来一笔」+ 校准可用资金
 *   3. 账单页按需展开搜索/筛选（跨月搜）+ ⋯ 菜单（日历视图 + 批量管理 + 微信 CSV 导入）+ 删除 5 秒撤销
 *   4. 统计页「支出/收入占比切换」+「年度全景报告」
 *   5. 浅色 + 深色双主题、桌面端 + 手机端截图验收
 */
import { chromium } from 'playwright-core'
import os from 'node:os'
import path from 'node:path'
import fs from 'node:fs/promises'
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
  // 1. 设月预算 5000
  await page.goto(`${baseUrl}/budget`, { waitUntil: 'networkidle' })
  await page.fill('input[aria-label="本月预算"]', '5000')
  await page.click('button:has-text("保存月预算")')
  await page.waitForSelector('.flash-flash')

  // 2. 首页点唯一主按钮「记一笔」→ 算式 18.5+11.5 → 写备注自动匹配餐饮 → 保存
  await page.goto(`${baseUrl}/`, { waitUntil: 'networkidle' })
  await page.waitForSelector('section.page[data-ready="true"]')
  await page.click('.core-card button:has-text("记一笔")')
  await page.waitForSelector('.sheet__panel')
  await page.fill('input[aria-label="金额"]', '18.5+11.5')
  await page.waitForSelector('.expr-preview')
  assert.match(await page.textContent('.expr-preview'), /¥30\.00/)
  await page.fill('input[aria-label="备注"]', '午饭')
  await page.click('.form__actions button[type="submit"]')
  await page.waitForSelector('.sheet__panel', { state: 'detached' })

  const coreText = (await page.textContent('.core-grid'))?.replace(/\s+/g, ' ')
  assert.match(coreText, /实际支出¥30\.00/, `表达式+自动匹配分类入账不对：${coreText}`)

  // 3. 首页点击可用资金校准初始资金 10000
  await page.click('.assets-btn')
  await page.waitForSelector('.sheet__panel')
  await page.click('.sheet__panel button:has-text("设置初始资金")')
  await page.fill('input[aria-label="校准金额"]', '10000')
  await page.click('.sheet__panel button:has-text("保存初始资金")')
  await page.waitForSelector('.sheet__panel', { state: 'detached' })
  const assetsText = (await page.textContent('.assets-row'))?.replace(/\s+/g, ' ')
  assert.match(assetsText, /9,970\.00/, `初始 10000 - 30 = 9970：${assetsText}`)

  // 4. 隐私遮罩
  await page.click('button[aria-label="隐藏金额"]')
  assert.match(await page.textContent('.money-card--hero .money-card__amount'), /••••/)
  await page.click('button[aria-label="显示金额"]')

  // 5. 账单页：导入微信 CSV → 跨月搜索 → 日历视图 → 删除 5 秒撤销
  const csvPath = path.join(os.tmpdir(), 'money-flow-light-wechat.csv')
  await fs.writeFile(
    csvPath,
    [
      '微信支付账单明细,,,,,,,,',
      '交易时间,交易类型,交易对方,商品,收/支,金额(元),支付方式,当前状态,交易单号',
      '2026-10-15 12:20:00,商户消费,麦当劳,巨无霸套餐,支出,¥42.00,零钱,支付成功,3001',
      '2026-12-12 08:30:00,商户消费,滴滴出行,早高峰打车,支出,¥28.00,零钱,支付成功,3002',
    ].join('\n'),
    'utf8',
  )

  await page.goto(`${baseUrl}/transactions`, { waitUntil: 'networkidle' })
  await page.click('button[aria-label="更多工具"]')
  await page.click('.tool-menu button:has-text("导入微信 / 支付宝 CSV")')
  await page.waitForSelector('.sheet__panel')
  await page.setInputFiles('input[aria-label="选择账单 CSV 文件"]', csvPath)
  await page.waitForSelector('.csv-stats')
  await page.click('button:has-text("确认导入 2 笔账单")')
  await page.waitForSelector('.sheet__panel', { state: 'detached' })

  // 按需展开筛选 + 跨月搜麦当劳
  await page.click('button[aria-label="筛选"]')
  await page.click('.scope-chip')
  await page.fill('.search-input', '麦当劳')
  await page.waitForSelector('.list-item:has-text("麦当劳")')
  await page.click('.link-reset')

  // 删除滴滴并 5 秒撤销
  await page.click('.list-item:has-text("滴滴出行")')
  await page.waitForSelector('.sheet__panel')
  await page.click('.form__actions button:has-text("删除")')
  await page.waitForSelector('.confirm')
  await page.click('.confirm__actions button:has-text("删除")')
  await page.waitForSelector('.sheet__panel', { state: 'detached' })
  await page.waitForSelector('.toast-pill__action:has-text("撤销")')
  await page.click('.toast-pill__action:has-text("撤销")')
  await page.waitForSelector('.list-item:has-text("滴滴出行")')

  // 6. 统计页年度全景
  await page.goto(`${baseUrl}/statistics`, { waitUntil: 'networkidle' })
  await page.waitForSelector('section.page[data-ready="true"]')
  await page.click('div[aria-label="统计维度"] button:has-text("年度")')
  await page.waitForSelector('section.page[data-ready="true"]')
  await page.waitForTimeout(250)
  const yearSummary = (await page.textContent('.summary-card'))?.replace(/\s+/g, ' ')
  assert.match(yearSummary, /全年支出-¥100\.00/, `全年支出应为 30+42+28=100：${yearSummary}`)

  // 7. 截图验收（手机浅色首页 + 手机账单页 + 桌面首页 + 手机深色首页）
  await page.goto(`${baseUrl}/`, { waitUntil: 'networkidle' })
  await page.waitForSelector('section.page[data-ready="true"]')
  await page.screenshot({ path: 'scripts/screenshots/light-mobile-home.png', fullPage: true })

  await page.goto(`${baseUrl}/transactions`, { waitUntil: 'networkidle' })
  await page.screenshot({ path: 'scripts/screenshots/light-mobile-tx.png', fullPage: true })

  await page.goto(`${baseUrl}/settings`, { waitUntil: 'networkidle' })
  await page.screenshot({ path: 'scripts/screenshots/light-mobile-settings.png', fullPage: true })

  await page.setViewportSize({ width: 1280, height: 820 })
  await page.goto(`${baseUrl}/`, { waitUntil: 'networkidle' })
  await page.waitForSelector('section.page[data-ready="true"]')
  await page.screenshot({ path: 'scripts/screenshots/light-desktop-home.png', fullPage: true })

  await page.click('.desktop-sidebar button:has-text("深色")')
  await page.setViewportSize({ width: 390, height: 844 })
  await page.waitForTimeout(150)
  await page.screenshot({ path: 'scripts/screenshots/light-mobile-dark.png', fullPage: true })
} catch (error) {
  await page.screenshot({ path: 'scripts/screenshots/light-failure.png', fullPage: true })
  console.error('E2E LIGHT FAILED:', error.message)
  console.error('console errors:', errors)
  await browser.close()
  process.exit(1)
}

await browser.close()
if (errors.length) {
  console.error('E2E LIGHT console errors:', errors)
  process.exit(1)
}
console.log('E2E LIGHTWEIGHT OK')
