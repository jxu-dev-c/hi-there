import { randomUUID } from 'node:crypto'
import { sidelist, validConfig } from '../shared/protocol.js'
import type { Pair, Side } from '../shared/protocol.js'
import { settings, problem } from './interpreter.js'
import { cookie, permits } from './credentials.js'

export interface Ephemeral {
  get: (key: string) => Promise<unknown>
  set: (key: string, value: unknown, options: { ttl: number, name: string }) => Promise<void>
  delete: (key: string) => Promise<void>
}
type Options = { secret: string, key: string, cache: Ephemeral, upstream?: typeof fetch }
function result(status: number, data?: object, token?: string) {
  const headers = new Headers({ 'cache-control': 'private, no-store' })
  if (token) headers.set('set-cookie', cookie + '=' + token + '; Path=/; Max-Age=31536000; Secure; HttpOnly; SameSite=Strict')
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
  const owner = configured && token === auth.owner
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
    return text === auth.access ? result(204, undefined, auth.owner) : failure(401, 'auth')
  }
  let body
  try { body = JSON.parse(text) } catch { return failure(400, 'invalid') }
  if (!body || typeof body !== 'object') return failure(400, 'invalid')

  if (op === 'room') {
    if (body.action === 'create' && validConfig(body.config) && body.config.mode !== 'text') {
      if (!owner && (body.config.mode !== 'pocket' || !['host', 'guest'].includes(body.role))) return failure(403, 'auth')
      const ticket = randomUUID()
      const room = randomUUID()
      const { pair, mode } = body.config
      const reverse = mode === 'pocket' && body.role === 'guest'
      // A fresh browser can display a QR. Keep the pickup key off the QR
      // and withhold both relay grants until one device proves ownership.
      const pickup = owner ? undefined : randomUUID()
      await cache.set('invite:' + ticket, { room, pair, mode, reverse, pickup }, { ttl: 180, name: 'earpiece invitation' })
      if (pickup) return result(200, { ticket, pair, mode, pickup })
      return result(200, { ticket, pair, mode, authorizeMic: reverse, grant: auth.grant(room, reverse ? 'guest' : 'host') })
    }
    if (body.action === 'claim' && validId(body.pickup)) {
      const key = 'pickup:' + body.pickup
      const access = await cache.get(key)
      if (!access || typeof access !== 'object') return result(204)
      await cache.delete(key)
      return result(200, access)
    }
    // Only the owner on the pocket device can enable the other microphone.
    // The QR alone never authorizes a paid call or issues an owner cookie.
    if (owner && body.grant?.role === 'guest' && auth.verify(body.grant)) {
      const permission = 'pocket:' + body.grant.room
      if (body.action === 'allow') {
        await cache.set(permission, true, { ttl: 300, name: 'temporary pocket permission' })
        return result(204)
      }
      if (body.action === 'revoke') {
        await cache.delete(permission)
        return result(204)
      }
    }
    if (body.action !== 'join' || !validId(body.ticket)) {
      return failure(403,'pairing')
    }
    const invitation = 'invite:' + body.ticket
    const invite = await cache.get(invitation) as { room: string, pair: Pair, mode?: 'pair' | 'pocket', reverse?: boolean, pickup?: string } | null
    if (!invite) return failure(410, 'pairing')
    if (invite.pickup && !owner) return failure(403, 'pocketAuth')
    await cache.delete(invitation)
    const { room, pair, reverse, pickup } = invite
    const mode = invite.mode ?? 'pair'
    if (pickup) {
      await cache.set('pickup:' + pickup, { mode, pair, grant: auth.grant(room, reverse ? 'guest' : 'host') },
        { ttl: 25, name: 'approved pocket pairing' })
    }
    return result(200, { mode, pair, authorizeMic: !!pickup && !reverse, grant: auth.grant(room, reverse ? 'host' : 'guest') })
  }

  if (op !== 'rtc') return failure(404,'invalid')
  if (!owner) {
    const { grant, action, id } = body
    if (grant?.role !== 'host' || !auth.verify(grant) || grant.room !== id
      || (action === 'start' && body.config?.mode !== 'pocket')
      || (action !== 'release' && !await cache.get('pocket:' + id))) return failure(401,'auth')
  }
  if (!validId(body.id)) return failure(400, 'invalid')
  // Short lease prevents accidental duplicate paid calls. Its TTL recovers if an
  // iPhone is killed before it can release the session. It is not an auth token.
  const lease = 'active-call'
  const holder = body.id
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
