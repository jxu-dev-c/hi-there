// Opt-in production check. Keep redirects visible and never print OAuth URLs or cookies.
import assert from 'node:assert/strict'
import { test } from 'node:test'

for (const origin of ['https://hi-there-ashy.vercel.app', 'https://hi-there-pocket-jxu.vercel.app']) {
  test(`Google sign-in stays in the installed app's scope on ${origin}`, async () => {
    const get = async (path: string, expected = 200) => {
      const res = await fetch(origin + path, { redirect: 'manual', signal: AbortSignal.timeout(10_000) })
      assert.equal(res.status, expected, `${path} returned HTTP ${res.status}, expected ${expected}`)
      return res
    }
    const manifest = await (await get('/manifest.webmanifest')).json()
    assert.equal(manifest.display, 'standalone')
    assert.equal(new URL(manifest.scope, origin).href, origin + '/')
    assert.equal(new URL(manifest.start_url, origin).href, origin + '/')
    await get('/')
    assert.equal((await (await get('/api/status')).json()).login, true)

    const login = await get('/api/login', 303)
    const auth = new URL(login.headers.get('location')!)
    assert.equal(auth.origin, 'https://accounts.google.com')
    assert.equal(auth.searchParams.get('redirect_uri'), origin + '/api/callback')

    // A mismatched callback also returns a redirect, but to Google's OAuth error page.
    const google = await fetch(auth, { redirect: 'manual', signal: AbortSignal.timeout(10_000) })
    assert.equal(google.status, 302)
    const next = new URL(google.headers.get('location')!, auth)
    assert.equal(next.origin, auth.origin)
    assert.match(next.pathname, /\/(?:signin\/identifier|accountchooser)\/?$/i)
  })
}
