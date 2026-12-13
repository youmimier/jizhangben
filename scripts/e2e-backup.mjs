/**
 * 备份提醒 + 本地快照端到端验收：
 *   首页备份提醒 → 一键导出 → 导入前自动快照 → 从快照恢复 → 清空前快照 → 恢复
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

async function addTransaction(amount, category, note) {
  await page.goto(`${baseUrl}/transactions?new=expense`, { waitUntil: 'networkidle' })
  await page.waitForSelector('.sheet__panel')
  await page.fill('input[aria-label="金额"]', amount)
  await page.click(`.category-option:has-text("${category}")`)
  if (note) await page.fill('input[placeholder*="午饭"]', note)
  await page.click('.form__actions button[type="submit"]')
  await page.waitForSelector('.sheet__panel', { state: 'detached' })
}

async function expenseTotal() {
  await page.goto(`${baseUrl}/`, { waitUntil: 'networkidle' })
  await page.waitForSelector('section.page[data-ready="true"]')
  return (await page.textContent('.core-grid'))?.replace(/\s+/g, ' ')
}

try {
  // 1. 造一笔数据，首页应提示「还没有备份过数据」
  await addTransaction('32.50', '餐饮', '午饭')
  const first = await expenseTotal()
  assert.match(first, /实际支出¥32\.50/, `记账后金额不对：${first}`)
  await page.waitForSelector('.backup-card')
  assert.match(await page.textContent('.backup-card'), /还没有备份过数据/)

  // 2. 一键备份：触发下载，提示消失
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.click('.backup-card button:has-text("立即备份")'),
  ])
  const backupPath = path.join(os.tmpdir(), 'money-flow-e2e-snapshot.json')
  await download.saveAs(backupPath)
  assert.match(download.suggestedFilename(), /^money-flow-backup-.*\.json$/)
  await page.waitForSelector('.backup-done')
  assert.match(await page.textContent('.backup-done'), /已导出/)
  assert.equal(await page.locator('.backup-card').count(), 0, '备份后提醒应消失')

  // 3. 设置页显示上次备份时间
  await page.goto(`${baseUrl}/settings`, { waitUntil: 'networkidle' })
  assert.match(await page.textContent('.backup-status'), /上次导出备份：\d{4}-\d{2}-\d{2}/)

  // 4. 导入备份 → 导入前自动快照
  await page.setInputFiles('input[type="file"]', backupPath)
  await page.waitForSelector('.confirm')
  await page.click('.confirm__actions button:has-text("导入并覆盖")')
  await page.waitForTimeout(2200)
  await page.goto(`${baseUrl}/settings`, { waitUntil: 'networkidle' })
  await page.waitForSelector('.snapshot-list li')
  const snapshotText = (await page.textContent('.snapshot-list'))?.replace(/\s+/g, ' ')
  assert.match(snapshotText, /导入前/, `应有导入前快照：${snapshotText}`)
  assert.match(snapshotText, /1 笔账单/)

  // 5. 从快照恢复（数据不变，但恢复前会再存一份）
  await page.click('.snapshot-list li:has-text("导入前") button:has-text("恢复")')
  await page.waitForSelector('.confirm')
  await page.click('.confirm__actions button:has-text("恢复")')
  await page.waitForTimeout(2200)
  const afterRestore = await expenseTotal()
  assert.match(afterRestore, /实际支出¥32\.50/, `恢复后金额不对：${afterRestore}`)

  // 6. 清空数据 → 清空前快照 → 恢复回来
  await page.goto(`${baseUrl}/settings`, { waitUntil: 'networkidle' })
  await page.click('button:has-text("清空数据")')
  await page.waitForSelector('.confirm')
  await page.click('.confirm__actions button:has-text("清空")')
  await page.waitForTimeout(2200)
  const cleared = await expenseTotal()
  assert.match(cleared, /实际支出¥0\.00/, `清空后应归零：${cleared}`)

  await page.goto(`${baseUrl}/settings`, { waitUntil: 'networkidle' })
  await page.waitForSelector('.snapshot-list li')
  assert.match((await page.textContent('.snapshot-list'))?.replace(/\s+/g, ' '), /清空前/)
  await page.click('.snapshot-list li:has-text("清空前") button:has-text("恢复")')
  await page.waitForSelector('.confirm')
  await page.click('.confirm__actions button:has-text("恢复")')
  await page.waitForTimeout(2200)
  const restored = await expenseTotal()
  assert.match(restored, /实际支出¥32\.50/, `从清空前快照恢复失败：${restored}`)

  await page.screenshot({ path: 'scripts/screenshots/e2e-backup.png', fullPage: true })
} catch (error) {
  await page.screenshot({ path: 'scripts/screenshots/e2e-backup-failure.png', fullPage: true })
  console.error('E2E BACKUP FAILED:', error.message)
  console.error('console errors:', errors)
  await browser.close()
  process.exit(1)
}

await browser.close()
if (errors.length) {
  console.error('E2E console errors:', errors)
  process.exit(1)
}
console.log('E2E BACKUP OK')
