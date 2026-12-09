import { PrismaClient } from '@prisma/client'
import { PrismaPg } from '@prisma/adapter-pg'
import { Pool } from 'pg'
import 'dotenv/config'

const connectionString = process.env.DATABASE_URL

export const pool = new Pool({
  connectionString,
  max: Number(process.env.PG_POOL_MAX || 10),
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 10000,
  keepAlive: true,
  keepAliveInitialDelayMillis: 10000,
})

// Prevent unhandled 'error' crashes when PostgreSQL restarts or closes idle sockets (e.g., 57P01)
pool.on('error', (err) => {
  console.error('[PG Pool] Idle client error (recovered automatically):', err.message)
})

const adapter = new PrismaPg(pool)
const prisma = new PrismaClient({ adapter })

export const checkDatabaseHealth = async (): Promise<boolean> => {
  try {
    await prisma.$queryRaw`SELECT 1`
    return true
  } catch (err) {
    console.error('[DB Health] Query failed:', err)
    return false
  }
}

export default prisma
