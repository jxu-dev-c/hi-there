// Assemble the downloadable local copy: app, bundled server and the official
// Node.js runtime for each platform. Run after `npm run build`.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmodSync, cpSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { build } from 'vite'

const out = 'release'
const all = ['darwin-arm64', 'darwin-x64', 'win-x64']
const wanted = process.argv.slice(2)
const platforms = wanted.length ? wanted : all
if (!platforms.every(p => all.includes(p))) throw Error('Platforms: ' + all.join(', '))
rmSync(out, { recursive: true, force: true })
mkdirSync(out)

await build({
  configFile: false, publicDir: false, logLevel: 'warn', ssr: { noExternal: true },
  build: { ssr: 'server/local.ts', outDir: out + '/server', target: 'node24', rollupOptions: { output: { entryFileNames: 'server.mjs' } } },
})

const base = 'https://nodejs.org/dist/' + process.version + '/'
async function get(path) {
  const res = await fetch(base + path, { signal: AbortSignal.timeout(120_000) })
  if (!res.ok) throw Error(path + ' returned HTTP ' + res.status)
  return Buffer.from(await res.arrayBuffer())
}
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex')
const sums = new Map((await get('SHASUMS256.txt')).toString().trim().split('\n').map(line => line.split(/\s+/).reverse()))

const assets = await Promise.all(platforms.map(async platform => {
  const windows = platform.startsWith('win')
  const file = windows ? platform + '/node.exe' : `node-${process.version}-${platform}.tar.gz`
  const bytes = await get(file)
  if (sha256(bytes) !== sums.get(file)) throw Error('Checksum mismatch: ' + file)
  const app = `${out}/${platform}/app`
  mkdirSync(app, { recursive: true })
  cpSync('dist', app + '/dist', { recursive: true })
  cpSync(out + '/server/server.mjs', app + '/server.mjs')
  if (windows) writeFileSync(app + '/node.exe', bytes)
  else {
    const inner = `node-${process.version}-${platform}/bin/node`
    writeFileSync(`${out}/${platform}/node.tar.gz`, bytes)
    execFileSync('tar', ['-xzf', `${out}/${platform}/node.tar.gz`, '-C', `${out}/${platform}`, inner])
    renameSync(`${out}/${platform}/${inner}`, app + '/node')
    chmodSync(app + '/node', 0o755)
  }
  const name = `hi-there-${platform}.tar.gz`
  execFileSync('tar', ['-czf', `${out}/${name}`, '-C', `${out}/${platform}`, 'app'])
  rmSync(`${out}/${platform}`, { recursive: true })
  return name
}))
rmSync(out + '/server', { recursive: true })
for (const name of ['install.sh', 'install.ps1']) cpSync('scripts/' + name, `${out}/${name}`)
writeFileSync(out + '/SHA256SUMS', assets.map(name => `${sha256(readFileSync(`${out}/${name}`))}  ${name}\n`).join(''))
console.log('Packaged ' + assets.join(', ') + ' with Node.js ' + process.version)
