import { useEffect, useRef, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { Ic } from '../icons'
import { ThemeToggle } from './theme-toggle'
import { useIsDesktop } from '../hooks'
import { Spinner } from './ui'
import { useAccounts } from '../accounts'
import { leaving, morph } from '../motion'
import { getMenu, setMenu, type MenuPlace } from '../theme'

export function Logo({ size = 22 }: { size?: number }) {
  // inline, not logo.svg: the squares follow the panel's theme, not the system's
  return (
    <svg className="logo" viewBox="0 0 32 32" width={size} height={size} aria-hidden="true" fill="currentColor" style={{ display: 'block', flex: 'none' }}>
      <rect x="3" y="3" width="11.5" height="11.5" rx="3" />
      <circle cx="23.25" cy="8.75" r="5.75" fill="var(--brand)" />
      <rect x="3" y="17.5" width="11.5" height="11.5" rx="3" />
      <rect x="17.5" y="17.5" width="11.5" height="11.5" rx="3" />
    </svg>
  )
}

const under = (path: string, root: string) => path === root || path.startsWith(`${root}/`)
const entry = (to: string, label: string, icon: () => React.ReactNode, also?: string) => ({
  to,
  label,
  icon,
  match: (p: string) => under(p, to) || (!!also && under(p, also)),
})

// Sections inside one project, like the Hetzner console's project menu.
// Grouped by what belongs together: compute, storage, network, the rest.
const PROJECT_NAV = [
  { to: '/', label: 'Servers', icon: Ic.Server, match: (p: string) => p === '/' || p.startsWith('/servers') || p === '/new' },
  entry('/snapshots', 'Images', Ic.Camera, '/backups'),
  entry('/placement-groups', 'Placement groups', Ic.Copy),
  entry('/volumes', 'Volumes', Ic.Disc),
  entry('/object-storage', 'Object Storage', Ic.Layers),
  entry('/storage-boxes', 'Storage Boxes', Ic.Box),
  entry('/primary-ips', 'IPs', Ic.Globe, '/floating-ips'),
  entry('/networks', 'Networks', Ic.Link),
  entry('/load-balancers', 'Load Balancers', Ic.Rescale),
  entry('/firewalls', 'Firewalls', Ic.Shield),
  entry('/dns', 'DNS', Ic.Tag),
  entry('/ssh-keys', 'Security', Ic.Key, '/certificates'),
  entry('/inference', 'Inference', Ic.Chip, '/inference-models'),
]
const GROUP_STARTS = ['/volumes', '/primary-ips', '/ssh-keys']

// The panel itself, in the same menu.
const SETTINGS_NAV = [entry('/settings/account', 'Account', Ic.User), entry('/settings/admins', 'Admins', Ic.Users), entry('/settings/bots', 'Bots', Ic.Chat), entry('/settings/cache', 'Cache', Ic.Layers)]

function AccountSwitcher({ compact }: { compact?: boolean }) {
  const { accounts, active, loaded, select } = useAccounts()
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

  if (accounts.length === 0 && !loaded) {
    return <span className="skel" role="status" aria-label="Loading projects" style={{ width: 110, height: 32 }} />
  }

  if (accounts.length === 0) {
    return (
      <button
        type="button"
        className="btn btn-sm btn-pri"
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
          ref={leaving}
          className="drop"
          role="listbox"
          aria-label="Projects"
          style={{
            position: 'absolute',
            top: 'calc(100% + 6px)',
            left: 0,
            minWidth: 230,
            maxWidth: 300,
            background: 'var(--card)',
            borderRadius: 12,
            boxShadow: 'var(--shadow)',
            overflow: 'hidden',
            zIndex: 60,
          }}
        >
          <div className="eb" style={{ padding: '10px 12px 6px', fontSize: 12 }}>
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
                  if (pathname.startsWith('/object-storage/')) navigate('/object-storage')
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
                  <span className="m t3" style={{ display: 'block', fontSize: 12, marginTop: 2 }}>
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
              color: 'var(--t2)',
            }}
          >
            <Ic.Key />
            <span className="m" style={{ fontSize: 12, letterSpacing: '.1em', textTransform: 'uppercase' }}>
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
  onRefresh?: () => unknown
  onSignOut: () => void
  showRefresh?: boolean
}) {
  const desktop = useIsDesktop()
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const height = desktop ? 64 : 52
  const { me } = useAccounts()
  const [refreshing, setRefreshing] = useState(false)
  const refresh = async () => {
    if (refreshing) return
    setRefreshing(true)
    // a quick answer still shows one full quarter turn of the logo
    await Promise.allSettled([onRefresh?.(), new Promise((r) => setTimeout(r, 800))])
    setRefreshing(false)
  }
  const settings = pathname.startsWith('/settings')
  const hasMenu = pathname !== '/projects'
  const nav = !settings ? PROJECT_NAV : me?.owner ? SETTINGS_NAV : SETTINGS_NAV.filter((item) => item.label !== 'Admins' && item.label !== 'Cache')
  const [menu, setMenuOpen] = useState(false)
  const [place, setPlace] = useState(getMenu)
  const menuButton = (to: MenuPlace, label: string, icon: React.ReactNode) => (
    <button type="button" className="tab" title={place === 'side' ? undefined : label} onClick={() => { setMenu(to); setPlace(to) }}>
      {icon}
      <span className="nav-label">{label}</span>
    </button>
  )
  const here = nav.find((item) => item.match(pathname))
  const padding = desktop ? '0 28px 0 40px' : '0 8px 0 16px'

  return (
    <div className={hasMenu ? 'in-project' : undefined}>
      <div className="topbar" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', height, padding, gap: 12 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: desktop ? 14 : 10, minWidth: 0 }}>
          <Link to="/projects" aria-label="All projects" style={{ display: 'flex', alignItems: 'center', gap: desktop ? 12 : 10, flex: 'none' }}>
            <Logo size={desktop ? 24 : 22} />
            {(desktop || !hasMenu) && (
              <span
                style={{ fontSize: 14, fontWeight: 500 }}
              >
                ControlH
              </span>
            )}
          </Link>
          {desktop && hasMenu && (
            <>
              <span className="t3" aria-hidden="true">/</span>
              <Link to="/projects" style={{ fontSize: 14, fontWeight: 500 }}>Projects</Link>
            </>
          )}
          {hasMenu && (
            <>
              <span className="t3" aria-hidden="true">/</span>
              {settings ? <span style={{ fontSize: 14, fontWeight: 500 }}>Settings</span> : <AccountSwitcher compact={!desktop} />}
            </>
          )}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: desktop ? 8 : 2 }}>
          {showRefresh && (
            <button className="btn btn-ico btn-bare" aria-label={refreshing ? 'Refreshing' : 'Refresh'} title="Refresh" aria-busy={refreshing} onClick={() => void refresh()} type="button">
              {refreshing ? <Spinner size={18} /> : <Ic.Refresh />}
            </button>
          )}
          <ThemeToggle />
          <Link to="/settings/account" className="btn btn-ico btn-bare" aria-label="Settings" title="Settings" aria-current={settings ? 'page' : undefined}>
            <Ic.Gear />
          </Link>
          {/* phones have no room for it; Settings → Account has it too */}
          {desktop && (
            <button className="btn btn-ico btn-bare" aria-label="Sign out" title="Sign out" onClick={onSignOut} type="button">
              <Ic.SignOut />
            </button>
          )}
        </div>
      </div>

      {hasMenu && !desktop && here && (
        <button type="button" className="nav-pick" aria-expanded={menu} aria-controls="project-menu" onClick={() => setMenuOpen((v) => !v)}>
          <here.icon />
          <span style={{ flex: 1 }}>{here.label}</span>
          <span className="t3" style={{ display: 'inline-flex', transform: menu ? 'rotate(180deg)' : undefined, transition: 'transform .25s' }}><Ic.ChevronDown /></span>
        </button>
      )}
      {hasMenu && (desktop || menu || !here) && (
        <nav id="project-menu" aria-label={settings ? 'Settings' : 'Project'} className={desktop ? 'project-nav hscroll' : 'nav-grid'}>
          {nav.map((item) => {
            const active = item.match(pathname)
            return (
              <Link key={item.to} to={item.to} title={place === 'mini' ? item.label : undefined} ref={active && desktop ? (el) => el?.scrollIntoView({ block: 'nearest', inline: 'nearest' }) : undefined} onClick={(e) => {
                setMenuOpen(false)
                if (!desktop || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
                e.preventDefault()
                morph('nav', () => navigate(item.to))
              }} aria-current={active ? 'page' : undefined} className={`tab${active ? ' tab-on' : ''}${GROUP_STARTS.includes(item.to) ? ' tab-gap' : ''}`}>
                <item.icon />
                <span className="nav-label">{item.label}</span>
                {active && desktop && <span className="nav-ind" />}
              </Link>
            )
          })}
          {desktop && (
            <div className="menu-tools">
              {place === 'side' && menuButton('mini', 'Collapse menu', <Ic.MenuLeft />)}
              {place === 'mini' && menuButton('side', 'Expand menu', <Ic.MenuLeft />)}
              {place === 'top' ? menuButton('side', 'Menu on the left', <Ic.MenuLeft />) : menuButton('top', 'Menu on top', <Ic.MenuTop />)}
            </div>
          )}
        </nav>
      )}
    </div>
  )
}
