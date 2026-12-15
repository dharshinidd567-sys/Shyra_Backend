import type { Prisma as P } from '../generated/prisma/client.js'
import { db } from '../db.js'
import type { Tx } from '../lib/util.js'

export const shopModel = {
  findActiveBySlug: (slug: string) => db().shop.findFirst({ where: { slug, deletedAt: null } }),
  getById: (id: string) => db().shop.findFirstOrThrow({ where: { id } }),
  update: (tx: Tx, id: string, data: P.ShopUpdateInput) => tx.shop.update({ where: { id }, data }),
}
