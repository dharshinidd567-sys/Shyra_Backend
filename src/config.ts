import 'dotenv/config'
import { z } from 'zod'

const schema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().default(4000),
  DATABASE_URL: z.string().min(1),
  DATABASE_SSL: z.enum(['true', 'false']).default('false'),
  DATABASE_CA_CERT: z.string().optional(),
  DB_POOL_MAX: z.coerce.number().default(10),
  JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters'),
  JWT_CUSTOMER_EXPIRES_IN: z.string().default('30d'),
  JWT_ADMIN_EXPIRES_IN: z.string().default('12h'),
  OTP_TTL_SECONDS: z.coerce.number().default(300),
  SMS_PROVIDER: z.enum(['console', 'twilio', 'msg91']).default('console'),
  ALLOW_CONSOLE_OTP: z.enum(['true', 'false']).default('false'),
  TWILIO_ACCOUNT_SID: z.string().optional(),
  TWILIO_AUTH_TOKEN: z.string().optional(),
  TWILIO_FROM: z.string().optional(),
  MSG91_AUTH_KEY: z.string().optional(),
  MSG91_TEMPLATE_ID: z.string().optional(),
  // Comma-separated Google OAuth client IDs (web/android/ios) accepted for "Continue with Google". Empty = disabled.
  GOOGLE_CLIENT_IDS: z.string().optional(),
  CORS_ORIGINS: z.string().default('*'),
  TRUST_PROXY: z.coerce.number().default(0),
  DEFAULT_SHOP_SLUG: z.string().optional(),
  DEFAULT_COUNTRY_CODE: z.string().regex(/^\+\d{1,4}$/).default('+91'),
})

const parsed = schema.safeParse(process.env)
if (!parsed.success) {
  console.error('Invalid environment configuration:\n', z.prettifyError(parsed.error))
  process.exit(1)
}
export const config = parsed.data

if (config.NODE_ENV === 'production') {
  if (config.SMS_PROVIDER === 'console' && config.ALLOW_CONSOLE_OTP !== 'true') {
    console.error('Refusing to start: SMS_PROVIDER=console in production. Configure MSG91 or Twilio.'); process.exit(1)
  }
  if (config.CORS_ORIGINS === '*') console.warn('WARNING: CORS_ORIGINS=* in production')
}
