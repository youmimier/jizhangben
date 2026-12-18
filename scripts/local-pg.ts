import { PGlite } from '@electric-sql/pglite'
import { PGLiteSocketServer } from '@electric-sql/pglite-socket'
import fs from 'node:fs'
import path from 'node:path'

const port = Number(process.env.PG_LOCAL_PORT || 54329)
const dataDir = process.env.PG_LOCAL_DIR || path.resolve(process.cwd(), '.pocket-pgdata')

async function applyMigrations(db: PGlite) {
  await db.exec(`
    CREATE TABLE IF NOT EXISTS "_pocket_migrations" (
      "name" TEXT PRIMARY KEY,
      "applied_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
  `)

  // 若旧版库已存在 users 表，则先登记 0001_init 避免重复建表报错
  const usersExist = await db.query<{ exists: boolean }>(
    `SELECT EXISTS (SELECT FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'users') AS "exists";`,
  )
  if (usersExist.rows[0]?.exists) {
    await db.query(
      `INSERT INTO "_pocket_migrations" ("name") VALUES ('0001_init') ON CONFLICT ("name") DO NOTHING;`,
    )
  }

  const appliedRes = await db.query<{ name: string }>(`SELECT "name" FROM "_pocket_migrations";`)
  const applied = new Set(appliedRes.rows.map((r) => r.name))

  const migrationsDir = path.resolve(process.cwd(), 'prisma/migrations')
  const entries = fs
    .readdirSync(migrationsDir, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort()

  for (const name of entries) {
    if (applied.has(name)) continue
    const sqlPath = path.join(migrationsDir, name, 'migration.sql')
    if (!fs.existsSync(sqlPath)) continue
    const sql = fs.readFileSync(sqlPath, 'utf8')
    await db.exec(sql)
    await db.query(
      `INSERT INTO "_pocket_migrations" ("name") VALUES ($1) ON CONFLICT ("name") DO NOTHING;`,
      [name],
    )
    console.log(`Applied PostgreSQL migration: ${name}`)
  }
}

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
      if (msg.length >= 8 && msg[4] === 0 && msg[5] === 3 && msg[6] === 0 && msg[7] === 0) {
        opts?.onRawData?.(new Uint8Array(startupResponse))
        return
      }
      if (msg.length >= 1 && msg[0] === 0x58) {
        return
      }
      const out = await db.execProtocolRaw(msg)
      if (out.length > 0) opts?.onRawData?.(out)
    }
  }

  await applyMigrations(db)

  const server = new PGLiteSocketServer({
    db,
    port,
    host: '127.0.0.1',
    maxConnections: 16,
  })

  await server.start()
  console.log(
    `Pocket local PostgreSQL 已就绪: postgresql://postgres:postgres@127.0.0.1:${port}/pocket?sslmode=disable&connection_limit=1`,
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
