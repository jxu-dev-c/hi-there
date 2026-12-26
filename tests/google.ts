import { generateKeyPair, SignJWT } from 'jose'
import type { Google } from '../server/google'

// Only the Google token endpoint and signing keys are replaced. Browser tests
// pass the nonce as their fake authorization code, with no test route in the app.
const signing = await generateKeyPair('RS256')
export function fakeGoogle(claims: object = {}): Google {
  return {
    email: 'owner@example.com', clientId: 'test-client', clientSecret: 'test-secret',
    keys: async () => signing.publicKey,
    exchange: async (_url, init) => {
      const nonce = (init?.body as URLSearchParams).get('code')
      const id_token = await new SignJWT({
        nonce, sub: '123', email: 'owner@example.com', email_verified: true,
        aud: 'test-client', iss: 'https://accounts.google.com', exp: Math.floor(Date.now() / 1000) + 300, ...claims,
      }).setProtectedHeader({ alg: 'RS256' }).setIssuedAt().sign(signing.privateKey)
      return Response.json({ id_token })
    },
  }
}
