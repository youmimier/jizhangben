import { PGlite } from '@electric-sql/pglite'
import { PGLiteSocketServer } from '@electric-sql/pglite-socket'
import fs from 'node:fs'
import path from 'node:path'

const port = Number(process.env.PG_LOCAL_PORT || 54329)
const dataDir = process.env.PG_LOCAL_DIR || path.resolve(process.cwd(), '.pocket-pgdata')

async function main() {
  const db = new PGlite(dataDir)
  await db.waitReady

  // 兼容 @electric-sql/pglite 0.3.x 与 pglite-socket 0.3.x 流式协议 + StartupMessage 握手
  const dbCompat = db as unknown as Record<string, unknown>
  if (typeof dbCompat.execProtocolRawStream !== 'function') {
    const buildParam = (k: string, v: string) => {
      const payload = Buffer.from(`${k}\0${v}\0`, 'utf8')
      const buf = Buffer.alloc(1 + 4 + payload.length)
      buf[0] = 0x53 // 'S'
      buf.writeInt32BE(4 + payload.length, 1)
      payload.copy(buf, 5)
      return buf
    }
    const startupResponse = Buffer.concat([
      Buffer.from([0x52, 0, 0, 0, 8, 0, 0, 0, 0]), // AuthenticationOk
      buildParam('server_version', '16.4'),
      buildParam('client_encoding', 'UTF8'),
      buildParam('server_encoding', 'UTF8'),
      buildParam('DateStyle', 'ISO, MDY'),
      buildParam('TimeZone', 'UTC'),
      Buffer.from([0x4b, 0, 0, 0, 12, 0, 0, 0, 1, 0, 0, 0, 1]), // BackendKeyData
      Buffer.from([0x5a, 0, 0, 0, 5, 0x49]), // ReadyForQuery ('I')
    ])

    dbCompat.execProtocolRawStream = async (
      msg: Uint8Array,
      opts?: { onRawData?: (data: Uint8Array) => void },
    ) => {
      // PostgreSQL v3.0 StartupMessage: [len:4][0x00,0x03,0x00,0x00]
      if (msg.length >= 8 && msg[4] === 0 && msg[5] === 3 && msg[6] === 0 && msg[7] === 0) {
        opts?.onRawData?.(new Uint8Array(startupResponse))
        return
      }
      // Terminate ('X')
      if (msg.length >= 1 && msg[0] === 0x58) {
        return
      }
      const out = await db.execProtocolRaw(msg)
      if (out.length > 0) opts?.onRawData?.(out)
    }
  }

  // 首次启动自动执行官方 Prisma PostgreSQL 迁移脚本，建立全部 12 张业务表
  const check = await db.query<{ exists: boolean }>(
    `SELECT EXISTS (SELECT FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'users') AS "exists";`,
  )
  if (!check.rows[0]?.exists) {
    const sqlPath = path.resolve(process.cwd(), 'prisma/migrations/0001_init/migration.sql')
    const sql = fs.readFileSync(sqlPath, 'utf8')
    await db.exec(sql)
    console.log('Initialized 12 PostgreSQL tables from prisma/migrations/0001_init/migration.sql')
  }

  const server = new PGLiteSocketServer({
    db,
    port,
    host: '127.0.0.1',
    maxConnections: 16,
  })

  await server.start()
  console.log(
    `Pocket local PostgreSQL ready at postgresql://postgres:postgres@127.0.0.1:${port}/pocket?sslmode=disable&connection_limit=1`,
  )

  const shutdown = async () => {
    await server.stop()
    await db.close()
    process.exit(0)
  }
  process.on('SIGINT', shutdown)
  process.on('SIGTERM', shutdown)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
