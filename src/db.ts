import { PrismaMariaDb } from '@prisma/adapter-mariadb'
import { PrismaClient } from './generated/prisma/client.js'

export type Prisma = PrismaClient
let client: PrismaClient | null = null

/** Connects to MySQL (8.0+). `url` looks like mysql://USER:PASSWORD@HOST:3306/DATABASE */
export function initPrisma(opts: { url: string; ssl?: boolean; ca?: string; max?: number }): PrismaClient {
  const u = new URL(opts.url)
  const adapter = new PrismaMariaDb({
    host: u.hostname,
    port: u.port ? Number(u.port) : 3306,
    user: decodeURIComponent(u.username),
    password: decodeURIComponent(u.password),
    database: u.pathname.replace(/^\//, ''),
    connectionLimit: opts.max ?? 10,
    ssl: opts.ssl ? { rejectUnauthorized: Boolean(opts.ca), ca: opts.ca } : undefined,
  })
  client = new PrismaClient({ adapter })
  return client
}
export const db = (): PrismaClient => {
  if (!client) throw new Error('Database not initialised')
  return client
}
