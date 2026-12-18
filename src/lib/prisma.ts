import { PrismaClient } from '@prisma/client'

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined
}

function resolveDatabaseUrl(): string | undefined {
  const raw = process.env.DATABASE_URL
  if (!raw) return undefined
  // 本地 PGlite 单流模式强制补齐 connection_limit=1，防止并发查询损坏协议流
  if (raw.includes(':54329/') && !raw.includes('connection_limit=')) {
    return raw.includes('?') ? `${raw}&connection_limit=1` : `${raw}?connection_limit=1`
  }
  return raw
}

const dbUrl = resolveDatabaseUrl()

export const prisma =
  globalForPrisma.prisma ??
  new PrismaClient({
    ...(dbUrl ? { datasources: { db: { url: dbUrl } } } : {}),
    log: process.env.NODE_ENV === 'development' ? ['error', 'warn'] : ['error'],
  })

if (process.env.NODE_ENV !== 'production') {
  globalForPrisma.prisma = prisma
}
