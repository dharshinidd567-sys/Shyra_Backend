import crypto from 'node:crypto'
import { z } from 'zod'
import { config } from '../config.js'

export const num = (d: { toNumber(): number } | number | null | undefined): number =>
  d == null ? 0 : typeof d === 'number' ? d : d.toNumber()

export const randomToken = () => crypto.randomBytes(32).toString('hex') // 256-bit, no personal data
export const customerCode = () => 'C' + crypto.randomBytes(5).toString('hex').slice(0, 7).toUpperCase()

export function normalizePhone(input: string): string | null {
  const s = input.replace(/[\s\-()]/g, '')
  if (s.startsWith('+')) return /^\+\d{8,15}$/.test(s) ? s : null
  const local = s.replace(/^0+/, '')
  const full = config.DEFAULT_COUNTRY_CODE + local
  return /^\d{8,14}$/.test(local) && /^\+\d{8,15}$/.test(full) ? full : null
}

export const phoneSchema = z.string().trim().transform((v, ctx) => {
  const p = normalizePhone(v)
  if (!p) { ctx.addIssue({ code: 'custom', message: 'Enter a valid mobile number' }); return z.NEVER }
  return p
})

export const hmac = (value: string) => crypto.createHmac('sha256', config.JWT_SECRET).update(value).digest('hex')
export const safeEqual = (a: string, b: string) => {
  const x = Buffer.from(a), y = Buffer.from(b)
  return x.length === y.length && crypto.timingSafeEqual(x, y)
}

export const nameSchema = z.string().trim().min(2, 'Name is too short').max(100)
export const slugSchema = z.string().trim().toLowerCase().regex(/^[a-z0-9-]{2,40}$/)
export const uuid = z.string().uuid()
export const money = z.coerce.number().positive().max(10_000_000)
  .refine(n => Math.round(n * 100) / 100 === n, 'At most 2 decimal places')

export type Tx = Omit<import('../generated/prisma/client.js').PrismaClient,
  '$connect' | '$disconnect' | '$on' | '$transaction' | '$extends'>
