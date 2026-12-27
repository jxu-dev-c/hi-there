import { useEffect, useState } from 'react'
import { ChevronRight, CircleDollarSign } from 'lucide-react'
import type { Status, Usage } from '../shared/protocol'
import { api } from './api'
import { anchorAt, monthSpend, perMinute, readAnchor, remaining, saveAnchor } from './balance'
import type { Session } from './session'

const billing = 'https://platform.openai.com/settings/organization/billing/overview'
const adminKeys = 'https://platform.openai.com/settings/organization/admin-keys'
const usd = (n: number) => '$' + n.toFixed(2)

function talkTime(minutes: number) {
  const hours = Math.floor(minutes / 60)
  return hours ? hours + ' 小时 ' + Math.floor(minutes % 60) + ' 分钟' : Math.floor(minutes) + ' 分钟'
}

export function Credit({ session, status }: { session: Session, status: Status }) {
  const [usage, setUsage] = useState<Usage>()
  const [error, setError] = useState<string>()
  const [anchor, setAnchor] = useState<ReturnType<typeof readAnchor>>()
  const [editing, setEditing] = useState(false)
  useEffect(() => {
    if (!status.usage) return
    const stop = new AbortController()
    void (async () => {
      try {
        const res = await api('usage', { cache: 'no-store', signal: stop.signal })
        const body = await res.json()
        if (!res.ok) return setError(body.code === 'admin' ? 'Admin Key 无效，或没有读取用量的权限。' : '暂时无法读取用量，请稍后再试。')
        setUsage(body)
        setAnchor(readAnchor(body.today))
      } catch { if (!stop.signal.aborted) setError('暂时无法读取用量，请稍后再试。') }
    })()
    return () => stop.abort()
  }, [status.usage])

  const left = usage && anchor && remaining(usage, anchor)
  const share = left === undefined ? 0 : left / anchor!.balance
  return <div className="row credit">
      <div className="credit-head">
        <CircleDollarSign size={20}/>API 余额
        {left !== undefined ? <strong className="push">约 {usd(left)}</strong>
          : usage ? <button className="text-button push" onClick={() => setEditing(true)}>填入余额</button>
          : status.usage && !error ? <small className="push" role="status">正在读取…</small>
          : <a className="push" href={billing} target="_blank" rel="noreferrer">在 OpenAI 查看<ChevronRight size={16}/></a>}
      </div>
      {left !== undefined && <div className={'credit-bar' + (share <= .05 ? ' empty' : share <= .2 ? ' low' : '')}
        role="meter" aria-label="API 余额" aria-valuemin={0} aria-valuemax={anchor!.balance} aria-valuenow={Number(left.toFixed(2))}
        aria-valuetext={'剩余约 ' + usd(left)}><span style={{ width: share * 100 + '%' }}/></div>}
      {usage && <div className="credit-foot">
        <small>本月已用 {usd(monthSpend(usage))}{left !== undefined && ' · 约可同传 ' + talkTime(left / perMinute)}</small>
        {left !== undefined && !editing && <button className="text-button push" onClick={() => setEditing(true)}>更新余额</button>}
      </div>}
      {usage && editing && <form className="inline-form" onSubmit={event => {
        event.preventDefault()
        const next = anchorAt(usage, Number(new FormData(event.currentTarget).get('balance')))
        saveAnchor(next)
        setAnchor(next)
        setEditing(false)
      }}>
        <input name="balance" type="number" inputMode="decimal" min="0.01" max="1000000" step="0.01" aria-label="当前余额（美元）" placeholder="当前余额（美元）" required autoFocus/>
        <button className="text-button">保存</button>
      </form>}
      {!status.usage && status.login === 'local' && <KeyForm session={session} field="admin"/>}
      {error && <small role="alert">{error}</small>}
  </div>
}

export function CreditNote({ status }: { status: Status }) {
  return <p className="fine">{status.usage
      ? <>OpenAI 不提供余额查询接口。请填入 <a href={billing} target="_blank" rel="noreferrer">Billing 页面</a>的当前余额，之后按整个组织的实际消耗估算，数据可能延迟。充值后请重新填写。</>
      : <>要在这里显示用量和余额，请{status.login === 'local' ? '填入' : '在 Vercel 环境变量中设置 OPENAI_ADMIN_KEY，值为'}只有用量读取权限的 <a href={adminKeys} target="_blank" rel="noreferrer">Admin Key</a>。</>}</p>
}

const keyFields = {
  key: { label: 'OpenAI API 密钥', submit: '保存并开始', bad: 'OpenAI 拒绝了这个密钥，请检查后重试。' },
  admin: { label: 'Admin Key（可选）', submit: '保存', bad: 'Admin Key 无效，或没有读取用量的权限。' },
}
// Only the web edition accepts keys here. They stay in this browser's storage.
export function KeyForm({ session, field }: { session: Session, field: 'key' | 'admin' }) {
  const { label, submit, bad } = keyFields[field]
  return <SecretForm label={label} submit={submit} send={async value => {
    const code = await session.unlock('keys', { [field]: value })
    return code && (code === field ? bad : '暂时无法连接，请重试。')
  }}/>
}

export function SecretForm({ label, submit, send }: {
  label: string, submit: string, send: (value: string) => Promise<string | undefined>,
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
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
    <button className="text-button" disabled={busy}>{busy ? '正在检查…' : submit}</button>
    {error && <p role="alert">{error}</p>}
  </form>
}
