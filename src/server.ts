import { config } from './config.js'
import { initPrisma } from './db.js'
import { createApp } from './app.js'

const prisma = initPrisma({ url: config.DATABASE_URL, ssl: config.DATABASE_SSL === 'true', ca: config.DATABASE_CA_CERT, max: config.DB_POOL_MAX })
const server = createApp().listen(config.PORT, () => console.log(`API listening on :${config.PORT} (${config.NODE_ENV})`))

const shutdown = () => server.close(async () => { await prisma.$disconnect(); process.exit(0) })
process.on('SIGTERM', shutdown); process.on('SIGINT', shutdown)
