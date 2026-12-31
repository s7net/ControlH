import type { ReactNode } from 'react'
import { Logo } from './topbar'
import { ThemeToggle } from './theme-toggle'

/** Sign in and setup: the form on the left, a picture on the right where there is room. */
export function AuthPage({ title, text, children }: { title: string; text: ReactNode; children?: ReactNode }) {
  return (
    <div className="auth">
      <main className="auth-side">
        <header>
          <span className="auth-brand"><Logo size={24} />ControlH</span>
          <ThemeToggle />
        </header>
        <div className="auth-form">
          <h1 className="d">{title}</h1>
          <p className="t2">{text}</p>
          {children}
        </div>
      </main>
      <div className="auth-pic" />
    </div>
  )
}
