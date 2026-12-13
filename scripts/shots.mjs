import { chromium } from 'playwright-core'
import os from 'node:os'
import path from 'node:path'

const executablePath = path.join(os.homedir(), '.cache/ms-playwright/chromium-1255/chrome-linux64/chrome')
const browser = await chromium.launch({ executablePath, args: ['--no-sandbox'] })

const mobile = await browser.newContext({ viewport: { width: 390, height: 844 }, colorScheme: 'light' })
const page = await mobile.newPage()
await page.goto('http://127.0.0.1:4173/settings', { waitUntil: 'networkidle' })
await page.waitForSelector('.segmented')
await page.click('.segmented button:has-text("浅色")')
await page.waitForTimeout(400)
await page.screenshot({ path: 'scripts/screenshots/settings-light.png', fullPage: true })
await page.click('a.nav-item[href="/"]')
await page.waitForSelector('.stat-grid')
await page.screenshot({ path: 'scripts/screenshots/home-light.png', fullPage: true })

const desktop = await browser.newContext({ viewport: { width: 1280, height: 900 }, colorScheme: 'light' })
const wide = await desktop.newPage()
await wide.goto('http://127.0.0.1:4173/budget', { waitUntil: 'networkidle' })
await wide.screenshot({ path: 'scripts/screenshots/budget-desktop.png', fullPage: true })

await browser.close()
console.log('shots done')
