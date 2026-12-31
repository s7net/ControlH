import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react'
import { API, activeAccount, notifyAccountChanged, session } from './api'
import type { AccountInfo } from './types'

interface AccountContextValue {
  accounts: AccountInfo[]
  activeId: string
  active: AccountInfo | null
  loading: boolean
  loaded: boolean
  select: (id: string) => void
  reload: () => Promise<AccountInfo[]>
}

const AccountCtx = createContext<AccountContextValue | null>(null)

export function useAccounts(): AccountContextValue {
  const ctx = useContext(AccountCtx)
  if (!ctx) throw new Error('AccountProvider missing')
  return ctx
}

export function AccountProvider({ children }: { children: ReactNode }) {
  const [accounts, setAccounts] = useState<AccountInfo[]>([])
  const [activeId, setActiveId] = useState<string>(() => activeAccount.get())
  const [loading, setLoading] = useState(false)
  const [loaded, setLoaded] = useState(false)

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
      setAccounts([])
      setLoaded(false)
      return []
    }
    setLoading(true)
    try {
      const list = await API.accounts()
      setAccounts(list)
      syncSelection(list)
      setLoaded(true)
      return list
    } catch {
      return [] // still not loaded: "no projects" would be a guess
    } finally {
      setLoading(false)
    }
  }, [syncSelection])

  useEffect(() => {
    if (session.get()) {
      void reload()
    }
    const onAuth = () => {
      if (session.get()) void reload()
      else {
        setAccounts([])
        setLoaded(false)
      }
    }
    window.addEventListener('hector:auth-changed', onAuth)
    window.addEventListener('hector:session-expired', onAuth)
    return () => {
      window.removeEventListener('hector:auth-changed', onAuth)
      window.removeEventListener('hector:session-expired', onAuth)
    }
  }, [reload])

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
    () => ({ accounts, activeId: active?.id ?? (loaded ? '' : activeId), active, loading, loaded, select, reload }),
    [accounts, active, activeId, loading, loaded, select, reload],
  )

  return <AccountCtx.Provider value={value}>{children}</AccountCtx.Provider>
}
