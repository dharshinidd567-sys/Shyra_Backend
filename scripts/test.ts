// End-to-end API test against a throw-away MySQL database (<DATABASE_URL db>_test). Run: npm test
import 'dotenv/config'
import { adminConnection, createDatabase, parseUrl } from './dbutil.js'
import { readFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'

const base0 = process.env.DATABASE_URL ?? 'mysql://root:@127.0.0.1:3306/shyra'
const testUrl = base0.replace(/\/[^/?]*$/, '/' + (parseUrl(base0).database + '_test').replace(/(_test)+$/, '_test'))
process.env.DATABASE_URL = testUrl
process.env.JWT_SECRET = 'test-secret-test-secret-test-secret-123'
process.env.NODE_ENV = 'test'
process.env.DEFAULT_SHOP_SLUG = 'shop-a'

await createDatabase(testUrl, { drop: true })
const pg = await adminConnection(testUrl, parseUrl(testUrl).database)
await pg.query(readFileSync('prisma/migrations/20260101000000_init/migration.sql', 'utf8'))

const { initPrisma, db } = await import('../src/db.js')
const { createApp } = await import('../src/app.js')
const { hash } = await import('@node-rs/argon2')
const { setSmsProvider } = await import('../src/lib/sms.js')
initPrisma({ url: testUrl, max: 5 })

const server = createApp().listen(0); const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`

let lastCode = ''
setSmsProvider({ async send(_to, body) { lastCode = body.match(/\d{6}/)![0] } })
let pass = 0, fail = 0
const ok = (n: string, c: unknown) => { if (c) { pass++; console.log('ok  :', n) } else { fail++; console.log('FAIL:', n) } }
const call = async (method: string, path: string, body?: unknown, token?: string) => {
  const r = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined })
  return { status: r.status, json: await r.json() as { success: boolean; data?: any; error?: { code: string } } }
}

// --- seed (two shops, to prove isolation) ---
const shopA = await db().shop.create({ data: { slug: 'shop-a', name: 'Shop A', minPurchaseAmount: 500 } })
const shopB = await db().shop.create({ data: { slug: 'shop-b', name: 'Shop B' } })
const mkAdmin = async (email: string, shopId: string, role: string) => {
  const u = await db().user.create({ data: { email, fullName: email, passwordHash: await hash('Password123') } })
  await db().shopAdmin.create({ data: { userId: u.id, shopId, role } })
}
await mkAdmin('owner@a.test', shopA.id, 'owner'); await mkAdmin('staff@a.test', shopA.id, 'staff'); await mkAdmin('owner@b.test', shopB.id, 'owner')

// --- auth ---
const adm = async (email: string) => (await call('POST', '/auth/login', { identifier: email, password: 'Password123' })).json.data.token as string
const owner = await adm('owner@a.test'), staff = await adm('staff@a.test'), ownerB = await adm('owner@b.test')
ok('admin login', !!owner)
ok('wrong password rejected', (await call('POST', '/auth/login', { identifier: 'owner@a.test', password: 'nope-nope' })).status === 401)
ok('unknown user rejected same way', (await call('POST', '/auth/login', { identifier: 'x@a.test', password: 'nope-nope' })).json.error?.code === 'invalid_credentials')

const register = async (name: string, email: string, password = 'Passw0rd!x') => {
  const r = await call('POST', '/auth/register', { full_name: name, email, password })
  return { r, token: r.json.data?.token as string }
}
ok('invalid email rejected', (await call('POST', '/auth/register', { full_name: 'Al', email: 'abc', password: 'Passw0rd!x' })).status === 422)
ok('short password rejected', (await call('POST', '/auth/register', { full_name: 'Alice', email: 'x@c.test', password: 'short' })).status === 422)
const alice = await register('Alice', 'alice@c.test'); await register('Bob', 'bob@c.test')
ok('register signs the customer in', alice.r.status === 201 && !!alice.token && alice.r.json.data.role === 'customer')
ok('duplicate email rejected', (await register('Alice 2', 'ALICE@c.test')).r.status === 409)
ok('customer email login works', (await call('POST', '/auth/login', { identifier: 'Alice@C.test', password: 'Passw0rd!x' })).json.data?.role === 'customer')
ok('customer wrong password rejected', (await call('POST', '/auth/login', { identifier: 'alice@c.test', password: 'wrongpass1' })).status === 401)
ok('account locks after 5 wrong passwords', await (async () => {
  for (let i = 0; i < 5; i++) await call('POST', '/auth/login', { identifier: 'bob@c.test', password: 'wrongpass' + i })
  const locked = await call('POST', '/auth/login', { identifier: 'bob@c.test', password: 'Passw0rd!x' })
  return locked.status === 429 })())
ok('passwords are stored hashed', (await db().user.findFirst({ where: { email: 'alice@c.test' } }))?.passwordHash?.startsWith('$argon2'))
ok('admin cannot be reached with customer token', (await call('GET', '/admin/dashboard', undefined, alice.token)).status === 403)
ok('no token rejected', (await call('GET', '/customers/profile')).status === 401)
ok('garbage token rejected', (await call('GET', '/customers/profile', undefined, 'abc.def.ghi')).status === 401)

// --- card ---
const card = (await call('GET', '/customers/loyalty-card', undefined, alice.token)).json.data
ok('card has opaque QR, no PII', card.qr_value.startsWith('jlq:') && !card.qr_value.includes('alice') && !card.qr_value.includes('Alice'))
ok('card slots', card.total_slots === 10 && card.stamp_balance === 0)

// --- milestones/gifts ---
const m5 = (await call('POST', '/admin/milestones', { title: 'First gift', stamps_required: 2 }, owner)).json.data.id
const m10 = (await call('POST', '/admin/milestones', { title: 'Special gift', stamps_required: 4 }, owner)).json.data.id
const g5 = (await call('POST', '/admin/rewards', { milestone_id: m5, name: 'Earrings' }, staff)).json.data.id
const g10 = (await call('POST', '/admin/rewards', { milestone_id: m10, name: 'Necklace' }, staff)).json.data.id
ok('duplicate milestone blocked', (await call('POST', '/admin/milestones', { title: 'dup', stamps_required: 2 }, owner)).status === 409)
ok('shop B cannot see A rewards', (await call('GET', '/admin/rewards', undefined, ownerB)).json.data.length === 0)
ok('public catalogue', (await call('GET', '/rewards?shop=shop-a')).json.data.milestones.length === 2)

// --- scan + award ---
const scan = await call('POST', '/admin/customers/scan', { qr_value: card.qr_value }, staff)
const aliceId = scan.json.data.id
ok('scan resolves customer', scan.json.data.full_name === 'Alice')
ok('shop B cannot scan A customer QR', (await call('POST', '/admin/customers/scan', { qr_value: card.qr_value }, ownerB)).status === 404)
ok('fake QR rejected', (await call('POST', '/admin/customers/scan', { qr_value: 'jlq:' + 'a'.repeat(64) }, staff)).status === 404)
const award = (token: string, amount: number, key: string, extra = {}) => call('POST', '/admin/stamps/award', { customer_id: aliceId, amount, idempotency_key: key, ...extra }, token)
ok('customer cannot award stamps', (await call('POST', '/admin/stamps/award', { customer_id: aliceId, amount: 900, idempotency_key: 'selfaward-1' }, alice.token)).status === 403)
ok('below minimum rejected', (await award(staff, 100, 'key-below-1')).json.error?.code === 'below_minimum')
ok('award works', (await award(staff, 600, 'key-aaaa-1')).json.data?.stamp_balance === 1)
ok('replay is idempotent', (await award(staff, 600, 'key-aaaa-1')).json.data?.replayed === true)
ok('same-amount duplicate blocked', (await award(staff, 600, 'key-aaaa-2')).json.error?.code === 'possible_duplicate')
ok('confirmed duplicate allowed', (await award(staff, 600, 'key-aaaa-3', { allow_duplicate: true })).json.data?.stamp_balance === 2)
ok('concurrent awards stay consistent', await (async () => {
  const rs = await Promise.all([700, 710, 720].map((a, i) => award(staff, a, `key-par-${i}-xx`)))
  return rs.every(r => r.status === 201) && (await call('GET', '/customers/loyalty-card', undefined, alice.token)).json.data.stamp_balance === 5 })())

// --- rewards ---
const redeem = (token: string, cust = aliceId, m = m5) => call('POST', '/admin/rewards/redeem', { customer_id: cust, milestone_id: m, reward_id: g5 }, token)
const bobId = (await call('GET', '/admin/customers?q=bob', undefined, staff)).json.data[0].id
ok('customer search by name / email', (await call('GET', '/admin/customers?q=bob@c', undefined, staff)).json.data.length === 1 && (await call('GET', '/admin/customers?q=ALICE', undefined, staff)).json.data.length === 1)
ok('ineligible customer blocked', (await redeem(staff, bobId)).json.error?.code === 'not_eligible')
ok('customer sees unlocked reward', (await call('GET', '/customers/loyalty-card', undefined, alice.token)).json.data.unlocked_rewards.length === 2)
ok('redeem works', (await redeem(staff)).status === 201)
ok('double redeem blocked', (await redeem(staff)).json.error?.code === 'already_redeemed')
ok('parallel redeem succeeds exactly once', await (async () => {
  const rs = await Promise.all([1, 2, 3].map(() => call('POST', '/admin/rewards/redeem', { customer_id: aliceId, milestone_id: m10, reward_id: g10 }, staff)))
  return rs.filter(r => r.status === 201).length === 1 && rs.filter(r => r.status === 409).length === 2 })())
ok('customer sees redemption history', (await call('GET', '/customers/rewards', undefined, alice.token)).json.data.redemptions.length === 2)

// --- void / settings / permissions ---
const tx = (await call('GET', '/admin/transactions', undefined, staff)).json.data
ok('transactions list with issuer', tx.length >= 5 && tx[0].issued_by)
ok('staff cannot void', (await call('POST', '/admin/stamps/void', { purchase_id: tx[0].id, reason: 'mistake' }, staff)).status === 403)
ok('owner can void', (await call('POST', '/admin/stamps/void', { purchase_id: tx[0].id, reason: 'wrong customer' }, owner)).json.data?.stamp_balance === 4)
ok('double void blocked', (await call('POST', '/admin/stamps/void', { purchase_id: tx[0].id, reason: 'again' }, owner)).status === 409)
ok('shop B cannot void A purchase', (await call('POST', '/admin/stamps/void', { purchase_id: tx[1].id, reason: 'attack' }, ownerB)).status === 404)
ok('shop B cannot read A customer', (await call('GET', `/admin/customers/${aliceId}`, undefined, ownerB)).status === 404)
const dash = (await call('GET', '/admin/dashboard', undefined, staff)).json.data
ok('dashboard stats', dash.total_customers === 2 && dash.total_rewards_redeemed === 2 && dash.todays_purchases === 4)
ok('staff cannot edit settings', (await call('PUT', '/admin/settings', {}, staff)).status === 403)
const settings = (await call('GET', '/admin/settings', undefined, owner)).json.data
ok('owner updates settings', (await call('PUT', '/admin/settings', { ...settings, name: 'Renamed', stamps_per_purchase: 1 }, owner)).json.data?.name === 'Renamed')
ok('invalid settings rejected', (await call('PUT', '/admin/settings', { ...settings, brand_color: 'red' }, owner)).status === 422)
ok('customer profile update', (await call('PATCH', '/customers/profile', { full_name: 'Alice K' }, alice.token)).status === 200)
ok('disabled user loses access immediately', await (async () => {
  await db().user.updateMany({ where: { email: 'alice@c.test' }, data: { status: 'disabled' } })
  return (await call('GET', '/customers/profile', undefined, alice.token)).status === 401 })())
ok('ledger is append-only', await pg.query('DELETE FROM stamp_transactions').then(() => false, () => true))
ok('audit trail recorded', (await db().auditLog.count({ where: { action: { in: ['stamps.award', 'reward.redeem', 'purchase.void'] } } })) >= 6)

// --- Mobile number + SMS code (kept alongside email login) ---
const age = () => db().$executeRaw`UPDATE otp_verifications SET created_at = DATE_SUB(created_at, INTERVAL 2 MINUTE)`
const regPhone = async (name: string, phone: string) => {
  await age()
  const r = await call('POST', '/auth/register', { full_name: name, phone })
  const v = await call('POST', '/auth/verify-otp', { phone, code: lastCode })
  return { r, v, token: v.json.data?.token as string }
}
ok('invalid phone rejected', (await call('POST', '/auth/register', { full_name: 'Al', phone: 'abc' })).status === 422)
ok('register needs email+password or phone', (await call('POST', '/auth/register', { full_name: 'Al' })).status === 422)
const pam = await regPhone('Pam', '9000000001')
ok('phone register sends code, verify returns session', pam.r.status === 201 && pam.r.json.data.otp_sent === true && !!pam.token && pam.v.json.data.role === 'customer')
ok('dev_code only in console mode (provider hidden otherwise)', typeof pam.r.json.data.dev_code === 'string')
ok('phone customer can open card', (await call('GET', '/customers/loyalty-card', undefined, pam.token)).json.data?.full_name === 'Pam')
ok('wrong SMS code rejected', await (async () => { await age(); await call('POST', '/auth/send-otp', { phone: '9000000001' })
  return (await call('POST', '/auth/verify-otp', { phone: '9000000001', code: lastCode === '000000' ? '111111' : '000000' })).json.error?.code === 'invalid_code' })())
ok('SMS code is single-use', await (async () => { await age(); await call('POST', '/auth/send-otp', { phone: '9000000001' }); const c = lastCode
  const a = await call('POST', '/auth/verify-otp', { phone: '9000000001', code: c }); const b = await call('POST', '/auth/verify-otp', { phone: '9000000001', code: c })
  return a.status === 200 && b.status === 400 })())
ok('SMS resend cooldown enforced', await (async () => { await age(); await call('POST', '/auth/send-otp', { phone: '9000000001' })
  return (await call('POST', '/auth/send-otp', { phone: '9000000001' })).json.error?.code === 'otp_cooldown' })())
ok('send-otp does not reveal unknown numbers', (await call('POST', '/auth/send-otp', { phone: '9111111111' })).status === 200)
ok('search by phone digits', (await call('GET', '/admin/customers?q=0000001', undefined, staff)).json.data.length === 1)
ok('phone customer cannot reach admin', (await call('GET', '/admin/dashboard', undefined, pam.token)).status === 403)

console.log(`\n${pass} passed, ${fail} failed`)
server.close(); await db().$disconnect(); await pg.end()
process.exit(fail ? 1 : 0)
