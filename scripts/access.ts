// Run on the owner's machine. The output grants spending access and stays
// in the gitignored directory. The OpenAI key is never used to make this QR.
import { readFileSync, writeFileSync, chmodSync } from 'node:fs'
import { resolve } from 'node:path'
import QRCode from 'qrcode'
import { permits, DAY } from '../server/credentials'

const base = new URL(process.argv[2] || 'https://hi-there-ashy.vercel.app')
if (base.protocol !== 'https:' || base.pathname !== '/' || base.username || base.password || base.search || base.hash) {
  throw new Error('Pass the HTTPS origin of your own production deployment')
}
const auth = permits(readFileSync('.local/cloud-issuer', 'utf8').trim())
const token = auth.issue('activate', DAY)
const url = base.origin + '/#activate=' + token
const image = await QRCode.toBuffer(url, { margin: 4, width: 680, errorCorrectionLevel: 'M' })
const file = resolve('.local/Hi-There-iPhone.png')
const html = resolve('.local/Hi-There-access.html')
const date = new Date(Date.now() + DAY*1000).toLocaleString('zh-CN',{hour12:false})
writeFileSync(file, image, { mode: 0o600 })
writeFileSync(html, `<!doctype html><html lang="zh-CN"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer">
<title>Hi There · 我的主手机</title>
<style>
body{margin:0;min-height:100vh;display:grid;place-items:center;background:#f3f6fc;color:#141f37;font:16px/1.6 -apple-system,system-ui,sans-serif}
main{width:min(400px,81vw);padding:30px;background:white;text-align:center;border-radius:30px;box-shadow:0 8px 40px #15377311}
h1,p{margin:0}p{color:#536178;margin:10px 0}img{width:min(315px,100%);margin:auto;display:block}strong{display:block;font-size:25px;letter-spacing:4px}a{color:#155ed5}small{font-size:13px;color:#566782}
</style>
<main><h1>Hi There</h1><p>仅供你的主手机扫码，切勿转发。</p>
<a href="${url}" rel="noreferrer"><img src="data:image/png;base64,${image.toString('base64')}" alt="授权二维码">打开并授权这台设备</a>
<p>直接打开 <a href="${base.origin}">${base.host}</a> 也可以输入测试码</p>
<strong>${auth.pin().slice(0,4)} ${auth.pin().slice(4)}</strong>
<p><small>二维码有效至 ${date}（本机时间）<br>配对成功后本设备授权 30 天</small></p>
<small>给对方看应用里「双机收听」的二维码。<br>对方扫码即可加入，无需测试码。</small></main></html>`,{mode:0o600})
for (const path of [file,html]) chmodSync(path,0o600)
console.log('Owner QR and private access page created in .local. Valid until ' + date)
