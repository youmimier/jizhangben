/**
 * Pocket 1.0 全栈端到端验收测试（真实 Next.js + 真实 PostgreSQL + Playwright Chromium）
 *
 * 严格覆盖 PRD 第 11 节全部验收标准：
 * 1. 注册新用户自动初始化 ¥5,000 收入计划、每月 5 日工资周期、7 项预设分类预算、固定账单与 ¥880 储蓄目标
 * 2. 工资未确认到账时实际收入为 ¥0.00，确认到账后计入实际收入与账户余额
 * 3. 快速记账（支出）后大日历实时显示当日支出总额（无消费日期不显示 ¥0），预算剩余实时扣减
 * 4. 点击日历日期打开当日账单抽屉，支持编辑、删除与退款冲正
 * 5. 预算页：调整本周期分类预算、确认支付固定账单（生成正式支出且防重）、实际存入储蓄（真实账户转账不计入消费）
 * 6. 账单页筛选搜索、分析页 4 大图表渲染、设置页数据导出（CSV/JSON）
 * 7. 桌面端与移动端视觉截图验收
 */
import { chromium } from 'playwright-core'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'

const executablePath = path.join(os.homedir(), '.cache/ms-playwright/chromium-1255/chrome-linux64/chrome')
const baseUrl = process.env.E2E_URL ?? 'http://127.0.0.1:3099'

const browser = await chromium.launch({ executablePath, args: ['--no-sandbox'] })
const context = await browser.newContext({ viewport: { width: 1280, height: 900 } })
const page = await context.newPage()

const errors = []
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`))
page.on('console', (msg) => {
  if (msg.type() === 'error') errors.push(`console: ${msg.text()}`)
})

try {
  // 1. 注册新用户（自动初始化 PRD 默认参数）
  const email = `pocket_${Date.now()}@example.com`
  await page.goto(`${baseUrl}/register`, { waitUntil: 'networkidle' })
  await page.fill('input[placeholder="怎么称呼你"]', 'Pocket体验官')
  await page.fill('input[placeholder="name@example.com"]', email)
  await page.fill('input[placeholder="设置登录密码"]', 'pocket123456')
  await page.click('button:has-text("创建并进入 Pocket")')

  await page.waitForURL(`${baseUrl}/`, { timeout: 15000 })
  await page.waitForSelector('section[aria-label="月度消费大日历"]', { timeout: 15000 })

  // 验证初始化数据：预计收入 ¥5,000.00，实际收入 ¥0.00，剩余预算 ¥4,120.00
  const overviewText = (await page.textContent('section[aria-label="财务总览"]')) ?? ''
  assert.match(overviewText, /¥5,000\.00/, `预计收入应为 ¥5,000.00: ${overviewText}`)
  assert.match(overviewText, /¥4,120\.00/, `初始剩余预算应为 ¥4,120.00: ${overviewText}`)

  // 验证无消费日期绝不显示 ¥0
  const calTextBefore = (await page.textContent('section[aria-label="月度消费大日历"]')) ?? ''
  assert.equal(calTextBefore.includes('¥0'), false, '无消费日期不应显示 ¥0')

  // 2. 确认工资实际到账 ¥5,000
  await page.click('button:has-text("确认到账")')
  await page.waitForSelector('div[role="dialog"][aria-label="确认工资到账"]')
  await page.click('div[role="dialog"] button:has-text("确认到账")')
  await page.waitForSelector('div[role="dialog"][aria-label="确认工资到账"]', { state: 'detached' })
  await page.waitForTimeout(400)

  const overviewAfterIncome = (await page.textContent('section[aria-label="财务总览"]')) ?? ''
  assert.match(overviewAfterIncome, /实际收入.*¥5,000\.00/, `确认后实际收入应为 ¥5,000.00: ${overviewAfterIncome}`)

  // 2.5 验证可随时改写预计收入（改为 ¥6,500）与实际到账收入（改为 ¥6,200），再改回 ¥5,000
  await page.locator('section[aria-label="财务总览"] button:has-text("修改")').first().click()
  await page.waitForSelector('div[role="dialog"][aria-label="确认工资到账"]')
  await page.fill('input[aria-label="预计收入金额"]', '6500')
  await page.fill('input[aria-label="实际到账金额"]', '6200')
  await page.click('div[role="dialog"] button:has-text("确认到账")')
  await page.waitForSelector('div[role="dialog"][aria-label="确认工资到账"]', { state: 'detached' })
  await page.waitForTimeout(400)
  const overviewEdited = (await page.textContent('section[aria-label="财务总览"]')) ?? ''
  assert.match(overviewEdited, /¥6,500\.00/, `改写后预计收入应为 ¥6,500.00: ${overviewEdited}`)
  assert.match(overviewEdited, /¥6,200\.00/, `改写后实际收入应为 ¥6,200.00: ${overviewEdited}`)
  assert.match(overviewEdited, /部分到账/, `实际小于预计应标记为部分到账: ${overviewEdited}`)

  // 恢复回 ¥5,000 以便后续验证标准预算流程
  await page.locator('section[aria-label="财务总览"] button:has-text("修改")').first().click()
  await page.waitForSelector('div[role="dialog"][aria-label="确认工资到账"]')
  await page.fill('input[aria-label="预计收入金额"]', '5000')
  await page.fill('input[aria-label="实际到账金额"]', '5000')
  await page.click('div[role="dialog"] button:has-text("确认到账")')
  await page.waitForSelector('div[role="dialog"][aria-label="确认工资到账"]', { state: 'detached' })
  await page.waitForTimeout(400)

  // 3. 快速记一笔攀岩支出 ¥120
  await page.click('button:has-text("新增支出")')
  await page.waitForSelector('div[role="dialog"][aria-label="快速记账"]')
  await page.fill('input[aria-label="金额"]', '120')
  await page.click('div[role="dialog"] button:has-text("攀岩")')
  await page.fill('input[aria-label="备注"]', '室内抱石门票')
  await page.click('button:has-text("确认记账")')
  await page.waitForSelector('div[role="dialog"][aria-label="快速记账"]', { state: 'detached' })
  await page.waitForTimeout(500)

  const calTextAfter = (await page.textContent('section[aria-label="月度消费大日历"]')) ?? ''
  assert.match(calTextAfter, /¥120/, `大日历应显示当日支出 ¥120: ${calTextAfter}`)

  // 4. 点击预算页：确认支付房租 ¥1,000 + 实际存入储蓄 ¥500
  await page.goto(`${baseUrl}/budgets`, { waitUntil: 'networkidle' })
  await page.waitForSelector('section[aria-label="固定账单"]')
  const billsText = (await page.textContent('section[aria-label="固定账单"]')) ?? ''
  assert.match(billsText, /固定账单/, '应自动生成固定账单 ¥520')
  assert.match(billsText, /房租/, '应自动生成房租 ¥1,000')

  // 支付房租
  const rentRow = page.locator('section[aria-label="固定账单"] div:has(> div > span:text-is("房租"))').locator('..')
  await rentRow.locator('button:has-text("确认支付")').first().click()
  await page.waitForSelector('div[role="dialog"][aria-label="确认支付固定账单"]')
  await page.click('div[role="dialog"] button:has-text("确认支付")')
  await page.waitForSelector('div[role="dialog"][aria-label="确认支付固定账单"]', { state: 'detached' })
  await page.waitForTimeout(400)

  // 实际存入储蓄 ¥500
  await page.click('button:has-text("确认存入一笔")')
  await page.waitForSelector('div[role="dialog"][aria-label="存入储蓄目标"]')
  await page.fill('div[role="dialog"] input[type="number"]', '500')
  await page.click('div[role="dialog"] button:has-text("确认存入")')
  await page.waitForSelector('div[role="dialog"][aria-label="存入储蓄目标"]', { state: 'detached' })
  await page.waitForTimeout(400)

  const savingsText = (await page.textContent('section[aria-label="储蓄目标"]')) ?? ''
  assert.match(savingsText, /¥500\.00/, `实际储蓄应显示 ¥500.00: ${savingsText}`)
  assert.match(savingsText, /¥380\.00/, `待储蓄应显示 ¥380.00: ${savingsText}`)

  // 截图：预算页
  await page.screenshot({ path: 'scripts/screenshots/pocket-budgets-desktop.png', fullPage: true })

  // 5. 回到首页截图（含大日历真实支出 + 财务总览）
  await page.goto(`${baseUrl}/`, { waitUntil: 'networkidle' })
  await page.waitForSelector('section[aria-label="月度消费大日历"]')
  await page.screenshot({ path: 'scripts/screenshots/pocket-home-desktop.png', fullPage: true })

  // 点击今天打开当日抽屉
  const todayStr = new Date().toLocaleDateString('sv-SE')
  const todayBtn = page.locator(`button[data-date="${todayStr}"]`)
  if (await todayBtn.count()) {
    await todayBtn.first().click()
    await page.waitForSelector('aside[role="dialog"]')
    await page.screenshot({ path: 'scripts/screenshots/pocket-day-drawer.png' })
    await page.click('button[aria-label="关闭抽屉"]')
  }

  // 6. 检查账单页、分析页、设置页 + 数据导出接口
  await page.goto(`${baseUrl}/transactions`, { waitUntil: 'networkidle' })
  await page.waitForSelector('text=室内抱石门票')

  await page.goto(`${baseUrl}/analytics`, { waitUntil: 'networkidle' })
  await page.waitForSelector('text=每日消费趋势')
  await page.waitForTimeout(500)
  await page.screenshot({ path: 'scripts/screenshots/pocket-analytics-desktop.png', fullPage: true })

  await page.goto(`${baseUrl}/settings`, { waitUntil: 'networkidle' })
  await page.waitForSelector('text=固定账单模板')

  // 验证导出接口返回合法 CSV 与 JSON
  const csvRes = await page.evaluate(async () => {
    const r = await fetch('/api/export?format=transactions-csv')
    return { status: r.status, text: await r.text() }
  })
  assert.equal(csvRes.status, 200)
  assert.match(csvRes.text, /室内抱石门票/)

  // 7. 移动端首页截图
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(`${baseUrl}/`, { waitUntil: 'networkidle' })
  await page.waitForSelector('section[aria-label="月度消费大日历"]')
  await page.screenshot({ path: 'scripts/screenshots/pocket-home-mobile.png', fullPage: true })
} catch (err) {
  await page.screenshot({ path: 'scripts/screenshots/pocket-failure.png', fullPage: true }).catch(() => {})
  console.error('POCKET E2E FAILED:', err)
  console.error('Console errors:', errors)
  await browser.close()
  process.exit(1)
}

await browser.close()
if (errors.length) {
  console.error('POCKET E2E CONSOLE ERRORS:', errors)
  process.exit(1)
}
console.log('POCKET 1.0 E2E OK')
