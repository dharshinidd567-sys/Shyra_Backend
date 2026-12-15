import { Router } from 'express'
import { z } from 'zod'
import { config } from '../config.js'
import { db } from '../db.js'
import { notFound, ok } from '../lib/errors.js'
import { slugSchema } from '../lib/util.js'
import { milestoneViews } from '../services/loyalty.js'

export const publicRouter = Router()

// Public shop branding + reward catalogue (used by the welcome screen before sign-in).
publicRouter.get('/rewards', async (req, res) => {
  const { shop: s } = z.object({ shop: slugSchema.optional() }).parse(req.query)
  const slug = s ?? config.DEFAULT_SHOP_SLUG
  const shop = slug ? await db().shop.findFirst({ where: { slug, deletedAt: null } }) : null
  if (!shop) throw notFound('shop_not_found', 'Shop not found')
  ok(res, {
    shop: { slug: shop.slug, name: shop.name, tagline: shop.tagline, logo_url: shop.logoUrl, brand_color: shop.brandColor,
      card_total_stamps: shop.cardTotalStamps, stamps_per_purchase: shop.stampsPerPurchase },
    milestones: await milestoneViews(shop.id, -1),
  })
})
