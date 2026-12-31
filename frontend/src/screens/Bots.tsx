import { useState } from 'react'
import { Navigate, useNavigate } from 'react-router-dom'
import { BotAPI, session, type Bot } from '../api'
import { useAccounts } from '../accounts'
import { copyText, useAsync, useIsDesktop } from '../hooks'
import { Ic } from '../icons'
import { FormDialog, type Field, type Values } from '../components/form'
import { ErrorPanel } from '../components/states'
import { useToast } from '../components/toast'
import { ProfileTabs, TopBar } from '../components/topbar'
import { Sec, Spinner, Tag } from '../components/ui'

const APPS = {
  telegram: {
    name: 'Telegram',
    color: '#2481CC',
    link: 'https://t.me/',
    mark: <svg viewBox="0 0 24 24" aria-hidden="true"><path fill="#fff" d="M20.7 4.2 3.4 10.9c-1 .4-1 1.4-.1 1.7l4.3 1.4 1.7 5.2c.2.7 1 .8 1.5.3l2.4-2.3 4.4 3.3c.6.4 1.3.1 1.5-.6l2.8-14.4c.2-1-.4-1.6-1.2-1.3ZM9.9 14.6l-.4 3-1.2-4 8.8-5.7-7.2 6.7Z" /></svg>,
  },
  bale: {
    name: 'Bale',
    color: '#00856B',
    link: 'https://ble.ir/',
    mark: <svg viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 4v8a8 8 0 1 0 5-7.4" /><path d="m8.5 12 2.7 2.7 5-5.4" /></svg>,
  },
}

interface Form {
  title: string
  note: string
  fields?: Field[]
  submit: string
  danger?: boolean
  run: (v: Values) => Promise<unknown>
}

/** Owner only: the Telegram and Bale bots. */
export default function BotsPage() {
  const navigate = useNavigate()
  const desktop = useIsDesktop()
  const toast = useToast()
  const { me } = useAccounts()
  const [form, setForm] = useState<Form | null>(null)
  const [codes, setCodes] = useState<Record<string, { code: string; people: number; until: string }>>({})
  // while a code is shown, the person who sends it should appear by themselves
  const bots = useAsync(() => BotAPI.list(), [me?.owner], { skip: !me?.owner, pollMs: Object.keys(codes).length ? 4000 : undefined })

  if (me && !me.owner) return <Navigate to="/profile" replace />

  const attempt = (title: string, run: () => Promise<unknown>, done?: string) =>
    void run().then(
      () => done && toast.push({ kind: 'success', title: done }),
      (err) => toast.push({ kind: 'error', title, detail: err instanceof Error ? err.message : String(err) }),
    )

  const changeToken = (b: Bot) =>
    setForm({
      title: `Change the ${APPS[b.kind].name} token`,
      note: 'The token of another bot removes everyone linked to this one.',
      fields: [{ key: 'token', label: 'Bot token', kind: 'password' }],
      submit: 'Save token',
      run: (v) => BotAPI.save(b.kind, v.token),
    })

  const makeCode = (b: Bot) =>
    attempt('No code', async () => {
      const code = await BotAPI.code(b.kind)
      const until = new Date(Date.now() + 15 * 60e3).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
      setCodes((all) => ({ ...all, [b.kind]: { code, people: b.chats.length, until } }))
    })

  return (
    <div className={desktop ? 'page page--d' : 'page'}>
      <TopBar onRefresh={() => bots.reload(true)} onSignOut={() => { session.clear(); navigate('/signin', { replace: true }) }} />
      <div style={{ padding: desktop ? '12px 40px 64px' : '8px 16px 64px', maxWidth: 1080 }}>
        <ProfileTabs />
        <h1 className="d" style={{ margin: 0 }}>Bots</h1>
        <p className="t2" style={{ margin: '6px 0 0', lineHeight: 1.6, maxWidth: 620 }}>
          Get alerts in Telegram or Bale, and manage your servers from the chat.
        </p>
        {bots.error && !bots.data && <div style={{ marginTop: 20 }}><ErrorPanel error={bots.error} onRetry={() => bots.reload()} /></div>}

        <div className="bots">
          {!bots.data && !bots.error && [1, 2].map((n) => <div key={n} className="skel" style={{ height: 280, borderRadius: 12 }} />)}
          {bots.data?.map((b) => {
            const app = APPS[b.kind]
            const made = codes[b.kind]
            const waiting = made?.people === b.chats.length ? made : null // gone once someone used it
            return (
              <section key={b.kind} className="card bot" aria-label={app.name}>
                <header>
                  <span className="bot-mark" style={{ background: app.color }}>{app.mark}</span>
                  <div>
                    <h2>{app.name}</h2>
                    {b.tokenHint ? <a className="t2 ln" href={app.link + b.username} target="_blank" rel="noreferrer">@{b.username}</a> : <span className="t3">Not connected</span>}
                  </div>
                  {b.tokenHint && (b.error ? <Tag cls="tag tag-red">Not answering</Tag> : <Tag cls="tag tag-run">Connected</Tag>)}
                </header>

                {!b.tokenHint ? (
                  <ConnectBot bot={b} onDone={() => { toast.push({ kind: 'success', title: `${app.name} connected` }); bots.reload(true) }} />
                ) : (
                  <>
                    {b.error && <p className="bot-error" role="alert"><Ic.Warn /><span>{b.error}</span></p>}
                    <div className="bot-body">
                      {b.chats.length > 0 && (
                        <ul className="people" aria-label="Linked people">
                          {b.chats.map((c) => (
                            <li key={c.id}>
                              <span className="face" aria-hidden="true">{[...(c.name || '?')][0].toUpperCase()}</span>
                              <bdi>{c.name || c.id}</bdi>
                              <button type="button" className="btn btn-sm btn-ico btn-bare" aria-label={`Remove ${c.name || c.id}`} title="Remove" onClick={() => setForm({ title: `Remove ${c.name || c.id}`, note: 'They get no more alerts and cannot use the bot.', submit: 'Remove', danger: true, run: () => BotAPI.unlink(b.kind, c.id) })}><Ic.X /></button>
                            </li>
                          ))}
                        </ul>
                      )}
                      {waiting ? (
                        <LinkCode bot={b} code={waiting.code} until={waiting.until} />
                      ) : (
                        <>
                          {!b.chats.length && !b.error && <p className="t2" style={{ margin: '0 0 14px', lineHeight: 1.6 }}>The bot is ready, but nobody is linked yet. Link yourself to get the alerts.</p>}
                          <button type="button" className={b.chats.length ? 'btn' : 'btn btn-pri'} style={{ width: '100%' }} onClick={() => makeCode(b)}><Ic.Plus />{b.chats.length ? 'Link another person' : 'Link yourself'}</button>
                          <p className="t3" style={{ margin: '10px 0 0', fontSize: 12.5, lineHeight: 1.6 }}>Linked people can turn the servers of all projects on and off.</p>
                        </>
                      )}
                    </div>
                    <footer>
                      {b.chats.length > 0 && <button type="button" className="btn btn-sm btn-bare" onClick={() => attempt('Test failed', () => BotAPI.test(b.kind), 'Test message sent')}>Send a test</button>}
                      <button type="button" className="btn btn-sm btn-bare" onClick={() => changeToken(b)}>Change token</button>
                      <button type="button" className="btn btn-sm btn-bare btn-dng" style={{ marginLeft: 'auto' }} onClick={() => setForm({ title: `Disconnect ${app.name}`, note: 'The bot stops answering and the people linked to it are removed.', submit: 'Disconnect', danger: true, run: () => BotAPI.remove(b.kind) })}>Disconnect</button>
                    </footer>
                  </>
                )}
              </section>
            )
          })}
        </div>

        <section style={{ marginTop: 40 }}>
          <Sec title="What the bot does" />
          <ul className="grid1 bot-does">
            <li><Ic.Power /><b>Server alerts</b><span>When one turns on or off, is created or deleted.</span></li>
            <li><Ic.Warn /><b>Traffic alerts</b><span>At 80% and 100% of a server's monthly traffic.</span></li>
            <li><Ic.Calendar /><b>Invoice reminders</b><span>From 3 days before, until you tick it as paid.</span></li>
            <li><Ic.Server /><b>Server control</b><span>Power, reboot, snapshots and usage. Type a name or IP to find one.</span></li>
          </ul>
        </section>
      </div>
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
            setCodes({})
            toast.push({ kind: 'success', title: 'Saved' })
            bots.reload(true)
          }}
        />
      )}
    </div>
  )
}

/** The three steps to a bot, with the token field right there. */
function ConnectBot({ bot, onDone }: { bot: Bot; onDone: () => void }) {
  const app = APPS[bot.kind]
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

/** The one-time code. Telegram sends it with one tap; in Bale it is pasted. */
function LinkCode({ bot, code, until }: { bot: Bot; code: string; until: string }) {
  const app = APPS[bot.kind]
  const [copied, setCopied] = useState<boolean | null>(null)
  const command = `/start ${code}`
  const tap = bot.kind === 'telegram'
  return (
    <div className="link-code">
      <p>{tap ? 'Open the bot and press Start, or send it this message:' : 'Copy this message and send it to the bot:'}</p>
      <div className="field" style={{ paddingRight: 4 }}>
        <span className="m">{command}</span>
        <button type="button" className="btn btn-sm btn-bare" onClick={() => void copyText(command).then(setCopied)}>
          {copied ? <Ic.Check /> : <Ic.Copy />}<span role="status">{copied === null ? 'Copy' : copied ? 'Copied' : 'Copy failed'}</span>
        </button>
      </div>
      <a className="btn btn-pri" href={`${app.link}${bot.username}${tap ? `?start=${code}` : ''}`} target="_blank" rel="noreferrer">Open in {app.name}</a>
      <p className="wait"><span className="sq sq-move" />Waiting for the message. The code works once, until {until}.</p>
    </div>
  )
}
