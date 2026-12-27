export const languages = {
  zh: { name: '中文', local: '中文', spoken: 'Mandarin Chinese', voice: 'bailin', tag: 'zh-Hans' },
  en: { name: '英语', local: 'English', spoken: 'English', voice: 'gleam', tag: 'en' },
  ja: { name: '日语', local: '日本語', spoken: 'Japanese', voice: 'harema', tag: 'ja' },
  ko: { name: '韩语', local: '한국어', spoken: 'Korean', voice: 'noeul', tag: 'ko' },
  fr: { name: '法语', local: 'Français', spoken: 'French', voice: 'brise', tag: 'fr' },
  es: { name: '西班牙语', local: 'Español', spoken: 'Spanish', voice: 'senda', tag: 'es' },
  de: { name: '德语', local: 'Deutsch', spoken: 'German', voice: 'nuri', tag: 'de' },
  it: { name: '意大利语', local: 'Italiano', spoken: 'Italian', voice: 'marin', tag: 'it' },
  pt: { name: '葡萄牙语', local: 'Português', spoken: 'Brazilian Portuguese', voice: 'bossa', tag: 'pt-BR' },
  hi: { name: '印地语', local: 'हिन्दी', spoken: 'Hindi', voice: 'nira', tag: 'hi' },
  ar: { name: '阿拉伯语', local: 'العربية', spoken: 'Arabic', voice: 'yomna', tag: 'ar' },
  tr: { name: '土耳其语', local: 'Türkçe', spoken: 'Turkish', voice: 'yaz', tag: 'tr' },
} as const

export type Language = keyof typeof languages
export const codes = Object.keys(languages) as Language[]
export const isLanguage = (value: unknown): value is Language =>
  typeof value === 'string' && Object.hasOwn(languages, value)

export const MODEL = 'gpt-live-1.2'
export const RATE = 24_000
export const FRAME_SAMPLES = 960 // 40 ms, mono, little-endian PCM16
export const modes = ['pocket', 'text'] as const
export type Mode = typeof modes[number]
export type DeviceRole = 'host' | 'guest'
export type Side = 0 | 1
// Language order is always [me, them], regardless of which device plays it.
export const listenerSide = 0
export const hostSide = 1
export type Pair = [Language, Language]
export const sidelist = [0, 1] as const
export type Config = { pair: Pair, mode: Mode }
export const validConfig = (value: unknown): value is Config => {
  const x = value as Partial<Config> | null
  return !!x && modes.includes(x.mode as Mode) && Array.isArray(x.pair)
    && x.pair.length === 2 && x.pair.every(isLanguage) && x.pair[0] !== x.pair[1]
}

export type Problem = 'key' | 'quota' | 'limit' | 'offline' | 'unavailable' | 'slow' | 'expired'
  | 'busy' | 'missingPeer' | 'invalid' | 'idle' | 'pairing' | 'permission' | 'mic' | 'insecure' | 'audio'
  | 'hidden' | 'interrupted' | 'auth'
export type Update =
  | { type: 'invite', url: string, qr: string }
  | { type: 'paired', pair: Pair, role: DeviceRole }
  | { type: 'ready', pair: Pair }
  | { type: 'headphones' | 'recheck' | 'standby' | 'away' | 'check' | 'paused' | 'connecting' | 'ended' }
  | { type: 'caption', side: Side, delta: string, start: number, end: number }
  | { type: 'source', side: 'mic', delta: string, start: number, end: number }
  | { type: 'error', code: Problem }

// How this copy recognizes its owner. The web edition ('local') keeps the visitor's key on their device.
export type Status = { login: 'google' | 'password' | 'local' | null, authorized: boolean, configured: boolean, usage: boolean }
// Organization spend in US dollars by UTC day, omitting days without spend.
export type Usage = { today: number, days: { start: number, cost: number }[] }
