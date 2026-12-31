import type { ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { session } from '../api'
import { useIsDesktop } from '../hooks'
import { TopBar } from './topbar'

/** The frame of every settings page: menu, title, one line about it, action. */
export function SettingsPage({ title, note, action, onRefresh, children }: { title: string; note?: ReactNode; action?: ReactNode; onRefresh: () => unknown; children: ReactNode }) {
  const navigate = useNavigate()
  const desktop = useIsDesktop()
  return (
    <div className={desktop ? 'page page--d' : 'page'}>
      <TopBar onRefresh={onRefresh} onSignOut={() => { session.clear(); navigate('/signin', { replace: true }) }} />
      <main className="settings">
        <header>
          <div>
            <h1 className="d">{title}</h1>
            {note && <p className="t2">{note}</p>}
          </div>
          {action}
        </header>
        {children}
      </main>
    </div>
  )
}

/** A settings block: what it is on the left, the controls on the right. */
export function Block({ title, note, children }: { title: string; note?: ReactNode; children: ReactNode }) {
  return (
    <section className="block">
      <div>
        <h2>{title}</h2>
        {note && <p>{note}</p>}
      </div>
      <div>{children}</div>
    </section>
  )
}

export function Face({ name }: { name: string }) {
  return <span className="face" aria-hidden="true">{[...(name || '?')][0].toUpperCase()}</span>
}
