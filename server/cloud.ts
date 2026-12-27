import { randomUUID } from 'node:crypto'
import { sidelist, validConfig } from '../shared/protocol.js'
import type { Status } from '../shared/protocol.js'
import { negotiate, sdp } from '../shared/interpreter.js'
import { graceSeconds, permits, roomFor, saveRoom } from './credentials.js'
import { login, type Google } from './google.js'
import { minPassword, passwordLogin } from './password.js'
import { usage } from '../shared/usage.js'

export interface Ephemeral {
  get: (key: string) => Promise<unknown>
  set: (key: string, value: unknown, options: { ttl: number, name: string }) => Promise<void>
  delete: (key: string) => Promise<void>
}
type Options = {
  secret: string, key: string, admin?: string, cache: Ephemeral, upstream?: typeof fetch,
  google?: Google, password?: string,
}
function result(status: number, data?: object) {
  const headers = new Headers({ 'cache-control': 'private, no-store' })
  return data ? Response.json(data, { status, headers }) : new Response(null, { status, headers })
}
const failure = (status: number, code: string) => result(status, { code })
const validId = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f-]{36}$/.test(v)

export async function cloud(request: Request, opts: Options): Promise<Response> {
  const { cache, secret, key, admin, password } = opts
  const url = new URL(request.url)
  const op = url.searchParams.get('op') ?? url.pathname.split('/').pop()
  const ready = secret.length >= 32
  const google = ready && opts.google ? login(request, secret, opts.google) : undefined
  const simple = ready && !google && password && password.length >= minPassword ? passwordLogin(request, secret, password) : undefined
  const account = google ?? simple
  if (request.method === 'GET' && (op === 'login' || op === 'callback')) {
    if (!google) return failure(503, 'auth')
    return op === 'login' ? google.start() : google.callback()
  }
  const owner = await account?.authorized() ?? false
  if (op === 'status' && request.method === 'GET') {
    const status: Status = {
      login: google ? 'google' : simple ? 'password' : null,
      authorized: owner, configured: !!key, usage: !!admin,
    }
    return result(200, status)
  }
  if (op === 'usage' && request.method === 'GET') {
    if (!owner) return failure(401, 'auth')
    if (!admin) return failure(503, 'admin')
    const spend = await usage(admin, cache, opts.upstream).catch(() => 'unavailable' as const)
    return typeof spend === 'string' ? failure(502, spend) : result(200, spend)
  }
  if (request.method !== 'POST') return failure(405, 'invalid')
  if (request.headers.get('origin') !== url.origin) return failure(403, 'auth')
  if (!account) return failure(503, 'auth')
  if (op === 'logout') return account.logout()
  if (simple && op === 'login') {
    const body = await request.json().catch(() => undefined)
    return await simple.submit(body?.password) ?? failure(401, 'auth')
  }
  if (op !== 'room' && op !== 'rtc') return failure(404, 'invalid')
  if (!key) return failure(503, 'key')
  const auth = permits(secret)
  const max = 140_000
  if (Number(request.headers.get('content-length')) > max) return failure(413, 'invalid')
  const text = await request.text()
  if (!text || text.length > max) return failure(400, 'invalid')
  let body
  try { body = JSON.parse(text) } catch { return failure(400, 'invalid') }
  if (!body || typeof body !== 'object') return failure(400, 'invalid')

  const { grant, action } = body
  if (op === 'room') {
    if (action === 'create') {
      if (!owner) return failure(401, 'auth')
      if (!validConfig(body.config) || body.config.mode !== 'pocket') return failure(400, 'invalid')
      const ticket = randomUUID()
      const { pair, mode } = body.config
      const reverse = body.role === 'guest'
      await saveRoom(cache, ticket, { pair, mode, reverse, joined: false })
      return result(200, { ticket, pair, mode, grant: auth.grant(ticket, reverse ? 'guest' : 'host') })
    }
    if (action === 'join' && validId(body.ticket)) {
      const room = await roomFor(cache, body.ticket)
      if (!room || (room.joined && !room.until)) return failure(410, 'pairing')
      if (!room.joined) await saveRoom(cache, body.ticket, { ...room, joined: true })
      return result(200, { pair: room.pair, mode: room.mode, grant: auth.grant(body.ticket, room.reverse ? 'host' : 'guest') })
    }
    if (!auth.verify(grant)) return failure(403, 'pairing')
    if (action === 'disconnect') {
      await cache.delete('room:' + grant.room)
      return result(204)
    }
    if (action === 'finish') {
      const room = await roomFor(cache, grant.room)
      if (room?.joined && !room.until) {
        await saveRoom(cache, grant.room, { ...room, until: Date.now() + graceSeconds * 1000 })
      }
      return result(204)
    }
    return failure(403, 'pairing')
  }

  const paired = grant?.role === 'host' && grant.room === body.id && auth.verify(grant)
  // A peer can disconnect before the microphone's release request arrives.
  const lease = 'active-call'
  const holder = body.id
  if (action === 'release' && (paired || owner) && validId(holder)) {
    if (await cache.get(lease) === holder) await cache.delete(lease)
    return result(204)
  }
  const room = paired ? await roomFor(cache, holder) : undefined
  if (paired && !room?.joined) return failure(410, 'pairing')
  if (!owner && !room?.reverse) return failure(401, 'auth')
  if (action === 'start' && room && body.config?.mode !== room.mode) return failure(401, 'auth')
  if (action === 'start' && !room && body.config?.mode === 'pocket') return failure(410, 'pairing')
  if (room?.until && action === 'heartbeat') return failure(410, 'pairing')
  if (!validId(body.id)) return failure(400, 'invalid')
  // Short lease prevents accidental duplicate paid calls. Its TTL recovers if an
  // iPhone is killed before it can release the session. It is not an auth token.
  const active = await cache.get(lease)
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
    const replies = await Promise.all(sidelist.map(i => negotiate(key, body.config.pair, i, body.offers[i], opts.upstream)))
    const error = replies.find(r => r.error)?.error
    if (error) { await cache.delete(lease); return failure(502, error) }
    // Failed starts and rescanning a QR must not extend the grace period.
    if (room?.until) {
      const current = await roomFor(cache, holder)
      if (!current || current.until !== room.until) {
        await cache.delete(lease)
        return failure(410, 'pairing')
      }
      const { until, ...activeRoom } = current
      await saveRoom(cache, holder, { ...activeRoom, pair: body.config.pair })
    }
    return result(200, { answers: replies.map(r => r.answer) })
  } catch {
    await cache.delete(lease)
    return failure(502,'offline')
  }
}
