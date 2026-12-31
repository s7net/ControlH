import { useMemo, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { API, activeAccount, cache } from '../api'
import { useAccounts, Writer } from '../accounts'
import { useAsync, useIsDesktop, useOnChanged } from '../hooks'
import { Ic } from '../icons'
import { ErrorPanel, SkeletonFleet } from '../components/states'
import { Flag } from '../components/ui'
import { statusShape, uptime } from '../format'
import type { Fleet, MetricsView, ServerDetail as Detail } from '../types'
import { ProjectPage } from './Resource'
import Overview from './tabs/Overview'
import Metrics from './tabs/Metrics'
import Network from './tabs/Network'
import Manage from './tabs/Manage'
import PowerSheet from './PowerSheet'
import DeleteSheet from './DeleteSheet'

const TABS = ['overview', 'metrics', 'network', 'manage'] as const
type Tab = (typeof TABS)[number]

export default function ServerDetail() {
  const params = useParams()
  const serverId = Number(params.id)
  const tab = (TABS.includes(params.tab as Tab) ? params.tab : 'overview') as Tab
  const navigate = useNavigate()
  const desktop = useIsDesktop()

  const { canWrite } = useAccounts()
  const [overlay, setOverlay] = useState<null | 'power' | 'delete'>(null)

  // The fleet list already carries this server — seed the page from it so
  // a click paints instantly and costs no extra request. While open, the
  // single poll is the metrics call: the charts plus the detail extras
  // (rDNS, actions, on-since, a fresh base item) ride in it.
  const seed = useMemo(() => cache.peek<Fleet>(`fleet:${activeAccount.get()}`)?.servers.find((s) => s.id === serverId) ?? null, [serverId])
  const range = '24H'
  const st = useAsync<Detail>(() => API.server(serverId), [serverId], {
    // direct opens (no list data in memory) still fetch the detail once
    skip: !!seed,
    pollMs: 8000,
    cache: { key: `server:${serverId}`, ttlMs: 5000 },
  })
  const metrics = useAsync<MetricsView>(() => API.metrics(serverId, range), [serverId, range], {
    pollMs: 20000,
    cache: { key: `metrics:${serverId}:${range}`, ttlMs: 20000 },
  })
  const reload = () => {
    return Promise.all([seed ? null : st.reload(true), metrics.reload(true)])
  }
  useOnChanged(reload)

  const fetched = st.data && st.data.id === serverId ? st.data : null
  const base: Detail | null =
    fetched ?? (seed ? { ...seed, datacenter: '', onSince: null, rdns: [], actions: [], actionsTotal: 0 } : null)
  const x = metrics.data?.extras ?? null
  // extras refresh the base but never clobber its cpu (the list's sparkline)
  const detail: Detail | null = base && x
    ? { ...base, ...x.item, cpu: base.cpu, rdns: x.rdns ?? [], actions: x.actions ?? [], actionsTotal: x.actionsTotal ?? 0, onSince: x.onSince ?? base.onSince }
    : base

  const close = () => navigate('/')

  const backLink = (
    <button type="button" className="server-back" onClick={close}>
      <Ic.Back />
      Servers
    </button>
  )

  if (!detail) {
    return (
      <ProjectPage slug="servers" onRefresh={reload}>
        {backLink}
        {st.error ? <ErrorPanel error={st.error} onRetry={reload} /> : <SkeletonFleet desktop={desktop} />}
      </ProjectPage>
    )
  }

  const shape = statusShape(detail.status)
  const rescale = () => navigate(`/servers/${serverId}/rescale`)

  return (
    <ProjectPage slug="servers" onRefresh={reload}>
      {backLink}
      <header className="server-head">
        <div>
          <h1>{detail.name}</h1>
          <p>
            <span style={{ color: shape.running ? 'var(--run)' : shape.busy ? 'var(--move)' : 'var(--t2)' }}>
              <i className={shape.sq} />
              {shape.label}
              {/* known only while a start or reboot is in the recent history */}
              {detail.status === 'running' && detail.onSince && ` for ${uptime(detail.onSince)}`}
            </span>
            <span>{detail.type.name.toUpperCase()}</span>
            <span><Flag country={detail.location.country} size={16} />{detail.location.city}</span>
            <span>{detail.image}</span>
          </p>
        </div>
        <Writer>
          <div className="server-acts">
            <button type="button" className="btn" onClick={() => navigate(`/servers/${serverId}/console`)}>
              <Ic.Console />
              Console
            </button>
            <button type="button" className="btn" onClick={() => setOverlay('power')}>
              <Ic.Power />
              Power
            </button>
          </div>
        </Writer>
      </header>
      <nav aria-label="Server sections" className="hscroll server-tabs">
        {TABS.filter((t) => t !== 'manage' || canWrite).map((t) => (
          <button key={t} type="button" aria-current={t === tab ? 'page' : undefined} className={t === tab ? 'tab tab-on' : 'tab'} onClick={() => navigate(`/servers/${serverId}/${t}`, { replace: true })}>
            {t.charAt(0).toUpperCase() + t.slice(1)}
          </button>
        ))}
      </nav>
      <div key={tab} className="enter">
        {tab === 'overview' && <Overview detail={detail} m={metrics.data} error={metrics.error} onRescale={canWrite ? rescale : undefined} />}
        {tab === 'metrics' && <Metrics serverId={serverId} detail={detail} />}
        {tab === 'network' && <Network detail={detail} onChanged={reload} />}
        {tab === 'manage' && canWrite && <Manage detail={detail} onChanged={reload} onRescale={rescale} onDelete={() => setOverlay('delete')} />}
      </div>

      <PowerSheet open={overlay === 'power'} onClose={() => setOverlay(null)} detail={detail} desktop={desktop} onSent={reload} />
      <DeleteSheet open={overlay === 'delete'} onClose={() => setOverlay(null)} detail={detail} desktop={desktop} onDeleted={close} />
    </ProjectPage>
  )
}
