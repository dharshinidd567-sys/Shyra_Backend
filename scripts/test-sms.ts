// Sends one real test OTP through the configured provider:  npm run test-sms -- 9876543210
import { config } from '../src/config.js'
import { sms } from '../src/lib/sms.js'
import { normalizePhone } from '../src/lib/util.js'

const phone = normalizePhone(process.argv[2] ?? '')
if (!phone) { console.error('Usage: npm run test-sms -- <mobile number>'); process.exit(1) }
if (config.SMS_PROVIDER === 'console') { console.error('SMS_PROVIDER is "console" - set SMS_PROVIDER=msg91 (or twilio) in .env first.'); process.exit(1) }
const code = String(Math.floor(100000 + Math.random() * 900000))
try {
  await sms.send(phone, `Your verification code is ${code}. It expires in 5 minutes. Do not share it.`, code)
  console.log(`Sent via ${config.SMS_PROVIDER} to ${phone}. Check the phone for code ${code}.`)
} catch (e) { console.error('FAILED:', e instanceof Error ? e.message : e); process.exit(1) }
