import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { API } from '../../api'
import { useAccounts } from '../../accounts'
import { copyText, useAsync, useOnChanged } from '../../hooks'
import { Ic } from '../../icons'
import { Sec, Spinner, Tag } from '../../components/ui'
import { ResourceSections } from '../Resource'
import { serverExtras } from '../../resources'
import { useToast } from '../../components/toast'
import type { FloatingIPsView, ServerDetail } from '../../types'

/**
 * Network tab — today it shows public addresses and reverse DNS only
 * (growth path: "TODAY THIS TAB SHOWS PUBLIC ADDRESSES + rDNS ONLY").
 */
export default function Network({ detail, desktop, onChanged }: { detail: ServerDetail; desktop?: boolean; onChanged: () => void }) {
  const toast = useToast()
  const { activeId } = useAccounts()
  const px = desktop ? 28 : 16

  const fips = useAsync<FloatingIPsView>(() => API.floatingIPs(false), [activeId], {
    cache: { key: `floating-ips:${activeId}`, ttlMs: 15000 },
  })
  useOnChanged(() => fips.reload(true))
  const assignedFips = (fips.data?.floatingIps ?? []).filter((f) => f.serverId === detail.id)

  const { canWrite } = useAccounts()
  const copy = (label: string, value: string) => {
    void copyText(value).then((ok) => toast.push(ok ? { kind: 'success', title: `${label} copied` } : { kind: 'error', title: 'Copy failed', detail: value }))
  }

  const unassignFip = async (id: number, ip: string) => {
    try {
      const res = await API.floatingIPAction(id, 'unassign', {})
      toast.trackAction(`Unassigning ${ip}`, res.action)
      onChanged()
    } catch (err) {
      toast.push({ kind: 'error', title: 'Unassign failed', detail: err instanceof Error ? err.message : 'error' })
    }
  }

  return (
    <>
      <section style={{ padding: `20px ${px}px 0` }}>
        <Sec title="Public" />
        <div className="card">
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '12px 6px 12px 14px', borderBottom: '1px solid var(--line)' }}>
            <span className="eb" style={{ width: 34 }}>IPv4</span>
            <span className="m" style={{ flex: 1, fontSize: 15 }}>{detail.ipv4 || 'No IPv4'}</span>
            {detail.ipv4 && (
              <button className="btn btn-ico btn-bare" aria-label="Copy IPv4" onClick={() => copy('IPv4', detail.ipv4)}>
                <Ic.Copy />
              </button>
            )}
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '12px 6px 12px 14px' }}>
            <span className="eb" style={{ width: 34 }}>IPv6</span>
            <span className="m" style={{ flex: 1, fontSize: 15 }}>{detail.ipv6 || 'No IPv6'}</span>
            {detail.ipv6 && (
              <button className="btn btn-ico btn-bare" aria-label="Copy IPv6" onClick={() => copy('IPv6', detail.ipv6)}>
                <Ic.Copy />
              </button>
            )}
          </div>
        </div>
      </section>

      <section style={{ padding: `28px ${px}px 0` }}>
        <Sec title="Reverse DNS" />
        <div className="card">
          <fieldset className="plain" disabled={!canWrite}>
          {detail.rdns.map((row, i) => (
            <RdnsRow
              key={`${row.family}-${row.ip}`}
              serverId={detail.id}
              family={row.family}
              ip={row.ip}
              value={row.dnsPtr}
              last={i === detail.rdns.length - 1}
              onSaved={onChanged}
            />
          ))}
          </fieldset>
          {detail.rdns.length === 0 && (
            <p className="m t3" style={{ fontSize: 12, padding: 14, margin: 0 }}>
              No public IP — nothing to point.
            </p>
          )}
        </div>
        <p className="m t3" style={{ fontSize: 12, margin: '10px 0 0', lineHeight: 1.6 }}>
          PTR records. Leave a field empty to reset it to the Hetzner default.
        </p>
      </section>

      <div style={{ padding: `0 ${px}px` }}>
        <ResourceSections def={serverExtras} id={detail.id} />
      </div>

      <section style={{ padding: `28px ${px}px 40px` }}>
        <Sec
          title="Floating IPs"
          right={
            <Link to="/floating-ips" className="m" style={{ fontSize: 12, letterSpacing: '.12em', color: 'var(--link)' }}>
              Manage all →
            </Link>
          }
        />
        <div className="card">
          {assignedFips.length === 0 ? (
            <p className="m t3" style={{ fontSize: 12, padding: 14, margin: 0 }}>
              No Floating IPs assigned to this server.
            </p>
          ) : (
            assignedFips.map((f, i) => (
              <div
                key={f.id}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 10,
                  padding: '12px 10px 12px 14px',
                  borderBottom: i === assignedFips.length - 1 ? undefined : '1px solid var(--line)',
                }}
              >
                <Tag cls="tag">{f.type.replace('ip', 'IP')}</Tag>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div className="m" style={{ fontSize: 14 }}>{f.ip}</div>
                  {f.name && <div className="m t3" style={{ fontSize: 12, marginTop: 2 }}>{f.name}</div>}
                </div>
                <button
                  type="button"
                  className="btn btn-ico btn-bare"
                  aria-label={`Copy ${f.ip}`}
                  onClick={() => copy('Floating IP', f.ip)}
                >
                  <Ic.Copy />
                </button>
                {canWrite && <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => void unassignFip(f.id, f.ip)}
                >
                  Unassign
                </button>}
              </div>
            ))
          )}
        </div>
      </section>
    </>
  )
}

function RdnsRow({
  serverId,
  family,
  ip,
  value,
  last,
  onSaved,
}: {
  serverId: number
  family: string
  ip: string
  value: string
  last: boolean
  onSaved: () => void
}) {
  const toast = useToast()
  const [draft, setDraft] = useState(value)
  const [busy, setBusy] = useState(false)
  // Hetzner rejects values that start or end with a dash or dot — trim the
  // ends on save instead of showing an error while typing.
  const cleaned = draft.trim().replace(/^[.-]+/, '').replace(/[.-]+$/, '')
  const dirty = cleaned !== value

  // follow the server's value after a save lands (poll/reload)
  useEffect(() => setDraft(value), [value])

  const save = async () => {
    if (!dirty || busy) return
    setBusy(true)
    try {
      // empty = reset to Hetzner's default PTR (the API takes null)
      const res = await API.action(serverId, 'change_dns_ptr', { ip, dns_ptr: cleaned || null })
      // the toast reports success/failure when the action settles — not before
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
          style={{ fontSize: 12, letterSpacing: '.12em', color: dirty ? 'var(--sel)' : 'var(--t4)', height: 44, display: 'inline-flex', alignItems: 'center', gap: 8 }}
          disabled={!dirty || busy}
        >
          {busy && <Spinner />}
          Save
        </button>
      </form>
    </div>
  )
}
