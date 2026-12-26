import { createHmac, timingSafeEqual } from 'node:crypto'
import type { Grant } from '../shared/relay.js'

// A relay grant can survive socket rotation, but never opens another room or a paid call.
export function permits(secret: string) {
  const sign = (role: Grant['role'], room: string, expires: number) =>
    createHmac('sha256', secret).update('relay:' + role + ':' + room + ':' + expires).digest('base64url')
  return {
    grant(room: string, role: Grant['role']): Grant {
      const expires = Date.now() + 12 * 3600_000
      return { room, role, expires, proof: sign(role, room, expires) }
    },
    verify(g: Grant) {
      if (!g || (g.role !== 'host' && g.role !== 'guest') || typeof g.room !== 'string' ||
          g.room.length !== 36 || !Number.isSafeInteger(g.expires) || g.expires <= Date.now() ||
          typeof g.proof !== 'string') return false
      const proof = Buffer.from(g.proof)
      const expected = Buffer.from(sign(g.role, g.room, g.expires))
      return proof.length === expected.length && timingSafeEqual(proof, expected)
    },
  }
}
