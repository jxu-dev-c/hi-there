import { createServer as http, type IncomingMessage, type ServerResponse } from 'node:http'
import { createServer as https } from 'node:https'
import type { AddressInfo } from 'node:net'
import { createHash, randomBytes, randomInt } from 'node:crypto'
import { createReadStream, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { extname, resolve } from 'node:path'
import type { ViteDevServer } from 'vite'
import { credentials, lanAddress, setupPage } from './lan.ts'
import { roomServer } from './rooms.ts'
import type { Connector } from './live.ts'

const types: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.webp': 'image/webp',
  '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.woff2': 'font/woff2',
}

function staticAsset(url: string, res: ServerResponse) {
  const path = url === '/' ? '/index.html' : url
  const file = resolve('dist', '.' + path)
  const type = types[extname(file)]
  if (!type || !/^\/[a-z0-9/_@.-]+$/i.test(path) || !file.startsWith(resolve('dist') + '/')
    || !statSync(file, { throwIfNoEntry: false })?.isFile()) {
    return res.writeHead(404).end()
  }
  res.setHeader('Content-Type', type)
  res.setHeader('Cache-Control', path.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache')
  createReadStream(file).on('error', () => res.destroy()).pipe(res)
}

function persistentKey() {
  const file = '.local/device.key'
  mkdirSync('.local', { recursive: true, mode: 0o700 })
  if (!existsSync(file)) writeFileSync(file, randomBytes(32), { flag: 'wx', mode: 0o600 })
  return createHash('sha256').update(readFileSync(file)).digest('base64url')
}

type Params = {
  port: number
  ios?: boolean
  vite?: ViteDevServer
  connect?: Connector
  configured: boolean
  idleMs?: number
  testPairing?: boolean
}

function listen(s: ReturnType<typeof http>, port: number, address: string) {
  return new Promise<number>((resolve, reject) => {
    s.once('error', reject)
    s.listen(port, address, () => resolve((s.address() as AddressInfo).port))
  })
}

export async function gateway(params: Params) {
  const { ios, vite, configured } = params
  const pin = String(randomInt(10_000_000, 100_000_000))
  const cookie = '__Host-hi=' + (ios ? persistentKey() : randomBytes(32).toString('hex'))
  const attempts = new Map<string, { start: number, count: number }>()
  const servers: ReturnType<typeof http>[] = []
  const ip = ios ? lanAddress() : undefined
  const tls = ip ? credentials(ip) : undefined
  const hostname = process.env.IOS_HOST || ip
  if (hostname && !/^[a-zA-Z0-9.-]+$/.test(hostname)) throw new Error('Invalid IOS_HOST')
  if (ios && vite) throw new Error('LAN access requires a production build')
  let setup = ''
  let rooms: ReturnType<typeof roomServer>
  let port = params.port
  const owner = (req: IncomingMessage, local: boolean) =>
    local || !!req.headers.cookie?.split(/;\s*/).includes(cookie)
  function allowed(req: IncomingMessage, local: boolean) {
    const host = req.headers.host
    return local ? host === 'localhost:' + port || host === '127.0.0.1:' + port
      : host === hostname + ':' + port
  }
  function sameOrigin(req: IncomingMessage, local: boolean) {
    return allowed(req, local) && req.headers.origin === (local ? 'http://' : 'https://') + req.headers.host
  }
  function pair(req: IncomingMessage, res: ServerResponse) {
    const remote = req.socket.remoteAddress || ''
    const now = Date.now()
    let record = attempts.get(remote)
    if (!record || now - record.start > 60_000) {
      record = { start: now, count: 0 }
      attempts.set(remote, record)
    }
    if (++record.count > 6) return res.writeHead(429).end()
    if (req.headers['content-length'] !== '8') return res.writeHead(400).end()
    let body = ''
    req.on('data', b => { body += b })
    req.on('end', () => {
      if (pin !== body) return res.writeHead(401).end()
      attempts.delete(remote)
      res.setHeader('Set-Cookie', cookie + '; Secure; Path=/; HttpOnly; SameSite=Strict; Max-Age=2592000')
      res.writeHead(204).end()
    })
  }
  const serve = (local: boolean) => (req: IncomingMessage, res: ServerResponse) => {
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('Permissions-Policy', 'microphone=(self),camera=(),geolocation=()')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('X-Frame-Options', 'DENY')
    if (!vite) res.setHeader('Content-Security-Policy', "default-src 'self'; connect-src 'self' wss://" +
      (local ? "localhost:" + port + " ws://localhost:" + port + " ws://127.0.0.1:" + port : hostname + ':' + port) +
      "; style-src 'self' 'unsafe-inline'; img-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'")
    if (!allowed(req, local)) return res.writeHead(403).end()
    const path = req.url?.split('?')[0] || '/'
    if (path === '/api/pair' && req.method === 'POST' && !local && sameOrigin(req, local)) return pair(req, res)
    if (req.method !== 'GET' && req.method !== 'HEAD') return res.writeHead(405).end()
    if (path === '/api/status') {
      res.setHeader('Content-Type', 'application/json')
      return res.end(JSON.stringify({ configured, authorized: owner(req, local), pairing: !!ip || !!params.testPairing, local }))
    }
    if (path === '/setup' && local && setup) {
      res.setHeader('Content-Type', 'text/html; charset=utf-8')
      return res.end(setup)
    }
    if (path === '/Hi-There.cer' && local && tls?.ca) {
      res.setHeader('Content-Type', 'application/x-x509-ca-cert')
      return res.end(tls.ca.raw)
    }
    if (vite) return vite.middlewares(req, res)
    return staticAsset(path, res)
  }
  function upgrade(s: ReturnType<typeof http>, local: boolean) {
    s.on('upgrade', (req, socket, head) => {
      if (req.url !== '/api/live' || !sameOrigin(req, local) || !rooms || rooms.ws.clients.size >= 14) {
        return socket.destroy()
      }
      rooms.ws.handleUpgrade(req, socket, head, ws => rooms.accept(ws, owner(req, local)))
    })
  }

  const loopback = http(serve(true))
  servers.push(loopback)
  upgrade(loopback, true)
  const close = async () => {
    rooms?.close()
    await Promise.all(servers.map(server => new Promise<void>(done => {
      server.close(() => done())
      server.closeAllConnections()
    })))
    await vite?.close()
  }
  try {
    port = await listen(loopback, port, '127.0.0.1')
    const url = 'http://localhost:' + port
    const baseUrl = ip ? 'https://' + hostname + ':' + port : params.testPairing ? url : undefined
    rooms = roomServer({ baseUrl, configured, connect: params.connect, idleMs: params.idleMs })
    if (ip && tls && baseUrl) {
      const lan = https({ key: tls.key, cert: tls.cert, minVersion: 'TLSv1.2' }, serve(false))
      servers.push(lan)
      upgrade(lan, false)
      await listen(lan, port, ip)
      const root = tls.ca
      if (root) {
        const download = http((req, res) => {
          if (req.url !== '/Hi-There.cer' || req.method !== 'GET') return res.writeHead(404).end()
          res.writeHead(200, { 'Content-Type': 'application/x-x509-ca-cert', 'Cache-Control': 'no-store' }).end(root.raw)
        })
        servers.push(download)
        await listen(download, port + 1, ip)
      }
      setup = await setupPage(baseUrl, pin, root, 'http://' + ip + ':' + (port + 1) + '/Hi-There.cer')
      writeFileSync('.local/iphone.html', setup, { mode: 0o600 })
    }
    return { url, baseUrl, port, close }
  } catch (error) {
    await close()
    throw error
  }
}
