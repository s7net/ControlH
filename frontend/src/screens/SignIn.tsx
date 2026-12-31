import { useEffect, useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { Access, API, ApiError, session } from '../api'
import { Ic } from '../icons'
import { Logo } from '../components/topbar'
import { ThemeToggle } from '../components/theme-toggle'
import { Spinner } from '../components/ui'

/** M · Sign in — the whole panel is one admin account configured on the server. */
export default function SignIn() {
  const navigate = useNavigate()
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [reveal, setReveal] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState<'' | 'password' | 'passkey'>('')

  const [needsSetup, setNeedsSetup] = useState(false)

  useEffect(() => {
    API.health().then((h) => setNeedsSetup(!h.loginConfigured), () => {})
  }, [])

  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy('password')
    setError('')
    try {
      const { token } = await API.login(username, password)
      session.set(token)
      navigate('/projects', { replace: true })
    } catch (err) {
      const message =
        err instanceof ApiError && err.status === 401 ? 'Wrong username or password' : err instanceof Error ? err.message : 'Sign in failed'
      setError(message)
    } finally {
      setBusy('')
    }
  }

  async function withPasskey() {
    setBusy('passkey')
    setError('')
    try {
      const { token } = await Access.passkeyLogin()
      session.set(token)
      navigate('/projects', { replace: true })
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign in failed')
    } finally {
      setBusy('')
    }
  }

  return (
    // Flow layout, not absolute offsets: on short phones (SE: 667px) and with
    // the keyboard open, the old top:150/bottom:197 blocks overlapped.
    <div
      className="page"
      style={{ minHeight: '100dvh', display: 'flex', flexDirection: 'column', padding: 'clamp(40px, 16vh, 150px) 16px 40px', gap: 40 }}
    >
      <div style={{ position: 'absolute', top: 14, right: 14 }}>
        <ThemeToggle />
      </div>
      <div>
        <Logo size={40} />
        <h1 className="d" style={{ margin: '26px 0 0', fontSize: 50 }}>
          ControlH
        </h1>
        <p className="t2" style={{ fontSize: 14, margin: '16px 0 0' }}>
          Sign in to manage your Hetzner projects.
        </p>
      </div>

      <form onSubmit={submit} style={{ marginTop: 'auto', marginBottom: 'clamp(0px, 12vh, 157px)' }}>
        <label className="lbl" htmlFor="u">
          Username
        </label>
        <div className="field">
          <input
            id="u"
            autoComplete="username"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            value={username}
            onChange={(e) => setUsername(e.target.value)}
          />
        </div>

        <label className="lbl" htmlFor="p" style={{ marginTop: 16 }}>
          Password
        </label>
        <div className="field" style={error ? { borderColor: 'var(--accent)' } : undefined}>
          <input
            id="p"
            type={reveal ? 'text' : 'password'}
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          <button
            type="button"
            className="btn btn-ico btn-bare"
            aria-label={reveal ? 'Hide password' : 'Show password'}
            style={{ marginRight: -12 }}
            onClick={() => setReveal((v) => !v)}
          >
            <Ic.Eye />
          </button>
        </div>

        {needsSetup && (
          <p className="t2" style={{ fontSize: 13, lineHeight: 1.5, margin: '12px 0 0' }}>
            This panel has no login yet. Run <span className="m">ctrlh setup</span> on your server and open the link it shows.
          </p>
        )}

        {error && (
          <div role="alert" className="m" style={{ fontSize: 12, color: 'var(--accent-soft)', marginTop: 8, display: 'flex', gap: 8, alignItems: 'center' }}>
            <span className="sq sq-err" style={{ width: 7, height: 7 }} />
            {error}
          </div>
        )}

        <button
          type="submit"
          className={!!busy || !username.trim() || !password ? 'btn btn-pri btn-dis' : 'btn btn-pri'}
          style={{ width: '100%', height: 54, fontSize: 13, marginTop: 22 }}
          disabled={!!busy || !username.trim() || !password}
        >
          {busy === 'password' && <Spinner />}
          {busy === 'password' ? 'Signing in…' : 'Sign in'}
        </button>
        {Access.passkeysWork() && (
          <button type="button" className="btn" disabled={!!busy} style={{ width: '100%', marginTop: 10 }} onClick={() => void withPasskey()}>
            {busy === 'passkey' ? <Spinner /> : <Ic.Key />}
            Sign in with a passkey
          </button>
        )}
      </form>
    </div>
  )
}
