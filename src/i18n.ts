import { useSyncExternalStore } from 'react'
import { codes, isLanguage, languages } from '../shared/protocol'
import type { Language } from '../shared/protocol'
import ar from './locales/ar'
import de from './locales/de'
import en from './locales/en'
import es from './locales/es'
import fr from './locales/fr'
import hi from './locales/hi'
import it from './locales/it'
import ja from './locales/ja'
import ko from './locales/ko'
import pt from './locales/pt'
import tr from './locales/tr'
import zh from './locales/zh'

export type Copy = typeof zh
// Keys that hold plain text, for messages that are chosen before they are shown.
export type Text = { [K in keyof Copy]: Copy[K] extends string ? K : never }[keyof Copy]
// The app speaks the same languages as the interpreter.
export const copies: Record<Language, Copy> = { zh, en, ja, ko, fr, es, de, it, pt, hi, ar, tr }

const key = 'hi-there:language'
const listeners = new Set<() => void>()

// The first supported language this person prefers, or English.
export function preferred(tags: readonly string[]): Language {
  return tags.map(tag => tag.toLowerCase().split('-')[0]).find(isLanguage) ?? 'en'
}
function initial(): Language {
  try {
    const saved = localStorage.getItem(key)
    if (isLanguage(saved)) return saved
  } catch { /* Private storage may be unavailable. */ }
  return preferred(navigator.languages)
}
let current = initial()
export const locale = () => current

function apply() {
  const root = document.documentElement
  root.lang = languages[current].tag
  root.dir = current === 'ar' ? 'rtl' : 'ltr'
  document.title = 'Hi There · ' + copies[current].tagline
}
if (typeof document !== 'undefined') apply()

export function setLocale(next: Language) {
  current = next
  try { localStorage.setItem(key, next) } catch { /* Memory only. */ }
  apply()
  for (const listener of listeners) listener()
}
export function onLocale(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}
export const useLocale = () => useSyncExternalStore(onLocale, locale)
export const useCopy = () => copies[useLocale()]

// Own name first, then the name in the app language: "日本語 · Japanese".
export function languageNames(locale: Language) {
  const names = new Intl.DisplayNames(languages[locale].tag, { type: 'language' })
  return codes.map(code => {
    const { local, tag } = languages[code]
    const name = names.of(code) ?? local
    return { code, tag, name, label: code === locale || name.toLowerCase() === local.toLowerCase() ? local : local + ' · ' + name }
  })
}

export function talkTime(minutes: number, locale: Language) {
  const format = (value: number, unit: 'hour' | 'minute') =>
    new Intl.NumberFormat(languages[locale].tag, { style: 'unit', unit, unitDisplay: 'long' }).format(value)
  const hours = Math.floor(minutes / 60)
  return (hours ? format(hours, 'hour') + ' ' : '') + format(Math.floor(minutes % 60), 'minute')
}
