// One-shot database setup for MySQL: creates the database if missing, applies migrations, seeds a demo shop + owner.
// Run: npm run db:setup      (reads DATABASE_URL from backend/.env)
import 'dotenv/config'
import { execSync } from 'node:child_process'
import { hash } from '@node-rs/argon2'
import { config } from '../src/config.js'
import { connect } from './cli.js'
import { createDatabase } from './dbutil.js'

try { await createDatabase(config.DATABASE_URL) } catch (e) {
  console.error('\nCould not connect to MySQL with the DATABASE_URL in backend/.env.\n' +
    'Check that MySQL is running and the user/password are right.\n' + (e as Error).message)
  process.exit(1)
}
execSync('npx prisma migrate deploy', { stdio: 'inherit' })

const prisma = connect()
if ((await prisma.shop.count()) === 0) {
  const shop = await prisma.shop.create({ data: { slug: 'demo-jewellers', name: 'SHYRA', tagline: 'Treasure Stamps', contactPhone: '+910000000000' } })
  const m5 = await prisma.rewardMilestone.create({ data: { shopId: shop.id, stampsRequired: 5, title: 'First gift' } })
  const m10 = await prisma.rewardMilestone.create({ data: { shopId: shop.id, stampsRequired: 10, title: 'Special gift' } })
  await prisma.reward.createMany({ data: [
    { shopId: shop.id, milestoneId: m5.id, name: 'First free jewellery gift' },
    { shopId: shop.id, milestoneId: m10.id, name: 'Special jewellery gift' } ] })
  const u = await prisma.user.create({ data: { email: 'owner@example.com', fullName: 'Shop Owner', passwordHash: await hash('ChangeMe123!') } })
  await prisma.shopAdmin.create({ data: { userId: u.id, shopId: shop.id, role: 'owner' } })
  console.log('Seeded shop "demo-jewellers" and owner login owner@example.com / ChangeMe123!  (change this password!)')
}
await prisma.$disconnect()
console.log('Database ready.')
