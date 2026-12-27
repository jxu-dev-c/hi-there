import { createHash, timingSafeEqual } from 'node:crypto'
import { cookies, sessionSeconds } from './session.js'

// Sign-in for a self-hosted copy without a Google OAuth client. `npm run deploy`
// generates the password. Short ones are refused: there is no attempt counter,
// so guessing has to be infeasible.
export const minPassword = 20
const digest = (value: string) => createHash('sha256').update(value).digest()

export function passwordLogin(request: Request, secret: string, password: string) {
  // A new password also ends every existing session.
  const { cookie, sign, read } = cookies(request, secret, 'password-' + digest(password).toString('base64url'))
  const reply = (session: string) => new Response(null, {
    status: 204, headers: { 'cache-control': 'private, no-store', 'set-cookie': session },
  })
  return {
    async authorized() { return !!await read('session') },
    logout: () => reply(cookie('session')),
    async submit(attempt: unknown) {
      if (typeof attempt !== 'string' || !timingSafeEqual(digest(attempt.trim()), digest(password))) return
      return reply(cookie('session', await sign('session', {}, sessionSeconds), sessionSeconds))
    },
  }
}
