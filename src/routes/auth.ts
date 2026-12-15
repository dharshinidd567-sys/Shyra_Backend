import { Router } from 'express'
import { hash, verify } from '@node-rs/argon2'
import { z } from 'zod'
import { config } from '../config.js'
import { db } from '../db.js'
import { audit } from '../lib/audit.js'
import { AppError, conflict, notFound, ok, unauthorized } from '../lib/errors.js'
import { customerCode, nameSchema, phoneSchema, randomToken, slugSchema } from '../lib/util.js'
import { sendOtp, verifyOtp } from '../services/otp.js'
import { authenticate, signToken } from '../middleware/auth.js'
import { authLimiter } from '../middleware/common.js'

export const authRouter = Router()
authRouter.use(authLimiter)

const slug = slugSchema.optional()
const emailSchema = z.string().trim().toLowerCase().email('Enter a valid email address').max(200)
const passwordSchema = z.string().min(8, 'Password must be at least 8 characters').max(128)
// Hash of a throwaway password, verified against when the account doesn't exist (uniform timing).
const DUMMY_HASH = await hash('dummy-password-for-timing')

// Per-account lockout on top of the per-IP limiter: 5 wrong passwords -> 15 minutes. (In-memory: one API instance.)
const failures = new Map<string, { count: number; until: number }>()
const LOCK_MS = 15 * 60_000
function assertNotLocked(email: string) {
  const f = failures.get(email)
  if (f && f.until > Date.now() && f.count >= 5) throw new AppError(429, 'too_many_attempts', 'Too many wrong passwords. Try again in 15 minutes.')
}
function recordFailure(email: string) {
  const f = failures.get(email)
  const fresh = !f || f.until < Date.now()
  failures.set(email, { count: fresh ? 1 : f.count + 1, until: Date.now() + LOCK_MS })
}

async function resolveShop(s?: string) {
  const sl = s ?? config.DEFAULT_SHOP_SLUG
  if (!sl) throw new AppError(400, 'shop_required', 'Shop is required')
  const shop = await db().shop.findFirst({ where: { slug: sl, deletedAt: null } })
  if (!shop) throw notFound('shop_not_found', 'Shop not found')
  return shop
}

async function ensureCustomer(userId: string, shopId: string) {
  const existing = await db().customer.findUnique({ where: { shopId_userId: { shopId, userId } } })
  if (existing) return existing
  for (let i = 0; i < 5; i++) {
    try {
      return await db().customer.create({ data: { shopId, userId, customerCode: customerCode(), qrToken: randomToken() } })
    } catch (e) {
      const again = await db().customer.findUnique({ where: { shopId_userId: { shopId, userId } } })
      if (again) return again
      if (i === 4) throw e
    }
  }
  throw new Error('unreachable')
}

const customerSession = (user: { id: string; fullName: string; email: string | null; phone?: string | null }, shopId: string, code: string) => ({
  token: signToken(user.id, { admin: false, shopId }), role: 'customer' as const,
  user: { id: user.id, full_name: user.fullName, email: user.email, phone: user.phone ?? null }, customer_code: code,
})

const otpResponse = (devCode?: string) => ({ otp_sent: true, expires_in: config.OTP_TTL_SECONDS, ...(devCode ? { dev_code: devCode } : {}) })

// Register a customer, either with email + password (signed in immediately) or with a mobile number (OTP sent).
authRouter.post('/register', async (req, res) => {
  const b = z.object({ full_name: nameSchema, shop_slug: slug, email: emailSchema.optional(), password: passwordSchema.optional(), phone: phoneSchema.optional() })
    .refine(v => (v.email && v.password) || v.phone, { message: 'Provide an email and password, or a mobile number' }).parse(req.body)
  const shop = await resolveShop(b.shop_slug)

  if (!(b.email && b.password)) {
    const phone = b.phone!
    const existing = await db().user.findUnique({ where: { phone } })
    if (!existing) await db().user.create({ data: { phone, fullName: b.full_name } })
    else if (!existing.phoneVerifiedAt && !existing.deletedAt) await db().user.update({ where: { id: existing.id }, data: { fullName: b.full_name } })
    // An existing verified number just receives a login code: the response is identical (no account enumeration).
    const blocked = existing && (existing.deletedAt || existing.status !== 'active')
    const devCode = blocked ? undefined : await sendOtp(phone, existing?.phoneVerifiedAt ? 'login' : 'register', req.ip)
    return ok(res, otpResponse(devCode), 201)
  }
  if (await db().user.findUnique({ where: { email: b.email } }))
    throw conflict('email_taken', 'An account with this email already exists. Please sign in.')
  const user = await db().user.create({ data: { email: b.email, fullName: b.full_name, passwordHash: await hash(b.password!) } })
  const customer = await ensureCustomer(user.id, shop.id)
  await db().$transaction(tx => audit(tx, { shopId: shop.id, actorId: user.id, action: 'auth.register', entityType: 'user', entityId: user.id, ip: req.ip }))
  ok(res, customerSession(user, shop.id, customer.customerCode), 201)
})

authRouter.post('/send-otp', async (req, res) => {
  const b = z.object({ phone: phoneSchema }).parse(req.body)
  const user = await db().user.findFirst({ where: { phone: b.phone, deletedAt: null, status: 'active' } })
  const devCode = user ? await sendOtp(b.phone, user.phoneVerifiedAt ? 'login' : 'register', req.ip) : undefined
  ok(res, otpResponse(devCode)) // same response whether or not the number exists
})

authRouter.post('/verify-otp', async (req, res) => {
  const b = z.object({ phone: phoneSchema, code: z.string().regex(/^\d{6}$/, 'Enter the 6-digit code'), shop_slug: slug }).parse(req.body)
  const shop = await resolveShop(b.shop_slug)
  const user = await db().user.findFirst({ where: { phone: b.phone, deletedAt: null, status: 'active' } })
  if (!user) throw new AppError(400, 'invalid_code', 'Invalid or expired code')
  await verifyOtp(b.phone, b.code)
  if (!user.phoneVerifiedAt) await db().user.update({ where: { id: user.id }, data: { phoneVerifiedAt: new Date() } })
  const customer = await ensureCustomer(user.id, shop.id)
  await db().$transaction(tx => audit(tx, { shopId: shop.id, actorId: user.id, action: 'auth.login_otp', entityType: 'user', entityId: user.id, ip: req.ip }))
  ok(res, customerSession(user, shop.id, customer.customerCode))
})

// Email + password login for customers and shop admins. Role is decided by the server.
authRouter.post('/login', async (req, res) => {
  const b = z.object({ identifier: emailSchema, password: z.string().min(1).max(128), shop_slug: slug }).parse(req.body)
  assertNotLocked(b.identifier)
  const user = await db().user.findFirst({
    where: { email: b.identifier, deletedAt: null, status: 'active' }, include: { shopAdmins: { where: { deletedAt: null } } } })

  const good = await verify(user?.passwordHash ?? DUMMY_HASH, b.password).catch(() => false)
  if (!user || !user.passwordHash || !good) {
    recordFailure(b.identifier)
    throw unauthorized('invalid_credentials', 'Incorrect email or password')
  }
  failures.delete(b.identifier)

  if (user.shopAdmins.length > 0) {
    const shopId = user.shopAdmins[0].shopId
    await db().$transaction(tx => audit(tx, { shopId, actorId: user.id, action: 'auth.login_admin', entityType: 'user', entityId: user.id, ip: req.ip }))
    return ok(res, { token: signToken(user.id, { admin: true }), role: 'admin',
      user: { id: user.id, full_name: user.fullName, email: user.email }, shop_id: shopId })
  }
  const shop = await resolveShop(b.shop_slug)
  const customer = await ensureCustomer(user.id, shop.id)
  await db().$transaction(tx => audit(tx, { shopId: shop.id, actorId: user.id, action: 'auth.login', entityType: 'user', entityId: user.id, ip: req.ip }))
  ok(res, customerSession(user, shop.id, customer.customerCode))
})

authRouter.get('/me', authenticate, async (req, res) => {
  const a = req.auth!
  ok(res, { user: { id: a.user.id, full_name: a.user.fullName, email: a.user.email },
    role: a.admin ? 'admin' : 'customer', admin: a.admin ? { shop_id: a.admin.shopId, role: a.admin.role } : null })
})
