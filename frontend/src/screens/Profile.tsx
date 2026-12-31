import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Access, session, type Me } from '../api'
import { useAccounts } from '../accounts'
import { useAsync, useIsDesktop } from '../hooks'
import { Ic } from '../icons'
import { FormDialog, type Field, type Values } from '../components/form'
import { useToast } from '../components/toast'
import { ProfileTabs, TopBar } from '../components/topbar'
import { Sec } from '../components/ui'
import { ago } from '../format'
import { getMenu, setMenu, type MenuPlace } from '../theme'

interface Form {
  title: string
  note: string
  fields?: Field[]
  submit: string
  danger?: boolean
  run: (v: Values) => Promise<unknown>
}

/** The signed-in person's own username, password and passkeys. */
export default function Profile() {
  const navigate = useNavigate()
  const desktop = useIsDesktop()
  const toast = useToast()
  const { me } = useAccounts()
  const [form, setForm] = useState<Form | null>(null)
  const keys = useAsync(() => Access.passkeys(), [])
  const signOut = () => {
    session.clear()
    navigate('/signin', { replace: true })
  }

  return (
    <div className={desktop ? 'page page--d' : 'page'}>
      <TopBar onRefresh={() => keys.reload(true)} onSignOut={signOut} />
      <div style={{ padding: desktop ? '12px 40px 64px' : '8px 16px 64px', maxWidth: 900 }}>
        <ProfileTabs />
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
          <h1 className="d" style={{ margin: 0 }}>Profile</h1>
          <button type="button" className="btn btn-sm" onClick={signOut}><Ic.SignOut />Sign out</button>
        </div>
        {me && <p className="t2" style={{ margin: '6px 0 0' }}>{me.owner ? 'You own this panel.' : me.readOnly ? 'You can look at your projects but change nothing.' : 'You can manage the projects you were given.'}</p>}
        {me && <LoginForm key={String(me.fromEnv)} me={me} />}

        <section style={{ marginTop: 32 }}>
          <Sec
            title="Passkeys"
            right={
              Access.passkeysWork() && me && (
                <button type="button" className="btn btn-sm" onClick={() => setForm({ title: 'Add passkey', note: 'Your browser then asks for your fingerprint, face or device PIN.', fields: [{ key: 'name', label: 'Name', initial: 'This device' }], submit: 'Continue', run: (v) => Access.addPasskey(me, v.name) })}>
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
        {desktop && <MenuPicker />}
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
            keys.reload(true)
          }}
        />
      )}
    </div>
  )
}

function LoginForm({ me }: { me: Me }) {
  const toast = useToast()
  const [username, setUsername] = useState(me.username)
  const [password, setPassword] = useState('')
  const [again, setAgain] = useState('')
  const [current, setCurrent] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => setUsername(me.username), [me.username])
  // a login from the settings file can move over as it is
  const changed = me.fromEnv || username.trim() !== me.username || password !== ''

  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    if (password && password.length < 8) return setError('The new password needs at least 8 characters.')
    if (password !== again) return setError('The two new passwords are not the same.')
    setBusy(true)
    setError('')
    try {
      const { token } = await Access.saveProfile({ current, username, password })
      session.set(token)
      toast.push({ kind: 'success', title: password || me.fromEnv ? 'Saved. Other devices are signed out' : 'Saved' })
      setPassword('')
      setAgain('')
      setCurrent('')
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const input = (id: string, label: string, value: string, set: (v: string) => void, autoComplete: string, hint?: string) => (
    <div>
      <label className="lbl" htmlFor={id}>{label}</label>
      <div className="field">
        <input id={id} type={autoComplete === 'username' ? 'text' : 'password'} autoComplete={autoComplete} autoCapitalize="none" spellCheck={false} required={!hint} value={value} onChange={(e) => set(e.target.value)} />
      </div>
      {hint && <p className="t3" style={{ fontSize: 12, margin: '6px 0 0', lineHeight: 1.5 }}>{hint}</p>}
    </div>
  )

  return (
    <section style={{ marginTop: 28 }}>
      <Sec title="Username and password" />
      <form className="card" style={{ padding: 16, display: 'grid', gap: 16 }} onSubmit={(e) => void save(e)}>
        {me.fromEnv && (
          <p className="t2" style={{ margin: 0, fontSize: 13, lineHeight: 1.55 }}>
            This login comes from the server's .env file. Move it into the panel to change it here. The password is then stored as a hash in the panel's data folder and removed from .env.
          </p>
        )}
        {input('username', 'Username', username, setUsername, 'username')}
        {input('new-password', 'New password', password, setPassword, 'new-password', 'Leave empty to keep the current one. A new one signs out your other devices.')}
        {password && input('again', 'New password again', again, setAgain, 'new-password')}
        {changed && input('current', 'Current password', current, setCurrent, 'current-password')}
        {error && <p role="alert" className="red" style={{ margin: 0, fontSize: 13, lineHeight: 1.5 }}>{error}</p>}
        <div><button type="submit" className="btn btn-pri" disabled={busy || !changed}>{me.fromEnv ? 'Move login to the panel' : 'Save'}</button></div>
      </form>
    </section>
  )
}

/** Where the project menu sits; saved in this browser. */
function MenuPicker() {
  const [place, setPlace] = useState(getMenu)
  const pick = (p: MenuPlace) => {
    setMenu(p)
    setPlace(p)
  }
  return (
    <section style={{ marginTop: 32 }}>
      <Sec title="Project menu" />
      <div className="card" style={{ padding: 16, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 16 }}>
        <span className="t2">Where Servers, Volumes and the rest are listed in this browser</span>
        <span className="seg" role="group" aria-label="Project menu">
          {([['side', 'Left'], ['top', 'Top']] as const).map(([p, label]) => (
            <button key={p} type="button" aria-pressed={place === p} onClick={() => pick(p)}>{label}</button>
          ))}
        </span>
      </div>
    </section>
  )
}
