import { gateway } from '../server/gateway'

// No API key or network access to OpenAI. Only the browser's OpenAI peer is mocked.
const app = await gateway({
  port: 4475, key: 'synthetic-audio-only',
  isOwner: req => !req.headers['x-fresh-browser'],
  upstream: async (_url, init) => {
    const { transport } = JSON.parse(String(init?.body))
    return Response.json({ transport })
  },
})
console.log(app.url)
process.once('SIGTERM', async () => { await app.close(); process.exit(0) })
