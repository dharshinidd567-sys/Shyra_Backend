import type { Response } from 'express'

export class AppError extends Error {
  constructor(public status: number, public code: string, message?: string, public details?: unknown) {
    super(message ?? code)
  }
}
export const badRequest = (code: string, msg?: string) => new AppError(400, code, msg)
export const unauthorized = (code = 'unauthorized', msg = 'Authentication required') => new AppError(401, code, msg)
export const forbidden = (code = 'forbidden', msg = 'You are not allowed to do this') => new AppError(403, code, msg)
export const notFound = (code = 'not_found', msg = 'Not found') => new AppError(404, code, msg)
export const conflict = (code: string, msg?: string) => new AppError(409, code, msg)

export const ok = (res: Response, data: unknown, status = 200) => res.status(status).json({ success: true, data })
