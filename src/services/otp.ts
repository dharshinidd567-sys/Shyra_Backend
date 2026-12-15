import crypto from 'node:crypto'
import { config } from '../config.js'
import { db } from '../db.js'
import { AppError } from '../lib/errors.js'
import { sms } from '../lib/sms.js'
import { hmac, safeEqual } from '../lib/util.js'

const MAX_ATTEMPTS = 5
const hash = (phone: string, code: string) => hmac(`otp:${phone}:${code}`)

/** Sends a code. Rate-limited per phone: 60 s cooldown, 5 per hour. */
export async function sendOtp(phone: string, purpose: 'register' | 'login', ip?: string): Promise<string | undefined> {
  const recent = await db().otpVerification.findMany({
    where: { phone, createdAt: { gt: new Date(Date.now() - 3600_000) } }, orderBy: { createdAt: 'desc' } })
  if (recent.length >= 5) throw new AppError(429, 'otp_rate_limited', 'Too many codes requested. Try again in an hour.')
  if (recent[0] && Date.now() - recent[0].createdAt.getTime() < 60_000)
    throw new AppError(429, 'otp_cooldown', 'Please wait a minute before requesting another code.')

  const code = crypto.randomInt(0, 1_000_000).toString().padStart(6, '0')
  await db().otpVerification.create({ data: {
    phone, codeHash: hash(phone, code), purpose, ip: ip ?? null,
    expiresAt: new Date(Date.now() + config.OTP_TTL_SECONDS * 1000) } })
  await sms.send(phone, `Your verification code is ${code}. It expires in ${Math.round(config.OTP_TTL_SECONDS / 60)} minutes. Do not share it.`, code)
  // Development convenience only: with the console SMS provider outside production there is no real SMS,
  // so the code is returned to the client. Never happens with a real provider or in production.
  return config.SMS_PROVIDER === 'console' && config.NODE_ENV !== 'production' ? code : undefined
}

/** Verifies the latest live code. Single use; locked after too many wrong attempts. */
export async function verifyOtp(phone: string, code: string): Promise<void> {
  const row = await db().otpVerification.findFirst({
    where: { phone, verifiedAt: null, expiresAt: { gt: new Date() } }, orderBy: { createdAt: 'desc' } })
  const invalid = new AppError(400, 'invalid_code', 'Invalid or expired code')
  if (!row || row.attempts >= MAX_ATTEMPTS) throw invalid
  if (!safeEqual(row.codeHash, hash(phone, code))) {
    await db().otpVerification.update({ where: { id: row.id }, data: { attempts: { increment: 1 } } })
    throw invalid
  }
  // Atomic single-use: only one concurrent request can flip verifiedAt.
  const { count } = await db().otpVerification.updateMany({ where: { id: row.id, verifiedAt: null }, data: { verifiedAt: new Date() } })
  if (count !== 1) throw invalid
}
