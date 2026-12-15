import { db } from '../db.js'
import { AppError, conflict, notFound } from '../lib/errors.js'
import { audit } from '../lib/audit.js'
import { num, type Tx } from '../lib/util.js'

/** Locks the customer row for the duration of the surrounding transaction. */
async function lockCustomer(tx: Tx, shopId: string, customerId: string) {
  const rows = await tx.$queryRaw<{ id: string; stamp_balance: number }[]>`
    SELECT id, stamp_balance FROM customers
    WHERE id = ${customerId} AND shop_id = ${shopId} AND deleted_at IS NULL FOR UPDATE`
  if (!rows[0]) throw notFound('customer_not_found', 'Customer not found')
  return rows[0]
}

/** Max 30 audited admin actions per actor per minute (in addition to the HTTP limiter). */
async function actorRateLimit(tx: Tx, actorId: string) {
  const n = await tx.auditLog.count({ where: { actorId, createdAt: { gt: new Date(Date.now() - 60_000) } } })
  if (n >= 30) throw new AppError(429, 'rate_limited', 'Too many actions. Please wait a minute.')
}

export interface MilestoneView {
  id: string; title: string; stamps_required: number; active: boolean
  gifts: { id: string; name: string; description: string | null; image_url: string | null; active: boolean }[]
  status: 'locked' | 'unlocked' | 'redeemed'
  redeemed_at: string | null; redeemed_gift: string | null
}

export async function milestoneViews(shopId: string, balance: number, customerId?: string, admin = false): Promise<MilestoneView[]> {
  const [milestones, redemptions] = await Promise.all([
    db().rewardMilestone.findMany({
      where: { shopId, deletedAt: null, ...(admin ? {} : { active: true }) },
      include: { rewards: { where: { deletedAt: null, ...(admin ? {} : { active: true }) }, orderBy: { createdAt: 'asc' } } },
      orderBy: { stampsRequired: 'asc' },
    }),
    customerId ? db().rewardRedemption.findMany({ where: { customerId, shopId }, include: { reward: true } }) : Promise.resolve([]),
  ])
  return milestones.map(m => {
    const r = redemptions.find(x => x.milestoneId === m.id)
    return {
      id: m.id, title: m.title, stamps_required: m.stampsRequired, active: m.active,
      gifts: m.rewards.map(g => ({ id: g.id, name: g.name, description: g.description, image_url: g.imageUrl, active: g.active })),
      status: r ? 'redeemed' : balance >= m.stampsRequired ? 'unlocked' : 'locked',
      redeemed_at: r?.redeemedAt.toISOString() ?? null, redeemed_gift: r?.reward.name ?? null,
    }
  })
}

export async function awardStamps(a: {
  actorId: string; shopId: string; customerId: string; amount: number
  idempotencyKey: string; note?: string; allowDuplicate?: boolean; ip?: string
}) {
  return db().$transaction(async tx => {
    await actorRateLimit(tx, a.actorId)
    const cust = await lockCustomer(tx, a.shopId, a.customerId)

    // A replay of an already-processed confirmation returns the original result.
    const existing = await tx.purchase.findUnique({ where: { shopId_idempotencyKey: { shopId: a.shopId, idempotencyKey: a.idempotencyKey } } })
    if (existing) {
      if (existing.customerId !== a.customerId) throw conflict('idempotency_conflict', 'Key already used for another customer')
      return { purchase_id: existing.id, stamps_awarded: existing.stampsAwarded, stamp_balance: cust.stamp_balance, replayed: true }
    }

    const shop = await tx.shop.findFirstOrThrow({ where: { id: a.shopId, deletedAt: null } })
    if (a.amount < num(shop.minPurchaseAmount))
      throw new AppError(422, 'below_minimum', `Minimum purchase is ${num(shop.minPurchaseAmount)}`)

    if (!a.allowDuplicate) {
      const dup = await tx.purchase.findFirst({ where: {
        customerId: a.customerId, amount: a.amount, status: 'completed', createdAt: { gt: new Date(Date.now() - 120_000) } } })
      if (dup) throw conflict('possible_duplicate', 'A purchase of the same amount was just recorded for this customer')
    }

    const stamps = shop.stampsPerPurchase
    const purchase = await tx.purchase.create({ data: {
      shopId: a.shopId, customerId: a.customerId, amount: a.amount, stampsAwarded: stamps,
      idempotencyKey: a.idempotencyKey, note: a.note || null, createdBy: a.actorId } })
    const balance = cust.stamp_balance + stamps
    await tx.customer.update({ where: { id: a.customerId }, data: { stampBalance: balance } })
    await tx.stampTransaction.create({ data: {
      shopId: a.shopId, customerId: a.customerId, purchaseId: purchase.id, type: 'earn',
      stamps, balanceAfter: balance, createdBy: a.actorId } })
    await audit(tx, { shopId: a.shopId, actorId: a.actorId, action: 'stamps.award', entityType: 'purchase',
      entityId: purchase.id, ip: a.ip, details: { customer_id: a.customerId, amount: a.amount, stamps } })
    return { purchase_id: purchase.id, stamps_awarded: stamps, stamp_balance: balance, replayed: false }
  })
}

export async function voidPurchase(a: { actorId: string; shopId: string; purchaseId: string; reason: string; ip?: string }) {
  return db().$transaction(async tx => {
    await actorRateLimit(tx, a.actorId)
    const p = await tx.purchase.findFirst({ where: { id: a.purchaseId, shopId: a.shopId } })
    if (!p) throw notFound('purchase_not_found', 'Purchase not found')
    const cust = await lockCustomer(tx, a.shopId, p.customerId)
    const fresh = await tx.purchase.findUniqueOrThrow({ where: { id: p.id } }) // re-read under the lock
    if (fresh.status === 'voided') throw conflict('already_voided', 'This purchase is already voided')
    if (cust.stamp_balance < fresh.stampsAwarded)
      throw new AppError(422, 'insufficient_stamps', 'Customer no longer has enough stamps to reverse this purchase')

    await tx.purchase.update({ where: { id: p.id }, data: { status: 'voided', voidedAt: new Date(), voidedBy: a.actorId, voidReason: a.reason } })
    const balance = cust.stamp_balance - fresh.stampsAwarded
    await tx.customer.update({ where: { id: p.customerId }, data: { stampBalance: balance } })
    if (fresh.stampsAwarded > 0)
      await tx.stampTransaction.create({ data: {
        shopId: a.shopId, customerId: p.customerId, purchaseId: p.id, type: 'void', stamps: -fresh.stampsAwarded,
        balanceAfter: balance, reason: a.reason, createdBy: a.actorId } })
    await audit(tx, { shopId: a.shopId, actorId: a.actorId, action: 'purchase.void', entityType: 'purchase', entityId: p.id, ip: a.ip,
      details: { customer_id: p.customerId, amount: num(fresh.amount), stamps_removed: fresh.stampsAwarded, reason: a.reason } })
    return { stamp_balance: balance }
  })
}

export async function redeemReward(a: { actorId: string; shopId: string; customerId: string; milestoneId: string; rewardId: string; ip?: string }) {
  return db().$transaction(async tx => {
    await actorRateLimit(tx, a.actorId)
    const cust = await lockCustomer(tx, a.shopId, a.customerId)
    const milestone = await tx.rewardMilestone.findFirst({ where: { id: a.milestoneId, shopId: a.shopId, deletedAt: null, active: true } })
    if (!milestone) throw notFound('reward_not_found', 'Milestone not found or inactive')
    const reward = await tx.reward.findFirst({ where: { id: a.rewardId, milestoneId: milestone.id, shopId: a.shopId, deletedAt: null, active: true } })
    if (!reward) throw notFound('reward_not_found', 'Gift not found or inactive')
    if (cust.stamp_balance < milestone.stampsRequired)
      throw conflict('not_eligible', 'The customer does not have enough stamps for this reward')
    if (await tx.rewardRedemption.findUnique({ where: { customerId_milestoneId: { customerId: a.customerId, milestoneId: milestone.id } } }))
      throw conflict('already_redeemed', 'This reward has already been redeemed')

    const r = await tx.rewardRedemption.create({ data: {
      shopId: a.shopId, customerId: a.customerId, milestoneId: milestone.id, rewardId: reward.id,
      stampsAtRedemption: cust.stamp_balance, redeemedBy: a.actorId } })
    await audit(tx, { shopId: a.shopId, actorId: a.actorId, action: 'reward.redeem', entityType: 'reward_redemption', entityId: r.id, ip: a.ip,
      details: { customer_id: a.customerId, milestone: milestone.title, reward: reward.name } })
    return { redemption_id: r.id, reward: reward.name, milestone: milestone.title }
  })
}
