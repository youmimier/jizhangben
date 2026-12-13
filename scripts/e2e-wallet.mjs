/**
 * Wallet by BudgetBakers 风格端到端验收 + 视觉截图（浅色/深色、手机/桌面）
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
  // 1. 先导入演示数据，让首页有饱满的真实趋势、消费结构、账单
  await page.goto(`${baseUrl}/settings`, { waitUntil: 'networkidle' })
  await page.click('button:has-text("导入演示数据")')
  await page.waitForSelector('.flash-flash', { timeout: 8000 })

  // 2. 首页添加第二个账户「招行储蓄卡」（初始余额 12000）和「微信零钱」（初始余额 3200）
  await page.goto(`${baseUrl}/`, { waitUntil: 'networkidle' })
  await page.waitForSelector('section.page[data-ready="true"]')

  await page.click('.account-tile--add')
  await page.waitForSelector('.sheet__panel')
  await page.click('.preset-pill:has-text("银行卡")')
  await page.fill('input[aria-label="账户名称"]', '招行储蓄卡')
  await page.fill('input[aria-label="初始余额"]', '12000')
  await page.click('.sheet__panel button[type="submit"]')
  await page.waitForSelector('.sheet__panel', { state: 'detached' })

  await page.click('.account-tile--add')
  await page.waitForSelector('.sheet__panel')
  await page.click('.preset-pill:has-text("微信零钱")')
  await page.fill('input[aria-label="初始余额"]', '3200')
  await page.click('.sheet__panel button[type="submit"]')
  await page.waitForSelector('.sheet__panel', { state: 'detached' })

  // 验证 3 张账户彩卡可见
  await page.waitForSelector('.account-tile:has-text("招行储蓄卡")')
  await page.waitForSelector('.account-tile:has-text("微信零钱")')
  const beforeGrid = (await page.textContent('.core-grid'))?.replace(/\s+/g, ' ') ?? ''
  const beforeAssets = (await page.textContent('.assets-row'))?.replace(/\s+/g, ' ') ?? ''

  // 3. 点首页「转账」按钮，记录一笔 招行储蓄卡 → 微信零钱 ¥1,000 转账
  await page.click('button:has-text("转账")')
  await page.waitForSelector('.sheet__panel')
  await page.fill('input[aria-label="金额"]', '1000')
  await page.waitForTimeout(300)
  // 截图：Wallet 三态染色转账弹窗
  await page.screenshot({ path: 'scripts/screenshots/wallet-mobile-transfer.png' })

  // 选择转出招行储蓄卡 -> 转入微信零钱
  const bankOptVal = await page.$eval(
    'select[aria-label="转出账户"] option:has-text("招行储蓄卡")',
    (el) => el.value,
  )
  const wxOptVal = await page.$eval(
    'select[aria-label="转入账户"] option:has-text("微信零钱")',
    (el) => el.value,
  )
  await page.selectOption('select[aria-label="转出账户"]', bankOptVal)
  await page.selectOption('select[aria-label="转入账户"]', wxOptVal)
  await page.fill('input[aria-label="备注"]', '日常零花')
  await page.click('.form__actions button[type="submit"]')
  await page.waitForSelector('.sheet__panel', { state: 'detached' })

  // 验证：招行余额变成 ¥11,000.00，微信零钱变成 ¥4,200.00，且总可用资金与本月实际支出保持不变！
  const bankTileText = await page.textContent('.account-tile:has-text("招行储蓄卡")')
  const wxTileText = await page.textContent('.account-tile:has-text("微信零钱")')
  assert.match(bankTileText ?? '', /¥11,000\.00/, `银行卡转出后余额不对: ${bankTileText}`)
  assert.match(wxTileText ?? '', /¥4,200\.00/, `微信零钱转入后余额不对: ${wxTileText}`)

  const afterGrid = (await page.textContent('.core-grid'))?.replace(/\s+/g, ' ') ?? ''
  const afterAssets = (await page.textContent('.assets-row'))?.replace(/\s+/g, ' ') ?? ''
  assert.equal(afterGrid, beforeGrid, '转账不应影响本月实际支出或预算剩余')
  assert.equal(afterAssets, beforeAssets, '账户间转账不应改变总可用资金')

  // 4. 截图：手机端浅色首页
  await page.$eval('.accounts-strip', (el) => { el.scrollLeft = 0 })
  await page.screenshot({ path: 'scripts/screenshots/wallet-mobile-home.png', fullPage: true })

  // 5. 点击账户卡片筛选首页现金流与最近账单
  await page.click('.account-tile:has-text("微信零钱")')
  await page.waitForSelector('.scope-banner:has-text("微信零钱")')
  const scopedCashflow = (await page.textContent('.cashflow-card')) ?? ''
  assert.match(scopedCashflow, /微信零钱/, '点击账户卡后现金流应切换到该账户')
  // 再点一次取消筛选
  await page.click('.scope-banner button:has-text("查看全部")')
  await page.waitForSelector('.scope-banner', { state: 'detached' })

  // 6. 检查 Wallet 支出染色记账界面 + 计算器截图
  await page.click('.core-actions button:has-text("记一笔")')
  await page.waitForSelector('.sheet__panel')
  await page.fill('input[aria-label="金额"]', '38.5+12')
  await page.waitForTimeout(300)
  await page.screenshot({ path: 'scripts/screenshots/wallet-mobile-record.png' })
  await page.keyboard.press('Escape')
  await page.waitForSelector('.sheet__panel', { state: 'detached' })

  // 7. 检查记账页转账记录展示 + 按转账筛选
  await page.goto(`${baseUrl}/transactions`, { waitUntil: 'networkidle' })
  await page.waitForSelector('.list-item:has-text("日常零花")')
  const transferRowText = (await page.textContent('.list-item:has-text("日常零花")')) ?? ''
  assert.match(transferRowText, /招行储蓄卡 → 微信零钱/, `账单列表未正确展示转账路径: ${transferRowText}`)

  // 8. 桌面端首页截图
  await page.setViewportSize({ width: 1280, height: 860 })
  await page.goto(`${baseUrl}/`, { waitUntil: 'networkidle' })
  await page.waitForSelector('section.page[data-ready="true"]')
  await page.screenshot({ path: 'scripts/screenshots/wallet-desktop-home.png', fullPage: true })

  // 9. 深色模式手机端首页截图
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(`${baseUrl}/settings`, { waitUntil: 'networkidle' })
  await page.click('.segmented button:has-text("深色")')
  await page.goto(`${baseUrl}/`, { waitUntil: 'networkidle' })
  await page.waitForSelector('section.page[data-ready="true"]')
  await page.screenshot({ path: 'scripts/screenshots/wallet-mobile-dark.png', fullPage: true })
} catch (error) {
  await page.screenshot({ path: 'scripts/screenshots/wallet-failure.png', fullPage: true })
  console.error('WALLET E2E FAILED:', error.message)
  console.error('console errors:', errors)
  await browser.close()
  process.exit(1)
}

await browser.close()
if (errors.length) {
  console.error('WALLET E2E console errors:', errors)
  process.exit(1)
}
console.log('E2E WALLET OK')
