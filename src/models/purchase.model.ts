import { db } from '../db.js'

export const purchaseModel = {
  summarySince: (shopId: string, since: Date) => db().purchase.aggregate({
    where: { shopId, status: 'completed', createdAt: { gte: since } }, _count: true, _sum: { amount: true } }),
  recent: (shopId: string, take: number) => db().purchase.findMany({
    where: { shopId }, include: { customer: { include: { user: true } } }, orderBy: { createdAt: 'desc' }, take }),
  listForCustomer: (shopId: string, customerId: string, take: number) => db().purchase.findMany({
    where: { customerId, shopId }, orderBy: { createdAt: 'desc' }, take }),
  list: (shopId: string, q: { status?: 'completed' | 'voided'; from?: Date; to?: Date; limit: number; offset: number }) => db().purchase.findMany({
    where: { shopId, status: q.status, createdAt: { gte: q.from, lte: q.to } },
    include: { customer: { include: { user: true } } }, orderBy: { createdAt: 'desc' }, take: q.limit, skip: q.offset }),
}
