/**
 * Pocket 1.0 全栈端到端验收测试（真实 Next.js + 真实 PostgreSQL + Playwright Chromium）
 *
 * 覆盖 PRD 第 11 节全部验收标准 + 5 轮旗舰升级核心能力：
 * 1. 注册自动初始化（¥5,000 预计收入、每月 5 日工资周期、7 分类预算、固定账单、¥880 储蓄目标）
 * 2. 收入确认与随时改写（含预计/实际独立修改）
 * 3. 快速记账支持 `+`/`-` 表达式（如 `100+20` = ¥120）与大日历实时热力更新（无消费不显示 ¥0）
 * 4. 预算页：资金分配全景条、固定账单确认支付、多储蓄目标创建、实际存入储蓄
 * 5. 账单页：实时筛选汇总条、按金额排行
 * 6. 设置页：一键加载双周期演示数据 → 首页热力日历 & 分析页体检/图表截图 → 一键无痕清除演示数据
 * 7. 深色模式桌面端 & 移动端视觉截图验收 + CSV 导出验证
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
  // 1. 注册新用户
  const email = `pocket_${Date.now()}@example.com`
  await page.goto(`${baseUrl}/register`, { waitUntil: 'networkidle' })
  await page.fill('input[placeholder="怎么称呼你"]', 'Pocket体验官')
  await page.fill('input[placeholder="name@example.com"]', email)
  await page.fill('input[placeholder="设置登录密码"]', 'pocket123456')
  await page.click('button:has-text("创建并进入 Pocket")')

  await page.waitForURL(`${baseUrl}/`, { timeout: 15000 })
  await page.waitForSelector('section[aria-label="月度消费大日历"]', { timeout: 15000 })

  // 验证初始化数据
  const overviewText = (await page.textContent('section[aria-label="财务总览"]')) ?? ''
  assert.match(overviewText, /¥5,000\.00/, `预计收入应为 ¥5,000.00: ${overviewText}`)
  assert.match(overviewText, /¥4,120\.00/, `初始剩余预算应为 ¥4,120.00: ${overviewText}`)

  const calTextBefore = (await page.textContent('section[aria-label="月度消费大日历"]')) ?? ''
  assert.equal(calTextBefore.includes('¥0'), false, '无消费日期不应显示 ¥0')

  // 2. 确认工资到账 + 改写验证
  await page.click('button:has-text("确认到账")')
  await page.waitForSelector('div[role="dialog"][aria-label="确认工资到账"]')
  await page.click('div[role="dialog"] button:has-text("确认到账")')
  await page.waitForSelector('div[role="dialog"][aria-label="确认工资到账"]', { state: 'detached' })
  await page.waitForTimeout(400)

  const overviewAfterIncome = (await page.textContent('section[aria-label="财务总览"]')) ?? ''
  assert.match(overviewAfterIncome, /实际收入.*¥5,000\.00/, `确认后实际收入应为 ¥5,000.00: ${overviewAfterIncome}`)

  // 改写预计与实际收入再改回
  await page.locator('section[aria-label="财务总览"] button:has-text("修改")').first().click()
  await page.waitForSelector('div[role="dialog"][aria-label="确认工资到账"]')
  await page.fill('input[aria-label="预计收入金额"]', '6500')
  await page.fill('input[aria-label="实际到账金额"]', '6200')
  await page.click('div[role="dialog"] button:has-text("确认到账")')
  await page.waitForSelector('div[role="dialog"][aria-label="确认工资到账"]', { state: 'detached' })
  await page.waitForTimeout(400)
  const overviewEdited = (await page.textContent('section[aria-label="财务总览"]')) ?? ''
  assert.match(overviewEdited, /¥6,500\.00/)
  assert.match(overviewEdited, /¥6,200\.00/)
  assert.match(overviewEdited, /部分到账/)

  await page.locator('section[aria-label="财务总览"] button:has-text("修改")').first().click()
  await page.waitForSelector('div[role="dialog"][aria-label="确认工资到账"]')
  await page.fill('input[aria-label="预计收入金额"]', '5000')
  await page.fill('input[aria-label="实际到账金额"]', '5000')
  await page.click('div[role="dialog"] button:has-text("确认到账")')
  await page.waitForSelector('div[role="dialog"][aria-label="确认工资到账"]', { state: 'detached' })
  await page.waitForTimeout(400)

  // 3. 快速记账（测试内联表达式 `95+25` = ¥120）
  await page.click('button:has-text("新增支出")')
  await page.waitForSelector('div[role="dialog"][aria-label="快速记账"]')
  await page.fill('input[aria-label="金额"]', '95+25')
  await page.waitForSelector('text== ¥120.00')
  await page.click('div[role="dialog"] button:has-text("攀岩")')
  await page.fill('input[aria-label="备注"]', '室内抱石门票')
  await page.click('button:has-text("确认记账")')
  await page.waitForSelector('div[role="dialog"][aria-label="快速记账"]', { state: 'detached' })
  await page.waitForTimeout(500)

  const calTextAfter = (await page.textContent('section[aria-label="月度消费大日历"]')) ?? ''
  assert.match(calTextAfter, /¥120/, `大日历应显示当日支出 ¥120: ${calTextAfter}`)

  // 4. 预算页：全景条 + 支付房租 + 新增储蓄目标 + 实际存入储蓄 ¥500
  await page.goto(`${baseUrl}/budgets`, { waitUntil: 'networkidle' })
  await page.waitForSelector('section[aria-label="资金分配全景"]')
  await page.waitForSelector('section[aria-label="固定账单"]')

  const rentRow = page.locator('section[aria-label="固定账单"] div:has(> div > span:text-is("房租"))').locator('..')
  await rentRow.locator('button:has-text("确认支付")').first().click()
  await page.waitForSelector('div[role="dialog"][aria-label="确认支付固定账单"]')
  await page.click('div[role="dialog"] button:has-text("确认支付")')
  await page.waitForSelector('div[role="dialog"][aria-label="确认支付固定账单"]', { state: 'detached' })
  await page.waitForTimeout(400)

  // 新增自定义储蓄目标
  await page.click('button:has-text("新增目标")')
  await page.waitForSelector('div[role="dialog"][aria-label="新增储蓄目标"]')
  await page.fill('div[role="dialog"] input[placeholder*="旅行基金"]', '川西旅行基金')
  await page.click('div[role="dialog"] button:has-text("创建目标")')
  await page.waitForSelector('div[role="dialog"][aria-label="新增储蓄目标"]', { state: 'detached' })
  await page.waitForTimeout(300)

  // 实际存入主目标 ¥500
  await page.locator('section[aria-label="储蓄目标"] button:has-text("确认存入一笔")').first().click()
  await page.waitForSelector('div[role="dialog"][aria-label="存入储蓄目标"]')
  await page.fill('div[role="dialog"] input[type="number"]', '500')
  await page.click('div[role="dialog"] button:has-text("确认存入")')
  await page.waitForSelector('div[role="dialog"][aria-label="存入储蓄目标"]', { state: 'detached' })
  await page.waitForTimeout(400)

  const savingsText = (await page.textContent('section[aria-label="储蓄目标"]')) ?? ''
  assert.match(savingsText, /¥500\.00/)
  assert.match(savingsText, /¥380\.00/)
  assert.match(savingsText, /川西旅行基金/)
  await page.screenshot({ path: 'scripts/screenshots/pocket-budgets-desktop.png', fullPage: true })

  // 5. 设置页：一键加载双周期演示数据，体验饱满热力日历 & 旗舰分析图
  await page.goto(`${baseUrl}/settings`, { waitUntil: 'networkidle' })
  await page.waitForSelector('section[aria-label="数据概览与演示体验"]')
  await page.click('button:has-text("一键加载演示数据")')
  await page.waitForSelector('button:has-text("清除演示数据")', { timeout: 10000 })
  await page.waitForTimeout(400)

  // 首页（浅色，饱满热力大日历）
  await page.goto(`${baseUrl}/`, { waitUntil: 'networkidle' })
  await page.waitForSelector('section[aria-label="月度消费大日历"]')
  await page.waitForTimeout(400)
  await page.screenshot({ path: 'scripts/screenshots/pocket-home-desktop.png', fullPage: true })

  // 点击今天打开当日抽屉
  const todayStr = new Date().toLocaleDateString('sv-SE')
  const todayCell = page.locator(`[data-date="${todayStr}"]`)
  if (await todayCell.count()) {
    await todayCell.first().click()
    await page.waitForSelector('aside[role="dialog"]')
    await page.waitForTimeout(300)
    await page.screenshot({ path: 'scripts/screenshots/pocket-day-drawer.png' })
    await page.click('button[aria-label="关闭抽屉"]')
  }

  // 账单页：实时筛选汇总条 + 按金额排序
  await page.goto(`${baseUrl}/transactions`, { waitUntil: 'networkidle' })
  await page.waitForSelector('section[aria-label="筛选结果汇总"]')
  await page.waitForSelector('text=室内抱石门票')
  await page.click('button:has-text("按金额")')
  await page.waitForSelector('text=大额账单排行')
  await page.screenshot({ path: 'scripts/screenshots/pocket-transactions-desktop.png', fullPage: true })

  // 分析页：周期体检 + 5 大图表（双周期真实饱满数据）
  await page.goto(`${baseUrl}/analytics`, { waitUntil: 'networkidle' })
  await page.waitForSelector('section[aria-label="周期财务体检"]')
  await page.waitForSelector('text=每日消费趋势')
  await page.waitForTimeout(600)
  await page.screenshot({ path: 'scripts/screenshots/pocket-analytics-desktop.png', fullPage: true })

  // 深色模式首页截图
  await page.goto(`${baseUrl}/settings`, { waitUntil: 'networkidle' })
  await page.click('button:has-text("深色")')
  await page.waitForTimeout(300)
  await page.goto(`${baseUrl}/`, { waitUntil: 'networkidle' })
  await page.waitForSelector('section[aria-label="月度消费大日历"]')
  await page.waitForTimeout(400)
  await page.screenshot({ path: 'scripts/screenshots/pocket-home-dark.png', fullPage: true })

  // 移动端首页截图（切回浅色更直观）
  await page.goto(`${baseUrl}/settings`, { waitUntil: 'networkidle' })
  await page.click('button:has-text("浅色")')
  await page.waitForTimeout(200)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(`${baseUrl}/`, { waitUntil: 'networkidle' })
  await page.waitForSelector('section[aria-label="月度消费大日历"]')
  await page.waitForTimeout(300)
  await page.screenshot({ path: 'scripts/screenshots/pocket-home-mobile.png', fullPage: true })

  // 切回桌面端：验证清除演示数据不伤害用户真实记录 + CSV 导出
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto(`${baseUrl}/settings`, { waitUntil: 'networkidle' })
  await page.click('button:has-text("清除演示数据")')
  await page.waitForSelector('button:has-text("清除演示数据")', { state: 'detached', timeout: 10000 })

  const csvRes = await page.evaluate(async () => {
    const r = await fetch('/api/export?format=transactions-csv')
    return { status: r.status, text: await r.text() }
  })
  assert.equal(csvRes.status, 200)
  assert.match(csvRes.text, /室内抱石门票/)
  assert.equal(csvRes.text.includes('[演示]'), false, '清除演示数据后不应残留演示记录')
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
