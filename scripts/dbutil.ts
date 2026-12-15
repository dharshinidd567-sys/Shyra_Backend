import mysql from 'mysql2/promise'

/** Splits mysql://user:pass@host:port/db into an admin connection (no database selected) and the db name. */
export function parseUrl(url: string) {
  const u = new URL(url)
  return {
    database: u.pathname.replace(/^\//, ''),
    conn: { host: u.hostname, port: u.port ? Number(u.port) : 3306, user: decodeURIComponent(u.username), password: decodeURIComponent(u.password) },
  }
}
export async function adminConnection(url: string, database?: string) {
  const { conn } = parseUrl(url)
  // Loopback only: lets a caching_sha2_password user connect over plain TCP on this machine.
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(conn.host)
  return mysql.createConnection({ ...conn, database, multipleStatements: true, ...(loopback ? { allowPublicKeyRetrieval: true } : {}) })
}
const ident = (n: string) => { if (!/^[A-Za-z0-9_]+$/.test(n)) throw new Error('Bad database name'); return '`' + n + '`' }
export async function createDatabase(url: string, opts: { drop?: boolean } = {}) {
  const { database } = parseUrl(url)
  const c = await adminConnection(url)
  if (opts.drop) await c.query(`DROP DATABASE IF EXISTS ${ident(database)}`)
  await c.query(`CREATE DATABASE IF NOT EXISTS ${ident(database)} CHARACTER SET utf8mb4`)
  await c.end()
}
