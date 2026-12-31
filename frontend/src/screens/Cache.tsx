import { useState } from 'react'
import { Navigate } from 'react-router-dom'
import { CacheAPI, cache } from '../api'
import { useAccounts } from '../accounts'
import { useAsync } from '../hooks'
import { Ic } from '../icons'
import { ErrorPanel } from '../components/states'
import { useToast } from '../components/toast'
import { Block, SettingsPage } from '../components/settings'
import { Spinner } from '../components/ui'

/** Owner only: where Hetzner's answers are kept, how well it works, clear it. */
export default function CachePage() {
  const toast = useToast()
  const { me } = useAccounts()
  const [busy, setBusy] = useState(false)
  const stats = useAsync(() => CacheAPI.get(), [], { pollMs: 10000 })

  if (me && !me.owner) return <Navigate to="/settings/account" replace />

  const clear = async () => {
    setBusy(true)
    try {
      await CacheAPI.clear()
      cache.clear()
      stats.reload(true)
      toast.push({ kind: 'success', title: 'Cache cleared' })
    } catch (err) {
      toast.push({ kind: 'error', title: 'Cache not cleared', detail: err instanceof Error ? err.message : String(err) })
    } finally {
      setBusy(false)
    }
  }

  const s = stats.data
  const asked = s ? s.hits + s.misses : 0
  const share = s && asked ? Math.round((s.hits / asked) * 100) : 0

  return (
    <SettingsPage title="Cache" note="The panel keeps Hetzner’s answers for a short time, so pages open without waiting." onRefresh={() => stats.reload(true)}>
      {stats.error && !s ? (
        <ErrorPanel error={stats.error} onRetry={() => stats.reload()} />
      ) : !s ? (
        <span className="skel" role="status" aria-label="Loading" style={{ height: 160 }} />
      ) : (
        <>
          <Block title="Where it lives" note={s.store === 'redis' ? 'Survives a restart of the panel. Nothing is written to disk.' : 'Empty again after every restart of the panel.'}>
            <div className="card list">
              <div className="item">
                <span className="item-ico"><Ic.Layers /></span>
                <span className="item-text">
                  <b>{s.store === 'redis' ? 'Redis' : 'The panel’s memory'}</b>
                  <span>{s.store === 'redis' ? 'Private socket, no network port' : s.problem ? 'Redis is set up but does not answer' : 'Redis is not set up'}</span>
                </span>
                <span className={s.problem ? 'tag tag-red' : 'tag tag-run'}>{s.problem ? 'Redis is down' : 'Working'}</span>
              </div>
              {s.store !== 'redis' && <footer className="t2" style={{ fontSize: 13 }}>Run <code>sudo ctrlh cache redis</code> on the server to {s.problem ? 'start it again' : 'use Redis'}.</footer>}
            </div>
          </Block>
          <Block title="How well it works" note="Counted since the panel started.">
            <div className="card cache-use">
              <p><b className="num">{asked ? `${share}%` : '–'}</b> {asked ? 'of requests answered without asking Hetzner' : 'No requests yet'}</p>
              <span className="lights" aria-hidden="true">{Array.from({ length: 25 }, (_, i) => <i key={i} className={i < Math.round(share / 4) ? 'on' : undefined} />)}</span>
              <dl>
                <div><dt>From the cache</dt><dd className="num">{s.hits.toLocaleString('en')}</dd></div>
                <div><dt>From Hetzner</dt><dd className="num">{s.misses.toLocaleString('en')}</dd></div>
                <div><dt>Stored answers</dt><dd className="num">{s.entries.toLocaleString('en')}</dd></div>
                {s.bytes > 0 && <div><dt>Memory in use</dt><dd className="num">{(s.bytes / 1048576).toFixed(1)} MB</dd></div>}
              </dl>
            </div>
          </Block>
          <Block title="Clear" note="Nothing is lost. The next page asks Hetzner again and takes a little longer.">
            <button type="button" className="btn" disabled={busy} onClick={() => void clear()}>{busy ? <Spinner /> : <Ic.Trash />}Clear the cache</button>
          </Block>
        </>
      )}
    </SettingsPage>
  )
}
