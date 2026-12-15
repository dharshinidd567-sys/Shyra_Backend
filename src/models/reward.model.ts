import { db } from '../db.js'
import type { Tx } from '../lib/util.js'

type RewardData = { milestoneId: string; name: string; description: string | null; imageUrl: string | null; active: boolean }

export const rewardModel = {
  create: (tx: Tx, shopId: string, d: RewardData) => tx.reward.create({ data: { shopId, ...d } }),
  /** Returns how many rows were changed (0 = not found). */
  update: async (shopId: string, id: string, d: RewardData) =>
    (await db().reward.updateMany({ where: { id, shopId, deletedAt: null }, data: d })).count,
  softDelete: async (shopId: string, id: string) =>
    (await db().reward.updateMany({ where: { id, shopId, deletedAt: null }, data: { deletedAt: new Date(), active: false } })).count,
  softDeleteForMilestone: (shopId: string, milestoneId: string) =>
    db().reward.updateMany({ where: { milestoneId, shopId }, data: { deletedAt: new Date(), active: false } }),
}
