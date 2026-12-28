import { ChevronDown, Globe } from 'lucide-react'
import { languages } from '../shared/protocol'
import type { Language } from '../shared/protocol'
import { languageNames, setLocale, useCopy, useLocale } from './i18n'

// The system menu covers the whole control, like the conversation language menus.
export function LanguageMenu({ row = false }: { row?: boolean }) {
  const t = useCopy()
  const locale = useLocale()
  const { local, tag } = languages[locale]
  return <label className={'language-menu ' + (row ? 'row' : 'pill')}>
    <Globe size={row ? 20 : 18}/>{row && <span>{t.language}</span>}
    <span aria-hidden="true" lang={tag} className={row ? 'push muted' : undefined}>{local}</span>
    <ChevronDown aria-hidden="true" size={16}/>
    <select aria-label={t.language} value={locale} onChange={e => setLocale(e.target.value as Language)}>
      {languageNames(locale).map(({ code, tag, label }) => <option key={code} value={code} lang={tag}>{label}</option>)}
    </select>
  </label>
}

// Turns the [bracketed] part of a translation into a link.
export function Linked({ text, href }: { text: string, href: string }) {
  const [before, label, after] = text.split(/[[\]]/)
  return <>{before}<a href={href} target="_blank" rel="noreferrer">{label}</a>{after}</>
}
