import type { Usage } from '../shared/protocol'

// OpenAI has no balance endpoint. Remember what the Billing page showed and how much
// of that UTC day was already spent, because costs are reported in whole days.
export interface Anchor { balance: number, day: number, spent: number }
const key = 'hi-there:credit'
export const perMinute = 0.1

export const spentSince = (usage: Usage, day: number) =>
  usage.days.reduce((sum, d) => d.start >= day ? sum + d.cost : sum, 0)

export function monthSpend(usage: Usage) {
  const now = new Date(usage.today * 1000)
  return spentSince(usage, Date.UTC(now.getUTCFullYear(), now.getUTCMonth()) / 1000)
}

export const anchorAt = (usage: Usage, balance: number): Anchor =>
  ({ balance, day: usage.today, spent: spentSince(usage, usage.today) })

export function remaining(usage: Usage, anchor: Anchor) {
  const used = Math.max(0, spentSince(usage, anchor.day) - anchor.spent)
  return Math.max(0, anchor.balance - used)
}

export function readAnchor(today: number): Anchor | undefined {
  try {
    const a: Anchor = JSON.parse(localStorage.getItem(key) || 'null')
    // The server reports 180 days. An older starting point would miss some spend.
    if (a && a.balance > 0 && Number.isFinite(a.spent) && a.day <= today && today - a.day < 179 * 86_400) return a
  } catch { /* Storage may be unavailable or malformed. */ }
}
export function saveAnchor(anchor: Anchor) {
  try { localStorage.setItem(key, JSON.stringify(anchor)) } catch { /* Memory only. */ }
}
