import { API, type Row } from '../api'
import { useAsync } from '../hooks'
import { compact } from '../format'

const SERIES: [string, string][] = [
  ['open_connections', 'Open connections'],
  ['connections_per_second', 'New connections / s'],
  ['requests_per_second', 'Requests / s'],
  ['bandwidth.in', 'Traffic in, bytes / s'],
  ['bandwidth.out', 'Traffic out, bytes / s'],
]

function Line({ values }: { values: number[] }) {
  const max = Math.max(...values, 1e-9)
  const points = values.map((v, i) => `${(i / Math.max(1, values.length - 1)) * 100},${39 - (v / max) * 38}`).join(' ')
  return (
    <svg viewBox="0 0 100 40" preserveAspectRatio="none" aria-hidden="true" style={{ display: 'block', width: '100%', height: 56, marginTop: 12 }}>
      <polyline points={points} fill="none" stroke="var(--sel)" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
    </svg>
  )
}

export function LoadBalancerMetrics({ id }: { id: number }) {
  const st = useAsync<Row>(
    () => {
      const end = new Date()
      const start = new Date(end.getTime() - 864e5)
      return API.hetzner('GET', `load_balancers/${id}/metrics?type=open_connections,connections_per_second,requests_per_second,bandwidth&start=${start.toISOString()}&end=${end.toISOString()}&step=900`)
    },
    [id],
    { pollMs: 60000 },
  )
  if (st.error) return <p className="red" style={{ fontSize: 13 }}>{st.error.message}</p>
  const series = st.data?.metrics?.time_series ?? {}
  return (
    <div className="grid1" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))' }}>
      {SERIES.map(([key, label]) => {
        const values = ((series[key]?.values ?? []) as [number, string][]).map(([, v]) => Number(v))
        return (
          <div key={key} style={{ padding: 16 }}>
            <div className="eb">{label}</div>
            <div className="num" style={{ fontSize: 20, marginTop: 6 }}>
              {values.length ? compact(values[values.length - 1]) : '—'}
              {values.length > 0 && <span className="t3" style={{ fontSize: 13 }}> peak {compact(Math.max(...values))}</span>}
            </div>
            <Line values={values} />
          </div>
        )
      })}
    </div>
  )
}
