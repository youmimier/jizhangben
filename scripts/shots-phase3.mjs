import { chromium } from 'playwright-core'
import os from 'node:os'
import path from 'node:path'

const executablePath = path.join(os.homedir(), '.cache/ms-playwright/chromium-1255/chrome-linux64/chrome')
const baseUrl = process.env.E2E_URL ?? 'http://127.0.0.1:8099'

const browser = await chromium.launch({ executablePath, args: ['--no-sandbox'] })
const context = await browser.newContext({ viewport: { width: 390, height: 844 } })
const page = await context.newPage()

const now = new Date()
const pad = (n) => String(n).padStart(2, '0')
const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
const month = today.slice(0, 7)
const monthStart = `${month}-01`
const prev = new Date(now.getFullYear(), now.getMonth() - 1, 1)
const prevMonth = `${prev.getFullYear()}-${pad(prev.getMonth() + 1)}`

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

await addTransaction('income', '8000', '工资', '本月工资')

await page.goto(`${baseUrl}/savings`, { waitUntil: 'networkidle' })
for (const [name, target] of [
  ['旅行基金', '10000'],
  ['应急基金', '20000'],
]) {
  await page.click('button:has-text("新建目标")')
  await page.waitForSelector('.sheet__panel')
  await page.fill('.sheet__panel input[placeholder="例如：旅行基金"]', name)
  await page.fill('input[aria-label="目标金额"]', target)
  await page.click('.sheet__panel button[type="submit"]')
  await page.waitForSelector('.sheet__panel', { state: 'detached' })
}

await page.click('.goal-item:has-text("旅行基金") button:has-text("存入")')
await page.waitForSelector('.sheet__panel')
await page.fill('input[aria-label="存取金额"]', '1000')
await page.click('.sheet__panel button:has-text("确认存入")')
await page.waitForSelector('.sheet__panel', { state: 'detached' })

await page.click('button:has-text("新增计划")')
await page.waitForSelector('.sheet__panel')
await page.fill('input[aria-label="每月存入金额"]', '200')
await page.fill('.sheet__panel input[placeholder="1"]', '1')
await page.locator('.sheet__panel input[type="date"]').first().fill(monthStart)
await page.click('.sheet__panel button:has-text("保存计划")')
await page.waitForSelector('.sheet__panel', { state: 'detached' })
await page.waitForSelector('.pending-row')

// 上月预算 + 支出，用于结余报告
await page.goto(`${baseUrl}/budget`, { waitUntil: 'networkidle' })
await page.click('button[aria-label="上个月"]')
await page.waitForTimeout(300)
await page.fill('input[aria-label="本月预算"]', '6000')
await page.click('button:has-text("保存月预算")')
await page.waitForSelector('.flash-flash')
await addTransaction('expense', '4800', '餐饮', '上月支出', `${prevMonth}-15`)

await page.goto(`${baseUrl}/savings`, { waitUntil: 'networkidle' })
await page.screenshot({ path: 'scripts/screenshots/p3-savings.png', fullPage: true })

await page.click('button:has-text("查看报告")')
await page.waitForSelector('.sheet__panel .metrics')
await page.waitForTimeout(200)
await page.screenshot({ path: 'scripts/screenshots/p3-closing.png', fullPage: true })
await page.keyboard.press('Escape')

await page.click('.goal-item:has-text("应急基金") button:has-text("存入")')
await page.waitForSelector('.sheet__panel')
await page.screenshot({ path: 'scripts/screenshots/p3-deposit.png', fullPage: true })
await page.keyboard.press('Escape')

const desktop = await browser.newContext({ viewport: { width: 1280, height: 900 } })
const wide = await desktop.newPage()
await wide.goto(`${baseUrl}/savings`, { waitUntil: 'networkidle' })
await wide.screenshot({ path: 'scripts/screenshots/p3-savings-desktop.png', fullPage: true })

await browser.close()
console.log('shots ok')
