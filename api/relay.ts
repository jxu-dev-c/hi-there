import { getCache, upgradeWebSocket } from '@vercel/functions'
import { createRelay } from '../server/relay.js'

const attach = createRelay()
export default {
  async fetch(request: Request) {
    const secret = process.env.HI_THERE_SECRET
    if (!secret || request.headers.get('origin') !== new URL(request.url).origin) return new Response(null, { status: 403 })
    if (request.headers.get('upgrade')?.toLowerCase() !== 'websocket') return new Response(null, { status: 426 })
    const cache = getCache({ namespace: 'hi-there-relay' })
    return upgradeWebSocket(socket => attach(socket, secret, cache), { maxPayload: 8192 })
  },
}
