import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Access, session, type Me } from '../api'
import { useAccounts } from '../accounts'
import { useAsync } from '../hooks'
import { Ic } from '../icons'
import { FormDialog, type Field, type Values } from '../components/form'
import { useToast } from '../components/toast'
import { Block, SettingsPage } from '../components/settings'
import { Spinner } from '../components/ui'
import { ago } from '../format'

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
  const toast = useToast()
  const { me } = useAccounts()
  const [form, setForm] = useState<Form | null>(null)
  const keys = useAsync(() => Access.passkeys(), [])
  const signOut = () => {
    session.clear()
    navigate('/signin', { replace: true })
  }

  return (
    <SettingsPage
      title="Account"
      note={me && (me.owner ? 'You own this panel and can do everything in it.' : me.readOnly ? 'You can look at your projects but change nothing.' : 'You can manage the projects you were given.')}
      action={<button type="button" className="btn" onClick={signOut}><Ic.SignOut />Sign out</button>}
      onRefresh={() => keys.reload(true)}
    >
      {me && (
        <Block title="Username and password" note={me.fromEnv ? "This login comes from the server's .env file. Move it into the panel to change it here. The password is then stored as a hash in the panel's data folder and removed from .env." : 'A new password signs out your other devices.'}>
          <LoginForm key={String(me.fromEnv)} me={me} />
        </Block>
      )}
      <Block title="Passkeys" note={Access.passkeysWork() ? 'Sign in with your fingerprint, face or device PIN.' : 'Passkeys need HTTPS. Open the panel over https:// with a domain name to add one.'}>
        <div className="card list">
          {keys.error && <p className="red">{keys.error.message}</p>}
          {!keys.error && !keys.data?.length && <p className="t3">No passkeys yet</p>}
          {keys.data?.map((k) => (
            <div key={k.id} className="item">
              <span className="item-ico"><Ic.Key /></span>
              <span className="item-text"><b>{k.name}</b><span>{k.host}, added {ago(k.created)}</span></span>
              <button type="button" className="btn btn-sm btn-bare btn-dng" onClick={() => setForm({ title: `Delete ${k.name}`, note: 'You can no longer sign in with it.', submit: 'Delete passkey', danger: true, run: () => Access.removePasskey(k.id) })}>Delete</button>
            </div>
          ))}
          {Access.passkeysWork() && me && (
            <footer>
              <button type="button" className="btn btn-sm" onClick={() => setForm({ title: 'Add passkey', note: 'Your browser then asks for your fingerprint, face or device PIN.', fields: [{ key: 'name', label: 'Name', initial: 'This device' }], submit: 'Continue', run: (v) => Access.addPasskey(me, v.name) })}><Ic.Plus />Add passkey</button>
            </footer>
          )}
        </div>
      </Block>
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
    </SettingsPage>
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
      <form className="card" style={{ padding: 20, display: 'grid', gap: 16 }} onSubmit={(e) => void save(e)}>
        {input('username', 'Username', username, setUsername, 'username')}
        {input('new-password', 'New password', password, setPassword, 'new-password', 'Leave empty to keep the current one.')}
        {password && input('again', 'New password again', again, setAgain, 'new-password')}
        {changed && input('current', 'Current password', current, setCurrent, 'current-password')}
        {error && <p role="alert" className="red" style={{ margin: 0, fontSize: 13, lineHeight: 1.5 }}>{error}</p>}
        <div><button type="submit" className="btn btn-pri" disabled={busy || !changed}>{busy && <Spinner />}{me.fromEnv ? 'Move login to the panel' : 'Save'}</button></div>
      </form>
  )
}
