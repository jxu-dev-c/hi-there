import { existsSync } from 'node:fs'
import { gateway } from './gateway.js'

if (existsSync('.env.local')) process.loadEnvFile('.env.local')
const dev = process.argv.includes('--dev')
const port = Number(process.env.PORT || 4317)
if (!dev && !existsSync('dist/index.html')) throw new Error('请先执行 npm run build。')
const vite = dev ? await (await import('vite')).createServer({
  server: { middlewareMode: true, hmr: false, fs: { deny: ['.env', '.env.*', '**/.local/**', '**/.git/**', '*.{crt,pem,key}'] } },
}) : undefined
const server = await gateway({ port, vite })
console.log('Hi There   ' + server.url)
if (!process.env.OPENAI_API_KEY) console.warn('本地未配置 OpenAI。可使用 Vercel 上的正式版，或先试听声道。')
for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, async () => {
  await server.close()
  process.exit(0)
})
