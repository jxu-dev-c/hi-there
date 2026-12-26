import { createHmac } from 'node:crypto'
import type { Grant } from '../shared/relay.js'
import type { Pair } from '../shared/protocol.js'
import type { Ephemeral } from './cloud.js'

export type Room = { mode: 'pocket', pair: Pair, reverse: boolean, joined: boolean, until?: number }
export const graceSeconds = 120

// The same room controls QR entry, reconnects and the paired microphone.
export async function roomFor(cache: Ephemeral, id: string) {
  const room = await cache.get('room:' + id) as Room | undefined
  if (room?.mode === 'pocket' && (!room.until || Date.now() < room.until)) return room
}
export function saveRoom(cache: Ephemeral, id: string, room: Room) {
  // Active rooms refresh on WebSocket rotation. A finished room never renews on a reconnect.
  const ttl = room.until ? graceSeconds : room.joined ? 600 : 180
  return cache.set('room:' + id, room, { ttl, name: 'paired devices' })
}

export function permits(secret: string) {
  const sign = (room: string, role: Grant['role']) =>
    createHmac('sha256', secret).update('relay:' + role + ':' + room).digest('base64url')
  return {
    grant(room: string, role: Grant['role']): Grant {
      return { room, role, proof: sign(room, role) }
    },
    verify(g: Grant) {
      return !!g && (g.role === 'host' || g.role === 'guest') && typeof g.room === 'string' &&
        g.room.length === 36 && g.proof === sign(g.room, g.role)
    },
  }
}
