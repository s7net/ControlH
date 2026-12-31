import type {
  AccountCreateRequest,
  AccountInfo,
  AccountProbe,
  AccountUpdateRequest,
  ActionResult,
  Catalog,
  CreateRequest,
  CreateResult,
  Fleet,
  FloatingIPCreateRequest,
  FloatingIPCreateResult,
  FloatingIPItem,
  FloatingIPsView,
  FloatingIPUpdateRequest,
  Job,
  MetricsView,
  ServerDetail,
} from './types'

const TOKEN_KEY = 'hector.token'
const ACCOUNT_KEY = 'hector.accountId'

// ---- client cache + change bus ------------------------------------------
// Small in-memory cache so moving between screens doesn't refetch the same
// data (catalog for minutes, fleet/detail for seconds — stale data is shown
// at once and revalidated). Any mutation calls notifyChanged(): caches drop
// and open screens reload, so the list and the detail stay in sync.

const store = new Map<string, { at: number; value: unknown }>()
let fleetDirty = false

export const cache = {
  /** value younger than maxAgeMs, else undefined */
  get<T>(key: string, maxAgeMs: number): T | undefined {
    const hit = store.get(key)
    return hit && Date.now() - hit.at < maxAgeMs ? (hit.value as T) : undefined
  },
  /** any cached value, however old (for instant display while revalidating) */
  peek<T>(key: string): T | undefined {
    return store.get(key)?.value as T | undefined
  },
  set(key: string, value: unknown) {
    store.set(key, { at: Date.now(), value })
  },
  /** expire keys starting with prefix (kept for instant display) */
  expire(prefix: string) {
    for (const [k, v] of store) if (k.startsWith(prefix)) v.at = 0
  },
  /** drop all cached entries (used when switching Hetzner accounts) */
  clear() {
    store.clear()
  },
}

/** The catalog changes rarely: one fetch serves every screen for 10 min. */
export const CATALOG_CACHE = { key: 'catalog', ttlMs: 10 * 60 * 1000 }

/** A server or floating IP changed (action sent/settled, rename, create, delete). */
export function notifyChanged() {
  fleetDirty = true
  cache.expire('fleet')
  cache.expire('server:')
  cache.expire('snapshots:')
  cache.expire('floating-ips')
  cache.expire('hz:')
  window.dispatchEvent(new Event('hector:changed'))
}

/** Active Hetzner account switched or modified: drop all cached data and reload. */
export function notifyAccountChanged() {
  fleetDirty = true
  cache.clear()
  window.dispatchEvent(new Event('hector:account-changed'))
  window.dispatchEvent(new Event('hector:changed'))
}

// Per browser tab, so opening another project elsewhere can't redirect this
// tab's actions; localStorage only seeds new tabs with the last project.
export const activeAccount = {
  get: () => sessionStorage.getItem(ACCOUNT_KEY) ?? localStorage.getItem(ACCOUNT_KEY) ?? '',
  set: (id: string) => {
    sessionStorage.setItem(ACCOUNT_KEY, id)
    localStorage.setItem(ACCOUNT_KEY, id)
  },
  clear: () => {
    sessionStorage.removeItem(ACCOUNT_KEY)
    localStorage.removeItem(ACCOUNT_KEY)
  },
}

/** true once after notifyChanged(): the next fleet read must bypass the
 *  backend's 25 s cache too. */
export function takeFleetDirty(): boolean {
  const d = fleetDirty
  fleetDirty = false
  return d
}

export const session = {
  get: () => localStorage.getItem(TOKEN_KEY),
  set: (token: string) => {
    localStorage.setItem(TOKEN_KEY, token)
    window.dispatchEvent(new Event('hector:auth-changed'))
  },
  clear: () => {
    localStorage.removeItem(TOKEN_KEY)
    window.dispatchEvent(new Event('hector:auth-changed'))
  },
}

/** ApiError carries the backend `code` so screens can switch on it:
 *  session | unauthorized | token_missing | proxy | unreachable | ... */
export class ApiError extends Error {
  status: number
  code: string
  constructor(status: number, code: string, message: string) {
    super(message)
    this.status = status
    this.code = code
  }
}

async function api<T>(method: string, path: string, body?: unknown, account = activeAccount.get()): Promise<T> {
  const headers: Record<string, string> = {}
  const token = session.get()
  if (token) headers.Authorization = `Bearer ${token}`
  if (account) headers['X-Account-Id'] = account
  if (body !== undefined) headers['Content-Type'] = 'application/json'

  let res: Response
  try {
    res = await fetch(path, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  } catch {
    throw new ApiError(0, 'unreachable', 'The panel did not answer.')
  }

  const text = await res.text()
  let data: { message?: string; code?: string } | null = null
  try {
    data = text ? JSON.parse(text) : null
  } catch {
    // A reverse proxy's HTML error page (502/504) is not JSON — keep the status.
    if (res.ok) throw new ApiError(res.status, 'bad_response', 'The panel sent an unreadable response.')
  }

  if (!res.ok) {
    const code = data?.code ?? ''
    if (res.status === 401 && code === 'session') {
      window.dispatchEvent(new Event('hector:session-expired'))
    }
    throw new ApiError(res.status, code, data?.message ?? res.statusText)
  }
  return data as T
}

/** A new server has no samples yet; older backends sent null series (the
 *  metrics screen crashed to black on it). Always hand screens arrays. */
function normalizeMetrics(m: MetricsView): MetricsView {
  const arr = (v: number[] | null | undefined) => (Array.isArray(v) ? v : [])
  return {
    ...m,
    cpu: { now: m.cpu?.now ?? 0, avg: m.cpu?.avg ?? 0, peak: m.cpu?.peak ?? 0, series: arr(m.cpu?.series) },
    disk: { ...m.disk, read: arr(m.disk?.read), write: arr(m.disk?.write), iopsRead: m.disk?.iopsRead ?? 0, iopsWrite: m.disk?.iopsWrite ?? 0 },
    net: { ...m.net, in: arr(m.net?.in), out: arr(m.net?.out), ppsIn: m.net?.ppsIn ?? 0, ppsOut: m.net?.ppsOut ?? 0 },
  }
}

// ---- Hetzner pass-through ------------------------------------------------
// The panel forwards /api/hetzner/* to Hetzner unchanged, so these are raw
// Hetzner objects (snake_case).

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Row = Record<string, any>

/** Every item of a Hetzner collection, all pages. */
async function hetznerList(path: string): Promise<Row[]> {
  const [root, query = ''] = path.split('?')
  const key = root.split('/').pop() as string
  // the parts of one Storage Box come in a single answer, without pages
  if (/^storage_boxes\/[^/]+\//.test(root)) return (await api<Row>('GET', `/api/hetzner/${path}`))[key] ?? []
  const out: Row[] = []
  let page: number | null = 1
  while (page) {
    const res: Row = await api<Row>('GET', `/api/hetzner/${root}?${query ? `${query}&` : ''}per_page=50&page=${page}`)
    out.push(...(res[key] ?? []))
    page = res.meta?.pagination?.next_page ?? null
  }
  return out
}

/** One Hetzner action in the panel's own shape, for the progress toast. */
export function toAction(a: Row): ActionResult['action'] {
  const ms = a.started && a.finished ? Date.parse(a.finished) - Date.parse(a.started) : 0
  return {
    id: a.id,
    command: a.command,
    status: a.status,
    progress: a.progress ?? 0,
    started: a.started,
    finished: a.finished,
    durationS: Math.round(ms / 1000),
    errorCode: a.error?.code ?? '',
    errorMessage: a.error?.message ?? '',
  }
}

export interface Bucket {
  name: string
  location: string
  created: string
}

export interface ObjectPage {
  objects: { key: string; size: number; lastModified: string }[]
  folders: string[]
  next: string
}

const at = (b: { location: string; name: string }, extra: Record<string, string> = {}) =>
  new URLSearchParams({ location: b.location, bucket: b.name, ...extra }).toString()

export const Storage = {
  setKeys: (accessKey: string, secretKey: string) => api<AccountInfo>('PUT', '/api/storage/keys', { accessKey, secretKey }),
  buckets: () =>
    api<{ buckets: Bucket[]; failed: string[] | null }>('GET', '/api/storage/buckets').then((r) => ({ buckets: r.buckets ?? [], failed: r.failed ?? [] })),
  create: (req: { location: string; name: string; public: boolean; lock: boolean }) => api('POST', '/api/storage/buckets', req),
  remove: (b: Bucket) => api('DELETE', `/api/storage/buckets?${at(b)}`),
  config: (b: Bucket, name: string) => api<{ value: string }>('GET', `/api/storage/config?${at(b, { name })}`).then((r) => r.value),
  setConfig: (b: Bucket, name: string, value: string) => api('PUT', `/api/storage/config?${at(b, { name })}`, { value }),
  objects: (b: Bucket, prefix: string, token = '') => api<ObjectPage>('GET', `/api/storage/objects?${at(b, { prefix, token })}`),
  /** Deletes a file, a folder (key ends in "/") or, with '' , everything. */
  removeObjects: async (b: Bucket, key: string) => {
    let total = 0
    for (;;) {
      const r = await api<{ deleted: number; more: boolean }>('DELETE', `/api/storage/objects?${at(b, key ? { key } : { all: '1' })}`)
      total += r.deleted
      if (!r.more) return total
    }
  },
  link: (b: Bucket, key: string, minutes: number) =>
    api<{ url: string }>('GET', `/api/storage/link?${at(b, { key, minutes: String(minutes) })}`).then((r) => r.url),
  /** XMLHttpRequest because fetch reports no upload progress. */
  upload: (b: Bucket, key: string, file: File, onProgress: (pct: number) => void) =>
    new Promise<void>((resolve, reject) => {
      const x = new XMLHttpRequest()
      x.open('PUT', `/api/storage/object?${at(b, { key, type: file.type || 'application/octet-stream' })}`)
      x.setRequestHeader('Authorization', `Bearer ${session.get() ?? ''}`)
      x.setRequestHeader('X-Account-Id', activeAccount.get())
      x.setRequestHeader('Content-Type', 'application/octet-stream')
      x.upload.onprogress = (e) => e.lengthComputable && onProgress(Math.round((e.loaded / e.total) * 100))
      x.onerror = () => reject(new ApiError(0, 'unreachable', 'The upload was interrupted.'))
      x.onload = () => {
        if (x.status < 300) return resolve()
        let e: { message?: string; code?: string } = {}
        try {
          e = JSON.parse(x.responseText)
        } catch {
          /* a reverse proxy's HTML error page */
        }
        reject(new ApiError(x.status, e.code ?? '', e.message ?? (x.status === 413 ? 'The reverse proxy refused a file this large.' : `Upload failed (${x.status})`)))
      }
      x.send(file)
    }),
}

export interface Me {
  id: string
  username: string
  owner: boolean
  readOnly: boolean
  projects: string[]
  /** the login is still set in .env, not in the panel */
  fromEnv: boolean
}
export type PanelUser = Omit<Me, 'owner' | 'fromEnv'>

const enc = (b: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
const dec = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))
const cancelled = () => new Error('No passkey was used.')

export const Access = {
  me: () => api<Me>('GET', '/api/auth/me'),
  saveProfile: (req: { current: string; username: string; password: string }) => api<{ token: string }>('PUT', '/api/auth/me', req),
  users: () => api<{ users: PanelUser[] }>('GET', '/api/users').then((r) => r.users ?? []),
  saveUser: (id: string, req: { username: string; password: string; readOnly: boolean; projects: string[] }) =>
    id ? api('PUT', `/api/users/${id}`, req) : api('POST', '/api/users', req),
  removeUser: (id: string) => api('DELETE', `/api/users/${id}`),
  passkeys: () => api<{ passkeys: { id: string; name: string; host: string; created: string }[] }>('GET', '/api/passkeys').then((r) => r.passkeys ?? []),
  removePasskey: (id: string) => api('DELETE', `/api/passkeys/${encodeURIComponent(id)}`),
  /** false over plain HTTP: browsers offer passkeys only on HTTPS and localhost */
  passkeysWork: () => window.isSecureContext && 'PublicKeyCredential' in window,
  addPasskey: async (me: Me, name: string) => {
    const { challenge } = await api<{ challenge: string }>('POST', '/api/passkeys/start')
    const cred = (await navigator.credentials
      .create({
        publicKey: {
          challenge: dec(challenge),
          rp: { name: 'ControlH' },
          user: { id: new TextEncoder().encode(me.id), name: me.username, displayName: me.username },
          pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
          authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
          excludeCredentials: (await Access.passkeys()).map((p) => ({ type: 'public-key', id: dec(p.id) })),
        },
      })
      .catch(() => null)) as PublicKeyCredential | null
    if (!cred) throw cancelled()
    const r = cred.response as AuthenticatorAttestationResponse
    const key = r.getPublicKey()
    if (!key) throw new Error('This passkey type is not supported.')
    await api('POST', '/api/passkeys', { id: cred.id, name, clientData: enc(r.clientDataJSON), authData: enc(r.getAuthenticatorData()), publicKey: enc(key) })
  },
  passkeyLogin: async () => {
    const { challenge } = await api<{ challenge: string }>('POST', '/api/auth/passkey/start')
    const cred = (await navigator.credentials.get({ publicKey: { challenge: dec(challenge), userVerification: 'required' } }).catch(() => null)) as PublicKeyCredential | null
    if (!cred) throw cancelled()
    const r = cred.response as AuthenticatorAssertionResponse
    return api<{ token: string }>('POST', '/api/auth/passkey', { id: cred.id, clientData: enc(r.clientDataJSON), authData: enc(r.authenticatorData), signature: enc(r.signature) })
  },
}

export const API = {
  hetzner: (method: string, path: string, body?: unknown) => api<Row>(method, `/api/hetzner/${path}`, body),
  hetznerList,


  health: () => api<{ loginConfigured: boolean }>('GET', '/api/health'),
  setup: (token: string, username: string, password: string) =>
    api<{ token: string }>('POST', '/api/setup', { token, username, password }),
  login: (username: string, password: string) =>
    api<{ token: string }>('POST', '/api/auth/login', { username, password }),

  fleetOf: (account: string) => api<Fleet>('GET', '/api/fleet', undefined, account),
  /** what the panel already knows, at once; null when that is nothing */
  fleetLast: (account: string) => api<Fleet | null>('GET', '/api/fleet?last=1', undefined, account),
  fleet: (fresh = false) => api<Fleet>('GET', `/api/fleet${fresh ? '?fresh=1' : ''}`),

  catalog: () =>
    api<Catalog>('GET', '/api/catalog').then((c) => ({
      // a fresh Hetzner account answers with null for empty collections —
      // the screens map over these, so hand them arrays (like normalizeMetrics)
      ...c,
      locations: c.locations ?? [],
      images: c.images ?? [],
      serverTypes: c.serverTypes ?? [],
      sshKeys: c.sshKeys ?? [],
      isos: c.isos ?? [],
    })),

  server: (id: number) => api<ServerDetail>('GET', `/api/servers/${id}`),
  rename: (id: number, name: string) => api<ServerDetail>('PUT', `/api/servers/${id}`, { name }),
  remove: (id: number) => api<{ action: ActionResult['action'] }>('DELETE', `/api/servers/${id}`),

  create: (req: CreateRequest) => api<CreateResult>('POST', '/api/servers', req),

  metrics: (id: number, range: string) =>
    api<MetricsView>('GET', `/api/servers/${id}/metrics?range=${range}`).then(normalizeMetrics),

  snapshots: (id: number) => api<{ count: number; sizeGb: number }>('GET', `/api/servers/${id}/snapshots`),

  action: (id: number, name: string, payload?: unknown) =>
    api<ActionResult>('POST', `/api/servers/${id}/actions/${name}`, payload ?? {}),

  actionGet: (id: number) => api<ActionResult['action']>('GET', `/api/actions/${id}`),

  rescale: (id: number, serverType: string, upgradeDisk: boolean) =>
    api<Job>('POST', `/api/servers/${id}/rescale`, { serverType, upgradeDisk }),

  job: (id: number) => api<Job | null>('GET', `/api/servers/${id}/job`),

  // ---- accounts ----------------------------------------------------------
  accounts: () =>
    api<{ accounts: AccountInfo[] }>('GET', '/api/accounts').then((r) => r.accounts ?? []),
  accountAdd: (req: AccountCreateRequest) => api<AccountInfo>('POST', '/api/accounts', req),
  accountUpdate: (id: string, req: AccountUpdateRequest) => api<AccountInfo>('PUT', `/api/accounts/${id}`, req),
  accountDelete: (id: string) => api<{ ok: boolean }>('DELETE', `/api/accounts/${id}`),
  /** tests unsaved form values */
  accountTry: (req: { id: string; token: string; proxy: string }) => api<AccountProbe>('POST', '/api/accounts/test', req),
  accountTest: (id: string) => api<AccountProbe>('POST', `/api/accounts/${id}/test`),

  // ---- floating IPs ------------------------------------------------------
  floatingIPs: (fresh = false) =>
    api<FloatingIPsView>('GET', `/api/floating-ips${fresh ? '?fresh=1' : ''}`).then((v) => ({
      ...v,
      floatingIps: v.floatingIps ?? [],
    })),
  floatingIPCreate: (req: FloatingIPCreateRequest) => api<FloatingIPCreateResult>('POST', '/api/floating-ips', req),
  floatingIPUpdate: (id: number, req: FloatingIPUpdateRequest) => api<FloatingIPItem>('PUT', `/api/floating-ips/${id}`, req),
  floatingIPDelete: (id: number) => api<{ ok: boolean }>('DELETE', `/api/floating-ips/${id}`),
  floatingIPAction: (id: number, action: string, payload?: unknown) =>
    api<{ action: ActionResult['action'] }>('POST', `/api/floating-ips/${id}/actions/${action}`, payload ?? {}),
}

export interface Bot {
  kind: 'telegram' | 'bale'
  /** '' = not connected */
  tokenHint: string
  username: string
  /** user: the admin whose access the chat has. Limited admins get only their own chats. */
  chats: { id: number; name: string; user: string }[]
  error: string
}

export interface CacheStats { store: 'redis' | 'memory'; problem: string; entries: number; bytes: number; hits: number; misses: number }

export const CacheAPI = {
  get: () => api<CacheStats>('GET', '/api/cache'),
  clear: () => api<CacheStats>('DELETE', '/api/cache'),
}

export const BotAPI = {
  list: () => api<{ bots: Bot[] }>('GET', '/api/bots').then((r) => r.bots),
  save: (kind: string, token: string) => api('PUT', `/api/bots/${kind}`, { token }),
  remove: (kind: string) => api('DELETE', `/api/bots/${kind}`),
  code: (kind: string) => api<{ code: string }>('POST', `/api/bots/${kind}/code`).then((r) => r.code),
  claim: (kind: string, id: number) => api<{ name: string }>('PUT', `/api/bots/${kind}/chat`, { id }).then((r) => r.name),
  test: (kind: string) => api('POST', `/api/bots/${kind}/test`),
  unlink: (kind: string, chat: number) => api('DELETE', `/api/bots/${kind}/chats/${chat}`),
}
