import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { cloud } from '../server/cloud'
import { memoryCache } from '../server/gateway'
import { fakeGoogle } from './google'

const origin = 'https://app.example'
const opts = { secret: randomUUID(), key: 'test-key', cache: memoryCache(), google: fakeGoogle() }
const get = (path: string, cookie = '', google = opts.google) =>
  cloud(new Request(origin + '/api/' + path, { headers: { cookie } }), { ...opts, google })

test('Google code flow binds state, nonce and PKCE to this browser, then issues a 90-day session', async t => {
  const start = await get('login')
  const url = new URL(start.headers.get('location')!)
  assert.equal(url.origin, 'https://accounts.google.com')
  assert.equal(url.searchParams.get('scope'), 'openid email')
  assert.equal(url.searchParams.get('redirect_uri'), origin + '/api/callback')
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256')
  assert.ok(!url.href.includes(opts.google.email) && !url.href.includes(opts.google.clientSecret))
  const cookie = start.headers.get('set-cookie')!.split(';')[0]!
  const route = 'callback?state=' + url.searchParams.get('state') + '&code=' + url.searchParams.get('nonce')
  const fail = async (path: string, header: string) => {
    const response = await get(path, header)
    assert.equal(response.headers.get('location'), '/#login=failed')
    assert.ok(!response.headers.get('set-cookie')?.includes('hi-session'))
  }
  await fail(route, '')
  await fail('callback?state=wrong&code=x', cookie)
  await fail(route + '&error=access_denied', cookie)
  const response = await get(route, cookie, { ...opts.google, exchange: async (endpoint, init) => {
    const body = init?.body as URLSearchParams
    assert.equal(endpoint, 'https://oauth2.googleapis.com/token')
    assert.equal(body.get('redirect_uri'), url.searchParams.get('redirect_uri'))
    assert.equal(body.get('client_secret'), opts.google.clientSecret)
    assert.equal(createHash('sha256').update(body.get('code_verifier')!).digest('base64url'), url.searchParams.get('code_challenge'))
    return opts.google.exchange!(endpoint, init)
  } })
  assert.equal(response.headers.get('location'), '/')
  const [clear, session] = response.headers.getSetCookie()
  assert.match(clear!, /hi-flow=; Path=\/; Max-Age=0/)
  assert.match(session!, /^__Host-hi-session=.*Max-Age=7776000; Secure; HttpOnly; SameSite=Lax/)
  const header = session!.split(';')[0]!
  const authorized = async (token: string, google = opts.google) => (await (await get('status', token, google)).json()).authorized
  assert.equal(await authorized(header), true)
  const otherOrigin = 'https://other.example'
  const other = await cloud(new Request(otherOrigin + '/api/status', { headers: { cookie: header } }), opts)
  assert.equal((await other.json()).authorized, false)
  assert.equal(await authorized(header + 'x'), false)
  assert.equal(await authorized(header, { ...opts.google, email: 'changed@example.com' }), false)
  assert.equal(await authorized(cookie), false)
  const now = Date.now()
  t.mock.timers.enable({ apis: ['Date'], now: now + 89 * 86400_000 })
  assert.equal(await authorized(header), true)
  await fail(route, cookie)
  t.mock.timers.tick(86400_000)
  assert.equal(await authorized(header), false)
})

test('reject other accounts, unverified emails and invalid Google ID tokens', async () => {
  const start = await get('login')
  const params = new URL(start.headers.get('location')!).searchParams
  const cookie = start.headers.get('set-cookie')!.split(';')[0]!
  const path = 'callback?state=' + params.get('state') + '&code=' + params.get('nonce')
  for (const claims of [{ email: 'other@example.com' }, { email_verified: false }, { nonce: 'wrong' },
    { iss: 'elsewhere' }, { aud: 'another-client' }, { azp: 'another-client' }, { exp: 1 }]) {
    const response = await get(path, cookie, fakeGoogle(claims))
    assert.equal(response.headers.get('location'), 'email' in claims || 'email_verified' in claims ? '/#login=denied' : '/#login=failed')
    assert.ok(!response.headers.get('set-cookie')?.includes('hi-session'))
  }
  const bad = await get(path, cookie, { ...fakeGoogle(), exchange: async () => Response.json({ id_token: 'unsigned' }) })
  assert.equal(bad.headers.get('location'), '/#login=failed')
})

test('missing Google configuration fails closed', async () => {
  const res = await cloud(new Request(origin + '/api/login'), { ...opts, google: undefined })
  assert.equal(res.status, 503)
  const rtc = new Request(origin + '/api/rtc', { method: 'POST', headers: { origin }, body: '{}' })
  assert.equal((await cloud(rtc, { ...opts, google: undefined })).status, 503)
})
