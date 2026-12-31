import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Access, session, type Allow, type PanelUser, type Tls } from '../api'
import { useAccounts } from '../accounts'
import { useAsync, useIsDesktop } from '../hooks'
import { Ic } from '../icons'
import { FieldInput, FormDialog, type Field, type Values } from '../components/form'
import { ErrorPanel } from '../components/states'
import { useToast } from '../components/toast'
import { TopBar } from '../components/topbar'
import { Sec } from '../components/ui'
import { ago } from '../format'

interface Form {
  title: string
  note?: string
  fields?: Field[]
  submit: string
  danger?: boolean
  run: (v: Values) => Promise<unknown>
}

/** Admins with limited access (owner only) and the signed-in user's passkeys. */
export default function AccessPage() {
  const navigate = useNavigate()
  const desktop = useIsDesktop()
  const toast = useToast()
  const { accounts } = useAccounts()
  const [form, setForm] = useState<Form | null>(null)
  const me = useAsync(() => Access.me(), [])
  const owner = !!me.data?.owner
  const users = useAsync(() => Access.users(), [owner], { skip: !owner })
  const allow = useAsync(() => Access.allow(), [owner], { skip: !owner })
  const tls = useAsync(() => Access.tls(), [owner], { skip: !owner })
  const keys = useAsync(() => Access.passkeys(), [])

  const editUser = (u?: PanelUser) =>
    setForm({
      title: u ? `Edit ${u.username}` : 'Add admin',
      note: 'They see only the projects you pick. They cannot add projects, admins or S3 keys.',
      fields: [
        { key: 'username', label: 'Username', initial: u?.username },
        { key: 'password', label: u ? 'New password' : 'Password', kind: 'password', optional: !!u, hint: u ? 'Empty keeps the current one. A new one signs them out.' : 'At least 8 characters.' },
        { key: 'projects', label: 'Projects', kind: 'multi', options: accounts.map((a) => ({ value: a.id, label: a.name })), initial: u?.projects.filter((p) => accounts.some((a) => a.id === p)) },
        { key: 'readOnly', label: 'Read only', kind: 'switch', initial: u?.readOnly, hint: 'They can look at everything in these projects but change nothing.' },
      ],
      submit: u ? 'Save' : 'Add admin',
      run: (v) => Access.saveUser(u?.id ?? '', { username: v.username, password: v.password ?? '', readOnly: v.readOnly, projects: v.projects }),
    })

  const reload = () => {
    if (owner) {
      users.reload(true)
      allow.reload(true)
      tls.reload(true)
    }
    keys.reload(true)
  }

  return (
    <div className={desktop ? 'page page--d' : 'page'}>
      <TopBar onRefresh={reload} onSignOut={() => { session.clear(); navigate('/signin', { replace: true }) }} />
      <div style={{ padding: desktop ? '26px 40px 64px' : '20px 16px 64px', maxWidth: 900 }}>
        <h1 className="d" style={{ margin: 0 }}>Access</h1>
        {me.error && <div style={{ marginTop: 20 }}><ErrorPanel error={me.error} onRetry={() => me.reload()} /></div>}

        {owner && (
          <section style={{ marginTop: 28 }}>
            <Sec title="Admins with limited access" right={<button type="button" className="btn btn-sm" onClick={() => editUser()}><Ic.Plus />Add admin</button>} />
            <div className="card box">
              {users.error ? (
                <p className="red">{users.error.message}</p>
              ) : !users.data?.length ? (
                <p className="t3" style={{ margin: '12px 0 16px' }}>Only you can sign in.</p>
              ) : (
                <table className="rt">
                  <thead><tr><th>Username</th><th>Projects</th><th>Access</th><th aria-label="Actions" /></tr></thead>
                  <tbody>
                    {users.data.map((u) => (
                      <tr key={u.id}>
                        <td data-h=""><b>{u.username}</b></td>
                        <td data-h="Projects"><span>{accounts.filter((a) => u.projects.includes(a.id)).map((a) => a.name).join(', ') || 'None'}</span></td>
                        <td data-h="Access"><span>{u.readOnly ? 'Read only' : 'Read and change'}</span></td>
                        <td data-h="">
                          <span className="acts">
                            <button type="button" className="btn btn-sm btn-bare" onClick={() => editUser(u)}>Edit</button>
                            <button type="button" className="btn btn-sm btn-bare btn-dng" onClick={() => setForm({ title: `Delete ${u.username}`, note: 'They are signed out at once.', submit: 'Delete admin', danger: true, run: () => Access.removeUser(u.id) })}>Delete</button>
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </section>
        )}

        <section style={{ marginTop: 32 }}>
          <Sec
            title="Your passkeys"
            right={
              Access.passkeysWork() && me.data && (
                <button type="button" className="btn btn-sm" onClick={() => setForm({ title: 'Add passkey', note: 'Your browser then asks for your fingerprint, face or device PIN.', fields: [{ key: 'name', label: 'Name', initial: 'This device' }], submit: 'Continue', run: (v) => Access.addPasskey(me.data!, v.name) })}>
                  <Ic.Plus />Add passkey
                </button>
              )
            }
          />
          {!Access.passkeysWork() && <p className="t2" style={{ margin: '0 0 12px' }}>Passkeys need HTTPS. Open the panel over https:// with a domain name to add one.</p>}
          <div className="card box">
            {keys.error ? (
              <p className="red">{keys.error.message}</p>
            ) : !keys.data?.length ? (
              <p className="t3" style={{ margin: '12px 0 16px' }}>No passkeys yet.</p>
            ) : (
              <table className="rt">
                <thead><tr><th>Name</th><th>Works on</th><th>Added</th><th aria-label="Actions" /></tr></thead>
                <tbody>
                  {keys.data.map((k) => (
                    <tr key={k.id}>
                      <td data-h=""><b>{k.name}</b></td>
                      <td data-h="Works on"><span>{k.host}</span></td>
                      <td data-h="Added"><span>{ago(k.created)}</span></td>
                      <td data-h=""><span className="acts"><button type="button" className="btn btn-sm btn-bare btn-dng" onClick={() => setForm({ title: `Delete ${k.name}`, note: 'You can no longer sign in with it.', submit: 'Delete passkey', danger: true, run: () => Access.removePasskey(k.id) })}>Delete</button></span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </section>
        {owner && tls.data && <Https key={tls.data.mode + tls.data.expires} data={tls.data} onSaved={() => tls.reload(true)} />}
        {owner && allow.data && <AllowOnly key={allow.data.mode} data={allow.data} onSaved={reload} />}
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
            toast.push({ kind: 'success', title: 'Saved' })
            reload()
          }}
        />
      )}
    </div>
  )
}

const CDNS = [
  { value: '', label: 'Everyone' },
  { value: 'cloudflare', label: 'Cloudflare' },
  { value: 'fastly', label: 'Fastly' },
  { value: 'cloudfront', label: 'Amazon CloudFront' },
  { value: 'custom', label: 'Custom IP ranges' },
]

/** Limits the whole panel to visitors coming through one CDN. */
function AllowOnly({ data, onSaved }: { data: Allow; onSaved: () => void }) {
  const toast = useToast()
  const [mode, setMode] = useState(data.mode)
  const [text, setText] = useState(data.ranges[data.mode] ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const builtin = data.builtin[mode] ?? ''

  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      await Access.setAllow(mode, text)
      toast.push({ kind: 'success', title: mode ? `Only ${CDNS.find((c) => c.value === mode)?.label} gets in now` : 'Every address gets in now' })
      onSaved()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section style={{ marginTop: 32 }}>
      <Sec title="Who can reach the panel" />
      <form className="card" style={{ padding: 16, display: 'grid', gap: 16 }} onSubmit={(e) => void save(e)}>
        <FieldInput
          field={{ key: 'cdn', label: 'Answer visitors coming through', kind: 'select', options: CDNS }}
          value={mode}
          onChange={(v) => {
            setMode(String(v))
            setText(data.ranges[String(v)] ?? '')
            setError('')
          }}
        />
        {mode && (
          <>
            <FieldInput
              field={{ key: 'ranges', label: 'IP ranges, one per line', kind: 'area', placeholder: '203.0.113.0/24', hint: `Saved on the server in data/ip-ranges/${mode}.txt. Other addresses get “Forbidden”.` }}
              value={text}
              onChange={(v) => setText(String(v))}
            />
            <p className="t2" style={{ margin: 0, fontSize: 13, lineHeight: 1.55 }}>
              Save this while the panel is open through the CDN. If you ever lock yourself out, run <span className="m">sudo ctld allow-all</span> on the server.
            </p>
          </>
        )}
        {error && <p role="alert" className="red" style={{ margin: 0, fontSize: 13, lineHeight: 1.5 }}>{error}</p>}
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button type="submit" className="btn btn-pri" disabled={busy}>Save</button>
          {builtin && text.trim() !== builtin.trim() && <button type="button" className="btn" onClick={() => setText(builtin)}>Use the built-in list</button>}
        </div>
      </form>
    </section>
  )
}

const CERTS = [
  { value: '', label: 'Off' },
  { value: 'letsencrypt', label: "Let's Encrypt (free, renews itself)" },
  { value: 'cloudflare', label: 'Cloudflare Origin certificate' },
  { value: 'custom', label: 'My own certificate' },
]

const CERT_HELP: Record<string, string> = {
  letsencrypt: "The domain must already point to this server, and ports 80 and 443 must be open in its firewalls. By saving you accept Let's Encrypt's terms of service.",
  cloudflare: 'In Cloudflare open SSL/TLS, Origin Server, Create Certificate, and paste both parts here. Then set the SSL/TLS mode to Full (strict) and keep the DNS record proxied. Browsers trust this certificate only through Cloudflare.',
  custom: 'Paste the full chain: your certificate first, then the ones in between. Renew it here before it expires.',
}

/** HTTPS for the panel itself. */
function Https({ data, onSaved }: { data: Tls; onSaved: () => void }) {
  const [mode, setMode] = useState<string>(data.mode)
  const [domain, setDomain] = useState(data.domain || (/[a-z]/i.test(location.hostname) && location.hostname !== 'localhost' ? location.hostname : ''))
  const [port, setPort] = useState(String(data.port || 443))
  const [cert, setCert] = useState('')
  const [key, setKey] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [openAt, setOpenAt] = useState('')
  const own = mode === 'cloudflare' || mode === 'custom'

  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      await Access.setTls({ mode: mode as Tls['mode'], domain, port: Number(port) || 0, cert, key })
      setKey('')
      // From here the plain address only forwards to HTTPS, so this page may no longer load anything.
      if (mode) setOpenAt(`https://${mode === 'letsencrypt' ? domain.trim() : location.hostname}${Number(port) === 443 ? '' : `:${port}`}/access`)
      else if (location.protocol === 'https:') setOpenAt('off')
      else onSaved()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section style={{ marginTop: 32 }}>
      <Sec title="HTTPS" />
      {openAt ? (
        <div className="card" role="status" style={{ padding: 16, display: 'grid', gap: 12, justifyItems: 'start' }}>
          {openAt === 'off' ? (
            <p style={{ margin: 0 }}>HTTPS is off. Open the panel at its http:// address and port again.</p>
          ) : (
            <>
              <p style={{ margin: 0 }}>HTTPS is on. Sign in again at the new address:</p>
              <a className="ln" href={openAt} style={{ overflowWrap: 'anywhere' }}>{openAt}</a>
              <p className="t2" style={{ margin: 0, fontSize: 13, lineHeight: 1.55 }}>If it does not open, open port {port} in the firewall, or run <span className="m">sudo ctld https-off</span> on the server.</p>
            </>
          )}
        </div>
      ) : (
        <form className="card" style={{ padding: 16, display: 'grid', gap: 16 }} onSubmit={(e) => void save(e)}>
          {data.mode && (
            <p className={data.running ? 't2' : 'red'} style={{ margin: 0, fontSize: 13, lineHeight: 1.55 }}>
              {data.running
                ? `On, port ${data.port}. ${data.names?.length ? `For ${data.names.join(', ')}. ` : ''}${data.expires ? `Valid until ${new Date(data.expires).toLocaleDateString('en-GB', { dateStyle: 'medium' })}.` : ''}`
                : 'HTTPS could not start. Save it again to see why.'}
            </p>
          )}
          <FieldInput field={{ key: 'cert-from', label: 'Certificate', kind: 'select', options: CERTS }} value={mode} onChange={(v) => { setMode(String(v)); setError('') }} />
          {mode && <p className="t2" style={{ margin: 0, fontSize: 13, lineHeight: 1.55 }}>{CERT_HELP[mode]}</p>}
          {mode === 'letsencrypt' && <FieldInput field={{ key: 'domain', label: 'Domain', placeholder: 'panel.example.com' }} value={domain} onChange={(v) => setDomain(String(v))} />}
          {own && (
            <>
              <FieldInput field={{ key: 'cert', label: mode === 'cloudflare' ? 'Origin certificate' : 'Certificate (PEM)', kind: 'area', placeholder: '-----BEGIN CERTIFICATE-----' }} value={cert} onChange={(v) => setCert(String(v))} />
              <FieldInput field={{ key: 'key', label: 'Private key', kind: 'area', placeholder: '-----BEGIN PRIVATE KEY-----', hint: 'Kept on the server in data/tls, never shown again.' }} value={key} onChange={(v) => setKey(String(v))} />
            </>
          )}
          {mode && <FieldInput field={{ key: 'port', label: 'HTTPS port', hint: 'Keep 443 unless another web server uses it.' }} value={port} onChange={(v) => setPort(String(v))} />}
          {error && <p role="alert" className="red" style={{ margin: 0, fontSize: 13, lineHeight: 1.5 }}>{error}</p>}
          <div><button type="submit" className="btn btn-pri" disabled={busy || (!mode && !data.mode)}>{busy && mode === 'letsencrypt' ? 'Getting the certificate…' : 'Save'}</button></div>
        </form>
      )}
    </section>
  )
}
