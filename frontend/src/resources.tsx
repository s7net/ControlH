import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import type { Row } from './api'
import type { Field, Option, Values } from './components/form'
import { LoadBalancerMetrics } from './components/lb-metrics'
import { Flag, Tag } from './components/ui'
import { ago, euro } from './format'

// Every Hetzner resource except servers and Floating IPs is described here and
// drawn by screens/Resource.tsx. Rows are raw Hetzner API objects.

export type Req = [method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, body?: unknown]
export type Look = Record<string, Row[]> & { pricing?: Row[] }

export interface Act {
  label: string
  note?: ReactNode
  fields?: (row: Row, look: Look, sub: Row) => Field[]
  /** requests to send, one after another; throw to refuse the input */
  run: (row: Row, v: Values, sub: Row) => Req | Req[]
  when?: (row: Row, sub: Row) => boolean
  danger?: boolean
  submit?: string
  /** text of the answer to show once (a key, a zone file) */
  reveal?: (res: Row) => string
}

export interface Col {
  h: string
  v: (row: Row, look: Look, parent: Row) => ReactNode
}

export interface Section {
  title: string
  /** a sub-collection to load, or rows taken from the resource itself */
  path?: (row: Row) => string
  rows?: (row: Row, look: Look) => Row[]
  /** newest page only */
  firstPage?: boolean
  cols: Col[]
  acts?: Act[]
  add?: Act[]
  empty?: string
  when?: (row: Row) => boolean
  view?: (row: Row) => ReactNode
}

export interface Def {
  slug: string
  title: string
  one: string
  root: string
  query?: string
  /** key of one item in Hetzner's answer */
  single: string
  about: string
  look?: string[]
  cols: Col[]
  facts?: Col[]
  create?: Act[]
  acts?: Act[]
  sections?: Section[]
  id?: (r: Row) => string | number
  name?: (r: Row) => string
  /** deleting destroys data: the name must be typed */
  typed?: boolean
  rename?: false
  labels?: false
  history?: false
  readOnly?: boolean
}

// ---- helpers -------------------------------------------------------------

export const idOf = (d: Def, r: Row) => (d.id ? d.id(r) : r.id)
export const nameOf = (d: Def, r: Row): string => (d.name ? d.name(r) : r.name) || `${d.one} ${idOf(d, r)}`

const gross = (p: Row | undefined) => Number(p?.gross ?? p?.net ?? 0)
const priceIn = (prices: Row[] | undefined, loc: string | undefined) =>
  gross((prices ?? []).find((p) => p.location === loc)?.price_monthly)
const fromPrice = (prices: Row[] | undefined) => {
  const all = (prices ?? []).map((p) => gross(p.price_monthly)).filter((n) => n > 0)
  return all.length ? `from ${euro(Math.min(...all))}/mo` : ''
}
const pricing = (look: Look): Row => look.pricing?.[0] ?? {}
const pick = (rows: Row[] | undefined, label: (r: Row) => string, value: (r: Row) => string | number = (r) => r.id): Option[] =>
  (rows ?? []).map((r) => ({ value: value(r), label: label(r) }))
const byId = (rows: Row[] | undefined, id: unknown) => (rows ?? []).find((r) => r.id === id)
const locOf = (r: Row): Row => r.location ?? r.datacenter?.location ?? {}

const join = (...parts: (string | number | undefined | null | false)[]) => parts.filter(Boolean).join(' · ')
export const size = (bytes: number) => {
  let v = bytes
  for (const u of ['B', 'KB', 'MB', 'GB']) {
    if (v < 1024) return `${v < 10 && u !== 'B' ? v.toFixed(1) : Math.round(v)} ${u}`
    v /= 1024
  }
  return `${v.toFixed(1)} TB`
}

const serverLabel = (s: Row) => join(s.name, locOf(s).name?.toUpperCase(), s.status)
const servers = (look: Look, loc?: string) => pick((look.servers ?? []).filter((s) => !loc || locOf(s).name === loc), serverLabel)
const locations = (look: Look) => pick(look.locations, (l) => `${l.name.toUpperCase()} · ${l.city}, ${l.country}`, (l) => l.name)
const zones = (look: Look): Option[] => [...new Set((look.locations ?? []).map((l) => l.network_zone as string))].map((z) => ({ value: z, label: z }))
const list = (...values: string[]): Option[] => values.map((v) => ({ value: v, label: v }))

export const ServerLink = ({ id, look }: { id: number; look: Look }) => (
  <Link to={`/servers/${id}`} className="ln" onClick={(e) => e.stopPropagation()}>
    {byId(look.servers, id)?.name ?? `Server ${id}`}
  </Link>
)
const To = ({ slug, id, name }: { slug: string; id: number; name?: string }) => (
  <Link to={`/${slug}/${id}`} className="ln">
    {name ?? `ID ${id}`}
  </Link>
)
const Mono = ({ children }: { children: ReactNode }) => <span className="m" style={{ fontSize: 13 }}>{children}</span>
const Place = ({ loc }: { loc: Row }) =>
  loc?.name ? (
    <span style={{ whiteSpace: 'nowrap' }}>
      <Flag country={loc.country ?? ''} size={18} /> <span className="num">{loc.name.toUpperCase()}</span>
    </span>
  ) : (
    <>—</>
  )
const State = ({ s }: { s: string | undefined }) => {
  const good = ['ok', 'available', 'active', 'completed', 'healthy', 'valid', 'success', 'scheduled', 'applied']
  const bad = ['error', 'failed', 'unhealthy', 'invalid', 'lame', 'unavailable', 'locked']
  if (!s) return <>—</>
  return <Tag cls={`tag ${good.includes(s) ? 'tag-run' : bad.includes(s) ? 'tag-red' : 'tag-move'}`}>{s}</Tag>
}
const yes = (b: unknown) => (b ? 'On' : 'Off')

const F = {
  name: (initial?: string): Field => ({ key: 'name', label: 'Name', initial }),
  location: (look: Look): Field => ({ key: 'location', label: 'Location', kind: 'select', options: locations(look) }),
  server: (look: Look, loc?: string, extra: Partial<Field> = {}): Field => ({ key: 'server', label: 'Server', kind: 'select', options: servers(look, loc), ...extra }),
}

const cLoc: Col = { h: 'Location', v: (r) => <Place loc={locOf(r)} /> }
const cCreated: Col = { h: 'Created', v: (r) => ago(r.created) }

const password = (label = 'Password'): Field => ({
  key: 'password',
  label,
  kind: 'password',
  hint: 'At least 12 characters with upper and lower case letters, a digit and a special character.',
})

/** Rows of [{ip, dns_ptr}] with edit and reset. */
const rdns = (root: string, rows: (r: Row) => Row[], anyIp?: (r: Row) => boolean): Section => {
  const send = (r: Row, ip: string, dns_ptr: string | null): Req => ['POST', `${root}/${r.id}/actions/change_dns_ptr`, { ip, dns_ptr }]
  return {
    title: 'Reverse DNS',
    rows,
    empty: 'No reverse DNS entries.',
    cols: [
      { h: 'Address', v: (s) => <Mono>{s.ip}</Mono> },
      { h: 'Points to', v: (s) => s.dns_ptr || '—' },
    ],
    add: [
      {
        label: 'Add entry',
        when: anyIp,
        fields: () => [
          { key: 'ip', label: 'IPv6 address', placeholder: '2001:db8::1' },
          { key: 'dns_ptr', label: 'Points to', placeholder: 'mail.example.com' },
        ],
        run: (r: Row, v: Values) => send(r, v.ip, v.dns_ptr),
      },
    ].filter(() => anyIp) as Act[],
    acts: [
      { label: 'Edit', fields: (_r, _l, s) => [{ key: 'dns_ptr', label: 'Points to', initial: s.dns_ptr }], run: (r, v, s) => send(r, s.ip, v.dns_ptr) },
      { label: 'Reset', note: 'Goes back to the Hetzner default. An IPv6 entry is removed.', run: (r, _v, s) => send(r, s.ip, null) },
    ],
  }
}

// ---- IPs -----------------------------------------------------------------

const primaryIps: Def = {
  slug: 'primary-ips',
  title: 'Primary IPs',
  one: 'Primary IP',
  root: 'primary_ips',
  single: 'primary_ip',
  about: "A server's main public address. It stays yours when the server is deleted, and you can give it to another server in the same location.",
  look: ['servers', 'locations', 'pricing'],
  cols: [
    { h: 'Address', v: (r) => <Mono>{r.ip}</Mono> },
    cLoc,
    { h: 'Assigned to', v: (r, l) => (r.assignee_id ? <ServerLink id={r.assignee_id} look={l} /> : 'Unassigned') },
    { h: '€ / mo', v: (r, l) => euro(priceIn(pricing(l).primary_ips?.find((p: Row) => p.type === r.type)?.prices, locOf(r).name)) },
  ],
  facts: [
    { h: 'Type', v: (r) => r.type.replace('ip', 'IP') },
    { h: 'Delete with server', v: (r) => yes(r.auto_delete) },
    { h: 'Blocked', v: (r) => (r.blocked ? 'Yes' : 'No') },
  ],
  create: [
    {
      label: 'Create Primary IP',
      note: 'To assign it right away, the server must be off and have no address of this type.',
      fields: (_r, l) => [
        F.name(),
        { key: 'type', label: 'Type', kind: 'select', options: ['ipv4', 'ipv6'].map((t) => ({ value: t, label: join(t.replace('ip', 'IP'), fromPrice(pricing(l).primary_ips?.find((p: Row) => p.type === t)?.prices)) })) },
        F.server(l, undefined, { label: 'Assign to server', optional: true }),
        { ...F.location(l), when: (v) => !v.server },
        { key: 'auto_delete', label: 'Delete with the server', kind: 'switch' },
      ],
      run: (_r, v) => ['POST', 'primary_ips', { name: v.name, type: v.type, auto_delete: v.auto_delete, ...(v.server ? { assignee_type: 'server', assignee_id: v.server } : { location: v.location }) }],
    },
  ],
  acts: [
    {
      label: 'Assign',
      when: (r) => !r.assignee_id,
      note: 'The server must be off, in the same location, and have no address of this type.',
      fields: (r, l) => [F.server(l, locOf(r).name)],
      run: (r, v) => ['POST', `primary_ips/${r.id}/actions/assign`, { assignee_type: 'server', assignee_id: v.server }],
    },
    {
      label: 'Unassign',
      when: (r) => !!r.assignee_id,
      danger: true,
      note: 'The server must be off. It loses this address.',
      run: (r) => ['POST', `primary_ips/${r.id}/actions/unassign`],
    },
    {
      label: 'Auto-delete',
      note: 'When on, deleting the server also deletes this address. Delete protection must be off for that.',
      fields: (r) => [{ key: 'auto_delete', label: 'Delete with the server', kind: 'switch', initial: r.auto_delete }],
      run: (r, v) => ['PUT', `primary_ips/${r.id}`, { auto_delete: v.auto_delete }],
    },
  ],
  sections: [rdns('primary_ips', (r) => r.dns_ptr ?? [], (r) => r.type === 'ipv6')],
}

// ---- volumes -------------------------------------------------------------

const volumeServer = (r: Row): number | null => r.assignee?.id ?? r.server ?? null
const perGb = (l: Look, what: string) => gross(pricing(l)[what]?.price_per_gb_month)

const volumes: Def = {
  slug: 'volumes',
  title: 'Volumes',
  one: 'Volume',
  root: 'volumes',
  single: 'volume',
  typed: true,
  about: 'Extra SSD storage you can attach to a server, make bigger, and move to another server in the same location.',
  look: ['servers', 'locations', 'pricing'],
  cols: [
    { h: 'Size', v: (r) => <span className="num">{r.size} GB</span> },
    cLoc,
    { h: 'Attached to', v: (r, l) => (volumeServer(r) ? <ServerLink id={volumeServer(r) as number} look={l} /> : 'Not attached') },
    { h: '€ / mo', v: (r, l) => euro(r.size * perGb(l, 'volume')) },
  ],
  facts: [
    { h: 'Status', v: (r) => <State s={r.status} /> },
    { h: 'File system', v: (r) => r.format ?? 'Not formatted' },
    { h: 'Device', v: (r) => <Mono>{r.linux_device}</Mono> },
  ],
  create: [
    {
      label: 'Create volume',
      fields: (_r, l) => [
        F.name(),
        { key: 'size', label: 'Size in GB', kind: 'number', initial: 10, hint: perGb(l, 'volume') ? `${euro(perGb(l, 'volume'), 4)} per GB and month. 10 GB at least.` : '10 GB at least.' },
        F.server(l, undefined, { label: 'Attach to server', optional: true }),
        { ...F.location(l), when: (v) => !v.server },
        { key: 'format', label: 'File system', kind: 'select', options: list('ext4', 'xfs'), initial: 'ext4', optional: true },
        { key: 'automount', label: 'Mount automatically', kind: 'switch', initial: true, when: (v) => !!v.server && !!v.format },
      ],
      run: (_r, v) => ['POST', 'volumes', { name: v.name, size: v.size, format: v.format, automount: v.automount, location: v.location, assignee: v.server && { type: 'server', id: v.server } }],
    },
  ],
  acts: [
    {
      label: 'Attach',
      when: (r) => !volumeServer(r),
      fields: (r, l) => [F.server(l, locOf(r).name), { key: 'automount', label: 'Mount automatically', kind: 'switch', initial: true }],
      run: (r, v) => ['POST', `volumes/${r.id}/actions/attach`, { assignee: { type: 'server', id: v.server }, automount: v.automount }],
    },
    {
      label: 'Detach',
      when: (r) => !!volumeServer(r),
      danger: true,
      note: 'Unmount the volume on the server first, or you can lose data.',
      run: (r) => ['POST', `volumes/${r.id}/actions/detach`],
    },
    {
      label: 'Resize',
      note: 'A volume can only grow. Afterwards, extend the file system on the server.',
      fields: (r) => [{ key: 'size', label: 'New size in GB', kind: 'number', initial: r.size }],
      run: (r, v) => {
        if (v.size <= r.size) throw new Error(`The new size must be more than ${r.size} GB.`)
        return ['POST', `volumes/${r.id}/actions/resize`, { size: v.size }]
      },
    },
  ],
}

// ---- load balancers ------------------------------------------------------

const serviceFields = (_r: Row, l: Look, s: Row): Field[] => {
  const hc: Row = s.health_check ?? {}
  const web = (v: Values) => v.protocol !== 'tcp'
  const hcHttp = (v: Values) => v.hc_protocol === 'http'
  return [
    { key: 'protocol', label: 'Protocol', kind: 'select', options: list('http', 'https', 'tcp'), initial: s.protocol ?? 'http' },
    ...(s.listen_port ? [] : [{ key: 'listen_port', label: 'Listen port', kind: 'number', initial: 80 } as Field]),
    { key: 'destination_port', label: 'Destination port', kind: 'number', initial: s.destination_port ?? 80 },
    { key: 'proxyprotocol', label: 'Proxy protocol', kind: 'switch', initial: s.proxyprotocol },
    { key: 'certificates', label: 'Certificates', kind: 'multi', options: pick(l.certificates, (c) => c.name), initial: s.http?.certificates, when: (v) => v.protocol === 'https' },
    { key: 'redirect_http', label: 'Redirect HTTP to HTTPS', kind: 'switch', initial: s.http?.redirect_http, when: (v) => v.protocol === 'https' },
    { key: 'sticky_sessions', label: 'Sticky sessions', kind: 'switch', initial: s.http?.sticky_sessions, when: web },
    { key: 'cookie_name', label: 'Cookie name', initial: s.http?.cookie_name ?? 'HCLBSTICKY', when: (v) => web(v) && v.sticky_sessions },
    { key: 'cookie_lifetime', label: 'Cookie lifetime in seconds', kind: 'number', initial: s.http?.cookie_lifetime ?? 300, when: (v) => web(v) && v.sticky_sessions },
    { key: 'timeout_idle', label: 'Idle timeout in seconds', kind: 'number', initial: s.http?.timeout_idle, optional: true, when: web },
    { key: 'hc_protocol', label: 'Health check protocol', kind: 'select', options: list('tcp', 'http'), initial: hc.protocol ?? 'tcp' },
    { key: 'hc_port', label: 'Health check port', kind: 'number', initial: hc.port ?? 80 },
    { key: 'hc_interval', label: 'Check every (seconds)', kind: 'number', initial: hc.interval ?? 15 },
    { key: 'hc_timeout', label: 'Check timeout (seconds)', kind: 'number', initial: hc.timeout ?? 10 },
    { key: 'hc_retries', label: 'Retries', kind: 'number', initial: hc.retries ?? 3 },
    { key: 'hc_domain', label: 'Health check domain', initial: hc.http?.domain, optional: true, when: hcHttp },
    { key: 'hc_path', label: 'Health check path', initial: hc.http?.path ?? '/', when: hcHttp },
    { key: 'hc_response', label: 'Expected text in the answer', initial: hc.http?.response, optional: true, when: hcHttp },
    { key: 'hc_codes', label: 'Expected status codes', kind: 'lines', initial: hc.http?.status_codes ?? ['2??', '3??'], when: hcHttp },
    { key: 'hc_tls', label: 'Check over TLS', kind: 'switch', initial: hc.http?.tls, when: hcHttp },
  ]
}
const serviceBody = (v: Values, listen_port: number) => ({
  protocol: v.protocol,
  listen_port,
  destination_port: v.destination_port,
  proxyprotocol: v.proxyprotocol,
  http:
    v.protocol === 'tcp'
      ? undefined
      : { sticky_sessions: v.sticky_sessions, cookie_name: v.cookie_name, cookie_lifetime: v.cookie_lifetime, timeout_idle: v.timeout_idle, certificates: v.certificates, redirect_http: v.redirect_http },
  health_check: {
    protocol: v.hc_protocol,
    port: v.hc_port,
    interval: v.hc_interval,
    timeout: v.hc_timeout,
    retries: v.hc_retries,
    http: v.hc_protocol === 'http' ? { domain: v.hc_domain, path: v.hc_path, response: v.hc_response, status_codes: v.hc_codes, tls: v.hc_tls } : undefined,
  },
})
const targetId = (t: Row): Row =>
  t.type === 'server' ? { type: 'server', server: { id: t.server.id } } : t.type === 'ip' ? { type: 'ip', ip: { ip: t.ip.ip } } : { type: 'label_selector', label_selector: { selector: t.label_selector.selector } }
const lbTypes = (l: Look) => pick(l.load_balancer_types, (t) => join(t.name.toUpperCase(), `${t.max_targets} targets`, `${t.max_services} services`, fromPrice(t.prices)), (t) => t.name)
const algorithm = (initial?: string): Field => ({ key: 'algorithm', label: 'Algorithm', kind: 'select', initial, options: [{ value: 'round_robin', label: 'Round robin' }, { value: 'least_connections', label: 'Least connections' }] })

const loadBalancers: Def = {
  slug: 'load-balancers',
  title: 'Load Balancers',
  one: 'Load Balancer',
  root: 'load_balancers',
  single: 'load_balancer',
  about: 'Spreads traffic over several servers and leaves out the ones that fail their health check.',
  look: ['servers', 'locations', 'networks', 'certificates', 'load_balancer_types', 'primary_ips'],
  cols: [
    { h: 'Type', v: (r) => <span className="num">{r.load_balancer_type?.name.toUpperCase()}</span> },
    { h: 'IPv4', v: (r) => <Mono>{r.public_net?.enabled ? r.public_net.ipv4?.ip : 'Private only'}</Mono> },
    cLoc,
    { h: 'Targets', v: (r) => r.targets?.length ?? 0 },
    { h: '€ / mo', v: (r) => euro(priceIn(r.load_balancer_type?.prices, locOf(r).name)) },
  ],
  facts: [
    { h: 'IPv6', v: (r) => <Mono>{r.public_net?.ipv6?.ip ?? '—'}</Mono> },
    { h: 'Algorithm', v: (r) => (r.algorithm?.type === 'least_connections' ? 'Least connections' : 'Round robin') },
    { h: 'Public interface', v: (r) => yes(r.public_net?.enabled) },
    { h: 'Traffic out', v: (r) => `${size(r.outgoing_traffic ?? 0)} of ${size(r.included_traffic ?? 0)}` },
  ],
  create: [
    {
      label: 'Create Load Balancer',
      note: 'You add services after it is created.',
      fields: (_r, l) => [
        F.name(),
        { key: 'type', label: 'Type', kind: 'select', options: lbTypes(l) },
        { key: 'zone', label: 'Let Hetzner choose the location', kind: 'switch' },
        { ...F.location(l), when: (v) => !v.zone },
        { key: 'network_zone', label: 'Network zone', kind: 'select', options: zones(l), when: (v) => v.zone },
        algorithm(),
        { key: 'servers', label: 'Target servers', kind: 'multi', options: servers(l), optional: true },
        { key: 'network', label: 'Private network', kind: 'select', options: pick(l.networks, (n) => join(n.name, n.ip_range)), optional: true },
        { key: 'use_private_ip', label: 'Reach the servers over the private network', kind: 'switch', when: (v) => !!v.network && v.servers?.length > 0 },
        { key: 'public_interface', label: 'Public interface', kind: 'switch', initial: true },
        ...(['ipv4', 'ipv6'] as const).map((t): Field => ({ key: t, label: `Existing Primary ${t.replace('ip', 'IP')}`, kind: 'select', optional: true, options: pick((l.primary_ips ?? []).filter((p) => p.type === t && !p.assignee_id), (p) => join(p.name, p.ip)), when: (v) => v.public_interface })),
      ],
      run: (_r, v) => [
        'POST',
        'load_balancers',
        {
          name: v.name,
          load_balancer_type: v.type,
          location: v.location,
          network_zone: v.network_zone,
          algorithm: { type: v.algorithm },
          network: v.network,
          public_interface: v.public_interface,
          public_net: v.ipv4 || v.ipv6 ? { ipv4: v.ipv4, ipv6: v.ipv6 } : undefined,
          targets: v.servers.map((id: number) => ({ type: 'server', server: { id }, use_private_ip: !!v.use_private_ip })),
        },
      ],
    },
  ],
  acts: [
    {
      label: 'Change type',
      fields: (r, l) => [{ key: 'type', label: 'Type', kind: 'select', options: lbTypes(l), initial: r.load_balancer_type?.name }],
      run: (r, v) => ['POST', `load_balancers/${r.id}/actions/change_type`, { load_balancer_type: v.type }],
    },
    {
      label: 'Change algorithm',
      fields: (r) => [algorithm(r.algorithm?.type)],
      run: (r, v) => ['POST', `load_balancers/${r.id}/actions/change_algorithm`, { type: v.algorithm }],
    },
    {
      label: 'Turn off public interface',
      when: (r) => r.public_net?.enabled,
      danger: true,
      note: 'The Load Balancer is then reachable only over its private network.',
      run: (r) => ['POST', `load_balancers/${r.id}/actions/disable_public_interface`],
    },
    { label: 'Turn on public interface', when: (r) => !r.public_net?.enabled, run: (r) => ['POST', `load_balancers/${r.id}/actions/enable_public_interface`] },
  ],
  sections: [
    {
      title: 'Services',
      rows: (r) => r.services ?? [],
      empty: 'No services yet. Without one, no traffic is forwarded.',
      cols: [
        { h: 'Protocol', v: (s) => s.protocol.toUpperCase() },
        { h: 'Port', v: (s) => <span className="num">{s.listen_port} → {s.destination_port}</span> },
        { h: 'Health check', v: (s) => join(s.health_check?.protocol.toUpperCase(), s.health_check?.port, `every ${s.health_check?.interval} s`) },
        { h: 'Options', v: (s) => join(s.proxyprotocol && 'Proxy protocol', s.http?.sticky_sessions && 'Sticky sessions', s.http?.redirect_http && 'HTTPS redirect') || '—' },
      ],
      add: [{ label: 'Add service', fields: serviceFields, run: (r, v) => ['POST', `load_balancers/${r.id}/actions/add_service`, serviceBody(v, v.listen_port)] }],
      acts: [
        { label: 'Edit', fields: serviceFields, run: (r, v, s) => ['POST', `load_balancers/${r.id}/actions/update_service`, serviceBody(v, s.listen_port)] },
        { label: 'Delete', danger: true, note: 'Traffic on this port stops.', run: (r, _v, s) => ['POST', `load_balancers/${r.id}/actions/delete_service`, { listen_port: s.listen_port }] },
      ],
    },
    {
      title: 'Targets',
      rows: (r) => r.targets ?? [],
      empty: 'No targets yet.',
      cols: [
        { h: 'Target', v: (t, l) => (t.type === 'server' ? <ServerLink id={t.server.id} look={l} /> : t.type === 'ip' ? <Mono>{t.ip.ip}</Mono> : `Label ${t.label_selector?.selector} (${t.targets?.length ?? 0} servers)`) },
        { h: 'Reached over', v: (t) => (t.use_private_ip ? 'Private network' : 'Public address') },
        { h: 'Health', v: (t) => (t.health_status?.length ? t.health_status.map((h: Row) => <span key={h.listen_port} title={h.detail ?? ''}>{h.listen_port} <State s={h.status} /> </span>) : '—') },
      ],
      add: [
        {
          label: 'Add target',
          fields: (_r, l) => [
            { key: 'type', label: 'Target', kind: 'select', options: [{ value: 'server', label: 'A server' }, { value: 'label_selector', label: 'Servers with a label' }, { value: 'ip', label: 'An IP address (Hetzner dedicated server)' }] },
            { ...F.server(l), when: (v) => v.type === 'server' },
            { key: 'selector', label: 'Label selector', placeholder: 'env=prod', when: (v) => v.type === 'label_selector' },
            { key: 'ip', label: 'IP address', when: (v) => v.type === 'ip' },
            { key: 'use_private_ip', label: 'Use the private network', kind: 'switch', when: (v) => v.type !== 'ip' },
          ],
          run: (r, v) => ['POST', `load_balancers/${r.id}/actions/add_target`, { ...targetId({ type: v.type, server: { id: v.server }, ip: { ip: v.ip }, label_selector: { selector: v.selector } }), use_private_ip: v.use_private_ip }],
        },
      ],
      acts: [{ label: 'Remove', danger: true, note: 'It gets no more traffic from this Load Balancer.', run: (r, _v, t) => ['POST', `load_balancers/${r.id}/actions/remove_target`, targetId(t)] }],
    },
    {
      title: 'Private networks',
      rows: (r) => r.private_net ?? [],
      empty: 'Not in a private network.',
      cols: [
        { h: 'Network', v: (n, l) => <To slug="networks" id={n.network} name={byId(l.networks, n.network)?.name} /> },
        { h: 'Address', v: (n) => <Mono>{n.ip}</Mono> },
      ],
      add: [
        {
          label: 'Attach network',
          fields: (_r, l) => [
            { key: 'network', label: 'Network', kind: 'select', options: pick(l.networks, (n) => join(n.name, n.ip_range)) },
            { key: 'ip', label: 'IP address', optional: true, hint: 'Empty: the next free one.' },
            { key: 'ip_range', label: 'Subnet', optional: true, placeholder: '10.0.1.0/24', when: (v) => !v.ip },
          ],
          run: (r, v) => ['POST', `load_balancers/${r.id}/actions/attach_to_network`, v],
        },
      ],
      acts: [{ label: 'Detach', danger: true, run: (r, _v, n) => ['POST', `load_balancers/${r.id}/actions/detach_from_network`, { network: n.network }] }],
    },
    rdns('load_balancers', (r) => [r.public_net?.ipv4, r.public_net?.ipv6].filter((x) => x?.ip)),
    { title: 'Last 24 hours', cols: [], view: (r) => <LoadBalancerMetrics id={r.id} /> },
  ],
}

// ---- networks ------------------------------------------------------------

const subnetFields = (l: Look): Field[] => [
  { key: 'type', label: 'Type', kind: 'select', options: [{ value: 'cloud', label: 'Cloud' }, { value: 'vswitch', label: 'vSwitch (dedicated servers)' }] },
  { key: 'network_zone', label: 'Network zone', kind: 'select', options: zones(l) },
  { key: 'subnet', label: 'Subnet range', placeholder: '10.0.1.0/24', optional: true, hint: 'Empty: Hetzner picks a free /24.' },
  { key: 'vswitch_id', label: 'vSwitch ID', kind: 'number', when: (v) => v.type === 'vswitch' },
]
const subnetBody = (v: Values) => ({ type: v.type, network_zone: v.network_zone, ip_range: v.subnet, vswitch_id: v.vswitch_id })

const networks: Def = {
  slug: 'networks',
  title: 'Networks',
  one: 'Network',
  root: 'networks',
  single: 'network',
  about: 'Private networks let your servers and Load Balancers talk to each other without the public internet.',
  look: ['servers', 'locations', 'load_balancers'],
  cols: [
    { h: 'IP range', v: (r) => <Mono>{r.ip_range}</Mono> },
    { h: 'Subnets', v: (r) => r.subnets?.length ?? 0 },
    { h: 'Members', v: (r) => (r.servers?.length ?? 0) + (r.load_balancers?.length ?? 0) },
    cCreated,
  ],
  facts: [{ h: 'Routes reach the vSwitch', v: (r) => yes(r.expose_routes_to_vswitch) }],
  create: [
    {
      label: 'Create network',
      fields: (_r, l) => [F.name(), { key: 'ip_range', label: 'IP range', initial: '10.0.0.0/16' }, { key: 'with_subnet', label: 'Add a first subnet', kind: 'switch', initial: true }, ...subnetFields(l).map((f): Field => ({ ...f, when: (v) => v.with_subnet && (!f.when || f.when(v)) }))],
      run: (_r, v) => ['POST', 'networks', { name: v.name, ip_range: v.ip_range, subnets: v.with_subnet ? [subnetBody(v)] : [] }],
    },
  ],
  acts: [
    {
      label: 'Change IP range',
      note: 'The range can only grow.',
      fields: (r) => [{ key: 'ip_range', label: 'IP range', initial: r.ip_range }],
      run: (r, v) => ['POST', `networks/${r.id}/actions/change_ip_range`, v],
    },
    {
      label: 'vSwitch routes',
      fields: (r) => [{ key: 'expose_routes_to_vswitch', label: 'Share routes with the vSwitch', kind: 'switch', initial: r.expose_routes_to_vswitch }],
      run: (r, v) => ['PUT', `networks/${r.id}`, v],
    },
  ],
  sections: [
    {
      title: 'Subnets',
      rows: (r) => r.subnets ?? [],
      empty: 'No subnets yet. Servers need one to join.',
      cols: [
        { h: 'Range', v: (s) => <Mono>{s.ip_range}</Mono> },
        { h: 'Type', v: (s) => (s.vswitch_id ? `vSwitch ${s.vswitch_id}` : s.type) },
        { h: 'Zone', v: (s) => s.network_zone },
        { h: 'Gateway', v: (s) => <Mono>{s.gateway}</Mono> },
      ],
      add: [{ label: 'Add subnet', fields: (_r, l) => subnetFields(l), run: (r, v) => ['POST', `networks/${r.id}/actions/add_subnet`, subnetBody(v)] }],
      acts: [{ label: 'Delete', danger: true, note: 'Works only when nothing uses the subnet.', run: (r, _v, s) => ['POST', `networks/${r.id}/actions/delete_subnet`, { ip_range: s.ip_range }] }],
    },
    {
      title: 'Members',
      path: (r) => `networks/${r.id}/members`,
      empty: 'Nothing is attached yet.',
      cols: [
        { h: 'Resource', v: (m, l) => (m.type === 'server' ? <ServerLink id={m.id} look={l} /> : <To slug="load-balancers" id={m.id} name={byId(l.load_balancers, m.id)?.name} />) },
        { h: 'Address', v: (m) => <Mono>{m.ip}</Mono> },
        { h: 'Alias addresses', v: (m) => <Mono>{m.alias_ips?.join(', ') || '—'}</Mono> },
        { h: 'Status', v: (m) => <State s={m.status} /> },
      ],
      add: [
        {
          label: 'Attach server',
          fields: (r, l) => [
            { ...F.server(l), options: servers(l).filter((o) => !r.servers?.includes(o.value)) },
            { key: 'ip', label: 'IP address', optional: true, hint: 'Empty: the next free one.' },
            { key: 'ip_range', label: 'Subnet', optional: true, placeholder: '10.0.1.0/24', when: (v) => !v.ip },
            { key: 'alias_ips', label: 'Alias addresses', kind: 'lines', optional: true },
          ],
          run: (r, v) => ['POST', `servers/${v.server}/actions/attach_to_network`, { network: r.id, ip: v.ip, ip_range: v.ip_range, alias_ips: v.alias_ips }],
        },
      ],
      acts: [
        {
          label: 'Aliases',
          when: (_r, m) => m.type === 'server',
          fields: (_r, _l, m) => [{ key: 'alias_ips', label: 'Alias addresses, one per line', kind: 'lines', initial: m.alias_ips, optional: true }],
          run: (r, v, m) => ['POST', `servers/${m.id}/actions/change_alias_ips`, { network: r.id, alias_ips: v.alias_ips }],
        },
        { label: 'Detach', danger: true, run: (r, _v, m) => ['POST', `${m.type === 'server' ? 'servers' : 'load_balancers'}/${m.id}/actions/detach_from_network`, { network: r.id }] },
      ],
    },
    {
      title: 'Routes',
      rows: (r) => r.routes ?? [],
      empty: 'No extra routes.',
      cols: [
        { h: 'Destination', v: (s) => <Mono>{s.destination}</Mono> },
        { h: 'Gateway', v: (s) => <Mono>{s.gateway}</Mono> },
      ],
      add: [
        {
          label: 'Add route',
          fields: () => [
            { key: 'destination', label: 'Destination', placeholder: '10.100.1.0/24' },
            { key: 'gateway', label: 'Gateway', placeholder: '10.0.1.2' },
          ],
          run: (r, v) => ['POST', `networks/${r.id}/actions/add_route`, v],
        },
      ],
      acts: [{ label: 'Delete', danger: true, run: (r, _v, s) => ['POST', `networks/${r.id}/actions/delete_route`, { destination: s.destination, gateway: s.gateway }] }],
    },
  ],
}

// ---- firewalls -----------------------------------------------------------

const ANY = ['0.0.0.0/0', '::/0']
const ruleFields = (_r: Row, _l: Look, s: Row): Field[] => [
  { key: 'direction', label: 'Direction', kind: 'select', options: [{ value: 'in', label: 'Incoming' }, { value: 'out', label: 'Outgoing' }], initial: s.direction },
  { key: 'protocol', label: 'Protocol', kind: 'select', options: ['tcp', 'udp', 'icmp', 'gre', 'esp'].map((p) => ({ value: p, label: p.toUpperCase() })), initial: s.protocol },
  { key: 'port', label: 'Port or range', placeholder: '80 or 8000-9000', initial: s.port, when: (v) => v.protocol === 'tcp' || v.protocol === 'udp' },
  { key: 'ips', label: 'Allowed addresses, one per line', kind: 'lines', initial: s.direction ? (s.direction === 'in' ? s.source_ips : s.destination_ips) : ANY, hint: 'Single addresses need a suffix too: 203.0.113.7/32.' },
  { key: 'description', label: 'Description', optional: true, initial: s.description },
]
/** Hetzner replaces the whole rule list, so every edit sends all rules. */
const cleanRule = (s: Row): Row => ({
  direction: s.direction,
  protocol: s.protocol,
  port: s.port || undefined,
  description: s.description || undefined,
  ...(s.direction === 'in' ? { source_ips: s.source_ips } : { destination_ips: s.destination_ips }),
})
const formRule = (v: Values): Row => cleanRule({ ...v, source_ips: v.ips, destination_ips: v.ips })
const setRules = (r: Row, rules: Row[]): Req => ['POST', `firewalls/${r.id}/actions/set_rules`, { rules }]
const others = (r: Row, s: Row) => (r.rules as Row[]).filter((_x, i) => i !== s.at).map(cleanRule)

const applyTarget: Act = {
  label: 'Apply to',
  fields: (_r, l) => [
    { key: 'type', label: 'Apply to', kind: 'select', options: [{ value: 'server', label: 'Servers' }, { value: 'label_selector', label: 'Every server with a label' }] },
    { key: 'servers', label: 'Servers', kind: 'multi', options: servers(l), when: (v) => v.type === 'server' },
    { key: 'selector', label: 'Label selector', placeholder: 'env=prod', when: (v) => v.type === 'label_selector' },
  ],
  run: (r, v) => ['POST', `firewalls/${r.id}/actions/apply_to_resources`, { apply_to: v.type === 'server' ? v.servers.map((id: number) => ({ type: 'server', server: { id } })) : [{ type: 'label_selector', label_selector: { selector: v.selector } }] }],
}

const firewalls: Def = {
  slug: 'firewalls',
  title: 'Firewalls',
  one: 'Firewall',
  root: 'firewalls',
  single: 'firewall',
  about: 'Once a firewall is applied, incoming traffic without a matching rule is dropped. Outgoing traffic is open until you add an outgoing rule.',
  look: ['servers'],
  cols: [
    { h: 'Rules', v: (r) => r.rules?.length ?? 0 },
    { h: 'Applied to', v: (r) => `${r.applied_to?.length ?? 0} target${r.applied_to?.length === 1 ? '' : 's'}` },
    cCreated,
  ],
  create: [
    {
      label: 'Create firewall',
      fields: (_r, l) => [
        F.name(),
        { key: 'ssh', label: 'Allow SSH (22)', kind: 'switch', initial: true },
        { key: 'ping', label: 'Allow ping', kind: 'switch', initial: true },
        { key: 'web', label: 'Allow HTTP and HTTPS (80, 443)', kind: 'switch' },
        { key: 'servers', label: 'Apply to servers', kind: 'multi', options: servers(l), optional: true },
      ],
      run: (_r, v) => [
        'POST',
        'firewalls',
        {
          name: v.name,
          rules: [v.ssh && ['tcp', '22'], v.ping && ['icmp'], v.web && ['tcp', '80'], v.web && ['tcp', '443']].filter(Boolean).map(([protocol, port]) => ({ direction: 'in', protocol, port, source_ips: ANY })),
          apply_to: v.servers.map((id: number) => ({ type: 'server', server: { id } })),
        },
      ],
    },
  ],
  sections: [
    {
      title: 'Rules',
      rows: (r) => (r.rules ?? []).map((x: Row, at: number) => ({ ...x, at })),
      empty: 'No rules. Applied like this, the firewall blocks all incoming traffic.',
      cols: [
        { h: 'Direction', v: (s) => (s.direction === 'in' ? 'Incoming' : 'Outgoing') },
        { h: 'Protocol', v: (s) => <span className="num">{join(s.protocol.toUpperCase(), s.port)}</span> },
        { h: 'Addresses', v: (s) => { const ips: string[] = (s.direction === 'in' ? s.source_ips : s.destination_ips) ?? []; return ANY.every((a) => ips.includes(a)) ? 'Any' : <Mono>{ips.join(', ')}</Mono> } },
        { h: 'Description', v: (s) => s.description || '—' },
      ],
      add: [{ label: 'Add rule', fields: ruleFields, run: (r, v) => setRules(r, [...(r.rules ?? []).map(cleanRule), formRule(v)]) }],
      acts: [
        { label: 'Edit', fields: ruleFields, run: (r, v, s) => { const all = (r.rules as Row[]).map(cleanRule); all[s.at] = formRule(v); return setRules(r, all) } },
        { label: 'Delete', danger: true, note: 'Traffic allowed only by this rule is blocked.', run: (r, _v, s) => setRules(r, others(r, s)) },
      ],
    },
    {
      title: 'Applied to',
      rows: (r) => r.applied_to ?? [],
      empty: 'Not applied to anything yet.',
      cols: [
        { h: 'Target', v: (a, l) => (a.type === 'server' ? <ServerLink id={a.server.id} look={l} /> : `Label ${a.label_selector?.selector}`) },
        { h: 'Servers', v: (a) => (a.type === 'server' ? 1 : (a.applied_to_resources?.length ?? 0)) },
      ],
      add: [applyTarget],
      acts: [
        {
          label: 'Remove',
          danger: true,
          note: 'These servers lose the protection of this firewall.',
          run: (r, _v, a) => ['POST', `firewalls/${r.id}/actions/remove_from_resources`, { remove_from: [a.type === 'server' ? { type: 'server', server: { id: a.server.id } } : { type: 'label_selector', label_selector: { selector: a.label_selector.selector } }] }],
        },
      ],
    },
  ],
}

// ---- DNS -----------------------------------------------------------------

const RR = ['A', 'AAAA', 'CNAME', 'MX', 'TXT', 'NS', 'SRV', 'CAA', 'PTR', 'DS', 'TLSA', 'HTTPS', 'SVCB', 'HINFO', 'RP', 'SOA']
/** TXT values travel quoted, in pieces of at most 255 bytes. */
export const recordValue = (type: string, value: string) => {
  if (type !== 'TXT' || value.startsWith('"')) return value
  const text = value.replace(/[\\"]/g, '\\$&')
  return (text.match(/(?:\\.|[^\\]){1,250}/gs) ?? ['']).map((p) => `"${p}"`).join(' ')
}
const rrPath = (r: Row, s: Row) => `zones/${r.id}/rrsets/${encodeURIComponent(s.name)}/${s.type}`
const primary = (r: Row) => r.mode !== 'secondary'
const comment = (v: Values) => (v.comment ? { comment: v.comment } : {})
const ttl = (initial?: number | null, zone?: number): Field => ({ key: 'ttl', label: 'TTL in seconds', kind: 'number', optional: true, initial, hint: zone ? `Empty: the zone default, ${zone}.` : undefined })
const nameservers = (initial?: Row[]): Field => ({
  key: 'nameservers',
  label: 'Primary nameservers, one per line',
  kind: 'lines',
  placeholder: '203.0.113.7 53',
  initial: initial?.map((n) => [n.address, n.port, n.tsig_key, n.tsig_algorithm].filter(Boolean).join(' ')),
  hint: 'Address, then optionally port, TSIG key and algorithm (hmac-sha256).',
})
const parseNameservers = (lines: string[]) =>
  lines.map((l) => {
    const [address, port, tsig_key, tsig_algorithm] = l.split(/\s+/)
    return { address, port: port ? Number(port) : undefined, tsig_key, tsig_algorithm }
  })

const zonesDef: Def = {
  slug: 'dns',
  title: 'DNS',
  one: 'Zone',
  root: 'zones',
  single: 'zone',
  typed: true,
  rename: false,
  about: "Hetzner's free nameservers for your domains. After you create a zone, set its nameservers at your domain registrar.",
  cols: [
    { h: 'Records', v: (r) => r.record_count ?? 0 },
    { h: 'Status', v: (r) => <State s={r.status} /> },
    { h: 'Delegation', v: (r) => <State s={r.authoritative_nameservers?.delegation_status} /> },
    { h: 'Mode', v: (r) => r.mode },
  ],
  facts: [
    { h: 'Default TTL', v: (r) => `${r.ttl} s` },
    { h: 'Set these at your registrar', v: (r) => <Mono>{r.authoritative_nameservers?.assigned?.join(' ') || '—'}</Mono> },
    { h: 'Set right now', v: (r) => <Mono>{r.authoritative_nameservers?.delegated?.join(' ') || '—'}</Mono> },
  ],
  create: [
    {
      label: 'Create zone',
      fields: () => [
        { key: 'name', label: 'Domain', placeholder: 'example.com' },
        { key: 'mode', label: 'Mode', kind: 'select', options: [{ value: 'primary', label: 'Primary: edit the records here' }, { value: 'secondary', label: 'Secondary: copy them from another nameserver' }] },
        ttl(3600),
        { key: 'zonefile', label: 'Zone file to import', kind: 'area', optional: true, when: (v) => v.mode === 'primary' },
        { ...nameservers(), when: (v) => v.mode === 'secondary' },
      ],
      run: (_r, v) => ['POST', 'zones', { name: v.name.toLowerCase(), mode: v.mode, ttl: v.ttl, zonefile: v.zonefile, primary_nameservers: v.nameservers && parseNameservers(v.nameservers) }],
    },
  ],
  acts: [
    { label: 'Default TTL', fields: (r) => [{ ...ttl(r.ttl), optional: false }], run: (r, v) => ['POST', `zones/${r.id}/actions/change_ttl`, v] },
    { label: 'Export', when: primary, submit: 'Show zone file', run: (r) => ['GET', `zones/${r.id}/zonefile`], reveal: (res) => res.zonefile },
    {
      label: 'Import',
      when: primary,
      danger: true,
      note: 'The file replaces every record in this zone.',
      fields: () => [{ key: 'zonefile', label: 'Zone file', kind: 'area' }],
      run: (r, v) => ['POST', `zones/${r.id}/actions/import_zonefile`, v],
    },
    {
      label: 'Primary nameservers',
      when: (r) => !primary(r),
      fields: (r) => [nameservers(r.primary_nameservers)],
      run: (r, v) => ['POST', `zones/${r.id}/actions/change_primary_nameservers`, { primary_nameservers: parseNameservers(v.nameservers) }],
    },
  ],
  sections: [
    {
      title: 'Records',
      when: primary,
      path: (r) => `zones/${r.id}/rrsets`,
      // One line per record, like the Hetzner console; Hetzner groups them by name and type.
      rows: (sets) => (sets as Row[]).flatMap((s) => s.records.map((rec: Row, i: number) => ({ ...s, ...rec, at: i, id: `${s.id}#${i}` }))),
      empty: 'No records yet.',
      cols: [
        { h: 'Name', v: (s) => <Mono>{s.name}</Mono> },
        { h: 'Type', v: (s) => <Tag cls="tag">{s.type}</Tag> },
        { h: 'Value', v: (s) => <><Mono>{s.value}</Mono>{s.comment && <span className="t3" style={{ display: 'block', fontSize: 12 }}>{s.comment}</span>}</> },
        { h: 'TTL', v: (s) => s.ttl ?? 'Default' },
      ],
      add: [
        {
          label: 'Add record',
          fields: (r) => [
            { key: 'name', label: 'Name', initial: '@', hint: `@ is ${r.name} itself. Write www, not www.${r.name}.` },
            { key: 'type', label: 'Type', kind: 'select', options: list(...RR) },
            { key: 'value', label: 'Value', hint: 'MX and SRV start with the priority: 10 mail.example.com. — a full host name ends with a dot.' },
            ttl(null, r.ttl),
            { key: 'comment', label: 'Comment', optional: true },
          ],
          run: (r, v) => ['POST', `${rrPath(r, { ...v, name: v.name.toLowerCase() })}/actions/add_records`, { ttl: v.ttl, records: [{ value: recordValue(v.type, v.value), ...comment(v) }] }],
        },
      ],
      acts: [
        {
          label: 'Edit',
          when: (_r, s) => !s.protection?.change,
          fields: (r, _l, s) => [
            { key: 'value', label: 'Value', initial: s.value },
            { ...ttl(s.ttl, r.ttl), label: s.records.length > 1 ? `TTL in seconds, for all ${s.records.length} ${s.name} ${s.type} records` : 'TTL in seconds' },
            { key: 'comment', label: 'Comment', optional: true, initial: s.comment },
          ],
          run: (r, v, s) => {
            const value = recordValue(s.type, v.value)
            const out: Req[] = []
            if ((v.ttl ?? null) !== (s.ttl ?? null)) out.push(['POST', `${rrPath(r, s)}/actions/change_ttl`, { ttl: v.ttl ?? null }])
            if (value !== s.value) out.push(['POST', `${rrPath(r, s)}/actions/set_records`, { records: s.records.map((x: Row, i: number) => (i === s.at ? { value, ...comment(v) } : x)) }])
            else if ((v.comment ?? '') !== (s.comment ?? '')) out.push(['POST', `${rrPath(r, s)}/actions/update_records`, { records: [{ value, comment: v.comment ?? '' }] }])
            return out
          },
        },
        { label: 'Lock', when: (_r, s) => !s.protection?.change, note: 'Locked records cannot be changed or deleted until you unlock them.', run: (r, _v, s) => ['POST', `${rrPath(r, s)}/actions/change_protection`, { change: true }] },
        { label: 'Unlock', when: (_r, s) => s.protection?.change, run: (r, _v, s) => ['POST', `${rrPath(r, s)}/actions/change_protection`, { change: false }] },
        { label: 'Delete', danger: true, when: (_r, s) => !s.protection?.change, run: (r, _v, s) => ['POST', `${rrPath(r, s)}/actions/remove_records`, { records: [{ value: s.value }] }] },
      ],
    },
  ],
}

// ---- storage boxes -------------------------------------------------------

const ACCESS: [string, string][] = [
  ['reachable_externally', 'Reachable from outside Hetzner'],
  ['ssh_enabled', 'SSH'],
  ['samba_enabled', 'Samba'],
  ['webdav_enabled', 'WebDAV'],
]
const accessFields = (a: Row | undefined, extra: [string, string]): Field[] => [...ACCESS, extra].map(([key, label]) => ({ key, label, kind: 'switch', initial: a?.[key] }))
const ZFS: [string, string] = ['zfs_enabled', 'Show the ZFS snapshot folder']
const READONLY: [string, string] = ['readonly', 'Read only']
const accessOf = (v: Values) => Object.fromEntries([...ACCESS, ZFS, READONLY].filter(([k]) => k in v).map(([k]) => [k, v[k]]))
const accessText = (a: Row | undefined) => [...ACCESS, READONLY].filter(([k]) => a?.[k]).map(([, l]) => l).join(', ') || 'None'
const boxTypes = (l: Look) => pick(l.storage_box_types, (t) => join(t.name.toUpperCase(), size(t.size), fromPrice(t.prices)), (t) => t.name)
const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
const two = (n: number) => String(n).padStart(2, '0')

const storageBoxes: Def = {
  slug: 'storage-boxes',
  title: 'Storage Boxes',
  one: 'Storage Box',
  root: 'storage_boxes',
  single: 'storage_box',
  typed: true,
  about: 'Large, low-cost storage for backups and files, reachable over SFTP, rsync, Samba and WebDAV.',
  look: ['locations', 'storage_box_types', 'ssh_keys'],
  cols: [
    { h: 'Type', v: (r) => <span className="num">{r.storage_box_type?.name.toUpperCase()}</span> },
    { h: 'Used', v: (r) => <span className="num">{size(r.stats?.size ?? 0)} / {size(r.storage_box_type?.size ?? 0)}</span> },
    cLoc,
    { h: 'Status', v: (r) => <State s={r.status} /> },
    { h: '€ / mo', v: (r) => euro(priceIn(r.storage_box_type?.prices, locOf(r).name)) },
  ],
  facts: [
    { h: 'Server', v: (r) => <Mono>{r.server ?? '—'}</Mono> },
    { h: 'Username', v: (r) => <Mono>{r.username ?? '—'}</Mono> },
    { h: 'Access', v: (r) => accessText(r.access_settings) },
    { h: 'Automatic snapshots', v: (r) => { const p = r.snapshot_plan; return p ? `${p.day_of_week ? DAYS[p.day_of_week - 1] : p.day_of_month ? `Day ${p.day_of_month}` : 'Daily'} ${two(p.hour)}:${two(p.minute)} UTC, keep ${p.max_snapshots}` : 'Off' } },
    { h: 'Snapshots use', v: (r) => size(r.stats?.size_snapshots ?? 0) },
  ],
  create: [
    {
      label: 'Create Storage Box',
      fields: (_r, l) => [
        F.name(),
        { key: 'type', label: 'Type', kind: 'select', options: boxTypes(l) },
        F.location(l),
        password(),
        { key: 'ssh_keys', label: 'SSH keys', kind: 'multi', optional: true, options: pick(l.ssh_keys, (k) => k.name, (k) => k.public_key) },
        ...accessFields({ ssh_enabled: true, reachable_externally: true }, ZFS),
      ],
      run: (_r, v) => ['POST', 'storage_boxes', { name: v.name, storage_box_type: v.type, location: v.location, password: v.password, ssh_keys: v.ssh_keys, access_settings: accessOf(v) }],
    },
  ],
  acts: [
    { label: 'Access', fields: (r) => accessFields(r.access_settings, ZFS), run: (r, v) => ['POST', `storage_boxes/${r.id}/actions/update_access_settings`, v] },
    { label: 'Reset password', fields: () => [password('New password')], run: (r, v) => ['POST', `storage_boxes/${r.id}/actions/reset_password`, v] },
    {
      label: 'Change type',
      note: 'A smaller type works only if your data fits.',
      fields: (r, l) => [{ key: 'storage_box_type', label: 'Type', kind: 'select', options: boxTypes(l), initial: r.storage_box_type?.name }],
      run: (r, v) => ['POST', `storage_boxes/${r.id}/actions/change_type`, v],
    },
    {
      label: 'Automatic snapshots',
      fields: (r) => {
        const p: Row = r.snapshot_plan ?? {}
        return [
          { key: 'every', label: 'Repeat', kind: 'select', options: [{ value: 'day', label: 'Every day' }, { value: 'week', label: 'Every week' }, { value: 'month', label: 'Every month' }], initial: p.day_of_week ? 'week' : p.day_of_month ? 'month' : 'day' },
          { key: 'day_of_week', label: 'Day', kind: 'select', options: DAYS.map((label, i) => ({ value: i + 1, label })), initial: p.day_of_week, when: (v) => v.every === 'week' },
          { key: 'day_of_month', label: 'Day of the month', kind: 'number', initial: p.day_of_month ?? 1, when: (v) => v.every === 'month' },
          { key: 'hour', label: 'Hour (UTC)', kind: 'number', initial: p.hour ?? 3 },
          { key: 'minute', label: 'Minute', kind: 'number', initial: p.minute ?? 0 },
          { key: 'max_snapshots', label: 'Snapshots to keep', kind: 'number', initial: p.max_snapshots ?? 7, hint: 'Older automatic snapshots are deleted.' },
        ]
      },
      run: (r, v) => ['POST', `storage_boxes/${r.id}/actions/enable_snapshot_plan`, { hour: v.hour, minute: v.minute, max_snapshots: v.max_snapshots, day_of_week: v.day_of_week ?? null, day_of_month: v.day_of_month ?? null }],
    },
    { label: 'Stop automatic snapshots', when: (r) => !!r.snapshot_plan, run: (r) => ['POST', `storage_boxes/${r.id}/actions/disable_snapshot_plan`] },
  ],
  sections: [
    {
      title: 'Snapshots',
      path: (r) => `storage_boxes/${r.id}/snapshots`,
      empty: 'No snapshots yet.',
      cols: [
        { h: 'Name', v: (s) => <Mono>{s.name}</Mono> },
        { h: 'Description', v: (s) => s.description || '—' },
        { h: 'Size', v: (s) => size(s.stats?.size ?? 0) },
        { h: 'Made', v: (s) => join(ago(s.created), s.is_automatic && 'automatic') },
      ],
      add: [{ label: 'Create snapshot', fields: () => [{ key: 'description', label: 'Description', optional: true }], run: (r, v) => ['POST', `storage_boxes/${r.id}/snapshots`, v] }],
      acts: [
        { label: 'Edit', fields: (_r, _l, s) => [{ key: 'description', label: 'Description', initial: s.description, optional: true }], run: (r, v, s) => ['PUT', `storage_boxes/${r.id}/snapshots/${s.id}`, { description: v.description ?? '' }] },
        { label: 'Restore', danger: true, note: 'The whole Storage Box goes back to this snapshot. Newer files and newer snapshots are lost.', run: (r, _v, s) => ['POST', `storage_boxes/${r.id}/actions/rollback_snapshot`, { snapshot: s.name }] },
        { label: 'Delete', danger: true, note: 'This cannot be undone.', run: (r, _v, s) => ['DELETE', `storage_boxes/${r.id}/snapshots/${s.id}`] },
      ],
    },
    {
      title: 'Subaccounts',
      path: (r) => `storage_boxes/${r.id}/subaccounts`,
      empty: 'No subaccounts yet.',
      cols: [
        { h: 'Name', v: (s) => s.name },
        { h: 'Username', v: (s) => <Mono>{s.username}</Mono> },
        { h: 'Folder', v: (s) => <Mono>{s.home_directory}</Mono> },
        { h: 'Access', v: (s) => accessText(s.access_settings) },
      ],
      add: [
        {
          label: 'Add subaccount',
          fields: () => [
            { ...F.name(), optional: true },
            { key: 'home_directory', label: 'Folder', placeholder: 'backups/web', hint: 'Created if it does not exist.' },
            password(),
            { key: 'description', label: 'Description', optional: true },
            ...accessFields({ ssh_enabled: true, reachable_externally: true }, READONLY),
          ],
          run: (r, v) => ['POST', `storage_boxes/${r.id}/subaccounts`, { name: v.name, home_directory: v.home_directory, password: v.password, description: v.description, access_settings: accessOf(v) }],
        },
      ],
      acts: [
        { label: 'Edit', fields: (_r, _l, s) => [F.name(s.name), { key: 'description', label: 'Description', initial: s.description, optional: true }], run: (r, v, s) => ['PUT', `storage_boxes/${r.id}/subaccounts/${s.id}`, { name: v.name, description: v.description ?? '' }] },
        { label: 'Folder', fields: (_r, _l, s) => [{ key: 'home_directory', label: 'Folder', initial: s.home_directory }], run: (r, v, s) => ['POST', `storage_boxes/${r.id}/subaccounts/${s.id}/actions/change_home_directory`, v] },
        { label: 'Access', fields: (_r, _l, s) => accessFields(s.access_settings, READONLY), run: (r, v, s) => ['POST', `storage_boxes/${r.id}/subaccounts/${s.id}/actions/update_access_settings`, v] },
        { label: 'Password', fields: () => [password('New password')], run: (r, v, s) => ['POST', `storage_boxes/${r.id}/subaccounts/${s.id}/actions/reset_subaccount_password`, v] },
        { label: 'Delete', danger: true, note: 'The account is deleted. Its folder and files stay.', run: (r, _v, s) => ['DELETE', `storage_boxes/${r.id}/subaccounts/${s.id}`] },
      ],
    },
    { title: 'Folders', path: (r) => `storage_boxes/${r.id}/folders`, empty: 'No folders.', cols: [{ h: 'Name', v: (f) => <Mono>{f.name}</Mono> }] },
  ],
}

// ---- images --------------------------------------------------------------

const editImage: Act = { label: 'Edit description', fields: (r) => [{ key: 'description', label: 'Description', initial: r.description }], run: (r, v) => ['PUT', `images/${r.id}`, v] }
const image = {
  root: 'images',
  single: 'image',
  typed: true,
  rename: false,
  name: (r: Row) => r.description || r.name,
  look: ['servers', 'pricing'],
  facts: [
    { h: 'Status', v: (r) => <State s={r.status} /> },
    { h: 'System', v: (r) => join(r.os_flavor, r.os_version) },
    { h: 'Needs a disk of', v: (r) => `${r.disk_size} GB` },
    { h: 'CPU', v: (r) => (r.architecture === 'arm' ? 'Arm64' : 'x86') },
  ] as Col[],
} satisfies Partial<Def>
const fromServer: Col = { h: 'Server', v: (r, l) => (byId(l.servers, r.created_from?.id) ? <ServerLink id={r.created_from.id} look={l} /> : (r.created_from?.name ?? '—')) }
const imageSize: Col = { h: 'Size', v: (r) => (r.image_size ? `${r.image_size.toFixed(1)} GB` : '—') }

const snapshots: Def = {
  ...image,
  slug: 'snapshots',
  title: 'Snapshots',
  one: 'Snapshot',
  query: 'type=snapshot',
  about: 'Copies of a server disk. Create a new server from one, or rebuild a server with it.',
  cols: [fromServer, imageSize, { h: '€ / mo', v: (r, l) => euro((r.image_size ?? 0) * perGb(l, 'image')) }, cCreated],
  create: [
    {
      label: 'Create snapshot',
      note: 'Turn the server off first if its data must be consistent.',
      fields: (_r, l) => [F.server(l), { key: 'description', label: 'Description', optional: true }],
      run: (_r, v) => ['POST', `servers/${v.server}/actions/create_image`, { type: 'snapshot', description: v.description }],
    },
  ],
  acts: [editImage],
}
const backups: Def = {
  ...image,
  slug: 'backups',
  title: 'Backups',
  one: 'Backup',
  query: 'type=backup',
  about: 'Automatic daily copies of servers with backups turned on. Hetzner keeps the last seven. Convert one to a snapshot to keep it.',
  cols: [fromServer, imageSize, cCreated],
  create: [
    {
      label: 'Create backup',
      note: 'Backups must be on for the server. The oldest one is replaced when all seven slots are used.',
      fields: (_r, l) => [{ ...F.server(l), options: pick((l.servers ?? []).filter((s) => s.backup_window), serverLabel) }],
      run: (_r, v) => ['POST', `servers/${v.server}/actions/create_image`, { type: 'backup' }],
    },
  ],
  acts: [editImage, { label: 'Convert to snapshot', note: 'It is then kept until you delete it, and billed as a snapshot.', run: (r) => ['PUT', `images/${r.id}`, { type: 'snapshot' }] }],
}

// ---- security ------------------------------------------------------------

const sshKeys: Def = {
  slug: 'ssh-keys',
  title: 'SSH keys',
  one: 'SSH key',
  root: 'ssh_keys',
  single: 'ssh_key',
  history: false,
  about: 'Public keys you can put on new servers. Deleting one here does not remove it from existing servers.',
  cols: [{ h: 'Fingerprint', v: (r) => <Mono>{r.fingerprint}</Mono> }, cCreated],
  facts: [{ h: 'Public key', v: (r) => <Mono>{r.public_key}</Mono> }],
  create: [
    {
      label: 'Add SSH key',
      fields: () => [F.name(), { key: 'public_key', label: 'Public key', kind: 'area', placeholder: 'ssh-ed25519 AAAA…', hint: 'The content of the .pub file.' }],
      run: (_r, v) => {
        if (v.public_key.includes('PRIVATE KEY')) throw new Error('This is a private key. Paste the .pub file instead.')
        return ['POST', 'ssh_keys', { name: v.name, public_key: v.public_key.trim() }]
      },
    },
  ],
}

const certificates: Def = {
  slug: 'certificates',
  title: 'Certificates',
  one: 'Certificate',
  root: 'certificates',
  single: 'certificate',
  about: 'TLS certificates for your Load Balancers. Managed ones are issued and renewed by Hetzner and need the domain in Hetzner DNS.',
  look: ['load_balancers'],
  cols: [
    { h: 'Domains', v: (r) => r.domain_names?.join(', ') },
    { h: 'Type', v: (r) => r.type },
    { h: 'Valid until', v: (r) => r.not_valid_after?.slice(0, 10) ?? '—' },
    { h: 'Issued', v: (r) => <State s={r.type === 'managed' ? r.status?.issuance : 'ok'} /> },
  ],
  facts: [
    { h: 'Renewal', v: (r) => <State s={r.status?.renewal} /> },
    { h: 'Problem', v: (r) => r.status?.error?.message ?? 'None' },
    { h: 'Fingerprint', v: (r) => <Mono>{r.fingerprint ?? '—'}</Mono> },
    { h: 'Used by', v: (r, l) => r.used_by?.map((u: Row) => byId(l.load_balancers, u.id)?.name ?? u.id).join(', ') || 'Nothing' },
  ],
  create: [
    { label: 'Request certificate', fields: () => [F.name(), { key: 'domain_names', label: 'Domains, one per line', kind: 'lines', placeholder: '*.example.com' }], run: (_r, v) => ['POST', 'certificates', { ...v, type: 'managed' }] },
    {
      label: 'Upload certificate',
      fields: () => [F.name(), { key: 'certificate', label: 'Certificate chain (PEM)', kind: 'area' }, { key: 'private_key', label: 'Private key (PEM)', kind: 'area' }],
      run: (_r, v) => ['POST', 'certificates', { ...v, type: 'uploaded' }],
    },
  ],
  acts: [{ label: 'Retry', when: (r) => r.status?.issuance === 'failed' || r.status?.renewal === 'failed', run: (r) => ['POST', `certificates/${r.id}/actions/retry`] }],
}

// ---- placement groups, inference -----------------------------------------

const placementGroups: Def = {
  slug: 'placement-groups',
  title: 'Placement groups',
  one: 'Placement group',
  root: 'placement_groups',
  single: 'placement_group',
  history: false,
  about: 'Servers in one group run on different physical hosts, so one hardware failure cannot stop them all.',
  look: ['servers'],
  cols: [{ h: 'Type', v: (r) => r.type }, { h: 'Servers', v: (r) => r.servers?.length ?? 0 }, cCreated],
  create: [{ label: 'Create placement group', fields: () => [F.name()], run: (_r, v) => ['POST', 'placement_groups', { name: v.name, type: 'spread' }] }],
  sections: [
    {
      title: 'Servers',
      rows: (r) => (r.servers ?? []).map((id: number) => ({ id })),
      empty: 'No servers in this group.',
      cols: [{ h: 'Server', v: (s, l) => <ServerLink id={s.id} look={l} /> }],
      add: [{ label: 'Add server', note: 'The server must be off.', fields: (_r, l) => [F.server(l)], run: (r, v) => ['POST', `servers/${v.server}/actions/add_to_placement_group`, { placement_group: r.id }] }],
      acts: [{ label: 'Remove', danger: true, note: 'It may then share a host with the others.', run: (_r, _v, s) => ['POST', `servers/${s.id}/actions/remove_from_placement_group`] }],
    },
  ],
}

const cap = (v: Values) => (v.cost_cap === undefined ? undefined : { net: v.cost_cap.toFixed(2) })
const capField = (initial?: string): Field => ({ key: 'cost_cap', label: 'Monthly limit in €, without VAT', kind: 'number', optional: true, initial })
const price = (p: Row | undefined) => (p ? euro(gross(p), 2) : '—')

const inferenceTokens: Def = {
  slug: 'inference',
  title: 'Inference tokens',
  one: 'Token',
  root: 'inference_tokens',
  single: 'inference_token',
  history: false,
  id: (r) => r.id ?? r.name,
  about: "Keys for Hetzner's AI models.",
  look: ['inference_token_types'],
  cols: [
    { h: 'Key', v: (r) => <Mono>{r.key_prefix}…</Mono> },
    { h: 'Type', v: (r) => r.inference_token_type?.description ?? r.inference_token_type?.name },
    { h: 'Used', v: (r) => `${price(r.usage)}${r.cost_cap ? ` of ${euro(Number(r.cost_cap.net))}` : ''}` },
    cCreated,
  ],
  create: [
    {
      label: 'Create token',
      note: 'The key is shown once.',
      fields: (_r, l) => [F.name(), { key: 'type', label: 'Type', kind: 'select', options: pick((l.inference_token_types ?? []).filter((t) => t.available), (t) => join(t.description, gross(t.prices?.monthly) > 0 && `${price(t.prices.monthly)}/mo`), (t) => t.name) }, capField()],
      run: (_r, v) => ['POST', 'inference_tokens', { name: v.name, inference_token_type: v.type, cost_cap: cap(v) }],
      reveal: (res) => res.key,
    },
  ],
  acts: [{ label: 'Monthly limit', when: (r) => r.inference_token_type?.kind !== 'subscription', fields: (r) => [{ ...capField(r.cost_cap?.net), optional: false }], run: (r, v) => ['PUT', `inference_tokens/${r.id ?? r.name}`, { cost_cap: cap(v) }] }],
  sections: [
    {
      title: 'Models',
      path: (r) => `inference_tokens/${r.id ?? r.name}/models`,
      empty: 'No models.',
      cols: [
        { h: 'Model', v: (m) => m.name },
        { h: 'Tasks', v: (m) => m.tasks?.join(', ') || '—' },
        { h: 'Requests allowed', v: (m) => m.request_limit ?? '—' },
      ],
    },
  ],
}

const inferenceModels: Def = {
  slug: 'inference-models',
  title: 'Models',
  one: 'Model',
  root: 'inference_models',
  single: 'inference_model',
  readOnly: true,
  id: (r) => r.name,
  about: 'The AI models Hetzner offers and their prices.',
  cols: [
    { h: 'Tasks', v: (m) => m.tasks?.join(', ') || '—' },
    { h: 'Context', v: (m) => m.context_size?.toLocaleString('en') ?? '—' },
    { h: 'Input', v: (m) => price(m.prices?.unbatched?.input) },
    { h: 'Output', v: (m) => price(m.prices?.unbatched?.output) },
  ],
}

// ---- server extras (the Network tab of a server) --------------------------

export const serverExtras: Def = {
  slug: 'servers',
  title: 'Servers',
  one: 'Server',
  root: 'servers',
  single: 'server',
  about: '',
  look: ['networks', 'firewalls', 'volumes', 'placement_groups'],
  cols: [],
  sections: [
    {
      title: 'Private networks',
      rows: (r) => r.private_net ?? [],
      empty: 'Not in a private network.',
      cols: [
        { h: 'Network', v: (n, l) => <To slug="networks" id={n.network} name={byId(l.networks, n.network)?.name} /> },
        { h: 'Address', v: (n) => <Mono>{[n.ip, ...(n.alias_ips ?? [])].join(', ')}</Mono> },
      ],
      add: [
        {
          label: 'Attach network',
          fields: (r, l) => [
            { key: 'network', label: 'Network', kind: 'select', options: pick((l.networks ?? []).filter((n) => !r.private_net?.some((p: Row) => p.network === n.id)), (n) => join(n.name, n.ip_range)) },
            { key: 'ip', label: 'IP address', optional: true, hint: 'Empty: the next free one.' },
            { key: 'ip_range', label: 'Subnet', optional: true, placeholder: '10.0.1.0/24', when: (v) => !v.ip },
            { key: 'alias_ips', label: 'Alias addresses', kind: 'lines', optional: true },
          ],
          run: (r, v) => ['POST', `servers/${r.id}/actions/attach_to_network`, v],
        },
      ],
      acts: [
        { label: 'Aliases', fields: (_r, _l, n) => [{ key: 'alias_ips', label: 'Alias addresses, one per line', kind: 'lines', initial: n.alias_ips, optional: true }], run: (r, v, n) => ['POST', `servers/${r.id}/actions/change_alias_ips`, { network: n.network, alias_ips: v.alias_ips }] },
        { label: 'Detach', danger: true, run: (r, _v, n) => ['POST', `servers/${r.id}/actions/detach_from_network`, { network: n.network }] },
      ],
    },
    {
      title: 'Firewalls',
      rows: (r) => r.public_net?.firewalls ?? [],
      empty: 'No firewall. Every port is reachable.',
      cols: [
        { h: 'Firewall', v: (f, l) => <To slug="firewalls" id={f.id} name={byId(l.firewalls, f.id)?.name} /> },
        { h: 'Status', v: (f) => <State s={f.status} /> },
      ],
      add: [{ label: 'Apply firewall', fields: (_r, l) => [{ key: 'firewall', label: 'Firewall', kind: 'select', options: pick(l.firewalls, (f) => f.name) }], run: (r, v) => ['POST', `firewalls/${v.firewall}/actions/apply_to_resources`, { apply_to: [{ type: 'server', server: { id: r.id } }] }] }],
      acts: [{ label: 'Remove', danger: true, note: 'The server loses the protection of this firewall.', run: (r, _v, f) => ['POST', `firewalls/${f.id}/actions/remove_from_resources`, { remove_from: [{ type: 'server', server: { id: r.id } }] }] }],
    },
    {
      title: 'Volumes',
      rows: (r) => (r.volumes ?? []).map((id: number) => ({ id })),
      empty: 'No volumes attached.',
      cols: [
        { h: 'Volume', v: (v, l) => <To slug="volumes" id={v.id} name={byId(l.volumes, v.id)?.name} /> },
        { h: 'Size', v: (v, l) => `${byId(l.volumes, v.id)?.size ?? '—'} GB` },
      ],
      add: [
        {
          label: 'Attach volume',
          fields: (r, l) => [
            { key: 'volume', label: 'Volume', kind: 'select', options: pick((l.volumes ?? []).filter((v) => !volumeServer(v) && locOf(v).name === locOf(r).name), (v) => join(v.name, `${v.size} GB`)) },
            { key: 'automount', label: 'Mount automatically', kind: 'switch', initial: true },
          ],
          run: (r, v) => ['POST', `volumes/${v.volume}/actions/attach`, { assignee: { type: 'server', id: r.id }, automount: v.automount }],
        },
      ],
      acts: [{ label: 'Detach', danger: true, note: 'Unmount the volume on the server first, or you can lose data.', run: (_r, _v, v) => ['POST', `volumes/${v.id}/actions/detach`] }],
    },
    {
      title: 'Placement group',
      rows: (r) => (r.placement_group ? [r.placement_group] : []),
      empty: 'In no placement group.',
      cols: [{ h: 'Group', v: (p) => <To slug="placement-groups" id={p.id} name={p.name} /> }],
      add: [
        {
          label: 'Add to group',
          when: (r) => !r.placement_group,
          note: 'The server must be off.',
          fields: (_r, l) => [{ key: 'placement_group', label: 'Placement group', kind: 'select', options: pick(l.placement_groups, (p) => p.name) }],
          run: (r, v) => ['POST', `servers/${r.id}/actions/add_to_placement_group`, v],
        },
      ],
      acts: [{ label: 'Remove', danger: true, run: (r) => ['POST', `servers/${r.id}/actions/remove_from_placement_group`] }],
    },
  ],
}

// ---- the menu --------------------------------------------------------------

export const RESOURCES: Def[] = [primaryIps, volumes, loadBalancers, networks, firewalls, zonesDef, storageBoxes, snapshots, backups, sshKeys, certificates, placementGroups, inferenceTokens, inferenceModels]

/** Sections that share one menu entry, as tabs. */
export const TABS: { slug: string; label: string }[][] = [
  [
    { slug: 'primary-ips', label: 'Primary IPs' },
    { slug: 'floating-ips', label: 'Floating IPs' },
  ],
  [
    { slug: 'snapshots', label: 'Snapshots' },
    { slug: 'backups', label: 'Backups' },
  ],
  [
    { slug: 'ssh-keys', label: 'SSH keys' },
    { slug: 'certificates', label: 'Certificates' },
  ],
  [
    { slug: 'inference', label: 'Tokens' },
    { slug: 'inference-models', label: 'Models' },
  ],
]
