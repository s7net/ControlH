// JSON contract — mirrors backend/types/types.go.

export interface FleetSummary {
  total: number
  running: number
  vcpu: number
  memoryGb: number
  diskGb: number
  outBytes: number
  /** sum of known prices (legacy servers at their pre-2026-06-15 price) */
  monthly: number
  /** servers whose price is unknown, not in `monthly` */
  legacy: number
}

export interface Fleet {
  servers: FleetItem[]
  summary: FleetSummary
  currency: string
  fetchedAt: string
}

export interface Busy {
  command: string
  progress: number
}

export interface TypeInfo {
  name: string
  cores: number
  memoryGb: number
  diskGb: number
  cpuType: string
  arch: string
  storage: string
  category: string
  deprecated: boolean
}

export interface LocationInfo {
  code: string
  city: string
  country: string
  zone: string
}

export interface CPUInfo {
  now: number
  series: number[]
}

export interface TrafficInfo {
  outBytes: number
  inBytes: number
  includedBytes: number
}

export interface FleetItem {
  id: number
  name: string
  status: string
  busy: Busy | null
  type: TypeInfo
  location: LocationInfo
  image: string
  ipv4: string
  ipv6: string
  cpu: CPUInfo | null
  traffic: TrafficInfo
  price: number
  locked: boolean
  rescue: boolean
  iso: boolean
  backups: boolean
  protectDelete: boolean
  protectRebuild: boolean
  ipBlocked: boolean
  floatingIps?: number[]
  created: string
  /** ordered before Hetzner's 2026-06-15 price change: billed at an old
   *  price the API doesn't expose — `price` is only today's list price */
  legacyPrice: boolean
  /** legacy server whose old price isn't in the backend table */
  priceUnknown: boolean
}

export interface ActionInfo {
  id: number
  command: string
  status: string
  progress: number
  started: string
  finished: string | null
  durationS: number
  errorCode: string
  errorMessage: string
}

export interface RDNSRow {
  family: string
  ip: string
  dnsPtr: string
}

export interface ServerDetail extends FleetItem {
  datacenter: string
  onSince: string | null
  rdns: RDNSRow[]
  actions: ActionInfo[]
  actionsTotal: number
}

export interface ActionResult {
  action: ActionInfo
  rootPassword: string
}

/** Detail-only parts served with the metrics so opening a server costs one
 *  request: the fleet list already carries the base item. */
export interface MetricsExtras {
  item: FleetItem
  rdns: RDNSRow[]
  actions: ActionInfo[]
  actionsTotal: number
  onSince: string | null
}

export interface MetricsView {
  range: string
  step: number
  cpu: { now: number; avg: number; peak: number; series: number[] }
  disk: { read: number[]; write: number[]; iopsRead: number; iopsWrite: number }
  net: { in: number[]; out: number[]; ppsIn: number; ppsOut: number }
  extras?: MetricsExtras | null
}

export interface TypePrice {
  monthly: number
  hourly: number
  includedGb: number
  available: boolean
}

export interface CatalogServerType {
  id: number
  name: string
  cores: number
  memoryGb: number
  diskGb: number
  storage: string
  cpuType: string
  arch: string
  category: string
  deprecated: boolean
  prices: Record<string, TypePrice>
}

export interface Catalog {
  currency: string
  vatRate: string
  backupPercent: string
  locations: { code: string; name: string; city: string; country: string; zone: string }[]
  images: { id: number; name: string; description: string; type: string; osFlavor: string; osVersion: string; arch: string }[]
  serverTypes: CatalogServerType[]
  sshKeys: { id: number; name: string; fingerprint: string }[]
  isos: { id: number; name: string; description: string; type: string; arch: string }[]
  floatingIpPrices?: Record<string, Record<string, number>>
}

export interface CreateRequest {
  name: string
  type: string
  image: string
  location: string
  sshKeys: number[]
  userData: string
  startAfterCreate: boolean
  backups: boolean
  enableIpv4: boolean
  enableIpv6: boolean
  primaryIpv4: number
  primaryIpv6: number
  networks: number[]
  volumes: number[]
  firewalls: number[]
  placementGroup: number
  labels: Record<string, string>
}

export interface CreateResult {
  server: FleetItem
  action: ActionInfo
  nextActions: ActionInfo[]
  rootPassword: string
}

export interface JobStep {
  key: string
  status: string
  progress: number
  error: string
}

export interface Job {
  id: string
  serverId: number
  kind: string
  status: string
  steps: JobStep[]
  error: string
}

export interface AccountInfo {
  id: string
  name: string
  tokenHint: string
  proxy: string
  hasProxy: boolean
  note: string
  /** day of the month Hetzner bills it; 0 = not set */
  invoiceDay: number
  /** YYYY-MM-DD: invoices up to this day are paid */
  invoicePaid: string
  /** masked S3 access key; '' = Object Storage not connected */
  s3KeyHint: string
  createdAt: string
}

export interface AccountCreateRequest {
  name: string
  token: string
  proxy?: string
  note: string
  invoiceDay: number
}

export interface AccountUpdateRequest {
  name?: string
  token?: string
  proxy?: string
  note?: string
  invoiceDay?: number
  invoicePaid?: string
}

export interface AccountProbe {
  ok: boolean
  status: number
  latencyMs: number
  proxy: string
  exitIp: string
  error: string
}

export interface FloatingIPSummary {
  total: number
  assigned: number
  unassigned: number
  ipv4: number
  ipv6: number
  monthly: number
}

export interface FloatingIPItem {
  id: number
  name: string
  description: string
  ip: string
  type: 'ipv4' | 'ipv6' | string
  serverId: number | null
  serverName: string
  location: LocationInfo
  dnsPtr: RDNSRow[]
  blocked: boolean
  protectDelete: boolean
  price: number
  created: string
}

export interface FloatingIPsView {
  floatingIps: FloatingIPItem[]
  summary: FloatingIPSummary
  currency: string
  fetchedAt: string
}

export interface FloatingIPCreateRequest {
  type: 'ipv4' | 'ipv6'
  location?: string
  serverId?: number | null
  name?: string
  description?: string
}

export interface FloatingIPCreateResult {
  floatingIp: FloatingIPItem
  action: ActionInfo | null
}

export interface FloatingIPUpdateRequest {
  name?: string
  description?: string
}
