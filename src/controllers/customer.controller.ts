import type { Request, Response } from 'express'
import { z } from 'zod'
import { notFound, ok } from '../lib/errors.js'
import { nameSchema, num } from '../lib/util.js'
import { customerModel, purchaseModel, redemptionModel, stampTransactionModel, userModel } from '../models/index.js'
import { milestoneViews } from '../services/loyalty.js'

async function myCard(req: Request) {
  const a = req.auth!
  const c = await customerModel.findCardForUser(a.userId, a.customerShopId!)
  if (!c || c.shop.deletedAt) throw notFound('customer_not_found', 'Loyalty card not found')
  return c
}
const shopView = (s: { id: string; slug: string; name: string; tagline: string | null; logoUrl: string | null; brandColor: string; currency: string; contactPhone: string | null; contactEmail: string | null; address: string | null; timezone: string }) => ({
  id: s.id, slug: s.slug, name: s.name, tagline: s.tagline, logo_url: s.logoUrl, brand_color: s.brandColor,
  currency: s.currency, contact_phone: s.contactPhone, contact_email: s.contactEmail, address: s.address, timezone: s.timezone,
})

export async function getProfile(req: Request, res: Response) {
  const c = await myCard(req)
  ok(res, { id: req.auth!.userId, full_name: req.auth!.user.fullName, email: req.auth!.user.email, phone: req.auth!.user.phone,
    customer_code: c.customerCode, member_since: c.createdAt, shop: shopView(c.shop) })
}

export async function updateProfile(req: Request, res: Response) {
  const b = z.object({ full_name: nameSchema }).parse(req.body)
  await userModel.update(req.auth!.userId, { fullName: b.full_name })
  ok(res, { full_name: b.full_name })
}

export async function getLoyaltyCard(req: Request, res: Response) {
  const c = await myCard(req)
  const total = c.shop.cardTotalStamps
  const milestones = await milestoneViews(c.shopId, c.stampBalance, c.id)
  const next = milestones.find(m => m.status === 'locked')
  ok(res, {
    shop: shopView(c.shop), full_name: req.auth!.user.fullName, customer_code: c.customerCode,
    // Opaque random token; the server verifies it on every scan. No personal data inside.
    qr_value: `jlq:${c.qrToken}`,
    stamp_balance: c.stampBalance, total_slots: total, filled_slots: Math.min(c.stampBalance, total),
    remaining: Math.max(0, total - c.stampBalance), milestones,
    next_milestone: next ? { title: next.title, stamps_required: next.stamps_required, stamps_to_go: next.stamps_required - c.stampBalance } : null,
    unlocked_rewards: milestones.filter(m => m.status === 'unlocked'),
  })
}

export async function getStamps(req: Request, res: Response) {
  const c = await myCard(req)
  const rows = await stampTransactionModel.listForCustomer(c.shopId, c.id, 200)
  ok(res, rows.map(r => ({ id: r.id, type: r.type, stamps: r.stamps, balance_after: r.balanceAfter, reason: r.reason, created_at: r.createdAt })))
}

export async function getPurchases(req: Request, res: Response) {
  const c = await myCard(req)
  const rows = await purchaseModel.listForCustomer(c.shopId, c.id, 200)
  ok(res, rows.map(p => ({ id: p.id, amount: num(p.amount), stamps_awarded: p.stampsAwarded, status: p.status, created_at: p.createdAt })))
}

export async function getRewards(req: Request, res: Response) {
  const c = await myCard(req)
  const [milestones, reds] = await Promise.all([
    milestoneViews(c.shopId, c.stampBalance, c.id),
    redemptionModel.listForCustomer(c.shopId, c.id),
  ])
  ok(res, { stamp_balance: c.stampBalance, milestones,
    redemptions: reds.map(r => ({ id: r.id, reward: r.reward.name, milestone: r.milestone.title, redeemed_at: r.redeemedAt })) })
}
