import type { Request, Response } from 'express'
import { z } from 'zod'
import { db } from '../db.js'
import { audit } from '../lib/audit.js'
import { conflict, notFound, ok } from '../lib/errors.js'
import { money, nameSchema, num, uuid } from '../lib/util.js'
import { customerModel, milestoneModel, purchaseModel, redemptionModel, rewardModel, shopModel, stampTransactionModel, userModel } from '../models/index.js'
import { awardStamps, milestoneViews, redeemReward, voidPurchase } from '../services/loyalty.js'

const shopId = (req: Request) => req.auth!.admin!.shopId
const actor = (req: Request) => req.auth!.userId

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
export async function getDashboard(req: Request, res: Response) {
  const sid = shopId(req)
  const shop = await shopModel.getById(sid)
  // "Today" in the shop's timezone.
  const start = startOfDayInZone(shop.timezone)
  const [customers, stamps, redeemed, today, recentCustomers, recentTx] = await Promise.all([
    customerModel.count(sid),
    stampTransactionModel.totalIssued(sid),
    redemptionModel.count(sid),
    purchaseModel.summarySince(sid, start),
    customerModel.recent(sid, 5),
    purchaseModel.recent(sid, 8),
  ])
  ok(res, {
    total_customers: customers, total_stamps_issued: stamps._sum.stamps ?? 0, total_rewards_redeemed: redeemed,
    todays_purchases: today._count, todays_sales: num(today._sum.amount),
    recent_customers: recentCustomers.map(custSummary),
    recent_transactions: recentTx.map(p => ({ ...purchaseView(p), customer_name: p.customer.user.fullName, customer_code: p.customer.customerCode })),
  })
}

// ---------- Customers ----------
export async function listCustomers(req: Request, res: Response) {
  const q = z.object({ q: z.string().trim().max(100).optional() }).extend(pageSchema.shape).parse(req.query)
  const rows = await customerModel.search(shopId(req), { text: q.q, limit: q.limit, offset: q.offset })
  ok(res, rows.map(custSummary))
}

export async function scanCustomer(req: Request, res: Response) {
  const b = z.object({ qr_value: z.string().trim().min(20).max(200) }).parse(req.body)
  const token = b.qr_value.startsWith('jlq:') ? b.qr_value.slice(4) : ''
  // Never trust QR content: the token is looked up server-side and must belong to THIS shop.
  const c = token ? await customerModel.findByQrToken(shopId(req), token) : null
  if (!c) throw notFound('invalid_qr', 'This QR code is not recognised for this shop')
  ok(res, { ...custSummary(c), milestones: await milestoneViews(c.shopId, c.stampBalance, c.id, false) })
}

export async function getCustomer(req: Request, res: Response) {
  const id = uuid.parse(req.params.id), sid = shopId(req)
  const c = await customerModel.findByIdWithUser(sid, id)
  if (!c) throw notFound('customer_not_found', 'Customer not found')
  const [purchases, tx, reds, milestones] = await Promise.all([
    purchaseModel.listForCustomer(sid, id, 100),
    stampTransactionModel.listForCustomer(sid, id, 100),
    redemptionModel.listForCustomer(sid, id),
    milestoneViews(sid, c.stampBalance, id),
  ])
  ok(res, {
    ...custSummary(c), milestones,
    purchases: purchases.map(purchaseView),
    stamp_transactions: tx.map(t => ({ id: t.id, type: t.type, stamps: t.stamps, balance_after: t.balanceAfter, reason: t.reason, created_at: t.createdAt })),
    redemptions: reds.map(r => ({ id: r.id, reward: r.reward.name, milestone: r.milestone.title, redeemed_at: r.redeemedAt })),
  })
}

// ---------- Stamps ----------
export async function awardStampsHandler(req: Request, res: Response) {
  const b = z.object({
    customer_id: uuid, amount: money, idempotency_key: z.string().min(8).max(100),
    note: z.string().trim().max(300).optional(), allow_duplicate: z.boolean().optional(),
  }).parse(req.body)
  const r = await awardStamps({ actorId: actor(req), shopId: shopId(req), customerId: b.customer_id, amount: b.amount,
    idempotencyKey: b.idempotency_key, note: b.note, allowDuplicate: b.allow_duplicate, ip: req.ip })
  ok(res, r, r.replayed ? 200 : 201)
}

export async function voidStamps(req: Request, res: Response) {
  const b = z.object({ purchase_id: uuid, reason: z.string().trim().min(3).max(300) }).parse(req.body)
  ok(res, await voidPurchase({ actorId: actor(req), shopId: shopId(req), purchaseId: b.purchase_id, reason: b.reason, ip: req.ip }))
}

export async function listTransactions(req: Request, res: Response) {
  const q = z.object({
    status: z.enum(['completed', 'voided']).optional(),
    from: z.coerce.date().optional(), to: z.coerce.date().optional(),
  }).extend(pageSchema.shape).parse(req.query)
  const rows = await purchaseModel.list(shopId(req), q)
  const admins = await userModel.names([...new Set(rows.map(r => r.createdBy))])
  ok(res, rows.map(p => ({ ...purchaseView(p), customer_name: p.customer.user.fullName, customer_code: p.customer.customerCode,
    issued_by: admins.find(a => a.id === p.createdBy)?.fullName ?? null })))
}

// ---------- Rewards: milestones & gifts ----------
export async function listRewards(req: Request, res: Response) {
  ok(res, await milestoneViews(shopId(req), -1, undefined, true))
}

const milestoneBody = z.object({ title: z.string().trim().min(1).max(100), stamps_required: z.number().int().min(1).max(500), active: z.boolean().default(true) })
const giftBody = z.object({
  milestone_id: uuid, name: z.string().trim().min(1).max(120), description: z.string().trim().max(500).nullish(),
  image_url: z.string().url().max(500).nullish(), active: z.boolean().default(true),
})

export async function createMilestone(req: Request, res: Response) {
  const b = milestoneBody.parse(req.body)
  if (await milestoneModel.findByStampCount(shopId(req), b.stamps_required))
    throw conflict('milestone_exists', 'A milestone for this stamp count already exists')
  const m = await db().$transaction(async tx => {
    const m = await milestoneModel.create(tx, shopId(req), { title: b.title, stampsRequired: b.stamps_required, active: b.active })
    await audit(tx, { shopId: shopId(req), actorId: actor(req), action: 'milestone.create', entityType: 'milestone', entityId: m.id, details: b })
    return m
  })
  ok(res, { id: m.id }, 201)
}

export async function updateMilestone(req: Request, res: Response) {
  const id = uuid.parse(req.params.id), b = milestoneBody.parse(req.body), sid = shopId(req)
  const clash = await milestoneModel.findByStampCount(sid, b.stamps_required, id)
  if (clash) throw conflict('milestone_exists', 'A milestone for this stamp count already exists')
  const count = await milestoneModel.update(sid, id, { title: b.title, stampsRequired: b.stamps_required, active: b.active })
  if (!count) throw notFound('milestone_not_found')
  await db().$transaction(tx => audit(tx, { shopId: sid, actorId: actor(req), action: 'milestone.update', entityType: 'milestone', entityId: id, details: b }))
  ok(res, { id })
}

export async function deleteMilestone(req: Request, res: Response) {
  const id = uuid.parse(req.params.id), sid = shopId(req)
  const count = await milestoneModel.softDelete(sid, id)
  if (!count) throw notFound('milestone_not_found')
  await rewardModel.softDeleteForMilestone(sid, id)
  await db().$transaction(tx => audit(tx, { shopId: sid, actorId: actor(req), action: 'milestone.delete', entityType: 'milestone', entityId: id }))
  ok(res, { id })
}

export async function createReward(req: Request, res: Response) {
  const b = giftBody.parse(req.body), sid = shopId(req)
  if (!await milestoneModel.findActiveById(sid, b.milestone_id)) throw notFound('milestone_not_found')
  const g = await db().$transaction(async tx => {
    const g = await rewardModel.create(tx, sid, { milestoneId: b.milestone_id, name: b.name, description: b.description ?? null, imageUrl: b.image_url ?? null, active: b.active })
    await audit(tx, { shopId: sid, actorId: actor(req), action: 'reward.create', entityType: 'reward', entityId: g.id, details: { name: b.name } })
    return g
  })
  ok(res, { id: g.id }, 201)
}

export async function updateReward(req: Request, res: Response) {
  const id = uuid.parse(req.params.id), b = giftBody.parse(req.body), sid = shopId(req)
  if (!await milestoneModel.findActiveById(sid, b.milestone_id)) throw notFound('milestone_not_found')
  const count = await rewardModel.update(sid, id, { milestoneId: b.milestone_id, name: b.name, description: b.description ?? null, imageUrl: b.image_url ?? null, active: b.active })
  if (!count) throw notFound('reward_not_found')
  await db().$transaction(tx => audit(tx, { shopId: sid, actorId: actor(req), action: 'reward.update', entityType: 'reward', entityId: id, details: { name: b.name } }))
  ok(res, { id })
}

export async function deleteReward(req: Request, res: Response) {
  const id = uuid.parse(req.params.id), sid = shopId(req)
  const count = await rewardModel.softDelete(sid, id)
  if (!count) throw notFound('reward_not_found')
  await db().$transaction(tx => audit(tx, { shopId: sid, actorId: actor(req), action: 'reward.delete', entityType: 'reward', entityId: id }))
  ok(res, { id })
}

export async function redeem(req: Request, res: Response) {
  const b = z.object({ customer_id: uuid, milestone_id: uuid, reward_id: uuid }).parse(req.body)
  ok(res, await redeemReward({ actorId: actor(req), shopId: shopId(req), customerId: b.customer_id,
    milestoneId: b.milestone_id, rewardId: b.reward_id, ip: req.ip }), 201)
}

export async function listRedemptions(req: Request, res: Response) {
  const q = pageSchema.parse(req.query)
  const rows = await redemptionModel.list(shopId(req), q)
  ok(res, rows.map(r => ({ id: r.id, reward: r.reward.name, milestone: r.milestone.title, customer_name: r.customer.user.fullName,
    customer_code: r.customer.customerCode, redeemed_at: r.redeemedAt, stamps_at_redemption: r.stampsAtRedemption })))
}

// ---------- Settings ----------
const toSettings = (s: { name: string; tagline: string | null; logoUrl: string | null; contactPhone: string | null; contactEmail: string | null; address: string | null; currency: string; timezone: string; stampsPerPurchase: number; minPurchaseAmount: unknown; cardTotalStamps: number; brandColor: string; slug: string }) => ({
  slug: s.slug, name: s.name, tagline: s.tagline, logo_url: s.logoUrl, contact_phone: s.contactPhone, contact_email: s.contactEmail,
  address: s.address, currency: s.currency, timezone: s.timezone, stamps_per_purchase: s.stampsPerPurchase,
  min_purchase_amount: num(s.minPurchaseAmount as { toNumber(): number }), card_total_stamps: s.cardTotalStamps, brand_color: s.brandColor,
})

export async function getSettings(req: Request, res: Response) {
  const s = await shopModel.getById(shopId(req))
  ok(res, { ...toSettings(s), role: req.auth!.admin!.role })
}

export async function updateSettings(req: Request, res: Response) {
  const opt = z.string().trim().max(200).nullish().transform(v => v || null)
  const b = z.object({
    name: nameSchema, tagline: opt, logo_url: z.string().url().max(500).nullish().or(z.literal('')).transform(v => v || null),
    contact_phone: z.string().trim().max(30).nullish().transform(v => v || null),
    contact_email: z.string().email().max(200).nullish().or(z.literal('')).transform(v => v || null), address: opt,
    stamps_per_purchase: z.number().int().min(1).max(10), min_purchase_amount: z.number().min(0).max(10_000_000),
    card_total_stamps: z.number().int().min(1).max(50), brand_color: z.string().regex(/^#[0-9A-Fa-f]{6}$/),
  }).parse(req.body)
  const s = await db().$transaction(async tx => {
    const s = await shopModel.update(tx, shopId(req), {
      name: b.name, tagline: b.tagline, logoUrl: b.logo_url, contactPhone: b.contact_phone, contactEmail: b.contact_email, address: b.address,
      stampsPerPurchase: b.stamps_per_purchase, minPurchaseAmount: b.min_purchase_amount, cardTotalStamps: b.card_total_stamps, brandColor: b.brand_color })
    await audit(tx, { shopId: s.id, actorId: actor(req), action: 'settings.update', entityType: 'shop', entityId: s.id, details: b })
    return s
  })
  ok(res, toSettings(s))
}
