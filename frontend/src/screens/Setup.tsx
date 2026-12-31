import { useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { API, session } from '../api'
import { AuthPage } from '../components/auth-page'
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

  if (!token)
    return <AuthPage title="Setup" text={<>This page needs the full setup link. Run <span className="m">ctrlh setup</span> on your server to see it.</>} />

  return (
    <AuthPage title="Create your login" text="Next you add your first Hetzner project.">
      <form onSubmit={(e) => void submit(e)}>
        {field('su', 'Username', username, setUsername, 'username')}
        {field('sp', 'Password (at least 8 characters)', password, setPassword, 'new-password')}
        {field('sr', 'Repeat password', repeat, setRepeat, 'new-password')}
        {error && (
          <p role="alert" style={{ fontSize: 13, color: 'var(--accent-soft)', margin: '0 0 4px' }}>{error}</p>
        )}
        <button type="submit" className="btn btn-pri" style={{ width: '100%', marginTop: 4 }} disabled={busy}>
          {busy && <Spinner />}
          {busy ? 'Creating login…' : 'Create login'}
        </button>
      </form>
    </AuthPage>
  )
}
