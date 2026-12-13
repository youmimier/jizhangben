/**
 * 浏览器冒烟验证（手动运行，不属于单元测试）：
 *   node scripts/smoke.mjs
 * 验证：页面能渲染、IndexedDB 初始化成功、默认分类写入、主题设置能持久化。
 */
import { chromium } from 'playwright-core'
import os from 'node:os'
import path from 'node:path'

const executablePath = path.join(
  os.homedir(),
  '.cache/ms-playwright/chromium-1255/chrome-linux64/chrome',
)
const baseUrl = process.env.SMOKE_URL ?? 'http://127.0.0.1:4173'

const browser = await chromium.launch({ executablePath, args: ['--no-sandbox'] })
const context = await browser.newContext({ viewport: { width: 390, height: 844 } })
const page = await context.newPage()

const errors = []
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`))
page.on('console', (msg) => {
  if (msg.type() === 'error') errors.push(`console: ${msg.text()}`)
})

await page.goto(baseUrl, { waitUntil: 'networkidle' })
await page.waitForSelector('.stat-grid', { timeout: 15000 })

const stats = await page.$$eval('.stat-grid div', (nodes) =>
  nodes.map((n) => `${n.querySelector('dt')?.textContent}: ${n.querySelector('dd')?.textContent}`),
)
const status = await page.textContent('.status-card .chip')

// 切到设置页，改主题，刷新后验证持久化
await page.click('a.settings-fab')
await page.waitForSelector('.segmented')
await page.click('.segmented button:has-text("深色")')
await page.waitForTimeout(300)
const themeBeforeReload = await page.evaluate(() => document.documentElement.dataset.theme)
await page.reload({ waitUntil: 'networkidle' })
await page.waitForSelector('.segmented')
const themeAfterReload = await page.evaluate(() => document.documentElement.dataset.theme)
const activeTheme = await page.textContent('.segmented button.active')

const dbInfo = await page.evaluate(async () => {
  const open = indexedDB.open('money-flow')
  const db = await new Promise((resolve, reject) => {
    open.onsuccess = () => resolve(open.result)
    open.onerror = () => reject(open.error)
  })
  const tables = Array.from(db.objectStoreNames)
  const count = (name) =>
    new Promise((resolve) => {
      const req = db.transaction(name).objectStore(name).count()
      req.onsuccess = () => resolve(req.result)
    })
  return {
    version: db.version,
    tables,
    categories: await count('categories'),
    accounts: await count('accounts'),
    settings: await count('settings'),
  }
})

await page.screenshot({ path: 'scripts/screenshots/settings.png', fullPage: true })
await page.click('a.nav-item[href="/"]')
await page.waitForSelector('.stat-grid')
await page.screenshot({ path: 'scripts/screenshots/home.png', fullPage: true })

await browser.close()

console.log('status:', status?.trim())
console.log('stats:', stats.join(' | '))
console.log('theme:', { themeBeforeReload, themeAfterReload, activeTheme: activeTheme?.trim() })
console.log('indexeddb:', JSON.stringify(dbInfo))
console.log('errors:', errors.length ? errors : 'none')

const ok =
  errors.length === 0 &&
  dbInfo.categories === 23 &&
  dbInfo.accounts === 1 &&
  dbInfo.settings === 1 &&
  themeBeforeReload === 'dark' &&
  themeAfterReload === 'dark'

console.log(ok ? 'SMOKE OK' : 'SMOKE FAILED')
process.exit(ok ? 0 : 1)
