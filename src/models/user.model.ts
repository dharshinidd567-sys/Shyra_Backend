import type { Prisma as P } from '../generated/prisma/client.js'
import { db } from '../db.js'

export const userModel = {
  findByEmail: (email: string) => db().user.findUnique({ where: { email } }),
  findByPhone: (phone: string) => db().user.findUnique({ where: { phone } }),
  findActiveByPhone: (phone: string) => db().user.findFirst({ where: { phone, deletedAt: null, status: 'active' } }),
  findActiveByEmailWithAdmins: (email: string) => db().user.findFirst({
    where: { email, deletedAt: null, status: 'active' }, include: { shopAdmins: { where: { deletedAt: null } } } }),
  findByGoogleSub: (googleSub: string) => db().user.findUnique({ where: { googleSub } }),
  adminships: (userId: string) => db().shopAdmin.findMany({ where: { userId, deletedAt: null } }),
  create: (data: P.UserCreateInput) => db().user.create({ data }),
  update: (id: string, data: P.UserUpdateInput) => db().user.update({ where: { id }, data }),
  names: (ids: string[]) => db().user.findMany({ where: { id: { in: ids } }, select: { id: true, fullName: true } }),
}
