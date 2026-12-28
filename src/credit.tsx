import { useEffect, useState } from 'react'
import { ChevronRight, CircleDollarSign } from 'lucide-react'
import type { Status, Usage } from '../shared/protocol'
import { api } from './api'
import { anchorAt, monthSpend, perMinute, readAnchor, remaining, saveAnchor } from './balance'
import { talkTime, useCopy, useLocale } from './i18n'
import type { Text } from './i18n'
import { Linked } from './language'
import type { Session } from './session'

const billing = 'https://platform.openai.com/settings/organization/billing/overview'
const adminKeys = 'https://platform.openai.com/settings/organization/admin-keys'
const usd = (n: number) => '$' + n.toFixed(2)

export function Credit({ session, status }: { session: Session, status: Status }) {
  const t = useCopy()
  const locale = useLocale()
  const [usage, setUsage] = useState<Usage>()
  const [error, setError] = useState<Text>()
  const [anchor, setAnchor] = useState<ReturnType<typeof readAnchor>>()
  const [editing, setEditing] = useState(false)
  useEffect(() => {
    if (!status.usage) return
    const stop = new AbortController()
    void (async () => {
      try {
        const res = await api('usage', { cache: 'no-store', signal: stop.signal })
        const body = await res.json()
        if (!res.ok) return setError(body.code === 'admin' ? 'badAdminKey' : 'usageFailed')
        setUsage(body)
        setAnchor(readAnchor(body.today))
      } catch { if (!stop.signal.aborted) setError('usageFailed') }
    })()
    return () => stop.abort()
  }, [status.usage])

  const left = usage && anchor && remaining(usage, anchor)
  const share = left === undefined ? 0 : left / anchor!.balance
  return <div className="row credit">
      <div className="credit-head">
        <CircleDollarSign size={20}/>{t.credit}
        {left !== undefined ? <strong className="push">{t.about(usd(left))}</strong>
          : usage ? <button className="text-button push" onClick={() => setEditing(true)}>{t.enterBalance}</button>
          : status.usage && !error ? <small className="push" role="status">{t.reading}</small>
          : <a className="push" href={billing} target="_blank" rel="noreferrer">{t.viewOnOpenAI}<ChevronRight size={16}/></a>}
      </div>
      {left !== undefined && <div className={'credit-bar' + (share <= .05 ? ' empty' : share <= .2 ? ' low' : '')}
        role="meter" aria-label={t.credit} aria-valuemin={0} aria-valuemax={anchor!.balance} aria-valuenow={Number(left.toFixed(2))}
        aria-valuetext={t.aboutLeft(usd(left))}><span style={{ width: share * 100 + '%' }}/></div>}
      {usage && <div className="credit-foot">
        <small>{t.spentMonth(usd(monthSpend(usage)))}{left !== undefined && ' · ' + t.talkLeft(talkTime(left / perMinute, locale))}</small>
        {left !== undefined && !editing && <button className="text-button push" onClick={() => setEditing(true)}>{t.updateBalance}</button>}
      </div>}
      {usage && editing && <form className="inline-form" onSubmit={event => {
        event.preventDefault()
        const next = anchorAt(usage, Number(new FormData(event.currentTarget).get('balance')))
        saveAnchor(next)
        setAnchor(next)
        setEditing(false)
      }}>
        <input name="balance" type="number" inputMode="decimal" min="0.01" max="1000000" step="0.01" aria-label={t.currentBalance} placeholder={t.currentBalance} required autoFocus/>
        <button className="text-button">{t.save}</button>
      </form>}
      {!status.usage && status.login === 'local' && <KeyForm session={session} field="admin"/>}
      {error && <small role="alert">{t[error]}</small>}
  </div>
}

export function CreditNote({ status }: { status: Status }) {
  const t = useCopy()
  return <p className="fine">{status.usage
      ? <Linked text={t.balanceNote} href={billing}/>
      : <Linked text={status.login === 'local' ? t.addAdminKey : t.setAdminKey} href={adminKeys}/>}</p>
}

const keyFields = {
  key: { label: 'apiKey', submit: 'saveAndStart', bad: 'badKey' },
  admin: { label: 'adminKey', submit: 'save', bad: 'badAdminKey' },
} as const
// Only the web edition accepts keys here. They stay in this browser's storage.
export function KeyForm({ session, field }: { session: Session, field: 'key' | 'admin' }) {
  const t = useCopy()
  const { label, submit, bad } = keyFields[field]
  return <SecretForm label={t[label]} submit={t[submit]} send={async value => {
    const code = await session.unlock('keys', { [field]: value })
    return code ? code === field ? bad : 'tryAgain' : undefined
  }}/>
}

export function SecretForm({ label, submit, send }: {
  label: string, submit: string, send: (value: string) => Promise<Text | undefined>,
}) {
  const t = useCopy()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<Text>()
  return <form className="inline-form" onSubmit={async event => {
    event.preventDefault()
    const value = String(new FormData(event.currentTarget).get('secret')).trim()
    setBusy(true)
    setError(undefined)
    // A successful form unmounts with the screen that asked for it.
    setError(await send(value))
    setBusy(false)
  }}>
    <input name="secret" type="password" aria-label={label} placeholder={label} autoComplete="current-password" autoCapitalize="off" spellCheck={false} required/>
    <button className="text-button" disabled={busy}>{busy ? t.checking : submit}</button>
    {error && <p role="alert">{t[error]}</p>}
  </form>
}
