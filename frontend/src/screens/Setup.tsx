import { useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { API, session } from '../api'
import { Logo } from '../components/topbar'
import { ThemeToggle } from '../components/theme-toggle'
import { Spinner } from '../components/ui'

/** First run: the one-time link from `ctrlh setup` lands here. The token is
 *  in the URL fragment, which browsers never send to servers or log. */
export default function Setup() {
  const navigate = useNavigate()
  const [token] = useState(() => window.location.hash.slice(1))
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [repeat, setRepeat] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (password !== repeat) {
      setError('The passwords do not match.')
      return
    }
    setBusy(true)
    setError('')
    try {
      const res = await API.setup(token, username.trim(), password)
      session.set(res.token)
      navigate('/projects', { replace: true, state: { newProject: true } })
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Setup failed')
      setBusy(false)
    }
  }

  const field = (id: string, label: string, value: string, onChange: (v: string) => void, autoComplete: string) => (
    <div style={{ marginBottom: 16 }}>
      <label className="lbl" htmlFor={id}>{label}</label>
      <div className="field">
        <input
          id={id}
          type={autoComplete === 'username' ? 'text' : 'password'}
          required
          minLength={autoComplete === 'username' ? undefined : 8}
          autoComplete={autoComplete}
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          value={value}
          onChange={(e) => onChange(e.target.value)}
        />
      </div>
    </div>
  )

  return (
    <div className="page" style={{ padding: 'clamp(40px, 12vh, 120px) 16px 40px' }}>
      <div style={{ position: 'absolute', top: 14, right: 14 }}>
        <ThemeToggle />
      </div>
      <Logo size={40} />
      <h1 className="d" style={{ margin: '26px 0 0', fontSize: 50 }}>Setup</h1>
      {token ? (
        <form onSubmit={(e) => void submit(e)} style={{ marginTop: 20 }}>
          <p className="t2" style={{ fontSize: 14, lineHeight: 1.55, margin: '0 0 28px' }}>
            Choose the login for this panel. Next you add your first Hetzner project.
          </p>
          {field('su', 'Username', username, setUsername, 'username')}
          {field('sp', 'Password (at least 8 characters)', password, setPassword, 'new-password')}
          {field('sr', 'Repeat password', repeat, setRepeat, 'new-password')}
          {error && (
            <p role="alert" style={{ fontSize: 13, color: 'var(--accent-soft)', margin: '0 0 4px' }}>{error}</p>
          )}
          <button type="submit" className="btn btn-pri" style={{ width: '100%', height: 54, fontSize: 13, marginTop: 6 }} disabled={busy}>
            {busy && <Spinner />}
            {busy ? 'Creating login…' : 'Create login'}
          </button>
        </form>
      ) : (
        <p className="t2" style={{ fontSize: 14, lineHeight: 1.55, marginTop: 20 }}>
          This page needs the full setup link. Run <span className="m">ctrlh setup</span> on your server to see it.
        </p>
      )}
    </div>
  )
}
