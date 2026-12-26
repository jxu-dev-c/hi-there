import { mkdirSync, writeFileSync, chmodSync } from 'node:fs'
import { resolve } from 'node:path'
import QRCode from 'qrcode'

const base = new URL(process.argv[2] || 'https://hi-there-ashy.vercel.app')
if (base.protocol !== 'https:' || base.pathname !== '/' || base.username || base.password || base.search || base.hash) {
  throw new Error('Pass the HTTPS origin of your own production deployment')
}
mkdirSync('.local', { recursive: true })
const url = base.origin + '/'
const image = await QRCode.toBuffer(url, { margin: 4, width: 680, errorCorrectionLevel: 'M' })
const file = resolve('.local/Hi-There-iPhone.png')
const html = resolve('.local/Hi-There-access.html')
writeFileSync(file, image, { mode: 0o600 })
writeFileSync(html, `<!doctype html><html lang="zh-CN"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer">
<title>Hi There · 我的主手机</title>
<style>
body{margin:0;min-height:100vh;display:grid;place-items:center;background:#f3f6fc;color:#141f37;font:16px/1.6 -apple-system,system-ui,sans-serif}
main{width:min(400px,81vw);padding:30px;background:white;text-align:center;border-radius:30px;box-shadow:0 8px 40px #15377311}
h1,p{margin:0}p{color:#536178;margin:10px 0}img{width:min(315px,100%);margin:auto;display:block}strong{display:block;font-size:25px;letter-spacing:4px}a{color:#155ed5}small{font-size:13px;color:#566782}
</style>
<main><h1>Hi There</h1><p>扫码打开应用，使用 Google 账号登录。</p>
<a href="${url}" rel="noreferrer"><img src="data:image/png;base64,${image.toString('base64')}" alt="应用二维码">打开 Hi There</a>
<p>用 iPhone 相机扫码，在 Safari 中打开。</p>
<small>口袋同传请用自己的另一台设备扫描配对码。<br>只有一台手机时，可选择「仅看字幕」。</small></main></html>`,{mode:0o600})
for (const path of [file,html]) chmodSync(path,0o600)
console.log('Public app QR and link saved in .local.')
