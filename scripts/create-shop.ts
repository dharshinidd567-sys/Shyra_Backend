// npm run create-shop -- --slug my-shop --name "My Jewellers" [--default-milestones]
import { args, connect, need } from './cli.js'

const a = args(); need(a, 'slug', 'name')
const prisma = connect()
const shop = await prisma.shop.create({ data: { slug: a.slug, name: a.name, tagline: a.tagline ?? null,
  contactPhone: a.phone ?? null, contactEmail: a.email ?? null, address: a.address ?? null } })
if (a['default-milestones']) {
  const m5 = await prisma.rewardMilestone.create({ data: { shopId: shop.id, stampsRequired: 5, title: 'First gift' } })
  const m10 = await prisma.rewardMilestone.create({ data: { shopId: shop.id, stampsRequired: 10, title: 'Special gift' } })
  await prisma.reward.createMany({ data: [
    { shopId: shop.id, milestoneId: m5.id, name: 'First free jewellery gift' },
    { shopId: shop.id, milestoneId: m10.id, name: 'Special jewellery gift' } ] })
}
console.log(`Shop created: ${shop.name} (slug: ${shop.slug}, id: ${shop.id}). Edit gifts and rules in the admin app.`)
await prisma.$disconnect()
