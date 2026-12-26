import { createHash, randomBytes } from 'node:crypto'
import { createRemoteJWKSet, jwtVerify, SignJWT, type JWTVerifyGetKey } from 'jose'

export interface Google {
  clientId: string
  clientSecret: string
  email: string
  exchange?: typeof fetch
  keys?: JWTVerifyGetKey
}

export function googleConfig(): Google | undefined {
  const clientId = process.env.GOOGLE_CLIENT_ID?.trim()
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim()
  const email = process.env.GOOGLE_OWNER_EMAIL?.trim().toLowerCase()
  if (clientId && clientSecret && email) return { clientId, clientSecret, email }
}

const keys = createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'))
const sessionSeconds = 90 * 24 * 3600
const flowSeconds = 600
const random = () => randomBytes(32).toString('base64url')

export function login(request: Request, secret: string, google: Google) {
  const { origin, searchParams, protocol } = new URL(request.url)
  const redirect = origin + '/api/callback'
  const secure = protocol === 'https:'
  const key = Buffer.from(secret)
  const name = (kind: string) => (secure ? '__Host-' : '') + 'hi-' + kind
  const cookie = (kind: string, token = '', age = 0) =>
    name(kind) + '=' + token + '; Path=/; Max-Age=' + age + (secure ? '; Secure' : '') + '; HttpOnly; SameSite=Lax'
  const headers = new Headers({ 'cache-control': 'private, no-store', 'referrer-policy': 'no-referrer' })
  function sign(kind: string, claims: Record<string, string>, seconds: number) {
    return new SignJWT(claims).setProtectedHeader({ alg: 'HS256' })
      .setIssuer(origin).setAudience(google.clientId + ':' + kind)
      .setIssuedAt().setExpirationTime(Math.floor(Date.now() / 1000) + seconds).sign(key)
  }
  async function read(kind: string) {
    const prefix = name(kind) + '='
    const token = request.headers.get('cookie')?.split(/;\s*/).find(c => c.startsWith(prefix))?.slice(prefix.length)
    if (!token) return
    try {
      return (await jwtVerify(token, key, {
        algorithms: ['HS256'], issuer: origin, audience: google.clientId + ':' + kind, requiredClaims: ['exp'],
      })).payload
    } catch { return }
  }
  const go = (location: string) => {
    headers.set('location', location)
    return new Response(null, { status: 303, headers })
  }
  return {
    async authorized() {
      return (await read('session'))?.email === google.email
    },
    logout() {
      headers.append('set-cookie', cookie('session'))
      headers.append('set-cookie', cookie('flow'))
      return new Response(null, { status: 204, headers })
    },
    async start() {
      const state = random(), nonce = random(), verifier = random()
      const flow = await sign('flow', { state, nonce, verifier }, flowSeconds)
      headers.append('set-cookie', cookie('flow', flow, flowSeconds))
      const params = new URLSearchParams({
        client_id: google.clientId, redirect_uri: redirect, response_type: 'code',
        scope: 'openid email', prompt: 'select_account', state, nonce,
        code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256',
      })
      return go('https://accounts.google.com/o/oauth2/v2/auth?' + params)
    },
    async callback() {
      const flow = await read('flow')
      const code = searchParams.get('code')
      const failed = '/#login=failed'
      if (!flow || !flow.state || flow.state !== searchParams.get('state') || typeof flow.verifier !== 'string') return go(failed)
      headers.append('set-cookie', cookie('flow'))
      if (!code || searchParams.has('error')) return go(failed)
      try {
        const response = await (google.exchange ?? fetch)('https://oauth2.googleapis.com/token', {
          method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10_000),
          body: new URLSearchParams({
            grant_type: 'authorization_code', code, redirect_uri: redirect, code_verifier: flow.verifier,
            client_id: google.clientId, client_secret: google.clientSecret,
          }),
        })
        if (!response.ok) return go(failed)
        const { id_token } = await response.json()
        const { payload } = await jwtVerify(id_token, google.keys ?? keys, {
          algorithms: ['RS256'], issuer: ['accounts.google.com', 'https://accounts.google.com'],
          audience: google.clientId, requiredClaims: ['exp', 'sub', 'iat', 'nonce'],
        })
        if (!payload.sub || payload.nonce !== flow.nonce || (payload.azp !== undefined && payload.azp !== google.clientId)) return go(failed)
        if (payload.email_verified !== true || typeof payload.email !== 'string' ||
            payload.email.toLowerCase() !== google.email) return go('/#login=denied')
        // Keep only our own session. Neither Google token is needed again.
        const session = await sign('session', { sub: payload.sub, email: google.email }, sessionSeconds)
        headers.append('set-cookie', cookie('session', session, sessionSeconds))
        return go('/')
      } catch { return go(failed) }
    },
  }
}
