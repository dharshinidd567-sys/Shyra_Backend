import { Router } from 'express'
import * as c from '../controllers/admin.controller.js'
import { authenticate, requireAdmin, requireOwner } from '../middleware/auth.js'
import { adminWriteLimiter as W } from '../middleware/common.js'

export const adminRouter = Router()
adminRouter.use(authenticate, requireAdmin)

adminRouter.get('/dashboard', c.getDashboard)

adminRouter.get('/customers', c.listCustomers)
adminRouter.post('/customers/scan', c.scanCustomer)
adminRouter.get('/customers/:id', c.getCustomer)

adminRouter.post('/stamps/award', W, c.awardStampsHandler)
adminRouter.post('/stamps/void', W, requireOwner, c.voidStamps)
adminRouter.get('/transactions', c.listTransactions)

adminRouter.get('/rewards', c.listRewards)
adminRouter.post('/milestones', W, c.createMilestone)
adminRouter.put('/milestones/:id', W, c.updateMilestone)
adminRouter.delete('/milestones/:id', W, c.deleteMilestone)
adminRouter.post('/rewards', W, c.createReward)
adminRouter.put('/rewards/:id', W, c.updateReward)
adminRouter.delete('/rewards/:id', W, c.deleteReward)
adminRouter.post('/rewards/redeem', W, c.redeem)
adminRouter.get('/redemptions', c.listRedemptions)

adminRouter.get('/settings', c.getSettings)
adminRouter.put('/settings', W, requireOwner, c.updateSettings)
