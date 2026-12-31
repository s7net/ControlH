import { useEffect, useState } from 'react'
import { BotAPI, type Bot, type Me } from '../api'
import { useAccounts } from '../accounts'
import { copyText, useAsync } from '../hooks'
import { Ic } from '../icons'
import { BotMark, BOTS } from '../components/bot'
import { FormDialog, type Field, type Values } from '../components/form'
import { Face, SettingsPage } from '../components/settings'
import { ErrorPanel } from '../components/states'
import { useToast } from '../components/toast'
import { Sec, Spinner, Tag } from '../components/ui'

interface Form {
  title: string
  note: string
  fields?: Field[]
  submit: string
  danger?: boolean
  run: (v: Values) => Promise<unknown>
}

const LINK_SECONDS = 300
const message = (err: unknown) => (err instanceof Error ? err.message : String(err))

/** The Telegram and Bale bots. The owner sets them up, every admin links their own chat. */
export default function BotsPage() {
  const toast = useToast()
  const { me } = useAccounts()
  const [form, setForm] = useState<Form | null>(null)
  // while a link is open, the chat that uses it should appear by itself
  const [waiting, setWaiting] = useState(0)
  const bots = useAsync(() => BotAPI.list(), [me?.id], { skip: !me, pollMs: waiting ? 3000 : undefined })

  return (
    <SettingsPage title="Bots" note="Get alerts in Telegram or Bale, and manage your servers from the chat." onRefresh={() => bots.reload(true)}>
      {bots.error && !bots.data && <ErrorPanel error={bots.error} onRetry={() => bots.reload()} />}
      <div className="bots">
        {!bots.data && !bots.error && [1, 2].map((n) => <div key={n} className="skel" style={{ height: 300, borderRadius: 12 }} />)}
        {me && bots.data?.map((b) => {
          const app = BOTS[b.kind]
          const mine = b.chats.filter((c) => c.user === me.username)
          const others = b.chats.filter((c) => c.user !== me.username)
          const chat = (c: Bot['chats'][number], other?: boolean) => (
            <li key={c.id}>
              <Face name={c.name} />
              <span className="item-text"><bdi>{c.name || c.id}</bdi><span>{other ? `${c.user}, ID ${c.id}` : `ID ${c.id}`}</span></span>
              <button type="button" className="btn btn-sm btn-ico btn-bare" aria-label={`Unlink ${c.name || c.id}`} title="Unlink" onClick={() => setForm({ title: `Unlink ${c.name || c.id}`, note: 'This chat gets no more alerts and cannot use the bot.', submit: 'Unlink', danger: true, run: () => BotAPI.unlink(b.kind, c.id) })}><Ic.X /></button>
            </li>
          )
          return (
            <section key={b.kind} className="card bot" aria-label={app.name}>
              <header>
                <BotMark kind={b.kind} />
                <div>
                  <h2>{app.name}</h2>
                  {b.username ? <a className="t2 ln" href={app.link + b.username} target="_blank" rel="noreferrer">@{b.username}</a> : <span className="t3">Not set up</span>}
                </div>
                {b.tokenHint && (b.error ? <Tag cls="tag tag-red">Not answering</Tag> : <Tag cls="tag tag-run">Working</Tag>)}
              </header>
              {b.error && <p className="bot-error" role="alert"><Ic.Warn /><span>{b.error}</span></p>}

              {!b.tokenHint ? (
                me.owner ? (
                  <ConnectBot bot={b} onDone={() => { toast.push({ kind: 'success', title: `${app.name} bot added` }); bots.reload(true) }} />
                ) : (
                  <p className="bot-body t2">The owner of this panel has not added a {app.name} bot yet.</p>
                )
              ) : (
                <>
                  <div className="bot-body">
                    <h3>Your chat</h3>
                    {mine.length > 0 && <ul className="people">{mine.map((c) => chat(c))}</ul>}
                    <LinkChat bot={b} me={me} linked={mine.length} onWait={(on) => setWaiting((n) => n + (on ? 1 : -1))} onLinked={() => bots.reload(true)} />
                    {others.length > 0 && (
                      <>
                        <h3 style={{ marginTop: 24 }}>Other admins</h3>
                        <ul className="people" style={{ marginBottom: 0 }}>{others.map((c) => chat(c, true))}</ul>
                      </>
                    )}
                  </div>
                  {(me.owner || mine.length > 0) && (
                    <footer>
                      {mine.length > 0 && <button type="button" className="btn btn-sm btn-bare" onClick={() => void BotAPI.test(b.kind).then(() => toast.push({ kind: 'success', title: 'Test message sent' }), (err) => toast.push({ kind: 'error', title: 'Test failed', detail: message(err) }))}>Send a test</button>}
                      {me.owner && (
                        <>
                          <button type="button" className="btn btn-sm btn-bare" onClick={() => setForm({ title: `Change the ${app.name} token`, note: 'The token of another bot unlinks everyone from this one.', fields: [{ key: 'token', label: 'Bot token', kind: 'password' }], submit: 'Save token', run: (v) => BotAPI.save(b.kind, v.token) })}>Change token</button>
                          <button type="button" className="btn btn-sm btn-bare btn-dng" style={{ marginLeft: 'auto' }} onClick={() => setForm({ title: `Remove the ${app.name} bot`, note: 'It stops answering, and everyone is unlinked from it.', submit: 'Remove bot', danger: true, run: () => BotAPI.remove(b.kind) })}>Remove bot</button>
                        </>
                      )}
                    </footer>
                  )}
                </>
              )}
            </section>
          )
        })}
      </div>

      <section style={{ marginTop: 40 }}>
        <Sec title="What the bot does" />
        <ul className="grid1 bot-does">
          <li><Ic.Power /><b>Server alerts</b><span>When one turns on or off, is created or deleted. Not in projects with their own proxy.</span></li>
          <li><Ic.Warn /><b>Traffic alerts</b><span>At 80% and 100% of a server's monthly traffic. Not in projects with their own proxy.</span></li>
          <li><Ic.Calendar /><b>Invoice reminders</b><span>From 3 days before, until it is ticked as paid.</span></li>
          <li><Ic.Shield /><b>Your own access</b><span>In the chat you see and change only what you can in this panel.</span></li>
        </ul>
      </section>
      {form && (
        <FormDialog
          title={form.title}
          note={form.note}
          fields={form.fields ?? []}
          submitLabel={form.submit}
          danger={form.danger}
          onClose={() => setForm(null)}
          onSubmit={async (v) => {
            await form.run(v)
            setForm(null)
            toast.push({ kind: 'success', title: 'Saved' })
            bots.reload(true)
          }}
        />
      )}
    </SettingsPage>
  )
}

/** The three steps to a bot, with the token field right there. */
function ConnectBot({ bot, onDone }: { bot: Bot; onDone: () => void }) {
  const app = BOTS[bot.kind]
  const [token, setToken] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const connect = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      await BotAPI.save(bot.kind, token.trim())
      onDone()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      setBusy(false)
    }
  }
  return (
    <form className="bot-body" onSubmit={(e) => void connect(e)}>
      <ol className="steps">
        <li><span>Open <a className="ln" href={`${app.link}botfather`} target="_blank" rel="noreferrer">@botfather</a> in {app.name}.</span></li>
        <li><span>Send <span className="m">/newbot</span> and choose a name.</span></li>
        <li>
          <label htmlFor={`token-${bot.kind}`}>Paste the token it gives you.</label>
          <div className="field">
            <input id={`token-${bot.kind}`} type="password" autoComplete="off" value={token} placeholder="123456789:ABC…" aria-describedby={error ? `error-${bot.kind}` : undefined} onChange={(e) => { setToken(e.target.value); setError('') }} />
          </div>
          {error && <p id={`error-${bot.kind}`} className="red" role="alert" style={{ margin: '8px 0 0', fontSize: 13, overflowWrap: 'anywhere' }}>{error}</p>}
        </li>
      </ol>
      <button type="submit" className="btn btn-pri" style={{ width: '100%' }} disabled={busy || !token.trim()}>{busy && <Spinner />}Connect {app.name}</button>
    </form>
  )
}

/** Two ways in: a link that works for five minutes, or a typed numeric ID. */
function LinkChat({ bot, me, linked, onWait, onLinked }: { bot: Bot; me: Me; linked: number; onWait: (on: boolean) => void; onLinked: () => void }) {
  const toast = useToast()
  const app = BOTS[bot.kind]
  const [code, setCode] = useState<{ text: string; until: number; linked: number } | null>(null)
  const [now, setNow] = useState(Date.now)
  const [id, setId] = useState('')
  const [busy, setBusy] = useState<'' | 'link' | 'claim'>('')
  const [error, setError] = useState('')
  const [copied, setCopied] = useState(false)
  const left = code ? Math.max(0, Math.ceil((code.until - now) / 1000)) : 0
  const open = !!code && code.linked >= linked && left > 0 // used once someone new is linked

  useEffect(() => {
    if (!open) return
    onWait(true)
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => {
      window.clearInterval(timer)
      onWait(false)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  const attempt = async (what: 'link' | 'claim', run: () => Promise<void>) => {
    setBusy(what)
    setError('')
    try {
      await run()
    } catch (err) {
      setError(message(err))
    } finally {
      setBusy('')
    }
  }
  const makeLink = () =>
    attempt('link', async () => {
      const text = await BotAPI.code(bot.kind)
      setNow(Date.now())
      setCopied(false)
      setCode({ text, until: Date.now() + LINK_SECONDS * 1000, linked })
    })
  const claim = (e: React.FormEvent) => {
    e.preventDefault()
    void attempt('claim', async () => {
      const name = await BotAPI.claim(bot.kind, Number(id))
      toast.push({ kind: 'success', title: `${name || id} linked to ${me.username}` })
      setId('')
      onLinked()
    })
  }

  if (open) {
    const link = `${app.link}${bot.username}?start=${code.text}`
    return (
      <div className="link-code">
        <div className="field" style={{ paddingRight: 4 }}>
          <span className="m" title={link}>{link.replace('https://', '')}</span>
          <button type="button" className="btn btn-sm btn-bare" onClick={() => void copyText(link).then((ok) => (ok ? setCopied(true) : setError('Could not copy. Select the link and copy it yourself.')))}>
            {copied ? <Ic.Check /> : <Ic.Copy />}<span role="status">{copied ? 'Copied' : 'Copy'}</span>
          </button>
        </div>
        <a className="btn btn-pri" href={link} target="_blank" rel="noreferrer">Open in {app.name}</a>
        <div className="clock">
          <span aria-hidden="true">{Array.from({ length: 20 }, (_, i) => <i key={i} className={i < Math.ceil(left / (LINK_SECONDS / 20)) ? 'on' : undefined} />)}</span>
          <span className="m">{Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')}</span>
        </div>
        <p>Press Start in the bot before the time is up. If it does not link you, send it <span className="m">/start {code.text}</span></p>
        {error && <p className="red" role="alert">{error}</p>}
      </div>
    )
  }

  return (
    <>
      {code && left === 0 && code.linked >= linked && <p className="t2" role="status" style={{ margin: '0 0 12px', fontSize: 13 }}>The link has expired. Make a new one.</p>}
      <button type="button" className={linked ? 'btn' : 'btn btn-pri'} style={{ width: '100%' }} disabled={!!busy} onClick={() => void makeLink()}>{busy === 'link' ? <Spinner /> : <Ic.Link />}{linked ? 'Link another chat' : 'Get my link'}</button>
      <form onSubmit={claim} className="claim">
        <label htmlFor={`id-${bot.kind}`}>Or use your numeric ID</label>
        <div className="field" style={{ paddingRight: 4 }}>
          <input id={`id-${bot.kind}`} inputMode="numeric" autoComplete="off" placeholder="123456789" value={id} onChange={(e) => { setId(e.target.value.replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d))).replace(/\D/g, '')); setError('') }} />
          <button type="submit" className="btn btn-sm" disabled={!!busy || !id}>{busy === 'claim' && <Spinner />}Link</button>
        </div>
        <p>Open the bot and press Start first. It shows you your ID.</p>
      </form>
      {error && <p className="red" role="alert" style={{ margin: '10px 0 0', fontSize: 13, lineHeight: 1.5 }}>{error}</p>}
    </>
  )
}
