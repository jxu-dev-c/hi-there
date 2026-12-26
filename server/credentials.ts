import { createHmac } from 'node:crypto'
import type { Grant } from '../shared/relay.js'

export const cookie = '__Host-hi-owner'

// The private QR is a reusable owner shortcut. Guests only get a temporary room
// invitation; neither link carries the OpenAI key.
export function permits(secret: string) {
  const sign = (value: string) => createHmac('sha256', secret).update(value).digest('base64url')
  return {
    access: sign('open'),
    owner: sign('browser'),
    grant(room: string, role: Grant['role']): Grant {
      return { room, role, proof: sign(role + ':' + room) }
    },
    verify(g: Grant) {
      return !!g && (g.role === 'host' || g.role === 'guest') && typeof g.room === 'string' &&
        g.room.length === 36 && g.proof === sign(g.role + ':' + g.room)
    },
  }
}
