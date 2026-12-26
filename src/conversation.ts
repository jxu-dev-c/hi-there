import { validConfig } from '../shared/protocol'
import type { Config, Side, Update } from '../shared/protocol'

export interface Preferences extends Config {
  volume: number
  awake: boolean
}
export const defaults: Preferences = {
  pair: ['zh', 'en'], mode: 'pair', volume: 0.85, awake: true,
}
export function readPreferences(): Preferences {
  try {
    const key = 'hi-there:preferences'
    const stored = localStorage.getItem(key)
    if (!stored) return defaults
    const p = JSON.parse(stored)
    const config = { pair: p.pair, mode: p.mode === 'text' || p.mode === 'pocket' ? p.mode : 'pair' }
    if (!validConfig(config)) return defaults
    const volume = p.volume ?? (p.mode === 'pair' ? p.volumes?.[0] : undefined)
    const prefs = {
      ...config,
      volume: typeof volume === 'number' && volume >= 0 && volume <= 1 ? volume : defaults.volume,
      awake: typeof p.awake === 'boolean' ? p.awake : defaults.awake,
    }
    // Preserve the language pair across upgrades, dropping obsolete settings.
    if (p.mode !== config.mode || !('volume' in p)) {
      try { localStorage.setItem(key, JSON.stringify(prefs)) } catch { /* Memory only. */ }
    }
    return prefs
  } catch { return defaults }
}

export type Line = {
  side: Side | 'mic'
  text: string
  start: number
  end: number
  elapsed: number
  run: number
}
export function appendText(
  lines: Line[], event: Extract<Update, { type: 'caption' | 'source' }>, run: number, elapsed: number,
): Line[] {
  const { side, delta, start, end } = event
  const idx = lines.findLastIndex(line => line.side === side)
  const prev = lines[idx]
  // Live emits fragments, not turns. Keep each side's timing and whitespace intact,
  // even when a fragment from the other speaker arrives in between.
  const split = !prev || prev.run !== run || start - prev.end > 1700
    || (/[.!?。！？…]["”’)]?\s*$/u.test(prev.text) && (start - prev.end >= 400 || prev.text.length > 72))
    || (prev.text.length > 260 && /[\s,，。]/u.test(delta))
  if (split) {
    if (!delta.trim()) return lines
    const line = { side, text: delta.trimStart(), start, end, run, elapsed }
    return [...lines.slice(-499), line]
  }
  const next = lines.slice()
  next[idx] = { ...prev, text: prev.text + delta, end }
  return next
}

export function duration(seconds: number) {
  const hh = Math.floor(seconds / 3600)
  return [...(hh ? [hh] : []), Math.floor(seconds / 60) % 60, seconds % 60]
    .map(n => String(n).padStart(2, '0')).join(':')
}
