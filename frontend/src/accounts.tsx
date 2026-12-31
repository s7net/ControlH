import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react'
import { API, activeAccount, notifyAccountChanged, session, Access, type Me } from './api'
import type { AccountInfo } from './types'

interface AccountContextValue {
  accounts: AccountInfo[]
  activeId: string
  active: AccountInfo | null
  loading: boolean
  loaded: boolean
  select: (id: string) => void
  reload: () => Promise<AccountInfo[]>
  me: Me | null
  /** false for read-only admins, and until we know */
  canWrite: boolean
}

// The last known projects and person, so a page refresh draws them at once
// instead of a placeholder. The server's answer replaces them when it differs.
const SEEN_KEY = 'hector.seen'
interface Seen {
  accounts: AccountInfo[]
  me: Me | null
}
const NOBODY: Seen = { accounts: [], me: null }

function readSeen(): Seen {
  try {
    const seen = session.get() ? (JSON.parse(localStorage.getItem(SEEN_KEY) ?? 'null') as Seen | null) : null
    return Array.isArray(seen?.accounts) ? seen : NOBODY
  } catch {
    return NOBODY
  }
}

const AccountCtx = createContext<AccountContextValue | null>(null)

export function useAccounts(): AccountContextValue {
  const ctx = useContext(AccountCtx)
  if (!ctx) throw new Error('AccountProvider missing')
  return ctx
}

export function AccountProvider({ children }: { children: ReactNode }) {
  const [seen, setSeen] = useState(readSeen)
  const { accounts, me } = seen
  const [activeId, setActiveId] = useState<string>(() => activeAccount.get())
  const [loading, setLoading] = useState(false)
  const [loaded, setLoaded] = useState(false)

  const remember = useCallback((next: Seen) => {
    const text = JSON.stringify(next)
    // same answer: keep the old objects, so nothing on screen redraws
    setSeen((old) => (JSON.stringify(old) === text ? old : next))
    try {
      if (next === NOBODY) localStorage.removeItem(SEEN_KEY)
      else localStorage.setItem(SEEN_KEY, text)
    } catch {
      /* storage full or blocked: the next refresh shows the placeholder */
    }
  }, [])

  const syncSelection = useCallback((list: AccountInfo[]) => {
    const current = activeAccount.get()
    if (list.length === 0) {
      activeAccount.clear()
      setActiveId('')
      return
    }
    if (current && list.some((a) => a.id === current)) {
      setActiveId(current)
      return
    }
    const next = list[0].id
    activeAccount.set(next)
    setActiveId(next)
  }, [])

  const reload = useCallback(async () => {
    if (!session.get()) {
      remember(NOBODY)
      setLoaded(false)
      return []
    }
    setLoading(true)
    try {
      const [list, who] = await Promise.all([API.accounts(), Access.me()])
      if (!session.get()) return [] // signed out while this was on its way
      remember({ accounts: list, me: who })
      syncSelection(list)
      setLoaded(true)
      return list
    } catch {
      return [] // still not loaded: "no projects" would be a guess
    } finally {
      setLoading(false)
    }
  }, [syncSelection, remember])

  useEffect(() => {
    if (session.get()) {
      void reload()
    }
    const onAuth = () => {
      if (session.get()) void reload()
      else {
        remember(NOBODY)
        setLoaded(false)
      }
    }
    window.addEventListener('hector:auth-changed', onAuth)
    window.addEventListener('hector:session-expired', onAuth)
    return () => {
      window.removeEventListener('hector:auth-changed', onAuth)
      window.removeEventListener('hector:session-expired', onAuth)
    }
  }, [reload, remember])

  const select = useCallback((id: string) => {
    if (id === activeAccount.get()) return
    activeAccount.set(id)
    setActiveId(id)
    notifyAccountChanged()
  }, [])

  const active = useMemo(
    () => accounts.find((a) => a.id === activeId) ?? accounts[0] ?? null,
    [accounts, activeId],
  )

  const value = useMemo<AccountContextValue>(
    () => ({ accounts, activeId: active?.id ?? (loaded ? '' : activeId), active, loading, loaded, select, reload, me, canWrite: !!me && !me.readOnly }),
    [accounts, active, activeId, loading, loaded, select, reload, me],
  )

  return <AccountCtx.Provider value={value}>{children}</AccountCtx.Provider>
}

/** Shows its children only to people who may change things. */
export function Writer({ children }: { children: ReactNode }) {
  return useAccounts().canWrite ? <>{children}</> : null
}
