import type { NextFunction, Request, Response } from 'express'
import jwt from 'jsonwebtoken'
import { config } from '../config.js'
import { db } from '../db.js'
import { forbidden, unauthorized } from '../lib/errors.js'

export interface AuthCtx {
  userId: string
  user: { id: string; fullName: string; phone: string | null; email: string | null }
  /** Shop the customer signed in to (token claim). */
  customerShopId?: string
  admin?: { shopId: string; role: 'owner' | 'staff' }
  memberships: { shopId: string; role: 'owner' | 'staff' }[]
}
declare module 'express-serve-static-core' { interface Request { auth?: AuthCtx } }

export const ISS = 'jewellery-loyalty'
export function signToken(userId: string, opts: { admin: boolean; shopId?: string }) {
  return jwt.sign({ sid: opts.shopId, adm: opts.admin }, config.JWT_SECRET, {
    subject: userId, issuer: ISS, audience: 'app', algorithm: 'HS256',
    expiresIn: (opts.admin ? config.JWT_ADMIN_EXPIRES_IN : config.JWT_CUSTOMER_EXPIRES_IN) as jwt.SignOptions['expiresIn'],
  })
}

export async function authenticate(req: Request, _res: Response, next: NextFunction) {
  const h = req.headers.authorization
  if (!h?.startsWith('Bearer ')) throw unauthorized()
  let payload: jwt.JwtPayload
  try {
    payload = jwt.verify(h.slice(7), config.JWT_SECRET, { algorithms: ['HS256'], issuer: ISS, audience: 'app' }) as jwt.JwtPayload
  } catch { throw unauthorized('invalid_token', 'Session expired. Please sign in again.') }

  // Re-check the account on every request so disabling/deleting a user revokes access immediately.
  const user = await db().user.findFirst({
    where: { id: payload.sub, deletedAt: null, status: 'active' },
    include: { shopAdmins: { where: { deletedAt: null, shop: { deletedAt: null } } } },
  })
  if (!user) throw unauthorized('invalid_token', 'Account not available')

  const memberships = user.shopAdmins.map(m => ({ shopId: m.shopId, role: m.role as 'owner' | 'staff' }))
  const ctx: AuthCtx = {
    userId: user.id, memberships, customerShopId: payload.sid,
    user: { id: user.id, fullName: user.fullName, phone: user.phone, email: user.email },
  }
  // Admin context only if the token was issued through admin login AND membership still exists.
  if (payload.adm) {
    const wanted = req.header('x-shop-id')
    const m = memberships.find(x => x.shopId === wanted) ?? memberships[0]
    if (m) ctx.admin = m
  }
  req.auth = ctx
  next()
}

export const requireCustomer = (req: Request, _res: Response, next: NextFunction) => {
  if (!req.auth?.customerShopId) throw forbidden('customer_only', 'Customer account required')
  next()
}
export const requireAdmin = (req: Request, _res: Response, next: NextFunction) => {
  if (!req.auth?.admin) throw forbidden('admin_only', 'Admin access required')
  next()
}
export const requireOwner = (req: Request, _res: Response, next: NextFunction) => {
  if (req.auth?.admin?.role !== 'owner') throw forbidden('owner_only', 'Only the shop owner can do this')
  next()
}
