import { negotiate } from '../shared/interpreter'
import { sidelist } from '../shared/protocol'
import type { Status } from '../shared/protocol'
import { usage } from '../shared/usage'

const store = 'hi-there:keys'
type Keys = { key: string, admin: string }
function saved(): Keys {
  try {
    const { key, admin } = JSON.parse(localStorage.getItem(store) || '{}')
    return { key: String(key || ''), admin: String(admin || '') }
  } catch { return { key: '', admin: '' } /* Private storage may be unavailable. */ }
}
let keys: Keys | undefined
function save(next: Keys) {
  keys = next
  spend.clear()
  try {
    if (!next.key) return localStorage.removeItem(store)
    localStorage.setItem(store, JSON.stringify(next))
    void navigator.storage?.persist?.().catch(() => {})
  } catch { /* Memory only. */ }
}

const spend = /* @__PURE__ */ new Map<string, { until: number, value: unknown }>()
const cache = {
  async get(id: string) { const entry = spend.get(id); return entry && entry.until > Date.now() ? entry.value : undefined },
  async set(id: string, value: unknown, { ttl }: { ttl: number }) { spend.set(id, { until: Date.now() + ttl * 1000, value }) },
  async delete(id: string) { spend.delete(id) },
}

const ok = (data?: object) => data ? Response.json(data) : new Response(null, { status: 204 })
const failure = (code: string) => Response.json({ code }, { status: 400 })
const valid = (key: string) => /^sk-[\w-]{16,400}$/.test(key)

// Answers the same routes as server/cloud.ts, for one device and without pairing.
export async function standalone(path: string, init?: RequestInit): Promise<Response> {
  keys ??= saved()
  const body = typeof init?.body === 'string' ? JSON.parse(init.body) : {}
  switch (path) {
    case 'status':
      return ok({ login: 'local', authorized: !!keys.key, configured: !!keys.key, usage: !!keys.admin } satisfies Status)
    case 'logout':
      save({ key: '', admin: '' })
      return ok()
    case 'keys': {
      const { key = keys.key, admin = keys.admin }: Partial<Keys> = body
      if (!valid(key)) return failure('key')
      if (admin && !valid(admin)) return failure('admin')
      if (key !== keys.key) {
        // Restricted keys may not list models, so only a rejected key is an error.
        const res = await fetch('https://api.openai.com/v1/models', { headers: { Authorization: 'Bearer ' + key } })
        if (res.status === 401) return failure('key')
      }
      if (admin && admin !== keys.admin) {
        spend.clear()
        if (await usage(admin, cache) === 'admin') return failure('admin')
      }
      save({ key, admin })
      return ok()
    }
    case 'usage': {
      const result = await usage(keys.admin, cache)
      return typeof result === 'string' ? failure(result) : ok(result)
    }
    case 'rtc': {
      if (body.action !== 'start') return ok()
      const { key } = keys
      const replies = await Promise.all(sidelist.map(side => negotiate(key, body.config.pair, side, body.offers[side])))
      const error = replies.find(reply => reply.error)?.error
      return error ? failure(error) : ok({ answers: replies.map(reply => reply.answer) })
    }
  }
  return failure('invalid')
}
