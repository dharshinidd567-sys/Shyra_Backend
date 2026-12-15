import { db } from '../db.js'

export const redemptionModel = {
  count: (shopId: string) => db().rewardRedemption.count({ where: { shopId } }),
  listForCustomer: (shopId: string, customerId: string) => db().rewardRedemption.findMany({
    where: { customerId, shopId }, include: { reward: true, milestone: true }, orderBy: { redeemedAt: 'desc' } }),
  list: (shopId: string, q: { limit: number; offset: number }) => db().rewardRedemption.findMany({
    where: { shopId }, include: { reward: true, milestone: true, customer: { include: { user: true } } },
    orderBy: { redeemedAt: 'desc' }, take: q.limit, skip: q.offset }),
}
