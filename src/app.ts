import express from 'express'
import cors from 'cors'
import helmet from 'helmet'
import { config } from './config.js'
import { ok } from './lib/errors.js'
import { adminRouter } from './routes/admin.js'
import { authRouter } from './routes/auth.js'
import { customerRouter } from './routes/customer.js'
import { publicRouter } from './routes/public.js'
import { errorHandler, globalLimiter, notFoundHandler } from './middleware/common.js'
import { db } from './db.js'

export function createApp() {
  const app = express()
  app.set('trust proxy', config.TRUST_PROXY)
  app.disable('x-powered-by')
  app.use(helmet())
  app.use(cors({
    origin: config.CORS_ORIGINS === '*' ? true : config.CORS_ORIGINS.split(',').map(s => s.trim()),
    allowedHeaders: ['Authorization', 'Content-Type', 'X-Shop-Id'],
  }))
  app.use(express.json({ limit: '50kb' }))
  app.use(globalLimiter)

  app.get('/health', async (_req, res) => { await db().$queryRaw`SELECT 1`; ok(res, { status: 'ok' }) })
  app.use('/api/auth', authRouter)
  app.use('/api/customers', customerRouter)
  app.use('/api/admin', adminRouter)
  app.use('/api', publicRouter)

  app.use(notFoundHandler)
  app.use(errorHandler)
  return app
}
