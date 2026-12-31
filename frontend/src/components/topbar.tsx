import { useEffect, useRef, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { Ic } from '../icons'
import { ThemeToggle } from './theme-toggle'
import { useIsDesktop } from '../hooks'
import { useAccounts } from '../accounts'

/** The HECTOR mark: a 22/24px signal-red square with a cut corner. */
export function Logo({ size = 22 }: { size?: number }) {
  return (
    <span
      aria-hidden="true"
      style={{ width: size, height: size, background: 'var(--accent)', position: 'relative', display: 'inline-block', flex: 'none' }}
    >
      <span style={{ position: 'absolute', right: 4, top: 4, width: 7, height: 7, background: 'var(--bg)' }} />
    </span>
  )
}

const NAV_ITEMS = [
  { to: '/projects', label: 'Projects', match: (p: string) => p.startsWith('/projects') },
  { to: '/', label: 'Servers', match: (p: string) => p === '/' || p.startsWith('/servers') || p === '/new' },
  { to: '/floating-ips', label: 'Floating IPs', match: (p: string) => p.startsWith('/floating-ips') },
]

function AccountSwitcher({ compact }: { compact?: boolean }) {
  const { accounts, active, select } = useAccounts()
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onClick = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    window.addEventListener('mousedown', onClick)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousedown', onClick)
      window.removeEventListener('keydown', onKey)
    }
  }, [open])

  if (accounts.length === 0) {
    return (
      <button
        type="button"
        className="btn btn-sm btn-red"
        style={{ height: compact ? 32 : 34, padding: compact ? '0 10px' : '0 12px' }}
        onClick={() => navigate('/projects')}
      >
        <Ic.Plus />
        {compact ? 'Project' : 'New project'}
      </button>
    )
  }

  return (
    <div ref={ref} style={{ position: 'relative' }}>
      <button
        type="button"
        className="btn btn-sm"
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        style={{
          height: compact ? 32 : 34,
          padding: compact ? '0 8px' : '0 12px',
          gap: 8,
          maxWidth: compact ? 150 : 220,
          background: 'var(--card)',
          borderColor: open ? 'var(--ctrl)' : 'var(--line3)',
        }}
        title={active ? `Active project: ${active.name}` : 'Select project'}
      >
        <span className="sq sq-run" style={{ width: 7, height: 7 }} />
        <span
          style={{
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
            minWidth: 0,
          }}
        >
          {active?.name ?? 'Project'}
        </span>
        <Ic.ChevronDown />
      </button>

      {open && (
        <div
          role="listbox"
          aria-label="Projects"
          style={{
            position: 'absolute',
            top: 'calc(100% + 6px)',
            right: 0,
            minWidth: 230,
            maxWidth: 300,
            background: 'var(--card)',
            border: '1px solid var(--line3)',
            zIndex: 60,
          }}
        >
          <div className="eb" style={{ padding: '10px 12px 6px', fontSize: 9.5 }}>
            Projects ({accounts.length})
          </div>
          {accounts.map((acc) => {
            const isCurrent = acc.id === active?.id
            return (
              <button
                key={acc.id}
                type="button"
                role="option"
                aria-selected={isCurrent}
                onClick={() => {
                  setOpen(false)
                  select(acc.id)
                  // An open server belongs to the previous project.
                  if (pathname.startsWith('/servers/')) navigate('/')
                }}
                style={{
                  width: '100%',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 10,
                  padding: '10px 12px',
                  borderTop: '1px solid var(--line)',
                  background: isCurrent ? 'var(--field)' : 'transparent',
                }}
              >
                <span className={isCurrent ? 'sq sq-run' : 'sq sq-off'} style={{ width: 8, height: 8 }} />
                <span style={{ flex: 1, minWidth: 0 }}>
                  <span
                    style={{
                      display: 'block',
                      fontSize: 13,
                      fontWeight: isCurrent ? 600 : 500,
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {acc.name}
                  </span>
                  <span className="m t3" style={{ display: 'block', fontSize: 10, marginTop: 2 }}>
                    {acc.tokenHint}
                  </span>
                </span>
                {isCurrent && (
                  <span style={{ color: 'var(--run)', display: 'flex' }}>
                    <Ic.Check />
                  </span>
                )}
              </button>
            )
          })}
          <button
            type="button"
            onClick={() => {
              setOpen(false)
              navigate('/projects')
            }}
            style={{
              width: '100%',
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              padding: '10px 12px',
              borderTop: '1px solid var(--line3)',
              color: 'var(--accent-soft)',
            }}
          >
            <Ic.Key />
            <span className="m" style={{ fontSize: 11, letterSpacing: '.1em', textTransform: 'uppercase' }}>
              All projects
            </span>
          </button>
        </div>
      )}
    </div>
  )
}

export function TopBar({
  onRefresh,
  onSignOut,
  showRefresh = true,
}: {
  onRefresh?: () => void
  onSignOut: () => void
  showRefresh?: boolean
}) {
  const desktop = useIsDesktop()
  const { pathname } = useLocation()
  const height = desktop ? 64 : 52
  const padding = desktop ? '0 28px 0 40px' : '0 8px 0 16px'

  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', height, padding, gap: 12 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: desktop ? 28 : 10, minWidth: 0 }}>
          <Link to="/" style={{ display: 'flex', alignItems: 'center', gap: desktop ? 12 : 10, flex: 'none' }}>
            <Logo size={desktop ? 24 : 22} />
            <span
              className="m"
              style={{ fontSize: desktop ? 12 : 11, letterSpacing: desktop ? '.22em' : '.2em', color: 'var(--t2)' }}
            >
              HECTOR
            </span>
          </Link>

          {desktop && (
            <nav aria-label="Primary" style={{ display: 'flex', alignItems: 'center', gap: 22 }}>
              {NAV_ITEMS.map((item) => {
                const active = item.match(pathname)
                return (
                  <Link
                    key={item.to}
                    to={item.to}
                    className={active ? 'tab tab-on' : 'tab'}
                    style={{ height: 64 }}
                  >
                    {item.label}
                  </Link>
                )
              })}
            </nav>
          )}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: desktop ? 8 : 2 }}>
          <AccountSwitcher compact={!desktop} />
          {desktop && (
            <a
              className="btn btn-ico btn-bare"
              href="https://t.me/erfjabs"
              target="_blank"
              rel="noreferrer"
              aria-label="Telegram channel"
              title="Telegram · @erfjabs"
            >
              <Ic.Telegram />
            </a>
          )}
          <ThemeToggle />
          {showRefresh && (
            <button className="btn btn-ico btn-bare" aria-label="Refresh" onClick={onRefresh} type="button">
              <Ic.Refresh />
            </button>
          )}
          <button className="btn btn-ico btn-bare" aria-label="Sign out" title="Sign out" onClick={onSignOut} type="button">
            <Ic.SignOut />
          </button>
        </div>
      </div>

      {!desktop && (
        <nav
          aria-label="Primary"
          className="hscroll"
          style={{
            display: 'flex',
            gap: 20,
            padding: '0 16px',
            borderTop: '1px solid var(--line)',
            borderBottom: '1px solid var(--line)',
          }}
        >
          {NAV_ITEMS.map((item) => {
            const active = item.match(pathname)
            return (
              <Link
                key={item.to}
                to={item.to}
                className={active ? 'tab tab-on' : 'tab'}
                style={{ height: 42, fontSize: 11 }}
              >
                {item.label}
              </Link>
            )
          })}
        </nav>
      )}
    </div>
  )
}
