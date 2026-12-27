import { jwtVerify, SignJWT } from 'jose'

export const sessionSeconds = 90 * 24 * 3600

// Signed, HttpOnly cookies scoped to this origin and one login configuration.
export function cookies(request: Request, secret: string, audience: string) {
  const { origin, protocol } = new URL(request.url)
  const secure = protocol === 'https:'
  const key = Buffer.from(secret)
  const name = (kind: string) => (secure ? '__Host-' : '') + 'hi-' + kind
  return {
    cookie: (kind: string, token = '', age = 0) =>
      name(kind) + '=' + token + '; Path=/; Max-Age=' + age + (secure ? '; Secure' : '') + '; HttpOnly; SameSite=Lax',
    sign(kind: string, claims: Record<string, string>, seconds: number) {
      return new SignJWT(claims).setProtectedHeader({ alg: 'HS256' })
        .setIssuer(origin).setAudience(audience + ':' + kind)
        .setIssuedAt().setExpirationTime(Math.floor(Date.now() / 1000) + seconds).sign(key)
    },
    async read(kind: string) {
      const prefix = name(kind) + '='
      const token = request.headers.get('cookie')?.split(/;\s*/).find(c => c.startsWith(prefix))?.slice(prefix.length)
      if (!token) return
      try {
        return (await jwtVerify(token, key, {
          algorithms: ['HS256'], issuer: origin, audience: audience + ':' + kind, requiredClaims: ['exp'],
        })).payload
      } catch { return }
    },
  }
}
