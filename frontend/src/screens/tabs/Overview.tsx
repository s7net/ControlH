import { useState, type ReactNode } from 'react'
import { copyText } from '../../hooks'
import { Ic } from '../../icons'
import { agoLabel, AvgLine, CpuBars, MirrorBars } from '../../components/charts'
import { Flag, Sec } from '../../components/ui'
import { commandLabel, ago, duration, euro, storageLabel, tb } from '../../format'
import type { MetricsView, ServerDetail } from '../../types'

const AXIS = ['−24 h', '−16', '−8', 'Now']

/** What the server is doing first, what it is beside that. */
export default function Overview({ detail, m, error, onRescale }: { detail: ServerDetail; m: MetricsView | null; error: Error | null; onRescale?: () => void }) {
  // one inspected column for all three charts: they share the time axis
  const [picked, setPicked] = useState<number | null>(null)
  const n = m?.cpu.series.length ?? 0
  const at = picked !== null && picked < n ? picked : null
  const when = at === null ? 'Now' : agoLabel(at, n, m?.step ?? 0)
  const value = (series: number[] | undefined) => ((at === null ? series?.at(-1) : series?.[at]) ?? 0).toFixed(1)

  const { outBytes, inBytes, includedBytes } = detail.traffic
  const frac = includedBytes > 0 ? outBytes / includedBytes : 0

  const chart = (height: number, draw: (m: MetricsView) => ReactNode) =>
    !m ? (
      error ? <p className="t3 no-chart" style={{ height }}>{error.message}</p> : <div className="skel" style={{ height }} />
    ) : n === 0 ? (
      <p className="t3 no-chart" style={{ height }}>No samples yet. Hetzner starts reporting a few minutes after boot.</p>
    ) : (
      draw(m)
    )

  return (
    <>
      <Notices detail={detail} frac={frac} />
      <div className="server-grid">
        <div className="server-main">
          <section className="card chart">
            <header>
              <Reading label={`CPU, ${when.toLowerCase()}`} big>{m ? Math.round(at === null ? m.cpu.now : m.cpu.series[at]) : '–'}<small>%</small></Reading>
              <Reading label="Average">{m ? Math.round(m.cpu.avg) : '–'}<small>%</small></Reading>
              <Reading label="Peak" tone="var(--accent)">{m ? Math.round(m.cpu.peak) : '–'}<small>%</small></Reading>
            </header>
            {chart(190, (m) => <CpuBars series={m.cpu.series} height={190} picked={at} onPick={setPicked}><AvgLine value={m.cpu.avg} /></CpuBars>)}
            <div className="chart-axis">{AXIS.map((a) => <span key={a}>{a}</span>)}</div>
          </section>

          <div className="duo">
            <section className="card chart">
              <header>
                <Reading label="Disk read" mark="var(--bar)">{value(m?.disk.read)}<small>MB/s</small></Reading>
                <Reading label="Disk write" mark="var(--bar2)">{value(m?.disk.write)}<small>MB/s</small></Reading>
              </header>
              {chart(97, (m) => <MirrorBars up={m.disk.read} down={m.disk.write} height={48} picked={at} onPick={setPicked} />)}
            </section>
            <section className="card chart">
              <header>
                <Reading label="Network in" mark="var(--bar)">{value(m?.net.in)}<small>Mbit/s</small></Reading>
                <Reading label="Network out" mark="var(--bar2)">{value(m?.net.out)}<small>Mbit/s</small></Reading>
              </header>
              {chart(97, (m) => <MirrorBars up={m.net.in} down={m.net.out} height={48} picked={at} onPick={setPicked} />)}
            </section>
          </div>

          <section className="card chart">
            <header>
              <Reading label="Traffic out this month" big>{tb(outBytes)}<small>of {tb(includedBytes)} TB</small></Reading>
              <Reading label="In, not billed">{tb(inBytes)}<small>TB</small></Reading>
            </header>
            <TrafficMeter frac={frac} />
          </section>

          <Actions detail={detail} />
        </div>

        <section className="server-connect">
          <Sec title="Connect" />
          <Connect detail={detail} />
        </section>

        <section className="server-specs">
          <Sec title="Specs" right={onRescale && <button type="button" className="btn btn-sm btn-bare" style={{ marginRight: -10 }} onClick={onRescale}>Rescale</button>} />
          <dl className="card specs">
            <Spec k="Type">{detail.type.name.toUpperCase()}{detail.type.deprecated && ', no longer sold'}</Spec>
            <Spec k="vCPU">{detail.type.cores} {detail.type.cpuType}, {detail.type.arch}</Spec>
            <Spec k="Memory">{Math.round(detail.type.memoryGb)} GB</Spec>
            <Spec k="Disk">{detail.type.diskGb} GB {storageLabel(detail.type.storage)}</Spec>
            <Spec k="Image">{detail.image || 'None'}</Spec>
            <Spec k="Location"><Flag country={detail.location.country} size={16} /> {detail.location.city}, {(detail.datacenter || detail.location.code).toUpperCase()}</Spec>
            <Spec k="Price">{detail.priceUnknown ? 'Unknown' : `${euro(detail.price)} per month`}</Spec>
            <Spec k="Backups">{detail.backups ? 'On' : 'Off'}</Spec>
            <Spec k="Delete lock">{detail.protectDelete ? 'On' : 'Off'}</Spec>
            <Spec k="Rebuild lock">{detail.protectRebuild ? 'On' : 'Off'}</Spec>
            <Spec k="Created">{new Date(detail.created).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}</Spec>
            <Spec k="ID">{detail.id}</Spec>
          </dl>
        </section>
      </div>
    </>
  )
}

// ---- pieces ------------------------------------------------------------

/** Only what is out of the ordinary: a normal server shows nothing here. */
function Notices({ detail: d, frac }: { detail: ServerDetail; frac: number }) {
  const list = [
    d.ipBlocked && 'Hetzner has blocked an IP of this server. Look for an email from them.',
    d.busy ? `Hetzner is working on it: ${commandLabel(d.busy.command)}, ${d.busy.progress}%.` : d.locked && 'Locked while Hetzner works on it.',
    d.rescue && 'Rescue mode is on. The next reboot starts the rescue system.',
    d.iso && 'An ISO is mounted. The server may start from it instead of its disk.',
    frac >= 0.8 && (frac > 1 ? 'This month’s traffic is used up. Hetzner bills what goes over it.' : `${Math.round(frac * 100)}% of this month’s traffic is used.`),
  ].filter(Boolean)
  if (!list.length) return null
  return (
    <ul className="notices">
      {list.map((text) => <li key={String(text)}><Ic.Warn />{text}</li>)}
    </ul>
  )
}

function Reading({ label, mark, big, tone, children }: { label: string; mark?: string; big?: boolean; tone?: string; children: ReactNode }) {
  return (
    <div className={big ? 'reading reading-big' : 'reading'}>
      <span>{mark && <i style={{ background: mark }} />}{label}</span>
      <b style={{ color: tone }}>{children}</b>
    </div>
  )
}

function Spec({ k, children }: { k: string; children: ReactNode }) {
  return <div><dt>{k}</dt><dd>{children}</dd></div>
}

function Connect({ detail }: { detail: ServerDetail }) {
  const ptr = (family: string) => detail.rdns.find((r) => r.family === family)?.dnsPtr
  // Hetzner gives a whole /64; its first address is the one a server answers on
  const host = detail.ipv4 || detail.ipv6.replace(/::\/64$/, '::1')
  return (
    <div className="card connect">
      {detail.ipv4 && <CopyRow label="IPv4" value={detail.ipv4} sub={ptr('IPv4')} />}
      {detail.ipv6 && <CopyRow label="IPv6" value={detail.ipv6} sub={ptr('IPv6')} />}
      {host ? <CopyRow label="SSH" value={`ssh root@${host}`} /> : <p className="t3">No public address.</p>}
    </div>
  )
}

function CopyRow({ label, value, sub }: { label: string; value: string; sub?: string }) {
  const [copied, setCopied] = useState(false)
  const copy = () => {
    void copyText(value).then((ok) => {
      if (!ok) return
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1500)
    })
  }
  return (
    <div>
      <span className="t3">{label}</span>
      <span>
        <b className="m" title={value}>{value}</b>
        {sub && <small title={sub}>{sub}</small>}
      </span>
      <button type="button" className="btn btn-ico btn-bare" aria-label={copied ? `${label} copied` : `Copy ${label}`} onClick={copy}>
        {copied ? <Ic.Check /> : <Ic.Copy />}
      </button>
    </div>
  )
}

function TrafficMeter({ frac }: { frac: number }) {
  const k = frac > 0 ? Math.max(1, Math.round(frac * 20)) : 0
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(20, minmax(0, 1fr))', gap: 3 }}>
      {Array.from({ length: 20 }, (_, i) => <span key={i} className={i < k ? (frac >= 0.8 ? 'tm warn' : 'tm on') : 'tm'} style={{ height: 20 }} />)}
    </div>
  )
}

function Actions({ detail }: { detail: ServerDetail }) {
  const [all, setAll] = useState(false)
  // newest first, whatever order the API used
  const actions = [...detail.actions].sort((a, b) => new Date(b.started).getTime() - new Date(a.started).getTime())
  return (
    <section style={{ marginTop: 16 }}>
      <Sec title="Recent actions" />
      <div className="card">
        {(all ? actions : actions.slice(0, 5)).map((a) => (
          <div key={a.id} className="rowlink" style={{ minHeight: 48, fontSize: 14 }}>
            <span className={a.status === 'error' ? 'sq sq-err' : a.status === 'running' ? 'sq sq-move' : 'sq sq-run'} />
            <span style={{ flex: 1, minWidth: 0 }}>
              {commandLabel(a.command)}
              {a.status === 'error' && <span className="red" style={{ marginLeft: 12, fontSize: 13 }}>Failed: {a.errorMessage || a.errorCode || 'error'}</span>}
            </span>
            <span className="t3" style={{ fontSize: 13 }}>{a.status === 'success' && `took ${duration(a.durationS)}`}</span>
            <span className="t3" style={{ fontSize: 13, minWidth: 72, textAlign: 'right' }}>{ago(a.started)}</span>
          </div>
        ))}
        {actions.length > 5 && !all && (
          <button type="button" className="rowlink t2" style={{ width: '100%', minHeight: 44, fontSize: 14 }} onClick={() => setAll(true)}>
            Show {actions.length} latest{detail.actionsTotal > actions.length ? ` of ${detail.actionsTotal}` : ''}
          </button>
        )}
        {actions.length === 0 && <p className="t3" style={{ fontSize: 14, padding: 16, margin: 0 }}>Nothing yet.</p>}
      </div>
    </section>
  )
}
