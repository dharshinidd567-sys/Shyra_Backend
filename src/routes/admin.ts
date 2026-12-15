import { Router } from 'express'
import { z } from 'zod'
import { db } from '../db.js'
import { audit } from '../lib/audit.js'
import { conflict, notFound, ok } from '../lib/errors.js'
import { money, nameSchema, num, uuid } from '../lib/util.js'
import { authenticate, requireAdmin, requireOwner } from '../middleware/auth.js'
import { adminWriteLimiter } from '../middleware/common.js'
import { awardStamps, milestoneViews, redeemReward, voidPurchase } from '../services/loyalty.js'

export const adminRouter = Router()
adminRouter.use(authenticate, requireAdmin)
const W = adminWriteLimiter
const shopId = (req: import('express').Request) => req.auth!.admin!.shopId
const actor = (req: import('express').Request) => req.auth!.userId

const pageSchema = z.object({ limit: z.coerce.number().int().min(1).max(100).default(30), offset: z.coerce.number().int().min(0).default(0) })

const custSummary = (c: { id: string; customerCode: string; stampBalance: number; createdAt: Date; user: { fullName: string; email: string | null; phone: string | null } }) => ({
  id: c.id, customer_code: c.customerCode, full_name: c.user.fullName, email: c.user.email, phone: c.user.phone,
  stamp_balance: c.stampBalance, created_at: c.createdAt,
})
const purchaseView = (p: { id: string; amount: unknown; stampsAwarded: number; status: string; createdAt: Date; note: string | null; voidReason: string | null; customerId: string }) => ({
  id: p.id, customer_id: p.customerId, amount: num(p.amount as { toNumber(): number }), stamps_awarded: p.stampsAwarded, status: p.status,
  note: p.note, void_reason: p.voidReason, created_at: p.createdAt,
})

/** UTC instant at which "today" began in the given IANA timezone (DB-independent). */
function startOfDayInZone(timeZone: string, now = new Date()): Date {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' })
    .formatToParts(now).reduce<Record<string, string>>((a, p) => (a[p.type] = p.value, a), {})
  const asUtc = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second)
  const offset = asUtc - Math.floor(now.getTime() / 1000) * 1000
  return new Date(Date.UTC(+parts.year, +parts.month - 1, +parts.day) - offset)
}

// ---------- Dashboard ----------
adminRouter.get('/dashboard', async (req, res) => {
  const sid = shopId(req)
  const shop = await db().shop.findFirstOrThrow({ where: { id: sid } })
  // "Today" in the shop's timezone.
  const start = startOfDayInZone(shop.timezone)
  const [customers, stamps, redeemed, today, recentCustomers, recentTx] = await Promise.all([
    db().customer.count({ where: { shopId: sid, deletedAt: null } }),
    db().stampTransaction.aggregate({ where: { shopId: sid }, _sum: { stamps: true } }),
    db().rewardRedemption.count({ where: { shopId: sid } }),
    db().purchase.aggregate({ where: { shopId: sid, status: 'completed', createdAt: { gte: start } }, _count: true, _sum: { amount: true } }),
    db().customer.findMany({ where: { shopId: sid, deletedAt: null }, include: { user: true }, orderBy: { createdAt: 'desc' }, take: 5 }),
    db().purchase.findMany({ where: { shopId: sid }, include: { customer: { include: { user: true } } }, orderBy: { createdAt: 'desc' }, take: 8 }),
  ])
  ok(res, {
    total_customers: customers, total_stamps_issued: stamps._sum.stamps ?? 0, total_rewards_redeemed: redeemed,
    todays_purchases: today._count, todays_sales: num(today._sum.amount),
    recent_customers: recentCustomers.map(custSummary),
    recent_transactions: recentTx.map(p => ({ ...purchaseView(p), customer_name: p.customer.user.fullName, customer_code: p.customer.customerCode })),
  })
})

// ---------- Customers ----------
adminRouter.get('/customers', async (req, res) => {
  const q = z.object({ q: z.string().trim().max(100).optional() }).extend(pageSchema.shape).parse(req.query)
  const digits = q.q?.replace(/\D/g, '')
  const rows = await db().customer.findMany({
    where: { shopId: shopId(req), deletedAt: null, ...(q.q ? { OR: [
      { user: { fullName: { contains: q.q } } },
      { customerCode: { contains: q.q } },
      { user: { email: { contains: q.q } } },
      ...(digits ? [{ user: { phone: { contains: digits } } }] : []),
    ] } : {}) },
    include: { user: true }, orderBy: { createdAt: 'desc' }, take: q.limit, skip: q.offset,
  })
  ok(res, rows.map(custSummary))
})

adminRouter.post('/customers/scan', async (req, res) => {
  const b = z.object({ qr_value: z.string().trim().min(20).max(200) }).parse(req.body)
  const token = b.qr_value.startsWith('jlq:') ? b.qr_value.slice(4) : ''
  // Never trust QR content: the token is looked up server-side and must belong to THIS shop.
  const c = token ? await db().customer.findFirst({ where: { qrToken: token, shopId: shopId(req), deletedAt: null }, include: { user: true } }) : null
  if (!c) throw notFound('invalid_qr', 'This QR code is not recognised for this shop')
  ok(res, { ...custSummary(c), milestones: await milestoneViews(c.shopId, c.stampBalance, c.id, false) })
})

adminRouter.get('/customers/:id', async (req, res) => {
  const id = uuid.parse(req.params.id), sid = shopId(req)
  const c = await db().customer.findFirst({ where: { id, shopId: sid, deletedAt: null }, include: { user: true } })
  if (!c) throw notFound('customer_not_found', 'Customer not found')
  const [purchases, tx, reds, milestones] = await Promise.all([
    db().purchase.findMany({ where: { customerId: id, shopId: sid }, orderBy: { createdAt: 'desc' }, take: 100 }),
    db().stampTransaction.findMany({ where: { customerId: id, shopId: sid }, orderBy: { createdAt: 'desc' }, take: 100 }),
    db().rewardRedemption.findMany({ where: { customerId: id, shopId: sid }, include: { reward: true, milestone: true }, orderBy: { redeemedAt: 'desc' } }),
    milestoneViews(sid, c.stampBalance, id),
  ])
  ok(res, {
    ...custSummary(c), milestones,
    purchases: purchases.map(purchaseView),
    stamp_transactions: tx.map(t => ({ id: t.id, type: t.type, stamps: t.stamps, balance_after: t.balanceAfter, reason: t.reason, created_at: t.createdAt })),
    redemptions: reds.map(r => ({ id: r.id, reward: r.reward.name, milestone: r.milestone.title, redeemed_at: r.redeemedAt })),
  })
})

// ---------- Stamps ----------
adminRouter.post('/stamps/award', W, async (req, res) => {
  const b = z.object({
    customer_id: uuid, amount: money, idempotency_key: z.string().min(8).max(100),
    note: z.string().trim().max(300).optional(), allow_duplicate: z.boolean().optional(),
  }).parse(req.body)
  const r = await awardStamps({ actorId: actor(req), shopId: shopId(req), customerId: b.customer_id, amount: b.amount,
    idempotencyKey: b.idempotency_key, note: b.note, allowDuplicate: b.allow_duplicate, ip: req.ip })
  ok(res, r, r.replayed ? 200 : 201)
})

adminRouter.post('/stamps/void', W, requireOwner, async (req, res) => {
  const b = z.object({ purchase_id: uuid, reason: z.string().trim().min(3).max(300) }).parse(req.body)
  ok(res, await voidPurchase({ actorId: actor(req), shopId: shopId(req), purchaseId: b.purchase_id, reason: b.reason, ip: req.ip }))
})

adminRouter.get('/transactions', async (req, res) => {
  const q = z.object({
    status: z.enum(['completed', 'voided']).optional(),
    from: z.coerce.date().optional(), to: z.coerce.date().optional(),
  }).extend(pageSchema.shape).parse(req.query)
  const rows = await db().purchase.findMany({
    where: { shopId: shopId(req), status: q.status, createdAt: { gte: q.from, lte: q.to } },
    include: { customer: { include: { user: true } } }, orderBy: { createdAt: 'desc' }, take: q.limit, skip: q.offset })
  const admins = await db().user.findMany({ where: { id: { in: [...new Set(rows.map(r => r.createdBy))] } }, select: { id: true, fullName: true } })
  ok(res, rows.map(p => ({ ...purchaseView(p), customer_name: p.customer.user.fullName, customer_code: p.customer.customerCode,
    issued_by: admins.find(a => a.id === p.createdBy)?.fullName ?? null })))
})

// ---------- Rewards: milestones & gifts ----------
adminRouter.get('/rewards', async (req, res) => ok(res, await milestoneViews(shopId(req), -1, undefined, true)))

const milestoneBody = z.object({ title: z.string().trim().min(1).max(100), stamps_required: z.number().int().min(1).max(500), active: z.boolean().default(true) })
const giftBody = z.object({
  milestone_id: uuid, name: z.string().trim().min(1).max(120), description: z.string().trim().max(500).nullish(),
  image_url: z.string().url().max(500).nullish(), active: z.boolean().default(true),
})

adminRouter.post('/milestones', W, async (req, res) => {
  const b = milestoneBody.parse(req.body)
  if (await db().rewardMilestone.findFirst({ where: { shopId: shopId(req), stampsRequired: b.stamps_required, deletedAt: null } }))
    throw conflict('milestone_exists', 'A milestone for this stamp count already exists')
  const m = await db().$transaction(async tx => {
    const m = await tx.rewardMilestone.create({ data: { shopId: shopId(req), title: b.title, stampsRequired: b.stamps_required, active: b.active } })
    await audit(tx, { shopId: shopId(req), actorId: actor(req), action: 'milestone.create', entityType: 'milestone', entityId: m.id, details: b })
    return m
  })
  ok(res, { id: m.id }, 201)
})
adminRouter.put('/milestones/:id', W, async (req, res) => {
  const id = uuid.parse(req.params.id), b = milestoneBody.parse(req.body), sid = shopId(req)
  const clash = await db().rewardMilestone.findFirst({ where: { shopId: sid, stampsRequired: b.stamps_required, deletedAt: null, id: { not: id } } })
  if (clash) throw conflict('milestone_exists', 'A milestone for this stamp count already exists')
  const { count } = await db().rewardMilestone.updateMany({ where: { id, shopId: sid, deletedAt: null },
    data: { title: b.title, stampsRequired: b.stamps_required, active: b.active } })
  if (!count) throw notFound('milestone_not_found')
  await db().$transaction(tx => audit(tx, { shopId: sid, actorId: actor(req), action: 'milestone.update', entityType: 'milestone', entityId: id, details: b }))
  ok(res, { id })
})
adminRouter.delete('/milestones/:id', W, async (req, res) => {
  const id = uuid.parse(req.params.id), sid = shopId(req)
  const { count } = await db().rewardMilestone.updateMany({ where: { id, shopId: sid, deletedAt: null }, data: { deletedAt: new Date(), active: false } })
  if (!count) throw notFound('milestone_not_found')
  await db().reward.updateMany({ where: { milestoneId: id, shopId: sid }, data: { deletedAt: new Date(), active: false } })
  await db().$transaction(tx => audit(tx, { shopId: sid, actorId: actor(req), action: 'milestone.delete', entityType: 'milestone', entityId: id }))
  ok(res, { id })
})

adminRouter.post('/rewards', W, async (req, res) => {
  const b = giftBody.parse(req.body), sid = shopId(req)
  if (!await db().rewardMilestone.findFirst({ where: { id: b.milestone_id, shopId: sid, deletedAt: null } })) throw notFound('milestone_not_found')
  const g = await db().$transaction(async tx => {
    const g = await tx.reward.create({ data: { shopId: sid, milestoneId: b.milestone_id, name: b.name, description: b.description ?? null, imageUrl: b.image_url ?? null, active: b.active } })
    await audit(tx, { shopId: sid, actorId: actor(req), action: 'reward.create', entityType: 'reward', entityId: g.id, details: { name: b.name } })
    return g
  })
  ok(res, { id: g.id }, 201)
})
adminRouter.put('/rewards/:id', W, async (req, res) => {
  const id = uuid.parse(req.params.id), b = giftBody.parse(req.body), sid = shopId(req)
  if (!await db().rewardMilestone.findFirst({ where: { id: b.milestone_id, shopId: sid, deletedAt: null } })) throw notFound('milestone_not_found')
  const { count } = await db().reward.updateMany({ where: { id, shopId: sid, deletedAt: null },
    data: { milestoneId: b.milestone_id, name: b.name, description: b.description ?? null, imageUrl: b.image_url ?? null, active: b.active } })
  if (!count) throw notFound('reward_not_found')
  await db().$transaction(tx => audit(tx, { shopId: sid, actorId: actor(req), action: 'reward.update', entityType: 'reward', entityId: id, details: { name: b.name } }))
  ok(res, { id })
})
adminRouter.delete('/rewards/:id', W, async (req, res) => {
  const id = uuid.parse(req.params.id), sid = shopId(req)
  const { count } = await db().reward.updateMany({ where: { id, shopId: sid, deletedAt: null }, data: { deletedAt: new Date(), active: false } })
  if (!count) throw notFound('reward_not_found')
  await db().$transaction(tx => audit(tx, { shopId: sid, actorId: actor(req), action: 'reward.delete', entityType: 'reward', entityId: id }))
  ok(res, { id })
})

adminRouter.post('/rewards/redeem', W, async (req, res) => {
  const b = z.object({ customer_id: uuid, milestone_id: uuid, reward_id: uuid }).parse(req.body)
  ok(res, await redeemReward({ actorId: actor(req), shopId: shopId(req), customerId: b.customer_id,
    milestoneId: b.milestone_id, rewardId: b.reward_id, ip: req.ip }), 201)
})

adminRouter.get('/redemptions', async (req, res) => {
  const q = pageSchema.parse(req.query)
  const rows = await db().rewardRedemption.findMany({ where: { shopId: shopId(req) },
    include: { reward: true, milestone: true, customer: { include: { user: true } } }, orderBy: { redeemedAt: 'desc' }, take: q.limit, skip: q.offset })
  ok(res, rows.map(r => ({ id: r.id, reward: r.reward.name, milestone: r.milestone.title, customer_name: r.customer.user.fullName,
    customer_code: r.customer.customerCode, redeemed_at: r.redeemedAt, stamps_at_redemption: r.stampsAtRedemption })))
})

// ---------- Settings ----------
const toSettings = (s: { name: string; tagline: string | null; logoUrl: string | null; contactPhone: string | null; contactEmail: string | null; address: string | null; currency: string; timezone: string; stampsPerPurchase: number; minPurchaseAmount: unknown; cardTotalStamps: number; brandColor: string; slug: string }) => ({
  slug: s.slug, name: s.name, tagline: s.tagline, logo_url: s.logoUrl, contact_phone: s.contactPhone, contact_email: s.contactEmail,
  address: s.address, currency: s.currency, timezone: s.timezone, stamps_per_purchase: s.stampsPerPurchase,
  min_purchase_amount: num(s.minPurchaseAmount as { toNumber(): number }), card_total_stamps: s.cardTotalStamps, brand_color: s.brandColor,
})
adminRouter.get('/settings', async (req, res) => {
  const s = await db().shop.findFirstOrThrow({ where: { id: shopId(req) } })
  ok(res, { ...toSettings(s), role: req.auth!.admin!.role })
})
adminRouter.put('/settings', W, requireOwner, async (req, res) => {
  const opt = z.string().trim().max(200).nullish().transform(v => v || null)
  const b = z.object({
    name: nameSchema, tagline: opt, logo_url: z.string().url().max(500).nullish().or(z.literal('')).transform(v => v || null),
    contact_phone: z.string().trim().max(30).nullish().transform(v => v || null),
    contact_email: z.string().email().max(200).nullish().or(z.literal('')).transform(v => v || null), address: opt,
    stamps_per_purchase: z.number().int().min(1).max(10), min_purchase_amount: z.number().min(0).max(10_000_000),
    card_total_stamps: z.number().int().min(1).max(50), brand_color: z.string().regex(/^#[0-9A-Fa-f]{6}$/),
  }).parse(req.body)
  const s = await db().$transaction(async tx => {
    const s = await tx.shop.update({ where: { id: shopId(req) }, data: {
      name: b.name, tagline: b.tagline, logoUrl: b.logo_url, contactPhone: b.contact_phone, contactEmail: b.contact_email, address: b.address,
      stampsPerPurchase: b.stamps_per_purchase, minPurchaseAmount: b.min_purchase_amount, cardTotalStamps: b.card_total_stamps, brandColor: b.brand_color } })
    await audit(tx, { shopId: s.id, actorId: actor(req), action: 'settings.update', entityType: 'shop', entityId: s.id, details: b })
    return s
  })
  ok(res, toSettings(s))
})

