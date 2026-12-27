import type { Usage } from './protocol.js'
import type { Ephemeral } from '../server/cloud.js'

const DAY = 86_400
const usageDays = 180

// OpenAI publishes organization spend, but no prepaid balance. The browser subtracts
// this spend from a balance the owner copied from the Billing page.
// https://developers.openai.com/api/reference/resources/admin/subresources/organization/subresources/usage/methods/costs
export async function usage(admin: string, cache: Ephemeral, upstream: typeof fetch = fetch): Promise<Usage | 'admin' | 'unavailable'> {
  const saved = await cache.get('usage') as Usage | undefined
  if (saved) return saved
  const today = Math.floor(Date.now() / 1000 / DAY) * DAY
  const query = new URLSearchParams({ start_time: String(today - (usageDays - 1) * DAY), limit: String(usageDays) })
  const days: Usage['days'] = []
  for (let page = 0; page < 5; page++) {
    const res = await upstream('https://api.openai.com/v1/organization/costs?' + query, {
      headers: { Authorization: 'Bearer ' + admin }, signal: AbortSignal.timeout(12_000),
    })
    if (res.status === 401 || res.status === 403) return 'admin'
    if (!res.ok) return 'unavailable'
    const body = await res.json()
    for (const { start_time, results } of body.data) {
      const cost = results.reduce((sum: number, r: { amount?: { value?: number | string } }) => sum + Number(r.amount?.value ?? 0), 0)
      if (!Number.isFinite(cost)) return 'unavailable'
      if (cost) days.push({ start: start_time, cost })
    }
    if (!body.has_more) {
      const result = { today, days }
      await cache.set('usage', result, { ttl: 60, name: 'organization spend' })
      return result
    }
    query.set('page', body.next_page)
  }
  // A partial total would overstate the remaining credit.
  return 'unavailable'
}
