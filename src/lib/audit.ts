import type { Tx } from './util.js'

export const audit = (tx: Tx, e: {
  shopId?: string | null; actorId?: string | null; action: string; entityType: string
  entityId?: string | null; details?: Record<string, unknown>; ip?: string | null
}) => tx.auditLog.create({
  data: {
    shopId: e.shopId ?? null, actorId: e.actorId ?? null, action: e.action, entityType: e.entityType,
    entityId: e.entityId ?? null, details: (e.details ?? {}) as object, ip: e.ip ?? null,
  },
})
