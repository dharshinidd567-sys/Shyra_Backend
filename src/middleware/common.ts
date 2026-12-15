import type { NextFunction, Request, Response } from 'express'
import { rateLimit } from 'express-rate-limit'
import { Prisma as P } from '../generated/prisma/client.js'
import { z, ZodError } from 'zod'
import { AppError } from '../lib/errors.js'

const limitBody = (message: string) => ({ success: false, error: { code: 'rate_limited', message } })
export const globalLimiter = rateLimit({ windowMs: 60_000, limit: 120, standardHeaders: true, legacyHeaders: false, message: limitBody('Too many requests') })
export const authLimiter = rateLimit({ windowMs: 15 * 60_000, limit: 30, standardHeaders: true, legacyHeaders: false, message: limitBody('Too many attempts. Try again later.') })
export const adminWriteLimiter = rateLimit({ windowMs: 60_000, limit: 40, standardHeaders: true, legacyHeaders: false, message: limitBody('Too many actions. Slow down.') })

export const parse = <T extends z.ZodType>(schema: T, data: unknown): z.infer<T> => schema.parse(data)

export function notFoundHandler(_req: Request, res: Response) {
  res.status(404).json({ success: false, error: { code: 'not_found', message: 'Route not found' } })
}

export function errorHandler(err: unknown, _req: Request, res: Response, _next: NextFunction) {
  if (err instanceof AppError)
    return res.status(err.status).json({ success: false, error: { code: err.code, message: err.message, details: err.details } })
  if (err instanceof ZodError)
    return res.status(422).json({ success: false, error: { code: 'validation_error', message: err.issues[0]?.message ?? 'Invalid input',
      details: err.issues.map(i => ({ path: i.path.join('.'), message: i.message })) } })
  if (err instanceof P.PrismaClientKnownRequestError && err.code === 'P2002')
    return res.status(409).json({ success: false, error: { code: 'conflict', message: 'Already exists' } })
  const e = err as { type?: string; status?: number }
  if (e.type === 'entity.parse.failed') return res.status(400).json({ success: false, error: { code: 'invalid_json', message: 'Malformed JSON' } })
  if (e.type === 'entity.too.large') return res.status(413).json({ success: false, error: { code: 'too_large', message: 'Payload too large' } })
  console.error(err)
  res.status(500).json({ success: false, error: { code: 'server_error', message: 'Something went wrong' } })
}
