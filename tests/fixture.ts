import { gateway } from '../server/gateway'
import { fakeGoogle } from './google'

// No API key or network access to OpenAI or Google.
const app = await gateway({
  port: 4475, google: fakeGoogle(), key: 'synthetic-audio-only',
  upstream: async (_url, init) => {
    const { transport } = JSON.parse(String(init?.body))
    return Response.json({ transport })
  },
})
console.log(app.url)
process.once('SIGTERM', async () => { await app.close(); process.exit(0) })
