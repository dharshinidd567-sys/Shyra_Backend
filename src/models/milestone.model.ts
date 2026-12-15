import { db } from '../db.js'
import type { Tx } from '../lib/util.js'

type MilestoneData = { title: string; stampsRequired: number; active: boolean }

export const milestoneModel = {
  /** A live milestone for this stamp count, optionally ignoring one id (used when editing). */
  findByStampCount: (shopId: string, stampsRequired: number, exceptId?: string) => db().rewardMilestone.findFirst({
    where: { shopId, stampsRequired, deletedAt: null, ...(exceptId ? { id: { not: exceptId } } : {}) } }),
  findActiveById: (shopId: string, id: string) => db().rewardMilestone.findFirst({ where: { id, shopId, deletedAt: null } }),
  create: (tx: Tx, shopId: string, d: MilestoneData) => tx.rewardMilestone.create({ data: { shopId, ...d } }),
  /** Returns how many rows were changed (0 = not found). */
  update: async (shopId: string, id: string, d: MilestoneData) =>
    (await db().rewardMilestone.updateMany({ where: { id, shopId, deletedAt: null }, data: d })).count,
  softDelete: async (shopId: string, id: string) =>
    (await db().rewardMilestone.updateMany({ where: { id, shopId, deletedAt: null }, data: { deletedAt: new Date(), active: false } })).count,
}
