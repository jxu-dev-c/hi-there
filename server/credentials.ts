import type { Grant } from '../shared/relay.js'
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'

export const DAY = 86400
type Purpose = 'activate' | 'owner' | 'room'
export const cookie = '__Host-hi-owner'
const now = () => Math.floor(Date.now() / 1000)

function equal(a: string, b: string) {
  const x = Buffer.from(a)
  const y = Buffer.from(b)
  return x.length === y.length && timingSafeEqual(x, y)
}

export function permits(secret: string) {
  const sign = (context: string) => createHmac('sha256', secret).update(context).digest('base64url')
  const pin = (day = Math.floor(now() / DAY)) => {
    const bytes = createHmac('sha256', secret).update('pin:' + day).digest()
    return String(bytes.readUInt32BE() % 100_000_000).padStart(8, '0')
  }
  return {
    issue(purpose: Purpose, ttl: number) {
      const token = (now() + ttl).toString(36) + '.' + randomBytes(12).toString('base64url')
      return token + '.' + sign(purpose + ':' + token)
    },
    valid(purpose: Purpose, token?: string) {
      if (!token || !/^[a-z0-9]{1,10}\.[\w-]{16}\.[\w-]{43}$/.test(token)) return false
      const [expiry, nonce, mac] = token.split('.')
      return parseInt(expiry!, 36) > now() && equal(mac!, sign(purpose + ':' + expiry + '.' + nonce))
    },
    grant(room: string, role: Grant['role']): Grant {
      const until = now() + 7200
      return { room, role, until, proof: sign('relay:' + room + ':' + role + ':' + until) }
    },
    verify(grant: Grant) {
      return !!grant && /^[a-zA-Z0-9_-]{43}$/.test(grant.room) &&
        (grant.role === 'host' || grant.role === 'guest') && Number.isInteger(grant.until)
        && grant.until > now() && typeof grant.proof === 'string' &&
        equal(grant.proof, sign('relay:' + grant.room + ':' + grant.role + ':' + grant.until))
    },
    pin,
    acceptsPin(value: string) {
      return /^\d{8}$/.test(value) && (equal(pin(), value) || equal(pin(Math.floor(now() / DAY) - 1), value))
    },
    id: (v: string) => sign('cache:' + v),
  }
}
