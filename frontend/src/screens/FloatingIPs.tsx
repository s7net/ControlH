import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { API, CATALOG_CACHE, notifyChanged, session, takeFleetDirty } from '../api'
import { useAccounts } from '../accounts'
import { copyText, useAsync, useIsDesktop, useOnChanged } from '../hooks'
import { Ic } from '../icons'
import { TopBar } from '../components/topbar'
import { Overlay } from '../components/sheets'
import { ErrorPanel, SkeletonFleet } from '../components/states'
import { Sec, Spinner, Sw, Tag } from '../components/ui'
import { useToast } from '../components/toast'
import { age, euro } from '../format'
import type { Catalog, Fleet, FloatingIPItem, FloatingIPsView } from '../types'

type Filter = 'all' | 'assigned' | 'unassigned' | 'ipv4' | 'ipv6'

const pad2 = (n: number) => String(n).padStart(2, '0')

const DESKTOP_COLS =
  'minmax(190px, 1.4fr) minmax(170px, 1.3fr) minmax(100px, .8fr) minmax(170px, 1.3fr) 90px 32px'

function matches(item: FloatingIPItem, filter: Filter): boolean {
  if (filter === 'all') return true
  if (filter === 'assigned') return item.serverId !== null
  if (filter === 'unassigned') return item.serverId === null
  return item.type.toLowerCase() === filter
}

export default function FloatingIPs() {
  const navigate = useNavigate()
  const desktop = useIsDesktop()
  const toast = useToast()
  const { activeId } = useAccounts()

  const [filter, setFilter] = useState<Filter>('all')
  const [query, setQuery] = useState('')
  const [createOpen, setCreateOpen] = useState(false)
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const freshNext = useRef(false)

  const fips = useAsync<FloatingIPsView>(
    () => {
      const fresh = freshNext.current || takeFleetDirty()
      freshNext.current = false
      return API.floatingIPs(fresh)
    },
    [activeId],
    { pollMs: 15000, cache: { key: `floating-ips:${activeId}`, ttlMs: 15000 } },
  )

  const fleet = useAsync<Fleet>(() => API.fleet(false), [activeId], {
    cache: { key: `fleet:${activeId}`, ttlMs: 30000 },
  })

  const catalog = useAsync<Catalog>(() => API.catalog(), [activeId], {
    cache: { key: `${CATALOG_CACHE.key}:${activeId}`, ttlMs: CATALOG_CACHE.ttlMs },
  })

  useOnChanged(() => fips.reload(true))

  const refresh = () => {
    freshNext.current = true
    fips.reload(true)
    fleet.reload(true)
  }

  // "/" focuses search.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey) return
      const el = document.activeElement
      if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || (el as HTMLElement | null)?.isContentEditable) return
      if (!searchRef.current) return
      e.preventDefault()
      searchRef.current.focus()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  // Close sheet when account changes.
  useEffect(() => {
    setSelectedId(null)
  }, [activeId])

  const items = fips.data?.floatingIps ?? []
  const summary = fips.data?.summary
  const servers = fleet.data?.servers ?? []

  const selected = useMemo(
    () => (selectedId !== null ? items.find((f) => f.id === selectedId) ?? null : null),
    [items, selectedId],
  )

  const visible = useMemo(() => {
    const list = items
      .filter((f) => matches(f, filter))
      .filter((f) => {
        if (!query.trim()) return true
        const q = query.trim().toLowerCase()
        return (
          f.ip.toLowerCase().includes(q) ||
          f.name.toLowerCase().includes(q) ||
          f.description.toLowerCase().includes(q) ||
          f.serverName.toLowerCase().includes(q) ||
          f.location.code.toLowerCase().includes(q) ||
          f.location.city.toLowerCase().includes(q)
        )
      })
    return [...list].sort((a, b) => Date.parse(b.created) - Date.parse(a.created) || b.id - a.id)
  }, [items, filter, query])

  const counts = useMemo(() => {
    const c = { all: items.length, assigned: 0, unassigned: 0, ipv4: 0, ipv6: 0 }
    for (const f of items) {
      if (f.serverId !== null) c.assigned++
      else c.unassigned++
      if (f.type === 'ipv6') c.ipv6++
      else c.ipv4++
    }
    return c
  }, [items])

  const signOut = () => {
    session.clear()
    navigate('/signin', { replace: true })
  }

  const copyIp = (e: React.MouseEvent, ip: string) => {
    e.stopPropagation()
    void copyText(ip).then((ok) =>
      toast.push(ok ? { kind: 'success', title: 'Floating IP copied' } : { kind: 'error', title: 'Copy failed', detail: ip }),
    )
  }

  const px = desktop ? 40 : 16

  return (
    <div className={desktop ? 'page page--d' : 'page'}>
      <TopBar onRefresh={refresh} onSignOut={signOut} />

      {fips.loading && !fips.data ? (
        <section style={{ padding: desktop ? '26px 40px 0' : '14px 16px 0' }}>
          <SkeletonFleet desktop={desktop} />
        </section>
      ) : fips.error && !fips.data ? (
        <section style={{ padding: desktop ? '26px 40px 0' : '14px 16px 0' }}>
          <ErrorPanel error={fips.error} onRetry={refresh} />
        </section>
      ) : (
        <>
          <section
            style={{
              display: 'flex',
              alignItems: 'flex-end',
              justifyContent: 'space-between',
              padding: desktop ? '26px 40px 0' : '14px 16px 0',
              gap: 16,
              flexWrap: 'wrap',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'flex-start', gap: desktop ? 18 : 12 }}>
              <h1 className="d" style={{ margin: 0, fontSize: desktop ? 92 : 42 }}>
                Floating IPs
              </h1>
              <span className="d" style={{ fontSize: desktop ? 38 : 42, color: 'var(--accent)', marginTop: desktop ? 4 : 0 }}>
                {pad2(items.length)}
              </span>
            </div>

            {items.length === 0 && (
              <button
                type="button"
                className="btn btn-red"
                style={{ height: 44, padding: '0 20px' }}
                onClick={() => setCreateOpen(true)}
              >
                <Ic.Plus />
                New Floating IP
              </button>
            )}
          </section>

          {items.length === 0 ? (
            <section style={{ padding: `36px ${px}px 48px` }}>
              <div className="card" style={{ padding: desktop ? 32 : 20, maxWidth: 540 }}>
                <p style={{ fontSize: 20, fontWeight: 600, letterSpacing: '-0.02em', lineHeight: 1.25, margin: 0 }}>
                  This project has no Floating IPs yet.
                </p>
                <p className="t2" style={{ fontSize: 13.5, lineHeight: 1.55, margin: '8px 0 0' }}>
                  Allocate a static IPv4 or IPv6 Floating IP and move it instantly between servers in this Hetzner project.
                </p>
                <button
                  type="button"
                  className="btn btn-red"
                  style={{ height: 48, padding: '0 20px', marginTop: 20 }}
                  onClick={() => setCreateOpen(true)}
                >
                  <Ic.Plus />
                  Create Floating IP
                </button>
              </div>
            </section>
          ) : (
            <>
              <section style={{ padding: desktop ? '26px 40px 0' : '20px 16px 0' }}>
                <div
                  className="grid1"
                  style={{ gridTemplateColumns: desktop ? 'repeat(5, minmax(0, 1fr))' : 'repeat(2, minmax(0, 1fr))' }}
                >
                  {desktop && (
                    <div style={{ padding: '16px 18px' }}>
                      <div className="eb">Total</div>
                      <div className="num" style={{ fontSize: 30, marginTop: 10 }}>{summary?.total ?? 0}</div>
                    </div>
                  )}
                  <div style={{ padding: desktop ? '16px 18px' : 14 }}>
                    <div className="eb">Assigned</div>
                    <div className="num" style={{ fontSize: desktop ? 30 : 28, marginTop: desktop ? 10 : 8 }}>
                      {summary?.assigned ?? 0}
                      <span className="t3" style={{ fontSize: desktop ? 16 : 14 }}> / {summary?.total ?? 0}</span>
                    </div>
                  </div>
                  <div style={{ padding: desktop ? '16px 18px' : 14 }}>
                    <div className="eb">Unassigned</div>
                    <div className="num" style={{ fontSize: desktop ? 30 : 28, marginTop: desktop ? 10 : 8 }}>
                      {summary?.unassigned ?? 0}
                    </div>
                  </div>
                  <div style={{ padding: desktop ? '16px 18px' : 14 }}>
                    <div className="eb">IPv4 / IPv6</div>
                    <div className="num" style={{ fontSize: desktop ? 30 : 28, marginTop: desktop ? 10 : 8 }}>
                      {summary?.ipv4 ?? 0}
                      <span className="t3" style={{ fontSize: desktop ? 16 : 14 }}> / {summary?.ipv6 ?? 0}</span>
                    </div>
                  </div>
                  <div style={{ padding: desktop ? '16px 18px' : 14 }}>
                    <div className="eb">Est. / month</div>
                    <div className="num" style={{ fontSize: desktop ? 30 : 28, marginTop: desktop ? 10 : 8 }}>
                      {summary ? euro(summary.monthly) : '—'}
                    </div>
                  </div>
                </div>
              </section>

              <section
                style={{
                  display: 'flex',
                  flexDirection: desktop ? 'row' : 'column',
                  alignItems: desktop ? 'center' : 'stretch',
                  gap: 8,
                  padding: desktop ? '22px 40px 0' : '20px 16px 0',
                }}
              >
                <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                  <label className="field" style={{ width: desktop ? 340 : undefined, flex: desktop ? undefined : 1, height: 44, minWidth: 0 }}>
                    <span className="t3"><Ic.Search /></span>
                    <input
                      ref={searchRef}
                      type="search"
                      placeholder="IP, name, server, location"
                      aria-label="Search Floating IPs"
                      style={{ fontSize: 14 }}
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                    />
                    {desktop && (
                      <span className="m t3" style={{ fontSize: 10, border: '1px solid var(--line3)', padding: '2px 6px' }}>
                        /
                      </span>
                    )}
                  </label>
                  {!desktop && (
                    <button
                      type="button"
                      className="btn btn-red"
                      style={{ height: 44, padding: '0 14px', flex: 'none' }}
                      onClick={() => setCreateOpen(true)}
                    >
                      <Ic.Plus />
                      New
                    </button>
                  )}
                </div>

                <div className="hscroll" style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                  {(
                    [
                      ['all', 'All', counts.all],
                      ['assigned', 'Assigned', counts.assigned],
                      ['unassigned', 'Unassigned', counts.unassigned],
                      ['ipv4', 'IPv4', counts.ipv4],
                      ['ipv6', 'IPv6', counts.ipv6],
                    ] as [Filter, string, number][]
                  ).map(([key, label, n]) => (
                    <button
                      key={key}
                      type="button"
                      className={filter === key ? 'chip chip-on' : 'chip'}
                      aria-pressed={filter === key}
                      style={desktop ? { height: 44 } : undefined}
                      onClick={() => setFilter(key)}
                    >
                      {label} <b>{n}</b>
                    </button>
                  ))}
                </div>

                {desktop && (
                  <button
                    type="button"
                    className="btn btn-red"
                    style={{ marginLeft: 'auto', height: 44, padding: '0 22px' }}
                    onClick={() => setCreateOpen(true)}
                  >
                    <Ic.Plus />
                    New Floating IP
                  </button>
                )}
              </section>

              {desktop ? (
                <section style={{ padding: '16px 40px 48px' }}>
                  <div
                    className="eb"
                    style={{
                      display: 'grid',
                      gridTemplateColumns: DESKTOP_COLS,
                      padding: '0 0 10px',
                      borderBottom: '1px solid var(--line3)',
                      fontSize: 10,
                    }}
                  >
                    <span style={{ paddingLeft: 22 }}>Floating IP</span>
                    <span>Address</span>
                    <span>Location</span>
                    <span>Assigned server</span>
                    <span style={{ textAlign: 'right' }}>€ / mo</span>
                    <span />
                  </div>
                  {visible.map((f) => (
                    <div
                      key={f.id}
                      role="button"
                      tabIndex={0}
                      onClick={() => setSelectedId(f.id)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault()
                          setSelectedId(f.id)
                        }
                      }}
                      style={{
                        display: 'grid',
                        gridTemplateColumns: DESKTOP_COLS,
                        alignItems: 'center',
                        height: 66,
                        borderBottom: '1px solid var(--line-row)',
                        cursor: 'pointer',
                      }}
                    >
                      <span style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0, paddingRight: 12 }}>
                        <span className={f.blocked ? 'sq sq-err' : f.serverId !== null ? 'sq sq-run' : 'sq sq-off'} />
                        <span style={{ minWidth: 0 }}>
                          <span style={{ display: 'block', fontSize: 15, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {f.name || `floating-ip-${f.id}`}
                          </span>
                          <span className="m t3" style={{ display: 'block', fontSize: 10.5, marginTop: 3, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {f.description || `ID ${f.id} · ${age(f.created)} ago`}
                          </span>
                        </span>
                        <Tag cls="tag" style={{ height: 20, fontSize: 9 }}>{f.type.toUpperCase()}</Tag>
                        {f.protectDelete && <Tag cls="tag tag-warn" style={{ height: 20, fontSize: 9 }}>PROT</Tag>}
                        {f.blocked && <Tag cls="tag tag-red" style={{ height: 20, fontSize: 9 }}>BLOCKED</Tag>}
                      </span>

                      <span style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0, paddingRight: 10 }}>
                        <span className="m" style={{ fontSize: 13, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {f.ip}
                        </span>
                        <button
                          type="button"
                          className="btn btn-ico btn-bare"
                          style={{ width: 28, height: 28, color: 'var(--t3)' }}
                          aria-label={`Copy ${f.ip}`}
                          onClick={(e) => copyIp(e, f.ip)}
                        >
                          <Ic.Copy />
                        </button>
                      </span>

                      <span>
                        <span className="num" style={{ display: 'block', fontSize: 14 }}>{f.location.code}</span>
                        <span className="m t3" style={{ display: 'block', fontSize: 10.5, marginTop: 3 }}>{f.location.city}</span>
                      </span>

                      <span style={{ minWidth: 0, paddingRight: 12 }}>
                        {f.serverId !== null ? (
                          <Link
                            to={`/servers/${f.serverId}`}
                            onClick={(e) => e.stopPropagation()}
                            style={{ fontSize: 13.5, fontWeight: 500, color: 'var(--fg)', textDecoration: 'underline', textUnderlineOffset: 3 }}
                          >
                            {f.serverName || `Server #${f.serverId}`}
                          </Link>
                        ) : (
                          <span className="m t3" style={{ fontSize: 11, letterSpacing: '.08em' }}>UNASSIGNED</span>
                        )}
                      </span>

                      <span className="num" style={{ fontSize: 13, textAlign: 'right' }}>
                        {f.price > 0 ? euro(f.price) : '—'}
                      </span>

                      <span className="t3" style={{ display: 'flex', justifyContent: 'flex-end' }}>
                        <Ic.ChevronRight />
                      </span>
                    </div>
                  ))}
                  {visible.length === 0 && (
                    <p className="t3 m" style={{ fontSize: 12, padding: '20px 0' }}>
                      No Floating IPs match.
                    </p>
                  )}
                </section>
              ) : (
                <section style={{ padding: '14px 16px 48px', display: 'flex', flexDirection: 'column', gap: 10 }}>
                  {visible.map((f) => (
                    <div
                      key={f.id}
                      role="button"
                      tabIndex={0}
                      className="card"
                      style={{ padding: 14, cursor: 'pointer' }}
                      onClick={() => setSelectedId(f.id)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault()
                          setSelectedId(f.id)
                        }
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                        <span className={f.blocked ? 'sq sq-err' : f.serverId !== null ? 'sq sq-run' : 'sq sq-off'} />
                        <span style={{ fontSize: 16, fontWeight: 600, flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {f.name || `floating-ip-${f.id}`}
                        </span>
                        <Tag cls="tag">{f.type.toUpperCase()}</Tag>
                      </div>

                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: 10, marginLeft: 20 }}>
                        <span className="m" style={{ fontSize: 14 }}>{f.ip}</span>
                        <button
                          type="button"
                          className="btn btn-ico btn-bare"
                          style={{ width: 32, height: 32 }}
                          aria-label={`Copy ${f.ip}`}
                          onClick={(e) => copyIp(e, f.ip)}
                        >
                          <Ic.Copy />
                        </button>
                      </div>

                      <div className="m t3" style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, marginTop: 8, marginLeft: 20 }}>
                        <span>
                          {f.location.code} · {f.serverId !== null ? (f.serverName || `Server #${f.serverId}`) : 'UNASSIGNED'}
                        </span>
                        <span>{f.price > 0 ? `${euro(f.price)}/mo` : '—'}</span>
                      </div>
                    </div>
                  ))}
                  {visible.length === 0 && (
                    <p className="t3 m" style={{ fontSize: 12, padding: '20px 0', textAlign: 'center' }}>
                      No Floating IPs match.
                    </p>
                  )}
                </section>
              )}
            </>
          )}

          {fips.error && fips.data && (
            <section style={{ padding: desktop ? '0 40px 24px' : '14px 16px 0' }}>
              <ErrorPanel error={fips.error} onRetry={refresh} lastFetchedAt={new Date(fips.data.fetchedAt)} />
            </section>
          )}
        </>
      )}

      <CreateFloatingIPOverlay
        open={createOpen}
        catalog={catalog.data}
        servers={servers}
        onClose={() => setCreateOpen(false)}
        onCreated={(res) => {
          setCreateOpen(false)
          if (res.action) {
            toast.trackAction(`Creating Floating IP · ${res.floatingIp.ip}`, res.action)
          } else {
            toast.push({ kind: 'success', title: `Created Floating IP · ${res.floatingIp.ip}` })
          }
          notifyChanged()
          refresh()
        }}
      />

      <FloatingIPDetailSheet
        item={selected}
        servers={servers}
        desktop={desktop}
        onClose={() => setSelectedId(null)}
        onChanged={() => {
          notifyChanged()
          refresh()
        }}
        onDeleted={() => {
          setSelectedId(null)
          notifyChanged()
          refresh()
        }}
      />
    </div>
  )
}

function CreateFloatingIPOverlay({
  open,
  catalog,
  servers,
  onClose,
  onCreated,
}: {
  open: boolean
  catalog: Catalog | null
  servers: Fleet['servers']
  onClose: () => void
  onCreated: (res: Awaited<ReturnType<typeof API.floatingIPCreate>>) => void
}) {
  const [ipType, setIpType] = useState<'ipv4' | 'ipv6'>('ipv4')
  const [location, setLocation] = useState('')
  const [serverId, setServerId] = useState<string>('')
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const locations = catalog?.locations ?? []

  useEffect(() => {
    if (!open) return
    setError('')
    if (!location && locations.length > 0) {
      setLocation(locations[0].name)
    }
  }, [open, location, locations])

  const selectedServer = servers.find((s) => String(s.id) === serverId) ?? null
  const effectiveLocCode = selectedServer ? selectedServer.location.code : location.toUpperCase()
  const estPrice = catalog?.floatingIpPrices?.[ipType]?.[effectiveLocCode] ?? 0

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (busy) return
    if (!serverId && !location) {
      setError('Choose a home location or a server to assign to.')
      return
    }
    setBusy(true)
    setError('')
    try {
      const res = await API.floatingIPCreate({
        type: ipType,
        location: serverId ? undefined : location,
        serverId: serverId ? Number(serverId) : null,
        name: name.trim() || undefined,
        description: description.trim() || undefined,
      })
      setName('')
      setDescription('')
      setServerId('')
      onCreated(res)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create Floating IP')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Overlay open={open} onClose={onClose} kind="dialog" label="New Floating IP" width={540}>
      <form onSubmit={(e) => void submit(e)} style={{ padding: 22 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span className="eb">New Floating IP</span>
          <button type="button" className="btn btn-ico btn-bare" aria-label="Close" onClick={onClose}>
            <Ic.X />
          </button>
        </div>

        <div style={{ marginTop: 18 }}>
          <span className="lbl">IP Family</span>
          <div style={{ display: 'flex', gap: 8 }}>
            {(['ipv4', 'ipv6'] as const).map((t) => (
              <button
                key={t}
                type="button"
                className={ipType === t ? 'chip chip-on' : 'chip'}
                style={{ flex: 1, justifyContent: 'center', height: 42 }}
                onClick={() => setIpType(t)}
              >
                {t.toUpperCase()}
              </button>
            ))}
          </div>
        </div>

        <div style={{ marginTop: 16 }}>
          <label className="lbl" htmlFor="fip-server">Assign to server (optional)</label>
          <div className="field">
            <select
              id="fip-server"
              value={serverId}
              onChange={(e) => setServerId(e.target.value)}
              style={{ flex: 1, background: 'transparent', border: 0, color: 'var(--fg)', outline: 0, fontSize: 14 }}
            >
              <option value="" style={{ background: 'var(--card)' }}>Leave unassigned (pick home location below)</option>
              {servers.map((s) => (
                <option key={s.id} value={String(s.id)} style={{ background: 'var(--card)' }}>
                  {s.name} ({s.location.code} · {s.status})
                </option>
              ))}
            </select>
          </div>
        </div>

        {!serverId && (
          <div style={{ marginTop: 16 }}>
            <label className="lbl" htmlFor="fip-loc">Home location</label>
            <div className="field">
              <select
                id="fip-loc"
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                style={{ flex: 1, background: 'transparent', border: 0, color: 'var(--fg)', outline: 0, fontSize: 14 }}
              >
                {locations.map((l) => (
                  <option key={l.name} value={l.name} style={{ background: 'var(--card)' }}>
                    {l.code} — {l.city}, {l.country}
                  </option>
                ))}
              </select>
            </div>
          </div>
        )}

        <div style={{ marginTop: 16 }}>
          <label className="lbl" htmlFor="fip-name">Name (optional)</label>
          <div className="field">
            <input
              id="fip-name"
              value={name}
              placeholder="e.g. edge-lb-ip"
              onChange={(e) => setName(e.target.value)}
            />
          </div>
        </div>

        <div style={{ marginTop: 16 }}>
          <label className="lbl" htmlFor="fip-desc">Description (optional)</label>
          <div className="field">
            <input
              id="fip-desc"
              value={description}
              placeholder="e.g. Failover ingress IP"
              onChange={(e) => setDescription(e.target.value)}
            />
          </div>
        </div>

        {estPrice > 0 && (
          <div
            className="m"
            style={{
              marginTop: 16,
              padding: '10px 12px',
              border: '1px solid var(--line2)',
              background: 'var(--field)',
              display: 'flex',
              justifyContent: 'space-between',
              fontSize: 12,
            }}
          >
            <span className="t3">ESTIMATED PRICE ({effectiveLocCode})</span>
            <span>{euro(estPrice)} / mo</span>
          </div>
        )}

        {error && (
          <div
            className="m"
            style={{
              marginTop: 14,
              padding: '10px 12px',
              border: '1px solid var(--accent-line)',
              background: 'var(--accent-dim)',
              color: 'var(--accent-soft)',
              fontSize: 11.5,
            }}
          >
            {error}
          </div>
        )}

        <div style={{ display: 'flex', gap: 10, marginTop: 22, justifyContent: 'flex-end' }}>
          <button type="button" className="btn" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="submit" className="btn btn-red" disabled={busy}>
            {busy && <Spinner />}
            Create Floating IP
          </button>
        </div>
      </form>
    </Overlay>
  )
}

function FloatingIPDetailSheet({
  item,
  servers,
  desktop,
  onClose,
  onChanged,
  onDeleted,
}: {
  item: FloatingIPItem | null
  servers: Fleet['servers']
  desktop: boolean
  onClose: () => void
  onChanged: () => void
  onDeleted: () => void
}) {
  const toast = useToast()
  const [targetServerId, setTargetServerId] = useState('')
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [busyAction, setBusyAction] = useState(false)
  const [confirmDel, setConfirmDel] = useState(false)

  useEffect(() => {
    if (!item) return
    setTargetServerId(item.serverId ? String(item.serverId) : '')
    setName(item.name)
    setDescription(item.description)
    setConfirmDel(false)
  }, [item?.id, item?.serverId, item?.name, item?.description])

  if (!item) return null

  const px = desktop ? 28 : 16

  const copyIp = () => {
    void copyText(item.ip).then((ok) =>
      toast.push(ok ? { kind: 'success', title: 'Floating IP copied' } : { kind: 'error', title: 'Copy failed', detail: item.ip }),
    )
  }

  const doAssign = async () => {
    if (!targetServerId || busyAction) return
    const sid = Number(targetServerId)
    if (sid === item.serverId) return
    setBusyAction(true)
    try {
      const res = await API.floatingIPAction(item.id, 'assign', { server: sid })
      toast.trackAction(`Assigning ${item.ip}`, res.action)
      onChanged()
    } catch (err) {
      toast.push({ kind: 'error', title: 'Assign failed', detail: err instanceof Error ? err.message : 'error' })
    } finally {
      setBusyAction(false)
    }
  }

  const doUnassign = async () => {
    if (item.serverId === null || busyAction) return
    setBusyAction(true)
    try {
      const res = await API.floatingIPAction(item.id, 'unassign', {})
      toast.trackAction(`Unassigning ${item.ip}`, res.action)
      onChanged()
    } catch (err) {
      toast.push({ kind: 'error', title: 'Unassign failed', detail: err instanceof Error ? err.message : 'error' })
    } finally {
      setBusyAction(false)
    }
  }

  const saveMeta = async (e: React.FormEvent) => {
    e.preventDefault()
    if (busyAction) return
    setBusyAction(true)
    try {
      await API.floatingIPUpdate(item.id, { name: name.trim(), description: description.trim() })
      toast.push({ kind: 'success', title: 'Floating IP updated' })
      onChanged()
    } catch (err) {
      toast.push({ kind: 'error', title: 'Update failed', detail: err instanceof Error ? err.message : 'error' })
    } finally {
      setBusyAction(false)
    }
  }

  const toggleProtection = async () => {
    if (busyAction) return
    setBusyAction(true)
    try {
      const next = !item.protectDelete
      const res = await API.floatingIPAction(item.id, 'change_protection', { delete: next })
      toast.trackAction(next ? 'Enabling delete protection' : 'Disabling delete protection', res.action)
      onChanged()
    } catch (err) {
      toast.push({ kind: 'error', title: 'Protection update failed', detail: err instanceof Error ? err.message : 'error' })
    } finally {
      setBusyAction(false)
    }
  }

  const doDelete = async () => {
    if (busyAction) return
    setBusyAction(true)
    try {
      await API.floatingIPDelete(item.id)
      toast.push({ kind: 'success', title: `Deleted ${item.ip}` })
      onDeleted()
    } catch (err) {
      toast.push({ kind: 'error', title: 'Delete failed', detail: err instanceof Error ? err.message : 'error' })
    } finally {
      setBusyAction(false)
    }
  }

  const metaDirty = name.trim() !== item.name || description.trim() !== item.description

  return (
    <Overlay open={!!item} onClose={onClose} kind="sheet" label={item.name || item.ip}>
      <div style={{ padding: `20px ${px}px 16px`, borderBottom: '1px solid var(--line)', display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12 }}>
        <div style={{ minWidth: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <span className={item.blocked ? 'sq sq-err' : item.serverId !== null ? 'sq sq-run' : 'sq sq-off'} />
            <h2 style={{ margin: 0, fontSize: 22, fontWeight: 700, letterSpacing: '-0.02em', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {item.name || `floating-ip-${item.id}`}
            </h2>
          </div>
          <div className="m t3" style={{ fontSize: 11, letterSpacing: '.08em', marginTop: 6, marginLeft: 20 }}>
            {item.type.toUpperCase()} · {item.location.code} ({item.location.city}) · {item.price > 0 ? `${euro(item.price)}/MO` : '—'} · AGE {age(item.created).toUpperCase()}
          </div>
        </div>
        <button type="button" className="btn btn-ico btn-bare" aria-label="Close" onClick={onClose}>
          <Ic.X />
        </button>
      </div>

      {/* 01 Address & Assignment */}
      <section style={{ padding: `20px ${px}px 0` }}>
        <Sec n="01" title="Address & assignment" />
        <div className="card">
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '12px 6px 12px 14px', borderBottom: '1px solid var(--line)' }}>
            <span className="eb" style={{ width: 42 }}>{item.type.toUpperCase()}</span>
            <span className="m" style={{ flex: 1, fontSize: 15 }}>{item.ip}</span>
            <button type="button" className="btn btn-ico btn-bare" aria-label="Copy IP" onClick={copyIp}>
              <Ic.Copy />
            </button>
          </div>

          <div style={{ padding: 14 }}>
            <label className="lbl" htmlFor="fip-assign-select">Assigned server</label>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <div className="field" style={{ flex: 1, minWidth: 180, height: 44 }}>
                <select
                  id="fip-assign-select"
                  value={targetServerId}
                  onChange={(e) => setTargetServerId(e.target.value)}
                  style={{ flex: 1, background: 'transparent', border: 0, color: 'var(--fg)', outline: 0, fontSize: 14 }}
                >
                  <option value="" style={{ background: 'var(--card)' }}>— Select a server —</option>
                  {servers.map((s) => (
                    <option key={s.id} value={String(s.id)} style={{ background: 'var(--card)' }}>
                      {s.name} ({s.location.code} · {s.status})
                    </option>
                  ))}
                </select>
              </div>
              <button
                type="button"
                className="btn btn-red"
                disabled={!targetServerId || Number(targetServerId) === item.serverId || busyAction}
                onClick={() => void doAssign()}
              >
                <Ic.Link />
                {item.serverId !== null ? 'Reassign' : 'Assign'}
              </button>
              {item.serverId !== null && (
                <button
                  type="button"
                  className="btn"
                  disabled={busyAction}
                  onClick={() => void doUnassign()}
                >
                  <Ic.Unlink />
                  Unassign
                </button>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* 02 Details */}
      <section style={{ padding: `24px ${px}px 0` }}>
        <Sec n="02" title="Details" />
        <form className="card" style={{ padding: 14 }} onSubmit={(e) => void saveMeta(e)}>
          <label className="lbl" htmlFor="fip-edit-name">Name</label>
          <div className="field" style={{ height: 44 }}>
            <input id="fip-edit-name" value={name} onChange={(e) => setName(e.target.value)} />
          </div>

          <label className="lbl" htmlFor="fip-edit-desc" style={{ marginTop: 12 }}>Description</label>
          <div className="field" style={{ height: 44 }}>
            <input id="fip-edit-desc" value={description} placeholder="Optional description" onChange={(e) => setDescription(e.target.value)} />
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 14 }}>
            <button type="submit" className="btn btn-sm btn-red" disabled={!metaDirty || busyAction}>
              Save details
            </button>
          </div>
        </form>
      </section>

      {/* 03 Reverse DNS */}
      <section style={{ padding: `24px ${px}px 0` }}>
        <Sec n="03" title="Reverse DNS" />
        <div className="card">
          {item.dnsPtr.map((row, i) => (
            <FloatingRdnsRow
              key={`${row.family}-${row.ip}`}
              floatingIpId={item.id}
              family={row.family}
              ip={row.ip}
              value={row.dnsPtr}
              last={i === item.dnsPtr.length - 1}
              onSaved={onChanged}
            />
          ))}
        </div>
        <p className="m t3" style={{ fontSize: 10.5, margin: '8px 0 0', lineHeight: 1.6 }}>
          LEAVE EMPTY TO RESET PTR RECORD TO HETZNER DEFAULT.
        </p>
      </section>

      {/* 04 Protection & Delete */}
      <section style={{ padding: `24px ${px}px 40px` }}>
        <Sec n="04" title="Protection & delete" />
        <div className="card">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '14px', borderBottom: '1px solid var(--line)' }}>
            <div>
              <div style={{ fontSize: 14, fontWeight: 600 }}>Delete protection</div>
              <div className="t3" style={{ fontSize: 12, marginTop: 2 }}>Prevent accidental deletion of this Floating IP.</div>
            </div>
            <Sw on={item.protectDelete} onToggle={() => void toggleProtection()} label="Delete protection" disabled={busyAction} />
          </div>

          <div style={{ padding: 14 }}>
            {!confirmDel ? (
              <button
                type="button"
                className="btn btn-dng"
                style={{ width: '100%' }}
                disabled={item.protectDelete || busyAction}
                title={item.protectDelete ? 'Disable delete protection first' : 'Delete Floating IP'}
                onClick={() => setConfirmDel(true)}
              >
                <Ic.Trash />
                {item.protectDelete ? 'Protected — disable protection to delete' : 'Delete Floating IP'}
              </button>
            ) : (
              <div>
                <p className="t2" style={{ fontSize: 13, margin: '0 0 12px', lineHeight: 1.5 }}>
                  Permanently release <span className="m" style={{ color: 'var(--fg)' }}>{item.ip}</span>? You will not be able to recover this exact IP address.
                </p>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button type="button" className="btn" style={{ flex: 1 }} onClick={() => setConfirmDel(false)} disabled={busyAction}>
                    Cancel
                  </button>
                  <button type="button" className="btn btn-red" style={{ flex: 1 }} onClick={() => void doDelete()} disabled={busyAction}>
                    Confirm delete
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </section>
    </Overlay>
  )
}

function FloatingRdnsRow({
  floatingIpId,
  family,
  ip,
  value,
  last,
  onSaved,
}: {
  floatingIpId: number
  family: string
  ip: string
  value: string
  last: boolean
  onSaved: () => void
}) {
  const toast = useToast()
  const [draft, setDraft] = useState(value)
  const [busy, setBusy] = useState(false)
  const cleaned = draft.trim().replace(/^[.-]+/, '').replace(/[.-]+$/, '')
  const dirty = cleaned !== value

  useEffect(() => setDraft(value), [value])

  const save = async () => {
    if (!dirty || busy) return
    setBusy(true)
    try {
      const res = await API.floatingIPAction(floatingIpId, 'change_dns_ptr', { ip, dns_ptr: cleaned || null })
      toast.trackAction(`Updating reverse DNS · ${ip}`, res.action)
      onSaved()
    } catch (err) {
      toast.push({ kind: 'error', title: 'Reverse DNS failed', detail: err instanceof Error ? err.message : 'error' })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div style={{ padding: '12px 14px', borderBottom: last ? undefined : '1px solid var(--line)' }}>
      <div className="eb" style={{ marginBottom: 8 }}>
        {family} · {ip}
      </div>
      <form
        className="field"
        style={{ height: 44 }}
        onSubmit={(e) => {
          e.preventDefault()
          void save()
        }}
      >
        <input
          value={draft}
          placeholder="no rDNS"
          aria-label={`Reverse DNS for ${ip}`}
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          onChange={(e) => setDraft(e.target.value)}
        />
        <button
          type="submit"
          className="m"
          style={{ fontSize: 11, letterSpacing: '.12em', color: dirty ? 'var(--accent)' : 'var(--t4)', height: 44 }}
          disabled={!dirty || busy}
        >
          SAVE
        </button>
      </form>
    </div>
  )
}
