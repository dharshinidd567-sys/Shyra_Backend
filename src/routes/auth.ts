import { Router } from 'express'
import * as c from '../controllers/auth.controller.js'
import { authenticate } from '../middleware/auth.js'
import { authLimiter } from '../middleware/common.js'

export const authRouter = Router()
authRouter.use(authLimiter)

authRouter.post('/register', c.register)
authRouter.post('/send-otp', c.requestOtp)
authRouter.post('/verify-otp', c.confirmOtp)
authRouter.post('/login', c.login)
authRouter.post('/google', c.googleSignIn)
authRouter.get('/me', authenticate, c.me)
