import type { Prisma as P } from '../generated/prisma/client.js'
import { db } from '../db.js'

export const customerModel = {
  count: (shopId: string) => db().customer.count({ where: { shopId, deletedAt: null } }),
  recent: (shopId: string, take: number) => db().customer.findMany({
    where: { shopId, deletedAt: null }, include: { user: true }, orderBy: { createdAt: 'desc' }, take }),
  search: (shopId: string, q: { text?: string; limit: number; offset: number }) => {
    const digits = q.text?.replace(/\D/g, '')
    return db().customer.findMany({
      where: { shopId, deletedAt: null, ...(q.text ? { OR: [
        { user: { fullName: { contains: q.text } } },
        { customerCode: { contains: q.text } },
        { user: { email: { contains: q.text } } },
        ...(digits ? [{ user: { phone: { contains: digits } } }] : []),
      ] } : {}) },
      include: { user: true }, orderBy: { createdAt: 'desc' }, take: q.limit, skip: q.offset,
    })
  },
  findByQrToken: (shopId: string, qrToken: string) => db().customer.findFirst({
    where: { qrToken, shopId, deletedAt: null }, include: { user: true } }),
  findByIdWithUser: (shopId: string, id: string) => db().customer.findFirst({
    where: { id, shopId, deletedAt: null }, include: { user: true } }),
  findCardForUser: (userId: string, shopId: string) => db().customer.findFirst({
    where: { userId, shopId, deletedAt: null }, include: { shop: true } }),
  findByShopAndUser: (shopId: string, userId: string) => db().customer.findUnique({ where: { shopId_userId: { shopId, userId } } }),
  create: (data: P.CustomerUncheckedCreateInput) => db().customer.create({ data }),
}
