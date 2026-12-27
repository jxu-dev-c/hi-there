// One command to put your own copy on Vercel, and the same command to update it.
// Runs on plain Node.js, before `npm ci`. Set OPENAI_API_KEY to skip the prompt.
import { spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createInterface } from 'node:readline/promises'
import { Writable } from 'node:stream'

const windows = process.platform === 'win32'
const link = '.vercel/project.json'
const fail = message => { console.error('\n' + message); process.exit(1) }

// Values only travel through stdin, never through arguments or files.
function vercel(args, { input, read = false, optional = false } = {}) {
  const { status, stdout } = spawnSync('npx', ['--yes', 'vercel@latest', ...args], {
    input, encoding: 'utf8', shell: windows,
    stdio: [input === undefined ? 'inherit' : 'pipe', read ? 'pipe' : 'inherit', optional ? 'ignore' : 'inherit'],
  })
  if (status && !optional) fail('Vercel 命令未成功：vercel ' + args.slice(0, 2).join(' ') + '。解决上面的问题后，重新运行即可继续。')
  return status ? undefined : (stdout ?? '')
}
async function secret(question) {
  if (!process.stdin.isTTY) return ''
  process.stdout.write(question)
  const input = createInterface({ input: process.stdin, output: new Writable({ write: (_c, _e, done) => done() }), terminal: true })
  const value = await input.question('')
  input.close()
  console.log()
  return value.trim()
}

const [name = 'hi-there-' + randomBytes(3).toString('hex')] = process.argv.slice(2)
if (!/^[a-z0-9][a-z0-9-]{0,60}$/.test(name)) fail('项目名只能使用小写字母、数字和连字符。')

if (vercel(['whoami'], { read: true, optional: true }) === undefined) vercel(['login'])
if (!existsSync(link)) {
  console.log('\n正在创建 Vercel 项目 ' + name)
  // Creating it first means a name that is already in use stops here.
  vercel(['project', 'create', name])
  vercel(['link', '--yes', '--project', name])
}

const { envs } = JSON.parse(vercel(['env', 'list', '--environment', 'production', '--json'], { read: true }))
const saved = new Set(envs.map(env => env.key))
const add = {}
if (!saved.has('OPENAI_API_KEY')) {
  add.OPENAI_API_KEY = process.env.OPENAI_API_KEY?.trim()
    || await secret('\nOpenAI API 密钥（https://platform.openai.com/api-keys，输入时不显示）：')
  if (!/^sk-[\w-]{16,}$/.test(add.OPENAI_API_KEY)) fail('密钥应以 sk- 开头。请重新运行。')
}
if (!saved.has('OPENAI_ADMIN_KEY')) {
  const admin = process.env.OPENAI_ADMIN_KEY?.trim()
    || (add.OPENAI_API_KEY ? await secret('Admin Key，用于显示 API 余额（可选，直接回车跳过）：') : '')
  if (admin) add.OPENAI_ADMIN_KEY = admin
}
if (!saved.has('HI_THERE_SECRET')) add.HI_THERE_SECRET = randomBytes(32).toString('hex')
if (!saved.has('HI_THERE_PASSWORD') && !saved.has('GOOGLE_CLIENT_ID')) {
  add.HI_THERE_PASSWORD = randomBytes(15).toString('hex').match(/.{5}/g).join('-')
}
if (Object.keys(add).length) {
  vercel(['env', 'set', '--file', '-', '--environment', 'production', '--type', 'secret'],
    { input: Object.entries(add).map(([key, value]) => key + '=' + value + '\n').join('') })
}

// Print this before deploying: Vercel cannot show it again.
if (add.HI_THERE_PASSWORD) console.log('\n访问密码（只显示一次，请保存到密码管理器）：\n\n  ' + add.HI_THERE_PASSWORD + '\n')

const deployment = JSON.parse(vercel(['deploy', '--prod', '--yes', '--json'], { read: true }))
const { projectId } = JSON.parse(readFileSync(link, 'utf8'))
const url = productionUrl(deployment, projectId)
mkdirSync('.local', { recursive: true })
if (!existsSync('.local/site')) writeFileSync('.local/site', url + '\n')
console.log('\n部署完成：' + url)
console.log('在手机上打开，登录后添加到主屏幕。更新时运行 git pull && npm run deploy。')

function productionUrl({ deployment }) {
  const { targets } = JSON.parse(vercel(['api', '/v9/projects/' + projectId, '--raw'], { read: true }))
  const [host = new URL(deployment.url).host] = targets?.production?.alias ?? []
  return 'https://' + host
}
