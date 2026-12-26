import { execFileSync } from 'node:child_process'
import { X509Certificate } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync, mkdtempSync, rmSync, chmodSync } from 'node:fs'
import { networkInterfaces } from 'node:os'
import { isIPv4 } from 'node:net'
import { resolve } from 'node:path'
import QRCode from 'qrcode'

export function lanAddress() {
  const candidates = Object.entries(networkInterfaces())
    .sort(([a], [b]) => Number(b === 'en0') - Number(a === 'en0'))
    .flatMap(([, entries]) => entries ?? [])
    .filter(x => x.family === 'IPv4' && !x.internal && /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(x.address))
  const ip = process.env.LAN_IP ?? candidates[0]?.address
  if (!ip || !isIPv4(ip)) throw new Error('未找到局域网 IPv4 地址，请连接 Wi-Fi 或设置 LAN_IP。')
  return ip
}

export function credentials(ip: string) {
  if (process.env.TLS_CERT && process.env.TLS_KEY) {
    return { cert: readFileSync(process.env.TLS_CERT), key: readFileSync(process.env.TLS_KEY), ca: undefined }
  }
  if (!isIPv4(ip)) throw new Error('LAN_IP must be IPv4')
  const dir = resolve('.local', 'tls-' + ip)
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const pem = dir + '/server.pem'
  const key = dir + '/server.key'
  const root = dir + '/Hi-There.cer'
  if (!existsSync(pem) || !existsSync(key) || !existsSync(root)
    || Date.parse(new X509Certificate(readFileSync(pem)).validTo) < Date.now() + 86400_000) {
    const temp = mkdtempSync(dir + '/sign-')
    const ssl = (...args: string[]) => execFileSync('openssl', args, { cwd: temp, stdio: 'pipe' })
    try {
      // Create exactly one leaf. No root signing key is retained or installed on the Mac.
      writeFileSync(temp + '/cert.cnf', `[req]
distinguished_name=dn
[dn]
[ca]
basicConstraints=critical,CA:TRUE,pathlen:0
keyUsage=critical,keyCertSign,cRLSign
subjectKeyIdentifier=hash
[server]
basicConstraints=critical,CA:FALSE
keyUsage=critical,digitalSignature,keyEncipherment
extendedKeyUsage=serverAuth
authorityKeyIdentifier=keyid,issuer
subjectAltName=IP:${ip}
`)
      ssl('req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-sha256', '-days', '90', '-subj',
        '/CN=Hi There Local ' + ip, '-config', 'cert.cnf', '-extensions', 'ca', '-keyout', 'sign.key', '-out', 'ca.pem')
      ssl('req', '-new', '-newkey', 'rsa:2048', '-nodes', '-sha256', '-subj', '/CN=' + ip,
        '-config', 'cert.cnf', '-keyout', key, '-out', 'leaf.csr')
      chmodSync(key, 0o600)
      ssl('x509', '-req', '-in', 'leaf.csr', '-CA', 'ca.pem', '-CAkey', 'sign.key', '-CAcreateserial',
        '-out', pem, '-days', '89', '-sha256', '-extfile', 'cert.cnf', '-extensions', 'server')
      ssl('x509', '-in', 'ca.pem', '-outform', 'der', '-out', root)
      ssl('verify', '-CAfile', 'ca.pem', '-verify_ip', ip, pem)
    } finally { rmSync(temp, { recursive: true, force: true }) }
  }
  return { key: readFileSync(key), cert: readFileSync(pem), ca: new X509Certificate(readFileSync(root)) }
}

export async function setupPage(url: string, pin: string, ca?: X509Certificate, download?: string) {
  const qr = async (text: string) => QRCode.toDataURL(text, { width: 420, margin: 2 })
  return `<!doctype html><html lang="zh-CN"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="referrer" content="no-referrer"><title>Hi There · 连接 iPhone</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#f4f6fb;color:#161e32;font:16px/1.6 -apple-system,BlinkMacSystemFont,sans-serif}
main{max-width:860px;padding:40px 20px;margin:auto}h1,h2,p{margin:0}h1{letter-spacing:-1px;font-size:32px}
p{color:#536178;margin:8px 0}h2{font-size:21px}section{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,325px),1fr));gap:16px;margin:32px 0}
article{background:white;padding:24px;border:1px solid #e1e7f1;border-radius:24px}img{margin:14px auto;width:195px;max-width:100%;display:block}
code{word-break:break-all;font-size:12px;display:block}strong{font-size:32px;letter-spacing:5px;display:block;color:#1764d7;font-variant-numeric:tabular-nums}small{color:#677386}a{color:#175ad3}
</style><main><h1>Hi There · 连接 iPhone</h1><p>两台设备连同一个 Wi-Fi，保持这台 Mac 唤醒。仅在可信网络中设置。</p>
<section>${ca && download ? `<article><h2>1　启用本地 HTTPS</h2><img alt="下载这台 Mac 的本地证书" src="${await qr(download)}">
<p>用 iPhone 扫码下载，或将<a href="http://localhost:${new URL(url).port}/Hi-There.cer">本地证书</a>隔空投送给自己。在「设置 → 已下载描述文件」查看证书详情，先核对 SHA-256 指纹。</p>
<code>${ca.fingerprint256}</code>
<p>确认一致再安装。打开「设置 → 通用 → 关于本机 → 证书信任设置」，仅信任上面核对过的 Hi There Local。</p></article>` : ''}
<article><h2>${ca ? '2　' : ''}打开同传</h2><img alt="打开 iPhone 应用" src="${await qr(url)}">
<p>用 Safari 打开 <b>${url}</b>。首次开始时，在主手机上输入本机配对码。</p>
<strong>${pin.slice(0, 4)} ${pin.slice(4)}</strong><small>仅供本人使用。请勿把配对码给收听者。</small>
<p>点击 Safari 的「共享 → 添加到主屏幕」，打开「作为网页 App 打开」，再轻点「添加」。</p>
<p>第二部手机只需${ca ? '先完成第 1 步，再' : ''}扫描应用内的双机收听码。</p></article></section>
<p>配对只授权本机翻译。请勿向他人分享本页。停止服务请在终端按 Control + C。</p>
${ca ? '<small>此证书只用于你的本地测试，签发后已删除根私钥。停用后可在「设置 → 通用 → VPN 与设备管理」移除此描述文件。IP 地址更换或证书到期时需重新设置。</small>' : ''}
</main></html>`
}
