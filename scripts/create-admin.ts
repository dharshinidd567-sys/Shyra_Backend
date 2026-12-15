// npm run create-admin -- --shop my-shop --email owner@example.com --name "Owner" --password '...' [--role owner|staff]
import { hash } from '@node-rs/argon2'
import { args, connect, need } from './cli.js'

const a = args(); need(a, 'shop', 'email', 'name', 'password')
if (a.password.length < 8) { console.error('Password must be at least 8 characters'); process.exit(1) }
const role = a.role ?? 'owner'
if (!['owner', 'staff'].includes(role)) { console.error('--role must be owner or staff'); process.exit(1) }
const prisma = connect()
const shop = await prisma.shop.findFirst({ where: { slug: a.shop, deletedAt: null } })
if (!shop) { console.error('Shop not found'); process.exit(1) }
const email = a.email.toLowerCase()
const user = await prisma.user.upsert({ where: { email },
  update: { fullName: a.name, passwordHash: await hash(a.password) },
  create: { email, fullName: a.name, passwordHash: await hash(a.password) } })
await prisma.shopAdmin.upsert({ where: { userId_shopId: { userId: user.id, shopId: shop.id } },
  update: { role, deletedAt: null }, create: { userId: user.id, shopId: shop.id, role } })
console.log(`Admin ${email} (${role}) can now sign in to ${shop.name}.`)
await prisma.$disconnect()
