import { gateway } from '../server/gateway'
import type { Local } from '../server/cloud'
import { fakeGoogle } from './google'

// No API key or network access to OpenAI or Google.
const today = Math.floor(Date.now() / 86_400_000) * 86_400
const upstream: typeof fetch = async (url, init) => {
  const auth = new Headers(init?.headers).get('authorization')
  if (String(url).includes('/organization/costs')) {
    if (auth !== 'Bearer sk-admin-usage-read-only') return Response.json({}, { status: 403 })
    return Response.json({ data: [{ start_time: today, results: [{ amount: { value: 1.5 } }] }], has_more: false })
  }
  if (String(url).endsWith('/models')) return Response.json({}, { status: auth?.includes('rejected') ? 401 : 200 })
  const { transport } = JSON.parse(String(init?.body))
  return Response.json({ transport })
}
const local: Local = { key: '', admin: '', async save(keys) { Object.assign(local, keys) } }
const port = Number(process.env.FIXTURE_PORT || 4475)
const none = { google: undefined, password: '', key: '', admin: '' }
const apps = await Promise.all([
  gateway({ port, google: fakeGoogle(), key: 'synthetic-audio-only', admin: 'sk-admin-usage-read-only', upstream }),
  gateway({ ...none, port: port + 1, local, upstream }),
  gateway({ ...none, port: port + 2, key: 'synthetic-audio-only', password: 'correct-horse-battery-staple', upstream }),
])
console.log(apps[0]!.url)
process.once('SIGTERM', async () => { await Promise.all(apps.map(app => app.close())); process.exit(0) })
