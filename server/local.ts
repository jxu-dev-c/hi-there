// Entry point of the downloadable copy. Keys stay in a file on this computer.
import { chmodSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { gateway } from './gateway.js'
import type { Local } from './cloud.js'

const app = import.meta.dirname
const file = join(process.env.HI_THERE_HOME || join(app, '..'), 'config.json')
const local: Local = {
  key: '', admin: '',
  async save({ key, admin }) {
    const next = file + '.tmp'
    writeFileSync(next, JSON.stringify({ key, admin }), { mode: 0o600 })
    chmodSync(next, 0o600)
    renameSync(next, file)
    Object.assign(local, { key, admin })
  },
}
try {
  const { key, admin } = JSON.parse(readFileSync(file, 'utf8'))
  Object.assign(local, { key: String(key || ''), admin: String(admin || '') })
} catch { /* First start. */ }

const { url, close } = await gateway({ port: Number(process.env.PORT || 4317), root: join(app, 'dist'), local })
console.log('Hi There   ' + url)
for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, async () => {
  await close()
  process.exit(0)
})
