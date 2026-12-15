import { db } from '../db.js'

export const stampTransactionModel = {
  totalIssued: (shopId: string) => db().stampTransaction.aggregate({ where: { shopId }, _sum: { stamps: true } }),
  listForCustomer: (shopId: string, customerId: string, take: number) => db().stampTransaction.findMany({
    where: { customerId, shopId }, orderBy: { createdAt: 'desc' }, take }),
}
