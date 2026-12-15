import { config } from '../src/config.js'
import { initPrisma } from '../src/db.js'

export const args = (): Record<string, string> => {
  const out: Record<string, string> = {}
  const a = process.argv.slice(2)
  for (let i = 0; i < a.length; i++) if (a[i].startsWith('--')) out[a[i].slice(2)] = a[i + 1]?.startsWith('--') || a[i + 1] === undefined ? 'true' : a[++i]
  return out
}
export const connect = () => initPrisma({ url: config.DATABASE_URL, ssl: config.DATABASE_SSL === 'true', ca: config.DATABASE_CA_CERT, max: 2 })
export const need = (a: Record<string, string>, ...keys: string[]) => {
  const missing = keys.filter(k => !a[k])
  if (missing.length) { console.error('Missing: ' + missing.map(k => '--' + k).join(', ')); process.exit(1) }
}
