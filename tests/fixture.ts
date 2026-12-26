// A separate test entry point with no access to .env.local or the external API.
// Exercise the same broker, audio transport, PWA, and lifecycle as production.
import { WebSocketServer, WebSocket } from 'ws'
import { gateway } from '../server/gateway'
import type { AddressInfo } from 'node:net'
import { once } from 'node:events'

const service = new WebSocketServer({ host: '127.0.0.1', port: 0 })
await once(service, 'listening')
const port = (service.address() as AddressInfo).port
service.on('connection', socket => {
  let n = 0, left = false
  const send = (event: unknown) => socket.send(JSON.stringify(event))
  socket.on('message', data => {
    const event = JSON.parse(data.toString())
    if (event.type === 'session.start') {
      left = event.session.audio.output.voice === 'bailin'
      send({ type: 'session.started', session: { model: event.session.model } })
    }
    if (event.type === 'session.input_audio.append') {
      n++
      if (n === 1) send({ type: 'session.input_transcript.delta', delta: '请问，机场首班车几点出发？', start_ms: 0, end_ms: 80 })
      if (n === 3 || n === 7 || n === 12) {
        const text = left ? ['第一班火车', '七点半发车。', '你可以在车站买票。'] : ['What time', ' is the first train', ' to the airport?']
        send({ type: 'session.output_transcript.delta', delta: text[[3, 7, 12].indexOf(n)], start_ms: n * 40, end_ms: n * 40 + 140 })
      }
      const pcm = Buffer.alloc(1920)
      for (let i = 0; i < 960; i++) pcm.writeInt16LE(Math.round(300 * Math.sin(2 * Math.PI * i / (left ? 60 : 48))), i*2)
      send({ type: 'session.output_audio.delta', delta: pcm.toString('base64') })
    }
    if (event.type === 'session.close') send({ type: 'session.closed' })
  })
})
const app = await gateway({ port: 4475, configured: true, testPairing: true, connect: () => new WebSocket('ws://127.0.0.1:' + port) })
console.log(app.url)
process.once('SIGTERM', async () => { await app.close(); service.close(); process.exit(0) })
