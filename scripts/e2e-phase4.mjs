/**
 * 第四阶段端到端验收：
 *   统计图表渲染 → JSON/CSV 导出 → 导入恢复 → 清空数据 → PWA(manifest + service worker)
 */
import { chromium } from 'playwright-core'
import os from 'node:os'
import path from 'node:path'
import fs from 'node:fs/promises'
import assert from 'node:assert/strict'

const executablePath = path.join(os.homedir(), '.cache/ms-playwright/chromium-1255/chrome-linux64/chrome')
const baseUrl = process.env.E2E_URL ?? 'http://127.0.0.1:8099'

const browser = await chromium.launch({ executablePath, args: ['--no-sandbox'] })
const context = await browser.newContext({ viewport: { width: 390, height: 844 }, acceptDownloads: true })
const page = await context.newPage()

const errors = []
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`))
page.on('console', (msg) => {
  if (msg.type() === 'error') errors.push(`console: ${msg.text()}`)
})

async function addTransaction(kind, amount, category, note) {
  await page.goto(`${baseUrl}/transactions?new=${kind}`, { waitUntil: 'networkidle' })
  await page.waitForSelector('.sheet__panel')
  await page.fill('input[aria-label="金额"]', amount)
  await page.click(`.category-option:has-text("${category}")`)
  if (note) await page.fill('input[placeholder*="午饭"]', note)
  await page.click('.form__actions button[type="submit"]')
  await page.waitForSelector('.sheet__panel', { state: 'detached' })
}

try {
  // 1. 造数据
  await addTransaction('income', '8000', '工资', '本月工资')
  await addTransaction('expense', '32.50', '餐饮', '午饭')
  await addTransaction('expense', '129', '购物', '日用品')
  await addTransaction('expense', '500', '餐饮', '聚餐')

  // 2. 统计页
  await page.goto(`${baseUrl}/statistics`, { waitUntil: 'networkidle' })
  await page.waitForSelector('section.page[data-ready="true"]')
  await page.waitForTimeout(500)
  const summary = (await page.textContent('.summary-card'))?.replace(/\s+/g, ' ')
  assert.match(summary, /总收入\+?¥8,000\.00/, `统计收入不对：${summary}`)
  assert.match(summary, /总支出-?¥661\.50/, `统计支出不对：${summary}`)

  const canvasCount = await page.locator('canvas').count()
  assert.ok(canvasCount >= 2, `应至少渲染两个图表，实际 ${canvasCount}`)

  const analysis = (await page.textContent('.analysis-list'))?.replace(/\s+/g, ' ')
  assert.match(analysis, /餐饮/, `自动分析应提到最大分类：${analysis}`)

  await page.screenshot({ path: 'scripts/screenshots/p4-statistics.png', fullPage: true })

  // 3. 导出 JSON / CSV
  await page.goto(`${baseUrl}/settings`, { waitUntil: 'networkidle' })
  const [jsonDownload] = await Promise.all([
    page.waitForEvent('download'),
    page.click('button:has-text("导出 JSON")'),
  ])
  const jsonPath = path.join(os.tmpdir(), 'money-flow-e2e-backup.json')
  await jsonDownload.saveAs(jsonPath)
  const backupText = await fs.readFile(jsonPath, 'utf8')
  assert.match(jsonDownload.suggestedFilename(), /^money-flow-backup-.*\.json$/)
  const backup = JSON.parse(backupText)
  assert.equal(backup.app, 'money-flow')
  assert.equal(backup.data.transactions.length, 4)

  const [csvDownload] = await Promise.all([
    page.waitForEvent('download'),
    page.click('button:has-text("导出 CSV")'),
  ])
  const csvPath = path.join(os.tmpdir(), 'money-flow-e2e.csv')
  await csvDownload.saveAs(csvPath)
  const csvText = await fs.readFile(csvPath, 'utf8')
  assert.match(csvDownload.suggestedFilename(), /money-flow-transactions-.*\.csv$/)
  assert.match(csvText, /日期,类型,金额,分类,备注,计入预算/)
  assert.match(csvText, /8,000\.00|8000\.00/)

  // 4. 导入备份（覆盖）
  await page.setInputFiles('input[type="file"]', jsonPath)
  await page.waitForSelector('.confirm')
  await page.click('.confirm__actions button:has-text("导入并覆盖")')
  await page.waitForTimeout(2000)
  await page.goto(`${baseUrl}/`, { waitUntil: 'networkidle' })
  await page.waitForSelector('section.page[data-ready="true"]')
  const grid = (await page.textContent('.core-grid'))?.replace(/\s+/g, ' ')
  assert.match(grid, /实际支出¥661\.50/, `导入后数据未恢复：${grid}`)

  // 4.5 数据自检
  await page.goto(`${baseUrl}/settings`, { waitUntil: 'networkidle' })
  await page.click('button:has-text("运行自检")')
  await page.waitForSelector('.ok-text, .issue-list')
  assert.match(await page.textContent('.card:has-text("数据自检")'), /没有发现数据问题|问题/, '自检应返回结果')

  // 4.6 演示数据导入 / 清除
  await page.click('button:has-text("导入演示数据")')
  await page.waitForSelector('button:has-text("清除演示数据")')
  await page.click('button:has-text("清除演示数据")')
  await page.waitForSelector('button:has-text("导入演示数据")')

  // 5. 清空数据
  await page.click('button:has-text("清空数据")')
  await page.waitForSelector('.confirm')
  await page.click('.confirm__actions button:has-text("清空")')
  await page.waitForTimeout(2000)
  await page.goto(`${baseUrl}/`, { waitUntil: 'networkidle' })
  await page.waitForSelector('section.page[data-ready="true"]')
  const cleared = (await page.textContent('.core-grid'))?.replace(/\s+/g, ' ')
  assert.match(cleared, /实际支出¥0\.00/, `清空后应归零：${cleared}`)

  const categoryCount = await page.evaluate(async () => {
    const db = await new Promise((resolve) => {
      const req = indexedDB.open('money-flow')
      req.onsuccess = () => resolve(req.result)
    })
    return new Promise((resolve) => {
      const req = db.transaction('categories').objectStore('categories').count()
      req.onsuccess = () => resolve(req.result)
    })
  })
  assert.equal(categoryCount, 23, '清空数据后应保留默认分类')

  // 6. PWA：manifest 与 service worker
  const manifestHref = await page.getAttribute('link[rel="manifest"]', 'href')
  assert.equal(manifestHref, '/manifest.json')
  const swRegistered = await page.evaluate(async () => {
    if (!('serviceWorker' in navigator)) return false
    const registrations = await navigator.serviceWorker.getRegistrations()
    return registrations.length > 0
  })
  assert.equal(swRegistered, true, 'Service Worker 未注册')
} catch (error) {
  await page.screenshot({ path: 'scripts/screenshots/e2e-phase4-failure.png', fullPage: true })
  console.error('E2E PHASE 4 FAILED:', error.message)
  console.error('console errors:', errors)
  await browser.close()
  process.exit(1)
}

await browser.close()
if (errors.length) {
  console.error('E2E console errors:', errors)
  process.exit(1)
}
console.log('E2E PHASE 4 OK')
