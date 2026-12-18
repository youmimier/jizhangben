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
    socket.setTimeout(800)
    socket.once('connect', () => {
      socket.end()
      resolve(true)
    })
    socket.once('timeout', () => {
      socket.destroy()
      resolve(false)
    })
    socket.once('error', () => {
      socket.destroy()
      resolve(false)
    })
  })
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

function startLocalPgAndWait() {
  return new Promise((resolve, reject) => {
    pgProc = spawn(npmCmd, ['run', 'db:local'], {
      cwd,
      stdio: ['ignore', 'pipe', 'pipe'],
    })

    let resolved = false
    const timer = setTimeout(() => {
      if (!resolved) reject(new Error('等待本地 PostgreSQL 启动超时（25s）'))
    }, 25000)

    pgProc.stdout?.on('data', (chunk) => {
      const text = chunk.toString()
      process.stdout.write(text)
      if (!resolved && (text.includes('已就绪') || text.includes('ready'))) {
        resolved = true
        clearTimeout(timer)
        resolve()
      }
    })

    pgProc.stderr?.on('data', (chunk) => {
      process.stderr.write(chunk.toString())
    })

    pgProc.on('exit', (code) => {
      clearTimeout(timer)
      if (!resolved) {
        reject(new Error(`本地数据库启动失败并退出（code=${code}）`))
      } else if (code && code !== 0) {
        console.error(`本地数据库异常退出（code=${code}）`)
        shutdown()
      }
    })
  })
}

async function main() {
  const pgAlreadyUp = await isPortOpen(54329)
  if (!pgAlreadyUp) {
    console.log('1/2 正在启动本地 PostgreSQL (127.0.0.1:54329)...')
    await startLocalPgAndWait()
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
  console.error(err instanceof Error ? err.message : err)
  shutdown()
})
