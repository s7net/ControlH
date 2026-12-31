import { useEffect } from 'react'
import { Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import { ErrorBoundary } from './components/boundary'
import { session } from './api'
import SignIn from './screens/SignIn'
import Setup from './screens/Setup'
import Servers from './screens/Servers'
import ServerDetail from './screens/ServerDetail'
import Rescale from './screens/Rescale'
import NewServer from './screens/NewServer'
import Created from './screens/Created'
import Projects from './screens/Projects'
import FloatingIPs from './screens/FloatingIPs'
import Console from './screens/Console'
import AccessPage from './screens/Access'
import BotsPage from './screens/Bots'
import CachePage from './screens/Cache'
import Profile from './screens/Profile'
import Resource from './screens/Resource'
import ObjectStorage from './screens/ObjectStorage'

function RequireAuth({ children }: { children: React.ReactNode }) {
  if (!session.get()) return <Navigate to="/signin" replace />
  return <>{children}</>
}

export default function App() {
  const navigate = useNavigate()
  const { pathname } = useLocation()

  // Ctrl/Cmd+A selects the top-most open dialog/sheet (or the page), never
  // the list sitting behind it. Inputs keep their own select-all.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.key === 'a' || e.key === 'A') || !(e.ctrlKey || e.metaKey) || e.altKey) return
      const el = document.activeElement
      if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || (el as HTMLElement | null)?.isContentEditable) return
      const dialogs = document.querySelectorAll<HTMLElement>('[role="dialog"]')
      const scope = dialogs.length ? dialogs[dialogs.length - 1] : document.getElementById('root')
      if (!scope) return
      e.preventDefault()
      window.getSelection()?.selectAllChildren(scope)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  // Any 401 with code "session" (expired token) drops the user back to sign-in.
  useEffect(() => {
    const onExpired = () => {
      session.clear()
      navigate('/signin', { replace: true })
    }
    window.addEventListener('hector:session-expired', onExpired)
    return () => window.removeEventListener('hector:session-expired', onExpired)
  }, [navigate])

  return (
    <ErrorBoundary resetKey={pathname}>
    <Routes>
      <Route path="/signin" element={session.get() ? <Navigate to="/" replace /> : <SignIn />} />
      <Route path="/setup" element={<Setup />} />
      <Route
        path="/"
        element={
          <RequireAuth>
            <Servers />
          </RequireAuth>
        }
      />
      <Route
        path="/servers/:id"
        element={
          <RequireAuth>
            <ServerDetail />
          </RequireAuth>
        }
      />
      <Route
        path="/servers/:id/:tab"
        element={
          <RequireAuth>
            <ServerDetail />
          </RequireAuth>
        }
      />
      <Route
        path="/servers/:id/rescale"
        element={
          <RequireAuth>
            <Rescale />
          </RequireAuth>
        }
      />
      <Route
        path="/servers/:id/created"
        element={
          <RequireAuth>
            <Created />
          </RequireAuth>
        }
      />
      <Route
        path="/new"
        element={
          <RequireAuth>
            <NewServer />
          </RequireAuth>
        }
      />
      <Route
        path="/floating-ips"
        element={
          <RequireAuth>
            <FloatingIPs />
          </RequireAuth>
        }
      />
      <Route
        path="/projects"
        element={
          <RequireAuth>
            <Projects />
          </RequireAuth>
        }
      />
      <Route path="/servers/:id/console" element={<RequireAuth><Console /></RequireAuth>} />
      <Route path="/settings/account" element={<RequireAuth><Profile /></RequireAuth>} />
      <Route path="/settings/bots" element={<RequireAuth><BotsPage /></RequireAuth>} />
      <Route path="/settings/cache" element={<RequireAuth><CachePage /></RequireAuth>} />
      <Route path="/settings/admins" element={<RequireAuth><AccessPage /></RequireAuth>} />
      {/* where they were before; bookmarks still work */}
      {[['/profile', 'account'], ['/bots', 'bots'], ['/access', 'admins'], ['/settings', 'account']].map(([from, to]) => (
        <Route key={from} path={from} element={<Navigate to={`/settings/${to}`} replace />} />
      ))}
      {['/object-storage', '/object-storage/:location/:bucket'].map((path) => (
        <Route key={path} path={path} element={<RequireAuth><ObjectStorage /></RequireAuth>} />
      ))}
      {['/:section', '/:section/:id'].map((path) => (
        <Route key={path} path={path} element={<RequireAuth><Resource /></RequireAuth>} />
      ))}
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
    </ErrorBoundary>
  )
}
