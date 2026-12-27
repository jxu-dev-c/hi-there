import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { cloud, type Local } from '../server/cloud'
import { memoryCache } from '../server/gateway'
import { problem } from '../server/interpreter'
import { usage } from '../server/usage'
import { anchorAt, monthSpend, remaining } from '../src/balance'

const DAY = 86_400
const bucket = (start_time: number, ...values: (number | string)[]) => ({ start_time, results: values.map(value => ({ amount: { value } })) })

test('organization spend covers 180 days across pages and is cached briefly', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 26, 15) })
  const today = Date.UTC(2026, 11, 26) / 1000
  const calls: URL[] = []
  const upstream: typeof fetch = async (input, init) => {
    const url = new URL(String(input))
    calls.push(url)
    assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer admin')
    return Response.json(url.searchParams.has('page')
      ? { data: [bucket(today, 0.25, '0.5')], has_more: false, next_page: null }
      : { data: [bucket(today - DAY, 2), bucket(today - 2 * DAY)], has_more: true, next_page: 'next' })
  }
  const cache = memoryCache()
  const expected = { today, days: [{ start: today - DAY, cost: 2 }, { start: today, cost: 0.75 }] }
  assert.deepEqual(await usage('admin', cache, upstream), expected)
  assert.deepEqual(await usage('admin', cache, upstream), expected)
  assert.equal(calls.length, 2)
  assert.equal(calls[0]!.searchParams.get('start_time'), String(today - 179 * DAY))
  assert.equal(calls[1]!.searchParams.get('page'), 'next')
  t.mock.timers.tick(61_000)
  await usage('admin', cache, upstream)
  assert.equal(calls.length, 4)
})

test('spend failures and endless pages never look like a zero cost', async () => {
  const run = (body: object, status = 200) => usage('admin', memoryCache(), async () => Response.json(body, { status }))
  assert.equal(await run({}, 401), 'admin')
  assert.equal(await run({}, 403), 'admin')
  assert.equal(await run({}, 500), 'unavailable')
  assert.equal(await run({ data: [], has_more: true, next_page: 'again' }), 'unavailable')
  assert.equal(await run({ data: [bucket(0, 'n/a')], has_more: false }), 'unavailable')
})

test('the balance falls only by spend after it was entered', () => {
  const today = Date.UTC(2026, 11, 2) / 1000
  const before = { today, days: [{ start: today - 5 * DAY, cost: 9 }, { start: today - DAY, cost: 3 }, { start: today, cost: 1 }] }
  assert.equal(monthSpend(before), 4)
  const anchor = anchorAt(before, 20)
  assert.equal(remaining(before, anchor), 20)
  const later = { today: today + DAY, days: [...before.days.slice(0, 2), { start: today, cost: 2.5 }, { start: today + DAY, cost: 4 }] }
  assert.equal(remaining(later, anchor), 14.5)
  assert.equal(remaining({ ...later, days: [{ start: today + DAY, cost: 99 }] }, anchor), 0)
})

test('exhausted credit and spend limits are reported as quota, not a rate limit', () => {
  for (const code of ['credit_balance_exhausted', 'project_spend_limit_exceeded', 'organization_spend_limit_exceeded', 'insufficient_quota']) {
    assert.equal(problem(429, code), 'quota')
  }
  assert.equal(problem(429, 'rate_limit_exceeded'), 'limit')
})

const origin = 'https://app.example'
const call = (opts: Partial<Parameters<typeof cloud>[1]>, method: string, path: string, body?: object, cookie = '', from = origin) =>
  cloud(new Request(origin + '/api/' + path, { method, headers: { origin: from, cookie }, body: body && JSON.stringify(body) }),
    { secret: 's'.repeat(32), key: 'k', cache: memoryCache(), ...opts })

test('a password copy issues sessions, refuses weak passwords and revokes sessions on change', async () => {
  const opts = { password: randomUUID(), admin: 'admin', upstream: async () => Response.json({ data: [], has_more: false }) }
  const status = async (o: object, cookie = '') => (await call(o, 'GET', 'status', undefined, cookie)).json()
  assert.deepEqual(await status(opts), { login: 'password', authorized: false, configured: true, usage: true })
  assert.equal((await status({ ...opts, password: 'short' })).login, null)
  assert.equal((await status({ ...opts, secret: 'short' })).login, null)
  assert.equal((await call(opts, 'GET', 'login')).status, 503)
  for (const password of ['wrong', '', undefined, 5]) assert.equal((await call(opts, 'POST', 'login', { password })).status, 401)
  assert.equal((await call(opts, 'POST', 'login', { password: opts.password }, '', 'https://elsewhere.example')).status, 403)
  const res = await call(opts, 'POST', 'login', { password: opts.password })
  assert.equal(res.status, 204)
  const cookie = res.headers.get('set-cookie')!
  assert.match(cookie, /^__Host-hi-session=.*Max-Age=7776000; Secure; HttpOnly; SameSite=Lax/)
  assert.equal((await status(opts, cookie)).authorized, true)
  assert.equal((await status({ ...opts, password: randomUUID() }, cookie)).authorized, false)
  assert.equal((await call(opts, 'GET', 'usage')).status, 401)
  assert.equal((await call(opts, 'GET', 'usage', undefined, cookie)).status, 200)
  assert.equal((await call({ ...opts, admin: '' }, 'GET', 'usage', undefined, cookie)).status, 503)
  // Keys can only be stored by a local copy.
  assert.equal((await call(opts, 'POST', 'keys', { key: 'sk-0123456789abcdefghij' }, cookie)).status, 404)
})

test('a local copy checks keys before saving and forgets them on request', async () => {
  const local: Local = { key: '', admin: '', async save(keys) { Object.assign(local, keys) } }
  const upstream: typeof fetch = async (url, init) => {
    const auth = new Headers(init?.headers).get('authorization')!
    if (String(url).endsWith('/models')) return Response.json({}, { status: auth.includes('rejected') ? 401 : 403 })
    return Response.json({ data: [], has_more: false }, { status: auth.includes('admin') ? 200 : 403 })
  }
  const post = (body: object, from = origin) => call({ local, upstream }, 'POST', 'keys', body, '', from)
  const key = 'sk-proj-0123456789abcdef', admin = 'sk-admin-0123456789abcdef'
  assert.equal((await post({ key }, 'https://elsewhere.example')).status, 403)
  for (const bad of ['', 'pk-0123456789abcdefghij', 'sk-rejected-0123456789abcdef']) assert.deepEqual(await (await post({ key: bad })).json(), { code: 'key' })
  assert.equal(local.key, '')
  assert.equal((await post({ key })).status, 204)
  assert.deepEqual(await (await post({ admin: 'sk-proj-without-access-to-usage' })).json(), { code: 'admin' })
  assert.equal((await post({ admin })).status, 204)
  assert.deepEqual([local.key, local.admin], [key, admin])
  assert.equal((await call({ local, upstream }, 'POST', 'logout')).status, 204)
  assert.deepEqual([local.key, local.admin], ['', ''])
})
