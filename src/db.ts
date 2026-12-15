import { PrismaMariaDb } from '@prisma/adapter-mariadb'
import { PrismaClient } from './generated/prisma/client.js'

export type Prisma = PrismaClient
let client: PrismaClient | null = null

/** Connects to MySQL (8.0+). `url` looks like mysql://USER:PASSWORD@HOST:3306/DATABASE */
export function initPrisma(opts: { url: string; ssl?: boolean; ca?: string; max?: number }): PrismaClient {
  const u = new URL(opts.url)
  // MySQL 8 users default to caching_sha2_password; over plain TCP the driver needs this to fetch the RSA key.
  // Only ever enabled for a loopback host, where nobody can sit on the network path.
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname)
  const adapter = new PrismaMariaDb({
    host: u.hostname,
    port: u.port ? Number(u.port) : 3306,
    user: decodeURIComponent(u.username),
    password: decodeURIComponent(u.password),
    database: u.pathname.replace(/^\//, ''),
    connectionLimit: opts.max ?? 10,
    allowPublicKeyRetrieval: loopback,
    ssl: opts.ssl ? { rejectUnauthorized: Boolean(opts.ca), ca: opts.ca } : undefined,
  })
  client = new PrismaClient({ adapter })
  return client
}
export const db = (): PrismaClient => {
  if (!client) throw new Error('Database not initialised')
  return client
}
