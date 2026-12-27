import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { extname } from 'node:path'
import { gateway } from '../server/gateway'
import { fakeGoogle } from './google'

// No API key or network access to OpenAI or Google.
const today = Math.floor(Date.now() / 86_400_000) * 86_400
const upstream: typeof fetch = async (url, init) => {
  const auth = new Headers(init?.headers).get('authorization')
  if (String(url).includes('/organization/costs')) {
    if (auth !== 'Bearer sk-admin-usage-read-only') return Response.json({}, { status: 403 })
    return Response.json({ data: [{ start_time: today, results: [{ amount: { value: 1.5 } }] }], has_more: false })
  }
  const { transport } = JSON.parse(String(init?.body))
  return Response.json({ transport })
}
const port = Number(process.env.FIXTURE_PORT || 4475)
// The web edition has no server. GitHub Pages serves it from a subfolder.
const types: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.webmanifest': 'application/manifest+json' }
const pages = createServer(async (req, res) => {
  const path = /^\/hi-there\/([\w./-]*)$/.exec(req.url || '')?.[1]
  if (path === undefined || path.includes('..')) return res.writeHead(404).end()
  const file = path || 'index.html'
  try { res.setHeader('content-type', types[extname(file)] || 'application/octet-stream').end(await readFile('dist-web/' + file)) }
  catch { res.writeHead(404).end() }
}).listen(port + 1, '127.0.0.1')
const apps = await Promise.all([
  gateway({ port, google: fakeGoogle(), key: 'synthetic-audio-only', admin: 'sk-admin-usage-read-only', upstream }),
  gateway({ google: undefined, admin: '', port: port + 2, key: 'synthetic-audio-only', password: 'correct-horse-battery-staple', upstream }),
])
console.log(apps[0]!.url)
process.once('SIGTERM', async () => { pages.close(); await Promise.all(apps.map(app => app.close())); process.exit(0) })
