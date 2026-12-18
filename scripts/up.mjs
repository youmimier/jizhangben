import { spawn } from 'node:child_process'
import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'

const cwd = process.cwd()
const envPath = path.join(cwd, '.env')
const envExamplePath = path.join(cwd, '.env.example')

if (!fs.existsSync(envPath) && fs.existsSync(envExamplePath)) {
  fs.copyFileSync(envExamplePath, envPath)
  console.log('已自动生成默认 .env 配置')
}

function isPortOpen(port) {
  return new Promise((resolve) => {
    const socket = net.createConnection({ host: '127.0.0.1', port })
    socket.once('connect', () => {
      socket.destroy()
      resolve(true)
    })
    socket.once('error', () => {
      socket.destroy()
      resolve(false)
    })
  })
}

async function waitForPort(port, timeoutMs = 25000) {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    if (await isPortOpen(port)) return true
    await new Promise((r) => setTimeout(r, 350))
  }
  return false
}

const isWin = process.platform === 'win32'
const npmCmd = isWin ? 'npm.cmd' : 'npm'

let pgProc = null
let nextProc = null

function shutdown() {
  if (nextProc && !nextProc.killed) nextProc.kill('SIGTERM')
  if (pgProc && !pgProc.killed) pgProc.kill('SIGTERM')
  process.exit(0)
}
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)

async function main() {
  const pgAlreadyUp = await isPortOpen(54329)
  if (!pgAlreadyUp) {
    console.log('1/2 正在启动本地 PostgreSQL (127.0.0.1:54329)...')
    pgProc = spawn(npmCmd, ['run', 'db:local'], { stdio: 'inherit', cwd })
    pgProc.on('exit', (code) => {
      if (code && code !== 0) {
        console.error(`本地数据库异常退出（code=${code}）`)
        shutdown()
      }
    })
    const ok = await waitForPort(54329)
    if (!ok) {
      console.error('等待本地 PostgreSQL 启动超时，请检查 54329 端口占用')
      shutdown()
    }
  } else {
    console.log('1/2 检测到本地 PostgreSQL 已在 54329 端口运行')
  }

  console.log('2/2 正在启动 Pocket Web 服务，请稍候打开 http://localhost:3000 ...')
  nextProc = spawn(npmCmd, ['run', 'dev'], { stdio: 'inherit', cwd })
  nextProc.on('exit', (code) => {
    if (pgProc && !pgProc.killed) pgProc.kill('SIGTERM')
    process.exit(code ?? 0)
  })
}

main().catch((err) => {
  console.error(err)
  shutdown()
})
