/**
 * V3.0 大升级端到端验收：
 *   1. 首页「一句话自然语言记账」（昨天瑞幸咖啡 19.9 + 工资 +8000）+ 预算节奏健康徽章
 *   2. 首页「可用资金校准」（设置初始余额 10000，不污染本月支出）
 *   3. 存为首页快捷模板 → 首页一键记账 → Toast 撤销
 *   4. 账单页「微信 CSV 智能导入」→ 预览勾选 → 确认导入 → 自动生成快照
 *   5. 账单页「跨月全局搜索」+「批量管理改分类」
 *   6. 统计页「年度全景报告」切换 + 年度结余率 + 12 个月图表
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
  // 0. 设月预算，激活预算节奏健康度指示器
  await page.goto(`${baseUrl}/budget`, { waitUntil: 'networkidle' })
  await page.click('.preset-chips button:has-text("5,000")')
  await page.click('button:has-text("保存月预算")')
  await page.waitForSelector('.flash-flash')

  // 1. 首页一句话自然语言记账
  await page.goto(`${baseUrl}/`, { waitUntil: 'networkidle' })
  await page.waitForSelector('section.page[data-ready="true"]')

  await page.fill('input[aria-label="一句话智能记账"]', '昨天瑞幸咖啡 19.9')
  await page.waitForSelector('.smart-preview')
  const previewText = (await page.textContent('.smart-preview'))?.replace(/\s+/g, ' ')
  assert.match(previewText, /餐饮/, `应自动识别餐饮分类：${previewText}`)
  assert.match(previewText, /19\.90/, `应识别金额 19.90：${previewText}`)
  await page.click('.smart-bar button[type="submit"]')
  await page.waitForSelector('.toast-pill')

  await page.fill('input[aria-label="一句话智能记账"]', '工资 +8000')
  await page.waitForSelector('.smart-preview')
  await page.click('.smart-bar button[type="submit"]')
  await page.waitForSelector('.toast-pill')

  // 2. 首页可用资金校准（设置初始资金 10000，不影响支出 19.90）
  await page.click('.assets-btn')
  await page.waitForSelector('.sheet__panel')
  await page.click('.sheet__panel button:has-text("设置初始资金")')
  await page.fill('input[aria-label="校准金额"]', '10000')
  await page.click('.sheet__panel button:has-text("保存初始资金")')
  await page.waitForSelector('.sheet__panel', { state: 'detached' })

  const assetsText = (await page.textContent('.assets-row'))?.replace(/\s+/g, ' ')
  assert.match(assetsText, /17,980\.10/, `初始 10000 + 工资 8000 - 19.90 = 17980.10：${assetsText}`)

  // 3. 极速记账存为首页快捷模板 → 首页一键记账 → 撤销
  await page.click('.core-card button:has-text("记支出")')
  await page.waitForSelector('.sheet__panel')
  await page.fill('input[aria-label="金额"]', '4')
  await page.click('.category-option:has-text("交通")')
  await page.fill('input[aria-label="备注"]', '地铁')
  await page.click('button:has-text("更多选项")')
  await page.click('button:has-text("固定为首页快记")')
  await page.waitForSelector('.toast-pill')
  await page.keyboard.press('Escape')
  await page.waitForSelector('.sheet__panel', { state: 'detached' })

  await page.waitForSelector('.tpl-chip:has-text("地铁")')
  await page.click('.tpl-chip:has-text("地铁")')
  await page.waitForSelector('.toast-pill__action:has-text("撤销")')
  await page.click('.toast-pill__action:has-text("撤销")')

  // 4. 账单页：导入微信账单 CSV（跨 2026-10 和 2026-12）
  const csvPath = path.join(os.tmpdir(), 'money-flow-v3-wechat.csv')
  await fs.writeFile(
    csvPath,
    [
      '微信支付账单明细,,,,,,,,',
      '交易时间,交易类型,交易对方,商品,收/支,金额(元),支付方式,当前状态,交易单号',
      '2026-10-15 12:20:00,商户消费,麦当劳,巨无霸套餐,支出,¥42.00,零钱,支付成功,2001',
      '2026-12-12 08:30:00,商户消费,滴滴出行,早高峰打车,支出,¥28.00,零钱,支付成功,2002',
    ].join('\n'),
    'utf8',
  )

  await page.goto(`${baseUrl}/transactions`, { waitUntil: 'networkidle' })
  await page.click('button[aria-label="更多工具"]')
  await page.click('.tool-menu button:has-text("导入微信 / 支付宝 CSV")')
  await page.waitForSelector('.sheet__panel')
  await page.setInputFiles('input[aria-label="选择账单 CSV 文件"]', csvPath)
  await page.waitForSelector('.csv-stats')
  assert.match(await page.textContent('.csv-drop'), /微信支付账单/)
  await page.click('button:has-text("确认导入 2 笔账单")')
  await page.waitForSelector('.sheet__panel', { state: 'detached' })

  // 5. 跨月全局搜索（搜出 10 月份的麦当劳）+ 批量管理
  await page.click('button[aria-label="筛选"]')
  await page.click('.scope-chip')
  await page.fill('.search-input', '麦当劳')
  await page.waitForSelector('.list-item:has-text("麦当劳")')
  assert.match(await page.textContent('.filter-summary'), /全部历史/)

  await page.click('button[aria-label="更多工具"]')
  await page.click('.tool-menu button:has-text("批量管理账单")')
  await page.click('.list-item:has-text("麦当劳")')
  assert.match(await page.textContent('.batch-bar'), /已选\s*1\s*笔/)
  await page.click('.batch-bar button:has-text("完成")')

  // 6. 统计页：切换年度全景报告
  await page.goto(`${baseUrl}/statistics`, { waitUntil: 'networkidle' })
  await page.waitForSelector('section.page[data-ready="true"]')
  await page.click('div[aria-label="统计维度"] button:has-text("年度")')
  await page.waitForSelector('section.page[data-ready="true"]')
  await page.waitForTimeout(300)
  const yearSummary = (await page.textContent('.summary-card'))?.replace(/\s+/g, ' ')
  assert.match(yearSummary, /全年收入\+¥8,000\.00/, `年度收入不对：${yearSummary}`)
  assert.match(yearSummary, /全年支出-¥89\.90/, `年度支出应含跨月 19.9+42+28=89.90：${yearSummary}`)
  assert.ok((await page.locator('canvas').count()) >= 1, '年度 12 个月图表应渲染')

  await page.screenshot({ path: 'scripts/screenshots/v3-mobile-yearly.png', fullPage: true })
  await page.setViewportSize({ width: 1280, height: 820 })
  await page.goto(`${baseUrl}/`, { waitUntil: 'networkidle' })
  await page.waitForSelector('section.page[data-ready="true"]')
  await page.screenshot({ path: 'scripts/screenshots/v3-desktop-home.png', fullPage: true })

  // 7. 深色模式桌面 + 手机截图验收
  await page.click('.desktop-sidebar button:has-text("深色")')
  await page.waitForTimeout(200)
  await page.screenshot({ path: 'scripts/screenshots/v3-desktop-dark.png', fullPage: true })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.waitForTimeout(150)
  await page.screenshot({ path: 'scripts/screenshots/v3-mobile-dark.png', fullPage: true })
} catch (error) {
  await page.screenshot({ path: 'scripts/screenshots/v3-failure.png', fullPage: true })
  console.error('E2E V3 FAILED:', error.message)
  console.error('console errors:', errors)
  await browser.close()
  process.exit(1)
}

await browser.close()
if (errors.length) {
  console.error('E2E V3 console errors:', errors)
  process.exit(1)
}
console.log('E2E V3 UPGRADE OK')
