import { config } from '../config.js'

/** `body` is the full message text; `code` is the bare OTP (for providers that fill their own approved template). */
export interface SmsProvider { send(to: string, body: string, code?: string): Promise<void> }

const consoleSms: SmsProvider = {
  async send(to, body) { console.log(`[SMS:console] -> ${to}: ${body}`) },
}

const twilioSms: SmsProvider = {
  async send(to, body) {
    const { TWILIO_ACCOUNT_SID: sid, TWILIO_AUTH_TOKEN: token, TWILIO_FROM: from } = config
    if (!sid || !token || !from) throw new Error('Twilio is not configured')
    const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
      method: 'POST',
      headers: { Authorization: 'Basic ' + Buffer.from(`${sid}:${token}`).toString('base64'), 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ To: to, From: from, Body: body }),
    })
    if (!res.ok) throw new Error(`SMS provider error ${res.status}`)
  },
}

// MSG91 (common in India). Uses a DLT-approved OTP template that contains the ##OTP## variable.
const msg91Sms: SmsProvider = {
  async send(to, _body, code) {
    const { MSG91_AUTH_KEY: key, MSG91_TEMPLATE_ID: template } = config
    if (!key || !template || !code) throw new Error('MSG91 is not configured')
    const url = new URL('https://control.msg91.com/api/v5/otp')
    url.search = new URLSearchParams({ template_id: template, mobile: to.replace(/^\+/, ''), otp: code }).toString()
    const res = await fetch(url, { method: 'POST', headers: { authkey: key, 'Content-Type': 'application/json' }, body: '{}' })
    const out = await res.json().catch(() => ({})) as { type?: string }
    if (!res.ok || out.type === 'error') throw new Error(`SMS provider error ${res.status}`)
  },
}

let provider: SmsProvider = config.SMS_PROVIDER === 'twilio' ? twilioSms : config.SMS_PROVIDER === 'msg91' ? msg91Sms : consoleSms
export const sms = { send: (to: string, body: string, code?: string) => provider.send(to, body, code) }
/** For tests: swap the provider. */
export const setSmsProvider = (p: SmsProvider) => { provider = p }
