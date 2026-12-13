import { chromium } from 'playwright-core'
import os from 'node:os'
import path from 'node:path'

const executablePath = path.join(os.homedir(), '.cache/ms-playwright/chromium-1255/chrome-linux64/chrome')
const baseUrl = process.env.E2E_URL ?? 'http://127.0.0.1:8099'

const browser = await chromium.launch({ executablePath, args: ['--no-sandbox'] })
const context = await browser.newContext({ viewport: { width: 390, height: 844 } })
const page = await context.newPage()

async function addTx(kind, amount, category, note, day) {
  await page.goto(`${baseUrl}/transactions?new=${kind}`, { waitUntil: 'networkidle' })
  await page.waitForSelector('.sheet__panel')
  await page.fill('input[aria-label="金额"]', amount)
  await page.click(`.category-option:has-text("${category}")`)
  if (note) await page.fill('input[placeholder*="午饭"]', note)
  if (day) {
    const now = new Date()
    const date = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`
    await page.fill('input[aria-label="日期"]', date)
  }
  await page.click('.form__actions button[type="submit"]')
  await page.waitForSelector('.sheet__panel', { state: 'detached' })
}

await addTx('income', '8000', '工资', '本月工资', 5)
for (const [amount, category, note, day] of [
  ['32.50', '餐饮', '午饭', 6],
  ['68', '餐饮', '聚餐', 12],
  ['129', '购物', '日用品', 9],
  ['25', '电影', '电影票', 15],
  ['80', '交通', '打车', 18],
  ['199', '数码产品', '耳机', 21],
]) {
  await addTx('expense', amount, category, note, day)
}

await page.goto(`${baseUrl}/statistics`, { waitUntil: 'networkidle' })
await page.waitForSelector('section.page[data-ready="true"]')
await page.waitForTimeout(600)
await page.screenshot({ path: 'scripts/screenshots/p4-statistics.png', fullPage: true })

await page.click('.segmented button:has-text("近 6 月")')
await page.waitForTimeout(500)
await page.screenshot({ path: 'scripts/screenshots/p4-trend-monthly.png', fullPage: true })

await page.goto(`${baseUrl}/settings`, { waitUntil: 'networkidle' })
await page.waitForTimeout(400)
await page.screenshot({ path: 'scripts/screenshots/p4-settings-data.png', fullPage: true })

const desktop = await browser.newContext({ viewport: { width: 1280, height: 900 } })
const wide = await desktop.newPage()
await wide.goto(`${baseUrl}/statistics`, { waitUntil: 'networkidle' })
await wide.waitForSelector('section.page[data-ready="true"]')
await wide.waitForTimeout(600)
await wide.screenshot({ path: 'scripts/screenshots/p4-statistics-desktop.png', fullPage: true })

await browser.close()
console.log('shots ok')
