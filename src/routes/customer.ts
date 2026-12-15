import { Router } from 'express'
import * as c from '../controllers/customer.controller.js'
import { authenticate, requireCustomer } from '../middleware/auth.js'

export const customerRouter = Router()
customerRouter.use(authenticate, requireCustomer)

customerRouter.get('/profile', c.getProfile)
customerRouter.patch('/profile', c.updateProfile)
customerRouter.get('/loyalty-card', c.getLoyaltyCard)
customerRouter.get('/stamps', c.getStamps)
customerRouter.get('/purchases', c.getPurchases)
customerRouter.get('/rewards', c.getRewards)
