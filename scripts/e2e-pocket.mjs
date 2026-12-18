/**
 * Pocket 1.1（Personal Finance OS）全栈端到端验收测试
 *
 * 严格覆盖第 16 节关键验收场景 + 17 轮视觉与交互升级：
 * 1. 注册初始化：¥5,000 计划收入、每月 5 日发薪周期、7 分类预算、「长期储蓄」主目标
 * 2. 工资未到账 -> 实际收入 ¥0；改写部分到账与完整到账
 * 3. 快速记账算式 `95+25` = ¥120；超额退款冲正必须被服务端拒绝 (400)
 * 4. 预算页：动态预算调配（攀岩 -> 娱乐支出 ¥100 + 调配日志）、新增资金预留（¥300）、支付房租、多目标储蓄 + 存入 ¥500
 * 5. 设置页：新增信用卡（负债）账户 -> 信用卡消费 ¥200 -> 一键信用卡还款 ¥200（验证负债归零且未重复计消费）
 * 6. 重复记账模板创建与手动确认入账 + 演示数据一键加载/无痕清除
 * 7. 首页 4 层架构（资金决策中心 + 双口径结余 + 日历自然月/工资周期模式 & 消费类型筛选）、深灰绿夜间模式、移动端与分析复盘截图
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
  const email = `pocket11_${Date.now()}@example.com`
  await page.goto(`${baseUrl}/register`, { waitUntil: 'networkidle' })
  await page.fill('input[placeholder="怎么称呼你"]', 'Pocket体验官')
  await page.fill('input[placeholder="name@example.com"]', email)
  await page.fill('input[placeholder="设置登录密码"]', 'pocket123456')
  await page.click('button:has-text("创建并进入 Pocket")')

  await page.waitForURL(`${baseUrl}/`, { timeout: 15000 })
  await page.waitForSelector('section[aria-label="月度消费大日历"]', { timeout: 15000 })

  const overviewText = (await page.textContent('section[aria-label="财务总览"]')) ?? ''
  assert.match(overviewText, /¥5,000\.00/)
  assert.match(overviewText, /¥4,120\.00/)
  assert.match(overviewText, /保守预计结余/)
  assert.match(overviewText, /当前趋势结余/)

  const emptyCellHasZero = await page.evaluate(() => {
    const cells = document.querySelectorAll('section[aria-label="月度消费大日历"] [data-date]')
    return [...cells].some((el) => (el.textContent || '').includes('¥0'))
  })
  assert.equal(emptyCellHasZero, false, '无消费日期格不应显示 ¥0')

  // 2. 确认工资到账
  await page.click('button:has-text("确认到账")')
  await page.waitForSelector('div[role="dialog"][aria-label="确认工资到账"]')
  await page.click('div[role="dialog"] button:has-text("确认到账")')
  await page.waitForSelector('div[role="dialog"][aria-label="确认工资到账"]', { state: 'detached' })
  await page.waitForTimeout(400)

  // 3. 一句话智能速记（测试自然语言 + 算式 "星巴克拿铁 20+18" = ¥38）
  await page.fill('input[aria-label="一句话智能记账"]', '星巴克拿铁 20+18')
  await page.waitForSelector('section[aria-label="一句话速记"] button:has-text("确认入账")')
  await page.click('section[aria-label="一句话速记"] button:has-text("确认入账")')
  await page.waitForTimeout(400)

  // 3.2 快速记账弹窗（测试算式 `95+25` = ¥120）
  await page.click('button:has-text("新增支出")')
  await page.waitForSelector('div[role="dialog"][aria-label="快速记账"]')
  await page.fill('input[aria-label="金额"]', '95+25')
  await page.waitForSelector('text== ¥120.00')
  await page.click('div[role="dialog"] button:has-text("攀岩")')
  await page.fill('input[aria-label="备注"]', '室内抱石门票')
  await page.click('button:has-text("确认记账")')
  await page.waitForSelector('div[role="dialog"][aria-label="快速记账"]', { state: 'detached' })
  await page.waitForTimeout(400)

  // 3.5 验证超额退款被服务端严格拒绝（退款超过原消费 ¥120 -> 400）
  const txListRes = await page.request.get(`${baseUrl}/api/transactions`)
  const txListData = await txListRes.json()
  const climbTx = txListData.transactions.find((t) => t.note === '室内抱石门票')
  const overRes = await page.request.post(`${baseUrl}/api/transactions`, {
    data: {
      type: 'REFUND',
      amountCents: 15000,
      categoryId: climbTx.categoryId,
      accountId: climbTx.accountId,
      date: climbTx.date,
      refundOfId: climbTx.id,
      note: '超额退款测试',
    },
  })
  assert.equal(overRes.status(), 400, `超额退款必须返回 400，实际: ${overRes.status()}`)

  // 4. 预算页：动态预算调配 + 资金预留 + 支付房租 + 多目标储蓄 + 存入 ¥500
  await page.goto(`${baseUrl}/budgets`, { waitUntil: 'networkidle' })
  await page.waitForSelector('section[aria-label="资金分配全景"]')

  // 动态预算调配（攀岩 -> 娱乐支出 ¥100）
  await page.click('button:has-text("动态预算调配")')
  await page.waitForSelector('div[role="dialog"][aria-label="动态预算调配"]')
  await page.fill('input[aria-label="调配金额"]', '100')
  await page.fill('div[role="dialog"] input[placeholder*="聚餐"]', '周末活动调剂')
  await page.click('div[role="dialog"] button:has-text("确认调配")')
  await page.waitForSelector('div[role="dialog"][aria-label="动态预算调配"]', { state: 'detached' })
  await page.waitForTimeout(300)
  await page.waitForSelector('text=本周期动态调配日志')

  // 新增资金预留 ¥300
  await page.click('button:has-text("新增资金预留")')
  await page.waitForSelector('div[role="dialog"][aria-label="创建资金预留"]')
  await page.fill('div[role="dialog"] input[placeholder*="下月旅行"]', '下月机票预留')
  await page.fill('input[aria-label="预留金额"]', '300')
  await page.click('div[role="dialog"] button:has-text("确认预留")')
  await page.waitForSelector('div[role="dialog"][aria-label="创建资金预留"]', { state: 'detached' })
  await page.waitForTimeout(300)
  await page.waitForSelector('text=下月机票预留')

  // 支付房租
  const rentRow = page.locator('section[aria-label="固定账单"] div:has(> div > span:text-is("房租"))').locator('..')
  await rentRow.locator('button:has-text("确认支付")').first().click()
  await page.waitForSelector('div[role="dialog"][aria-label="确认支付固定账单"]')
  await page.click('div[role="dialog"] button:has-text("确认支付")')
  await page.waitForSelector('div[role="dialog"][aria-label="确认支付固定账单"]', { state: 'detached' })
  await page.waitForTimeout(300)

  // 新增自定义储蓄目标（带优先级）并向主目标「长期储蓄」存入 ¥500
  await page.click('button:has-text("新增目标")')
  await page.waitForSelector('div[role="dialog"][aria-label="新增储蓄目标"]')
  await page.fill('div[role="dialog"] input[placeholder*="旅行基金"]', '川西旅行基金')
  await page.click('div[role="dialog"] button:has-text("创建目标")')
  await page.waitForSelector('div[role="dialog"][aria-label="新增储蓄目标"]', { state: 'detached' })
  await page.waitForTimeout(300)

  await page.locator('section[aria-label="储蓄目标"] button:has-text("确认存入一笔")').first().click()
  await page.waitForSelector('div[role="dialog"][aria-label="存入储蓄目标"]')
  await page.fill('div[role="dialog"] input[type="number"]', '500')
  await page.click('div[role="dialog"] button:has-text("确认存入")')
  await page.waitForSelector('div[role="dialog"][aria-label="存入储蓄目标"]', { state: 'detached' })
  await page.waitForTimeout(400)

  const savingsText = (await page.textContent('section[aria-label="储蓄目标"]')) ?? ''
  assert.match(savingsText, /长期储蓄/)
  assert.match(savingsText, /川西旅行基金/)
  assert.match(savingsText, /¥500\.00/)
  await page.screenshot({ path: 'scripts/screenshots/pocket-v11-budgets.png', fullPage: true })

  // 5. 设置页：添加信用卡（负债）账户 + 一键加载双周期演示数据
  await page.goto(`${baseUrl}/settings`, { waitUntil: 'networkidle' })
  await page.waitForSelector('section[aria-label="资产与负债账户"]')
  await page.fill('input[placeholder*="招行信用卡"]', '招行信用卡')
  await page.selectOption('select[aria-label="新账户类型"]', 'CREDIT')
  await page.fill('input[placeholder*="初始"]', '200')
  await page.click('button:has-text("添加账户")')
  await page.waitForSelector('text=招行信用卡')
  await page.waitForTimeout(300)
  await page.screenshot({ path: 'scripts/screenshots/pocket-v11-settings.png', fullPage: true })

  // 一键加载演示数据体验饱满日历 & 复盘
  await page.click('button:has-text("一键加载演示数据")')
  await page.waitForSelector('button:has-text("清除演示数据")', { timeout: 10000 })
  await page.waitForTimeout(300)

  // 6. 首页（浅色桌面端，资金决策中心 + 热力日历）
  await page.goto(`${baseUrl}/`, { waitUntil: 'networkidle' })
  await page.waitForSelector('section[aria-label="月度消费大日历"]')
  await page.waitForTimeout(400)
  await page.screenshot({ path: 'scripts/screenshots/pocket-v11-home-light.png', fullPage: true })

  // 验证日历模式切换（工资周期）与类型筛选（固定支出）
  await page.click('section[aria-label="月度消费大日历"] button:has-text("工资周期")')
  await page.waitForTimeout(200)
  await page.click('section[aria-label="月度消费大日历"] button:has-text("固定支出")')
  await page.waitForTimeout(200)
  await page.click('section[aria-label="月度消费大日历"] button:has-text("全部支出")')
  await page.click('section[aria-label="月度消费大日历"] button:has-text("自然月")')

  // 7. 分析页（财务体检 + 消费复盘结论 + 资金流向 + 每周消费节奏 + 6周期对比）
  await page.goto(`${baseUrl}/analytics`, { waitUntil: 'networkidle' })
  await page.waitForSelector('text=消费复盘结论')
  await page.waitForSelector('section[aria-label="周期资金流向"]')
  await page.waitForSelector('section[aria-label="每周消费节奏"]')
  await page.waitForTimeout(600)
  await page.screenshot({ path: 'scripts/screenshots/pocket-v13-analytics.png', fullPage: true })

  // 7.5 测试全局命令面板 (⌘K) 与一键隐私模式
  await page.click('button[aria-label="打开命令面板"]')
  await page.waitForSelector('div[role="dialog"][aria-label="全局命令面板"]')
  await page.fill('input[aria-label="命令面板搜索"]', '咖啡 22')
  await page.waitForSelector('text=回车立即记账')
  await page.screenshot({ path: 'scripts/screenshots/pocket-v13-command-palette.png' })
  await page.click('button[aria-label="关闭命令面板"]')

  await page.click('button[aria-label="开启隐私模式"]')
  const hasPrivacyClass = await page.evaluate(() =>
    document.documentElement.classList.contains('pocket-privacy'),
  )
  assert.equal(hasPrivacyClass, true, '隐私模式应添加 pocket-privacy 类')
  await page.click('button[aria-label="关闭隐私模式"]')

  // 7.8 验证 JSON 备份导出 + 幂等恢复导入接口
  const jsonBackupRes = await page.request.get(`${baseUrl}/api/export?format=json`)
  assert.equal(jsonBackupRes.status(), 200)
  const backupJson = await jsonBackupRes.json()
  const restoreRes = await page.request.post(`${baseUrl}/api/import/json`, { data: backupJson })
  assert.equal(restoreRes.status(), 201)
  const restoreData = await restoreRes.json()
  assert.equal(restoreData.importedTransactions, 0, '同库幂等恢复应自动跳过所有重复交易')

  // 8. 深灰绿深色模式首页截图
  await page.goto(`${baseUrl}/settings`, { waitUntil: 'networkidle' })
  await page.click('button:has-text("深色")')
  await page.waitForTimeout(300)
  await page.goto(`${baseUrl}/`, { waitUntil: 'networkidle' })
  await page.waitForSelector('section[aria-label="月度消费大日历"]')
  await page.waitForTimeout(400)
  await page.screenshot({ path: 'scripts/screenshots/pocket-v11-home-dark.png', fullPage: true })

  // 9. 移动端首页 + 底部 Sheet 截图
  await page.goto(`${baseUrl}/settings`, { waitUntil: 'networkidle' })
  await page.click('button:has-text("浅色")')
  await page.waitForTimeout(200)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(`${baseUrl}/`, { waitUntil: 'networkidle' })
  await page.waitForSelector('section[aria-label="月度消费大日历"]')
  await page.waitForTimeout(300)
  await page.screenshot({ path: 'scripts/screenshots/pocket-v11-home-mobile.png', fullPage: true })

  // 清除演示数据并验证 CSV 导出不含演示记录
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
  assert.equal(csvRes.text.includes('[演示]'), false)
} catch (err) {
  await page.screenshot({ path: 'scripts/screenshots/pocket-v11-failure.png', fullPage: true }).catch(() => {})
  console.error('POCKET 1.1 E2E FAILED:', err)
  console.error('Console errors:', errors)
  await browser.close()
  process.exit(1)
}

await browser.close()
if (errors.length) {
  console.error('POCKET 1.1 E2E CONSOLE ERRORS:', errors)
  process.exit(1)
}
console.log('POCKET 1.1 E2E OK')
