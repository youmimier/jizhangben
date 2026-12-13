/** 生成 PWA 图标（开发时一次性运行）：node scripts/gen-icons.mjs */
import { chromium } from 'playwright-core'
import os from 'node:os'
import path from 'node:path'
import fs from 'node:fs/promises'

const executablePath = path.join(os.homedir(), '.cache/ms-playwright/chromium-1255/chrome-linux64/chrome')
const outDir = path.join(process.cwd(), 'public/icons')
await fs.mkdir(outDir, { recursive: true })

const html = `<!doctype html><html><head><meta charset="utf-8"><style>
  html,body{margin:0;padding:0;background:#729B83}
  svg{display:block;width:100vw;height:100vh}
</style></head><body>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">
  <rect width="32" height="32" fill="#729B83"/>
  <g stroke="#ffffff" stroke-width="2.4" stroke-linecap="round" fill="none">
    <path d="M9 21.5V15"/>
    <path d="M16 21.5V10.5"/>
    <path d="M23 21.5V17"/>
  </g>
</svg></body></html>`

const browser = await chromium.launch({ executablePath, args: ['--no-sandbox'] })

for (const size of [192, 512]) {
  const page = await browser.newPage({ viewport: { width: size, height: size }, deviceScaleFactor: 1 })
  await page.setContent(html)
  await page.screenshot({ path: path.join(outDir, `icon-${size}.png`) })
  await page.close()
  console.log(`generated icon-${size}.png`)
}

await browser.close()
