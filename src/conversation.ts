import { validConfig } from '../shared/protocol'
import type { Config, Side, Update } from '../shared/protocol'
import type { Levels } from './audio'

export interface Preferences extends Config {
  volumes: Levels
  face: boolean
  awake: boolean
  mic: string
}
export const defaults: Preferences = {
  pair: ['zh', 'en'], mode: 'stereo', volumes: [0.85, 0.85], face: false, awake: true, mic: '',
}
export function readPreferences(): Preferences {
  try {
    const p = JSON.parse(localStorage.getItem('hi-there:preferences') || 'null') as Preferences
    if (validConfig(p) && typeof p.face === 'boolean' && typeof p.awake === 'boolean'
      && typeof p.mic === 'string' && Array.isArray(p.volumes) && p.volumes.length === 2
      && p.volumes.every(n => typeof n === 'number' && n >= 0 && n <= 1)) return p
  } catch { /* Private browsing can deny persistent storage. */ }
  return defaults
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
