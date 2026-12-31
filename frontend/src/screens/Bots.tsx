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
import { Sec } from '../components/ui'

const NAMES = { telegram: 'Telegram', bale: 'Bale' }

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
  const [codes, setCodes] = useState<Record<string, { code: string; people: number }>>({})
  // while a code is shown, the person who sends it should appear by themselves
  const bots = useAsync(() => BotAPI.list(), [me?.owner], { skip: !me?.owner, pollMs: Object.keys(codes).length ? 4000 : undefined })

  if (me && !me.owner) return <Navigate to="/profile" replace />

  const attempt = (title: string, run: () => Promise<unknown>, done?: string) =>
    void run().then(
      () => done && toast.push({ kind: 'success', title: done }),
      (err) => toast.push({ kind: 'error', title, detail: err instanceof Error ? err.message : String(err) }),
    )

  const setToken = (b: Bot) =>
    setForm({
      title: b.tokenHint ? `Change the ${NAMES[b.kind]} token` : `Connect ${NAMES[b.kind]}`,
      note: b.tokenHint ? 'The token of another bot removes everyone linked to this one.' : `Create a bot with @botfather in ${NAMES[b.kind]} and paste its token here.`,
      fields: [{ key: 'token', label: 'Bot token', kind: 'password' }],
      submit: b.tokenHint ? 'Save token' : 'Connect bot',
      run: (v) => BotAPI.save(b.kind, v.token),
    })

  return (
    <div className={desktop ? 'page page--d' : 'page'}>
      <TopBar onRefresh={() => bots.reload(true)} onSignOut={() => { session.clear(); navigate('/signin', { replace: true }) }} />
      <div style={{ padding: desktop ? '12px 40px 64px' : '8px 16px 64px', maxWidth: 900 }}>
        <ProfileTabs />
        <h1 className="d" style={{ margin: 0 }}>Bots</h1>
        <p className="t2" style={{ margin: '6px 0 0', lineHeight: 1.6 }}>
          Get alerts in Telegram or Bale, and manage your servers from the chat. Everyone you link can turn the servers of all projects on and off.
        </p>
        {bots.error && !bots.data && <div style={{ marginTop: 20 }}><ErrorPanel error={bots.error} onRetry={() => bots.reload()} /></div>}

        {bots.data?.map((b) => {
          const made = codes[b.kind]
          const command = made?.people === b.chats.length && `/start ${made.code}` // gone once someone used it
          return (
            <section key={b.kind} style={{ marginTop: 32 }}>
              <Sec
                title={NAMES[b.kind]}
                right={!b.tokenHint && <button type="button" className="btn btn-sm" onClick={() => setToken(b)}><Ic.Plus />Connect bot</button>}
              />
              <div className="card" style={{ padding: 16 }}>
                {!b.tokenHint ? (
                  <p className="t3" style={{ margin: 0 }}>Not connected.</p>
                ) : (
                  <>
                    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                      <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
                        <b>@{b.username}</b> <span className="m t3" style={{ fontSize: 12 }}>{b.tokenHint}</span>
                      </span>
                      <span className="acts">
                        <button type="button" className="btn btn-sm btn-bare" onClick={() => setToken(b)}>Change token</button>
                        <button type="button" className="btn btn-sm btn-bare btn-dng" onClick={() => setForm({ title: `Disconnect ${NAMES[b.kind]}`, note: 'The bot stops answering and the people linked to it are removed.', submit: 'Disconnect', danger: true, run: () => BotAPI.remove(b.kind) })}>Disconnect</button>
                      </span>
                    </div>
                    {b.error && <p className="red" style={{ margin: '10px 0 0', overflowWrap: 'anywhere' }}>{b.error}</p>}

                    {b.chats.map((c) => (
                      <div key={c.id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, borderTop: '1px solid var(--line)', marginTop: 12, paddingTop: 12 }}>
                        <span dir="auto" style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{c.name || c.id}</span>
                        <button type="button" className="btn btn-sm btn-bare btn-dng" onClick={() => setForm({ title: `Remove ${c.name || c.id}`, note: 'They get no more alerts and cannot use the bot.', submit: 'Remove', danger: true, run: () => BotAPI.unlink(b.kind, c.id) })}>Remove</button>
                      </div>
                    ))}

                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, borderTop: '1px solid var(--line)', marginTop: 12, paddingTop: 14 }}>
                      <button type="button" className="btn btn-sm" onClick={() => attempt('No code', async () => { const code = await BotAPI.code(b.kind); setCodes((all) => ({ ...all, [b.kind]: { code, people: b.chats.length } })) })}><Ic.Plus />Link a person</button>
                      {b.chats.length > 0 && <button type="button" className="btn btn-sm" onClick={() => attempt('Test failed', () => BotAPI.test(b.kind), 'Test message sent')}>Send a test</button>}
                    </div>
                    {command && (
                      <div style={{ marginTop: 14 }}>
                        <p className="t2" style={{ margin: '0 0 8px', fontSize: 13, lineHeight: 1.6 }}>
                          Send this to @{b.username} in {NAMES[b.kind]}. It works once, for 15 minutes.
                        </p>
                        <div className="field" style={{ paddingRight: 4 }}>
                          <span className="m" style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere', fontSize: 13 }}>{command}</span>
                          <button type="button" className="btn btn-sm btn-bare" onClick={() => void copyText(command).then((ok) => toast.push(ok ? { kind: 'success', title: 'Copied' } : { kind: 'error', title: 'Copy failed' }))}>Copy</button>
                        </div>
                      </div>
                    )}
                  </>
                )}
              </div>
            </section>
          )
        })}

        <p className="t3" style={{ fontSize: 13, lineHeight: 1.7, margin: '24px 0 0' }}>
          Alerts: a server turned on or off, was created or deleted, used 80% or 100% of its traffic, or its project's invoice is 3 days away.
        </p>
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
