import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { gateway } from './gateway.ts'

process.umask(0o077)
if (existsSync('.env.local')) process.loadEnvFile('.env.local')
const dev = process.argv.includes('--dev')
const ios = process.argv.includes('--ios')
const port = Number(process.env.PORT || 4317)
if (!Number.isInteger(port) || port < 1024 || port >= 65535) throw new Error('Invalid PORT')
if (!dev && !existsSync('dist/index.html')) throw new Error('请先执行 npm run build。')
const vite = dev ? await (await import('vite')).createServer({
  server: { middlewareMode: true, hmr: false, fs: { deny: ['.env', '.env.*', '**/.local/**', '**/.git/**', '*.{crt,pem,key}'] } },
  appType: 'spa',
}) : undefined
const configured = !!process.env.OPENAI_API_KEY
const server = await gateway({ port, vite, ios, configured })
console.log('Hi There   ' + server.url)
if (!configured) console.warn('尚未配置 OPENAI_API_KEY，可先进行本地试听。')
if (ios) console.log('iPhone 配对与安装   ' + server.url + '/setup')
if (ios && process.argv.includes('--open') && process.platform === 'darwin') {
  execFile('open', [server.url + '/setup'], () => {})
}
for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, async () => {
  await server.close()
  process.exit(0)
})
