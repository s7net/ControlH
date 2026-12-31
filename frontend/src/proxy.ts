/** A proxy as form fields. type '' = none of its own. */
export interface ProxyFields {
  type: '' | 'socks5' | 'http' | 'https'
  host: string
  port: string
  user: string
  password: string
}

export const NO_PROXY: ProxyFields = { type: '', host: '', port: '', user: '', password: '' }

const decode = (s: string) => {
  try {
    return decodeURIComponent(s)
  } catch {
    return s // a lone % is part of the text
  }
}

/** Reads scheme://user:pass@host:port, the same without a scheme, or the
 *  host:port:user:pass many sellers use. null = just a host name. */
export function readProxy(text: string): ProxyFields | null {
  const t = text.trim()
  const seller = /^([^:/@\s]+):(\d+):([^:]+):(.+)$/.exec(t)
  if (seller) return { type: '', host: seller[1], port: seller[2], user: seller[3], password: seller[4] }
  const m = /^(?:(socks5h?|https?):\/\/)?(?:([^:@]*)(?::(.*))?@)?(\[[^\]]+\]|[^:/@\s]+):(\d+)\/?$/i.exec(t)
  if (!m) return null
  return {
    type: (m[1]?.toLowerCase().replace('5h', '5') ?? '') as ProxyFields['type'],
    host: m[4].replace(/^\[|\]$/g, ''),
    port: m[5],
    user: decode(m[2] ?? ''),
    password: decode(m[3] ?? ''),
  }
}

export function proxyUrl(p: ProxyFields): string {
  if (!p.type) return ''
  const host = p.host.trim()
  const login = p.user ? `${encodeURIComponent(p.user)}${p.password ? `:${encodeURIComponent(p.password)}` : ''}@` : ''
  return `${p.type}://${login}${host.includes(':') ? `[${host}]` : host}:${p.port.trim()}`
}

export function proxyProblem(p: ProxyFields): string {
  if (!p.type) return ''
  if (!p.host.trim() || /[\s/@]/.test(p.host.trim())) return 'Enter the proxy\u2019s host name or IP address.'
  const port = Number(p.port)
  if (!Number.isInteger(port) || port < 1 || port > 65535) return 'The proxy port must be between 1 and 65535.'
  if (p.password && !p.user) return 'Enter the proxy username that goes with the password.'
  return ''
}
