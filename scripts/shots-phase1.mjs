import { chromium } from 'playwright-core'
import os from 'node:os'
import path from 'node:path'

const executablePath = path.join(os.homedir(), '.cache/ms-playwright/chromium-1255/chrome-linux64/chrome')
const baseUrl = process.env.E2E_URL ?? 'http://127.0.0.1:8099'

const browser = await chromium.launch({ executablePath, args: ['--no-sandbox'] })
const context = await browser.newContext({ viewport: { width: 390, height: 844 } })
const page = await context.newPage()

async function addTx(kind, amount, category, note) {
  await page.goto(`${baseUrl}/transactions?new=${kind}`, { waitUntil: 'networkidle' })
  await page.waitForSelector('.sheet__panel')
  await page.fill('input[aria-label="金额"]', amount)
  await page.click(`.category-option:has-text("${category}")`)
  if (note) await page.fill('input[placeholder*="午饭"]', note)
  await page.click('.form__actions button[type="submit"]')
  await page.waitForSelector('.sheet__panel', { state: 'detached' })
}

await page.goto(`${baseUrl}/budget`, { waitUntil: 'networkidle' })
await page.waitForSelector('input[aria-label="本月预算"]')
await page.fill('input[aria-label="本月预算"]', '6000')
await page.click('button:has-text("保存月预算")')
await page.waitForSelector('.flash-flash')

for (const [amount, category, note] of [
  ['32.50', '餐饮', '午饭'],
  ['129.00', '购物', '洗衣液和纸巾'],
  ['2.00', '交通', '地铁'],
  ['68.00', '餐饮', '和朋友吃火锅'],
  ['25.00', '娱乐', '电影票'],
]) {
  await addTx('expense', amount, category, note).catch(() => {})
}
await addTx('income', '8000', '工资', '本月工资')

// 分类预算
await page.goto(`${baseUrl}/budget?tab=category`, { waitUntil: 'networkidle' })
for (const [category, amount] of [
  ['餐饮', '1500'],
  ['购物', '800'],
  ['交通', '300'],
]) {
  const input = page.locator(`input[aria-label="${category}预算"]`)
  if (await input.count()) {
    await input.fill(amount)
    await input.blur()
    await page.waitForTimeout(250)
  }
}

await page.goto(`${baseUrl}/`, { waitUntil: 'networkidle' })
await page.waitForSelector('.core-grid')
await page.screenshot({ path: 'scripts/screenshots/p1-dashboard.png', fullPage: true })

await page.goto(`${baseUrl}/transactions`, { waitUntil: 'networkidle' })
await page.waitForSelector('.list-item')
await page.screenshot({ path: 'scripts/screenshots/p1-transactions.png', fullPage: true })

await page.goto(`${baseUrl}/budget`, { waitUntil: 'networkidle' })
await page.screenshot({ path: 'scripts/screenshots/p1-budget-monthly.png', fullPage: true })

await page.goto(`${baseUrl}/budget?tab=category`, { waitUntil: 'networkidle' })
await page.screenshot({ path: 'scripts/screenshots/p1-budget-category.png', fullPage: true })

await page.goto(`${baseUrl}/settings`, { waitUntil: 'networkidle' })
await page.screenshot({ path: 'scripts/screenshots/p1-settings.png', fullPage: true })

await page.goto(`${baseUrl}/`, { waitUntil: 'networkidle' })
await page.click('.settings-fab')
await page.waitForSelector('.segmented')
await page.click('.segmented button:has-text("深色")')
await page.waitForTimeout(300)
await page.goto(`${baseUrl}/`, { waitUntil: 'networkidle' })
await page.screenshot({ path: 'scripts/screenshots/p1-dashboard-dark.png', fullPage: true })

const desktop = await browser.newContext({ viewport: { width: 1280, height: 900 } })
const wide = await desktop.newPage()
await wide.goto(`${baseUrl}/`, { waitUntil: 'networkidle' })
await wide.waitForSelector('.core-grid')
await wide.screenshot({ path: 'scripts/screenshots/p1-dashboard-desktop.png', fullPage: true })

await browser.close()
console.log('shots ok')
