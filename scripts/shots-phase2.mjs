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
const todayKey = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
const monthStart = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-01`
const inDays = new Date(now.getTime() + 5 * 86400000)
const plus5 = `${inDays.getFullYear()}-${pad(inDays.getMonth() + 1)}-${pad(inDays.getDate())}`

// 推荐预算
await page.goto(`${baseUrl}/budget`, { waitUntil: 'networkidle' })
await page.click('button:has-text("智能推荐")')
await page.waitForSelector('.sheet__panel')
await page.fill('input[aria-label="预计收入"]', '8000')
await page.fill('input[aria-label="固定支出"]', '2000')
await page.fill('input[aria-label="储蓄目标"]', '1800')
await page.fill('input[aria-label="备用金"]', '600')
await page.waitForTimeout(200)
await page.screenshot({ path: 'scripts/screenshots/p2-recommendation.png', fullPage: true })
await page.click('.sheet__panel button:has-text("保存方案")')
await page.waitForSelector('.sheet__panel', { state: 'detached' })

// 真实支出两笔
for (const [amount, category, note] of [
  ['32.50', '餐饮', '午饭'],
  ['129.00', '购物', '日用品'],
]) {
  await page.goto(`${baseUrl}/transactions?new=expense`, { waitUntil: 'networkidle' })
  await page.waitForSelector('.sheet__panel')
  await page.fill('input[aria-label="金额"]', amount)
  await page.click(`.category-option:has-text("${category}")`)
  await page.fill('input[placeholder*="午饭"]', note)
  await page.click('.form__actions button[type="submit"]')
  await page.waitForSelector('.sheet__panel', { state: 'detached' })
}

// 计划支出
await page.goto(`${baseUrl}/transactions?tab=plans`, { waitUntil: 'networkidle' })
await page.click('button:has-text("新增计划")')
await page.waitForSelector('.sheet__panel')
await page.fill('input[aria-label="计划金额"]', '300')
await page.click('.sheet__panel .category-option:has-text("服饰")')
await page.fill('input[aria-label="计划日期"]', todayKey)
await page.fill('.sheet__panel input[placeholder*="朋友聚餐"]', '买外套')
await page.click('.sheet__panel button:has-text("保存计划")')
await page.waitForSelector('.sheet__panel', { state: 'detached' })
await page.waitForSelector('.plan-row')

// 周期账单
await page.goto(`${baseUrl}/transactions?tab=rules`, { waitUntil: 'networkidle' })
await page.click('button:has-text("新增周期")')
await page.waitForSelector('.sheet__panel')
await page.fill('.sheet__panel input[placeholder*="房租、视频会员"]', '房租')
await page.fill('input[aria-label="每期金额"]', '2000')
await page.click('.sheet__panel .category-option:has-text("房租")')
await page.fill('.sheet__panel input[placeholder="1"]', '1')
await page.locator('.sheet__panel input[type="date"]').first().fill(monthStart)
await page.click('.sheet__panel button:has-text("保存周期账单")')
await page.waitForSelector('.sheet__panel', { state: 'detached' })
await page.waitForTimeout(300)
await page.screenshot({ path: 'scripts/screenshots/p2-rules.png', fullPage: true })

await page.goto(`${baseUrl}/transactions?tab=plans`, { waitUntil: 'networkidle' })
await page.waitForSelector('.plan-row')
await page.screenshot({ path: 'scripts/screenshots/p2-plans.png', fullPage: true })

await page.goto(`${baseUrl}/`, { waitUntil: 'networkidle' })
await page.waitForSelector('section.page[data-ready="true"]')
await page.screenshot({ path: 'scripts/screenshots/p2-dashboard.png', fullPage: true })

await page.click('.card:has-text("即将到期") button:has-text("确认")')
await page.waitForSelector('.sheet__panel')
await page.screenshot({ path: 'scripts/screenshots/p2-confirm.png', fullPage: true })
await page.keyboard.press('Escape')

const desktop = await browser.newContext({ viewport: { width: 1280, height: 900 } })
const wide = await desktop.newPage()
await wide.goto(`${baseUrl}/`, { waitUntil: 'networkidle' })
await wide.waitForSelector('section.page[data-ready="true"]')
await wide.screenshot({ path: 'scripts/screenshots/p2-dashboard-desktop.png', fullPage: true })

await browser.close()
console.log('shots ok')
