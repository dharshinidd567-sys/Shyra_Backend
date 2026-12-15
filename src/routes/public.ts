import { Router } from 'express'
import { getRewards } from '../controllers/public.controller.js'

export const publicRouter = Router()

publicRouter.get('/rewards', getRewards)
