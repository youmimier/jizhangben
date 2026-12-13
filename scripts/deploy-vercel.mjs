/**
 * 零依赖一键部署 dist/ 到 Vercel 正式环境（官方 REST API v13）。
 *
 * 用法：
 *   VERCEL_TOKEN=你的Token node scripts/deploy-vercel.mjs [项目名]
 */
import fs from 'node:fs'
import path from 'node:path'

const token = process.env.VERCEL_TOKEN?.trim()
if (!token) {
  console.error('缺少环境变量 VERCEL_TOKEN')
  process.exit(1)
}

const projectName = process.argv[2] || 'money-flow-wallet'
const distDir = path.resolve('dist')
if (!fs.existsSync(distDir)) {
  console.error('未找到 dist/ 目录，请先运行 npm run build')
  process.exit(1)
}

function walk(dir, base = dir) {
  const results = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      results.push(...walk(full, base))
    } else if (entry.isFile()) {
      const rel = path.relative(base, full).split(path.sep).join('/')
      const data = fs.readFileSync(full).toString('base64')
      results.push({ file: rel, data, encoding: 'base64' })
    }
  }
  return results
}

const files = walk(distDir)

// 附带 SPA 路由重写与 PWA 缓存策略
const vercelConfigPath = path.resolve('vercel.json')
if (fs.existsSync(vercelConfigPath)) {
  const rawCfg = JSON.parse(fs.readFileSync(vercelConfigPath, 'utf8'))
  const staticCfg = {
    rewrites: rawCfg.rewrites,
    headers: rawCfg.headers,
  }
  files.push({
    file: 'vercel.json',
    data: Buffer.from(JSON.stringify(staticCfg, null, 2)).toString('base64'),
    encoding: 'base64',
  })
}

console.log(`正在上传 ${files.length} 个文件到 Vercel 项目 "${projectName}"…`)

const res = await fetch('https://api.vercel.com/v13/deployments?skipAutoDetectionConfirmation=1', {
  method: 'POST',
  headers: {
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
  },
  body: JSON.stringify({
    name: projectName,
    files,
    target: 'production',
    projectSettings: {
      framework: null,
      buildCommand: null,
      outputDirectory: null,
    },
  }),
})

const body = await res.json()
if (!res.ok) {
  console.error('Vercel 部署失败：', JSON.stringify(body, null, 2))
  process.exit(1)
}

const prodUrl = body.alias?.[0] ? `https://${body.alias[0]}` : `https://${body.url}`
console.log('DEPLOY_OK')
console.log(`部署状态: ${body.readyState}`)
console.log(`正式地址: ${prodUrl}`)
console.log(`本次快照: https://${body.url}`)
