// Loopback-only development server. It shares the deployed WebRTC and guest paths.
import { createServer, type IncomingMessage } from 'node:http'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { extname, resolve } from 'node:path'
import { WebSocketServer } from 'ws'
import { cloud } from './cloud.js'
import { cookie, permits } from './credentials.js'
import { createRelay } from './relay.js'
import type { ViteDevServer } from 'vite'

const types: Record<string,string> = {
  '.html': 'text/html; charset=utf-8', '.js':'text/javascript', '.css':'text/css', '.png':'image/png',
  '.webp':'image/webp', '.svg':'image/svg+xml', '.webmanifest':'application/manifest+json',
}
export function memoryCache() {
  const data = new Map<string, { until: number, value: unknown }>()
  return {
    async get(k: string) { const o = data.get(k); return o && o.until > Date.now() ? o.value : undefined },
    async set(k: string, value: unknown, { ttl }: { ttl: number }) {
      const now = Date.now()
      for (const [id,entry] of data) if (entry.until < now) data.delete(id)
      data.set(k,{ until: now + ttl * 1000, value })
    },
    async delete(k: string) { data.delete(k) },
  }
}

export async function gateway({ port, vite, upstream, isOwner = () => true, key = process.env.OPENAI_API_KEY || '' }: {
  isOwner?: (req: IncomingMessage) => boolean
  port: number, vite?: ViteDevServer, upstream?: typeof fetch, key?: string
}) {
  const secret = randomUUID()
  const cache = memoryCache()
  const relay = createRelay()
  const ws = new WebSocketServer({ noServer: true, maxPayload:8192 })
  const allowed = (host?: string) => host === 'localhost:' + port || host === '127.0.0.1:' + port
  const server = createServer(async (req,res) => {
    if (!allowed(req.headers.host)) return res.writeHead(403).end()
    const path = req.url?.split('?')[0] || '/'
    res.setHeader('Cache-Control','no-store')
    try {
      if (path.startsWith('/api/')) {
        const chunks: Buffer[] = []
        for await (const b of req) chunks.push(b)
        const response = await cloud(new Request('http://' + req.headers.host + path, {
          method: req.method, body: chunks.length ? Buffer.concat(chunks) : undefined,
          headers: { origin:req.headers.origin || '', cookie: isOwner(req) ? cookie + '=' + permits(secret).owner : '' },
        }), { cache, secret, key, upstream })
        return res.writeHead(response.status, Object.fromEntries(response.headers)).end(await response.text())
      }
      if (vite) return vite.middlewares(req,res)
      const asset = path === '/' ? '/index.html' : path
      const type = types[extname(asset)]
      const file = resolve('dist','.' + asset)
      if (!type || !file.startsWith(resolve('dist') + '/')) return res.writeHead(404).end()
      const bytes = await readFile(file)
      res.writeHead(200,{'Content-Type':type}).end(bytes)
    } catch { res.writeHead(404).end() }
  })
  server.on('upgrade',(req,socket,head) => {
    if (req.url !== '/api/relay' || !allowed(req.headers.host) || req.headers.origin !== 'http://' + req.headers.host) return socket.destroy()
    ws.handleUpgrade(req,socket,head,client => relay(client,secret,cache))
  })
  await new Promise<void>((done,fail) => { server.on('error',fail); server.listen(port,'127.0.0.1',done) })
  const addr = server.address()
  if (addr && typeof addr === 'object') port = addr.port
  return { url:'http://localhost:' + port, async close() {
    for (const client of ws.clients) client.terminate()
    ws.close()
    server.close()
    server.closeAllConnections()
    await vite?.close()
  } }
}
