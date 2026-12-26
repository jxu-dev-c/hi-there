import { sidelist, validConfig } from '../shared/protocol.js'
import type { Pair, Side } from '../shared/protocol.js'
import { settings, problem } from './interpreter.js'
import { cookie, DAY, permits } from './credentials.js'

export interface Ephemeral {
  get: (key: string) => Promise<unknown>
  set: (key: string, value: unknown, options: { ttl: number, name: string }) => Promise<void>
  delete: (key: string) => Promise<void>
}
type Options = { secret: string, key: string, cache: Ephemeral, upstream?: typeof fetch }
function result(status: number, data?: object, token?: string) {
  const headers = new Headers({ 'cache-control': 'private, no-store' })
  if (token) headers.set('set-cookie', cookie + '=' + token + '; Path=/; Max-Age=' + 30*DAY + '; Secure; HttpOnly; SameSite=Strict')
  return data ? Response.json(data, { status, headers }) : new Response(null, { status, headers })
}
const failure = (status: number, code: string) => result(status, { code })
const sdp = (v: unknown): v is string => typeof v === 'string' && v.length < 65_536 && v.startsWith('v=0') && !/^m=video/m.test(v)
const validId = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f-]{36}$/.test(v)

async function negotiate(opts: Options, pair: Pair, side: Side, offer: string) {
  const config = settings(pair, side)
  // Instant Connect prepares an SDP answer. OpenAI only starts inference after ICE
  // connects, so a failed second request does not leave the first side running.
  const res = await (opts.upstream || fetch)('https://api.openai.com/v1/live/connections', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + opts.key, 'content-type': 'application/json' },
    body: JSON.stringify({
      transport: { type: 'webrtc', sdp: offer },
      session: { ...config, audio: { output: config.audio.output } },
    }),
    signal: AbortSignal.timeout(12_000),
  })
  const body = await res.json()
  if (!res.ok || !sdp(body.transport?.sdp)) return { error: problem(res.status, body.error?.code) }
  return { answer: body.transport.sdp as string }
}

export async function cloud(request: Request, opts: Options): Promise<Response> {
  const { cache, secret, key } = opts
  const url = new URL(request.url)
  const op = url.searchParams.get('op') ?? url.pathname.split('/').pop()
  const configured = !!key && secret.length >= 32
  const auth = permits(secret)
  const token = request.headers.get('cookie')?.split(/;\s*/).find(c => c.startsWith(cookie + '='))?.slice(cookie.length + 1)
  const owner = configured && auth.valid('owner', token)
  if (op === 'status' && request.method === 'GET') {
    return result(200, { transport: 'webrtc', configured, authorized: owner, local: false, pairing: true })
  }
  if (request.method !== 'POST') return failure(405, 'invalid')
  if (!configured) return failure(503, 'key')
  if (request.headers.get('origin') !== url.origin) return failure(403, 'auth')
  const max = op === 'pair' ? 180 : 140_000
  if (Number(request.headers.get('content-length')) > max) return failure(413, 'invalid')
  const text = await request.text()
  if (!text || text.length > max) return failure(400, 'invalid')
  if (op === 'pair') {
    if (!auth.valid('activate', text)) {
      const ip = request.headers.get('x-vercel-forwarded-for') || request.headers.get('x-real-ip') || 'local'
      const k = 'attempt:' + auth.id(ip + ':' + Math.floor(Date.now() / 60_000))
      const n = Number(await cache.get(k) || 0)
      if (n >= 5) return failure(429, 'limit')
      if (!auth.acceptsPin(text)) {
        await cache.set(k, n + 1, { ttl: 65, name: 'login attempts' })
        return failure(401, 'auth')
      }
    }
    return result(204, undefined, auth.issue('owner', 30*DAY))
  }
  let body
  try { body = JSON.parse(text) } catch { return failure(400, 'invalid') }
  if (!body || typeof body !== 'object') return failure(400, 'invalid')

  if (op === 'room') {
    // This cache holds signaling descriptions only. Audio and transcript data
    // travel directly on the browser-to-browser connection.
    if (body.action === 'create' && owner && validConfig(body.config) && sdp(body.offer)) {
      const ticket = auth.issue('room', 180)
      await cache.set('offer:' + auth.id(ticket), { offer: body.offer, pair: body.config.pair, owner: auth.id(token!) },
        { ttl: 180, name: 'earpiece invitation' })
      return result(200, { ticket })
    }
    if (typeof body.ticket !== 'string' || !auth.valid('room', body.ticket)) return failure(403,'pairing')
    const id = auth.id(body.ticket)
    const offer = await cache.get('offer:' + id) as { offer: string, pair: Pair, owner: string } | null
    if (!offer) return failure(410, 'pairing')
    const a = 'answer:' + id
    if (body.action === 'answer' && owner && offer.owner === auth.id(token!)) {
      const answer = await cache.get(a)
      if (!answer) return result(202, { waiting: true })
      await Promise.all([cache.delete('offer:' + id), cache.delete(a)])
      return result(200, { answer })
    }
    if (await cache.get(a)) return failure(410,'pairing')
    if (body.action === 'join') return result(200, { offer: offer.offer, pair: offer.pair })
    if (body.action === 'respond' && sdp(body.answer)) {
      await cache.set(a, body.answer, { ttl: 60, name: 'earpiece answer' })
      return result(200, { ok: true })
    }
    return failure(400,'invalid')
  }

  if (op !== 'rtc') return failure(404,'invalid')
  if (!owner) return failure(401,'auth')
  if (!validId(body.id)) return failure(400, 'invalid')
  // Short lease prevents accidental duplicate paid calls. Its TTL recovers if an
  // iPhone is killed before it can release the session. It is not an auth token.
  const lease = 'active-call'
  const holder = auth.id(token! + '/' + body.id)
  const active = await cache.get(lease)
  if (body.action === 'release') {
    if (active === holder) await cache.delete(lease)
    return result(204)
  }
  if (active && active !== holder) return failure(409, 'busy')
  const renew = () => cache.set(lease, holder, { ttl: 42, name: 'call in progress' })
  if (body.action === 'heartbeat') {
    await renew()
    return result(204)
  }
  if (body.action !== 'start' || !validConfig(body.config) || !Array.isArray(body.offers)
    || body.offers.length !== 2 || !body.offers.every((v: unknown) => sdp(v) && /^m=audio /m.test(v))) {
    return failure(400, 'invalid')
  }
  await renew()
  try {
    const replies = await Promise.all(sidelist.map(i => negotiate(opts, body.config.pair, i, body.offers[i])))
    const error = replies.find(r => r.error)?.error
    if (error) { await cache.delete(lease); return failure(502, error) }
    return result(200, { answers: replies.map(r => r.answer) })
  } catch {
    await cache.delete(lease)
    return failure(502,'offline')
  }
}
