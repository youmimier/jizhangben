/** 线上部署验证：node scripts/verify-deploy.mjs https://your-site.pages.dev */
import { chromium } from 'playwright-core'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'

const executablePath = path.join(os.homedir(), '.cache/ms-playwright/chromium-1255/chrome-linux64/chrome')
const baseUrl = process.argv[2] ?? process.env.SITE_URL
if (!baseUrl) {
  console.error('用法：node scripts/verify-deploy.mjs https://xxx.pages.dev')
  process.exit(1)
}

const browser = await chromium.launch({ executablePath, args: ['--no-sandbox'] })
const context = await browser.newContext({ viewport: { width: 390, height: 844 } })
const page = await context.newPage()

const errors = []
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`))
page.on('console', (msg) => {
  if (msg.type() === 'error') errors.push(`console: ${msg.text()}`)
})

try {
  await page.goto(baseUrl, { waitUntil: 'networkidle' })
  await page.waitForSelector('section.page[data-ready="true"]', { timeout: 20000 })

  const title = await page.title()
  assert.match(title, /Money Flow/)

  const dbInfo = await page.evaluate(async () => {
    const db = await new Promise((resolve) => {
      const req = indexedDB.open('money-flow')
      req.onsuccess = () => resolve(req.result)
    })
    const count = (name) =>
      new Promise((resolve) => {
        const req = db.transaction(name).objectStore(name).count()
        req.onsuccess = () => resolve(req.result)
      })
    return {
      version: db.version,
      categories: await count('categories'),
      accounts: await count('accounts'),
      settings: await count('settings'),
    }
  })
  assert.equal(dbInfo.categories, 23)
  assert.equal(dbInfo.accounts, 1)
  assert.equal(dbInfo.settings, 1)

  // 首次访问时 Service Worker 需要一点时间完成 install/activate，这里等 ready
  const sw = await page.evaluate(async () => {
    if (!('serviceWorker' in navigator)) return { supported: false, active: false }
    try {
      await Promise.race([
        navigator.serviceWorker.ready,
        new Promise((_, reject) => setTimeout(() => reject(new Error('ready timeout')), 10000)),
      ])
    } catch {
      // 超时则下面按当前状态判断
    }
    const registrations = await navigator.serviceWorker.getRegistrations()
    return { supported: true, active: registrations.some((r) => Boolean(r.active)) }
  })
  assert.equal(sw.supported, true, '浏览器不支持 Service Worker')
  assert.equal(sw.active, true, 'Service Worker 未激活（HTTPS 与 sw.js 检查）')

  // 子路由直接访问（验证仓库里的 _redirects 生效）
  const response = await page.goto(`${baseUrl}/statistics`, { waitUntil: 'networkidle' })
  assert.equal(response?.status(), 200)
  await page.waitForSelector('section.page[data-ready="true"]', { timeout: 20000 })
  const summary = await page.textContent('.summary-card')
  assert.match(summary ?? '', /总收入/)

  await page.screenshot({ path: 'scripts/screenshots/deploy-statistics.png', fullPage: true })

  console.log(JSON.stringify({ url: baseUrl, title, dbInfo, sw }, null, 2))
  console.log('DEPLOY VERIFY OK')
} catch (error) {
  await page.screenshot({ path: 'scripts/screenshots/deploy-failure.png', fullPage: true })
  console.error('DEPLOY VERIFY FAILED:', error.message)
  console.error('console errors:', errors)
  await browser.close()
  process.exit(1)
}

await browser.close()
if (errors.length) {
  console.error('console errors:', errors)
  process.exit(1)
}
