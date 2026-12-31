import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Link, Navigate, useNavigate, useParams } from 'react-router-dom'
import { API, notifyChanged, session, toAction, type Row } from '../api'
import { useAccounts } from '../accounts'
import { copyText, useAsync, useIsDesktop, useOnChanged } from '../hooks'
import { Ic } from '../icons'
import { FormDialog, type Values } from '../components/form'
import { ErrorPanel, SkeletonFleet } from '../components/states'
import { Overlay } from '../components/sheets'
import { useToast } from '../components/toast'
import { TopBar } from '../components/topbar'
import { Sec, Tag } from '../components/ui'
import { ago, commandLabel } from '../format'
import { RESOURCES, TABS, idOf, nameOf, type Act, type Col, type Def, type Look, type Req, type Section } from '../resources'

// ---- shared page parts -----------------------------------------------------

/** Page frame of every project section; `tabs` adds the sibling sections. */
export function ProjectPage({ slug, onRefresh, children }: { slug: string; onRefresh: () => unknown; children: ReactNode }) {
  const navigate = useNavigate()
  const desktop = useIsDesktop()
  return (
    <div className={desktop ? 'page page--d' : 'page'}>
      <TopBar
        onRefresh={onRefresh}
        onSignOut={() => {
          session.clear()
          navigate('/signin', { replace: true })
        }}
      />
      <SectionTabs slug={slug} />
      <div key={slug} style={{ padding: desktop ? '26px 40px 64px' : '20px 16px 64px' }}>{children}</div>
    </div>
  )
}

export function SectionTabs({ slug }: { slug: string }) {
  const desktop = useIsDesktop()
  const group = TABS.find((g) => g.some((t) => t.slug === slug))
  if (!group) return null
  return (
    <nav aria-label="Section" className="hscroll" style={{ display: 'flex', gap: 20, padding: desktop ? '0 40px' : '0 16px', borderBottom: '1px solid var(--line)' }}>
      {group.map((t) => (
        <Link key={t.slug} to={`/${t.slug}`} className={t.slug === slug ? 'tab tab-on' : 'tab'} aria-current={t.slug === slug ? 'page' : undefined}>
          {t.label}
        </Link>
      ))}
    </nav>
  )
}

export function Table({ cols, rows, look, parent, acts, onAct, href, nameCol, rowKey }: {
  cols: Col[]
  rows: Row[]
  look: Look
  parent: Row
  acts?: Act[]
  onAct?: (act: Act, row: Row) => void
  href?: (r: Row) => string
  nameCol?: (r: Row) => ReactNode
  rowKey: (r: Row, i: number) => string | number
}) {
  const navigate = useNavigate()
  return (
    <table className="rt">
      <thead>
        <tr>
          {nameCol && <th>Name</th>}
          {cols.map((c) => (
            <th key={c.h}>{c.h}</th>
          ))}
          {acts && <th aria-label="Actions" />}
        </tr>
      </thead>
      <tbody>
        {rows.map((r, i) => (
          <tr key={rowKey(r, i)} className={href ? 'go' : undefined} onClick={href ? () => navigate(href(r)) : undefined}>
            {nameCol && (
              <td data-h="">
                {href ? <Link to={href(r)} className="nm" onClick={(e) => e.stopPropagation()}>{nameCol(r)}</Link> : <b>{nameCol(r)}</b>}
              </td>
            )}
            {cols.map((c) => (
              <td key={c.h} data-h={c.h}>
                <span>{c.v(r, look, parent)}</span>
              </td>
            ))}
            {acts && (
              <td data-h="">
                <span className="acts">
                  {acts.filter((a) => !a.when || a.when(parent, r)).map((a) => (
                    <button key={a.label} type="button" className={a.danger ? 'btn btn-sm btn-bare btn-dng' : 'btn btn-sm btn-bare'} onClick={() => onAct?.(a, r)}>
                      {a.label}
                    </button>
                  ))}
                </span>
              </td>
            )}
          </tr>
        ))}
      </tbody>
    </table>
  )
}

export function RevealDialog({ title, note, text, onClose }: { title: string; note?: string; text: string; onClose: () => void }) {
  const toast = useToast()
  return (
    <Overlay open onClose={onClose} kind="dialog" label={title} width={640}>
      <div style={{ padding: 20 }}>
        <h2 style={{ margin: 0, fontSize: 20, fontWeight: 600 }}>{title}</h2>
        {note && <p className="t2" style={{ fontSize: 13.5, margin: '8px 0 0' }}>{note}</p>}
        <textarea readOnly className="area m" rows={Math.min(16, text.split('\n').length + 1)} value={text} aria-label={title} style={{ marginTop: 16 }} />
        <div style={{ display: 'flex', gap: 8, marginTop: 16, justifyContent: 'flex-end' }}>
          <button type="button" className="btn" onClick={() => void copyText(text).then((ok) => toast.push({ kind: ok ? 'success' : 'error', title: ok ? 'Copied' : 'Copy failed' }))}>
            <Ic.Copy />
            Copy
          </button>
          <button type="button" className="btn btn-pri" onClick={onClose}>Done</button>
        </div>
      </div>
    </Overlay>
  )
}

// ---- data ------------------------------------------------------------------

/** The lists a section's forms and columns refer to (servers, locations, …).
 *  One that fails stays empty: the section itself still works. */
export function useLook(names: string[] | undefined): Look {
  const { activeId } = useAccounts()
  const key = (names ?? []).join()
  const st = useAsync<Look>(
    async () => {
      const lists = await Promise.all(
        (names ?? []).map((n) => (n === 'pricing' ? API.hetzner('GET', n).then((r) => [r.pricing as Row]) : API.hetznerList(n)).catch(() => [] as Row[])),
      )
      return Object.fromEntries((names ?? []).map((n, i) => [n, lists[i]]))
    },
    [activeId, key],
    { skip: !key, cache: { key: `hz:${activeId}:look:${key}`, ttlMs: 30000 } },
  )
  useOnChanged(() => key && st.reload(true))
  return st.data ?? {}
}

const finished = async (root: string, action: Row) => {
  let a = action
  while (a.status === 'running') {
    await new Promise((r) => setTimeout(r, 1000))
    a = (await API.hetzner('GET', `${root}/actions/${a.id}`)).action
  }
  if (a.status === 'error') throw new Error(a.error?.message ?? 'Hetzner could not finish this step.')
}

/** The open form of a page, and what happens when it is submitted. */
export function useActs(look: Look) {
  const toast = useToast()
  const [open, setOpen] = useState<{ act: Act; row: Row; sub: Row; title: string; after?: () => void } | null>(null)
  const [shown, setShown] = useState<{ title: string; text: string; once: boolean } | null>(null)

  const start = (act: Act, row: Row, title: string, sub: Row = {}, after?: () => void) => setOpen({ act, row, sub, title, after })

  const submit = async (v: Values) => {
    if (!open) return
    const { act, row, sub, title, after } = open
    const made = act.run(row, v, sub)
    const reqs = (made.length && Array.isArray(made[0]) ? made : made.length ? [made] : []) as Req[]
    let sent = false
    try {
      for (const [i, [method, path, body]] of reqs.entries()) {
        const res = await API.hetzner(method, path, body)
        sent = sent || method !== 'GET'
        const root = path.split('/')[0]
        const actions: Row[] = [res.action, ...(res.actions ?? []), ...(res.next_actions ?? [])].filter(Boolean)
        if (i < reqs.length - 1) for (const a of actions) await finished(root, a)
        else {
          const running = actions.filter((a) => a.status !== 'success')
          for (const a of running) toast.trackAction(title, toAction(a), () => API.hetzner('GET', `${root}/actions/${a.id}`).then((r) => toAction(r.action)))
          if (!running.length && method !== 'GET') toast.push({ kind: 'success', title })
          if (act.reveal) setShown({ title, text: act.reveal(res), once: method !== 'GET' })
        }
      }
      setOpen(null)
      after?.()
    } finally {
      if (sent) notifyChanged() // also after a failure half-way
    }
  }

  const node = (
    <>
      {open && (
        <FormDialog
          title={open.title}
          note={open.act.note}
          fields={open.act.fields?.(open.row, look, open.sub) ?? []}
          submitLabel={open.act.submit ?? open.act.label}
          danger={open.act.danger}
          onSubmit={submit}
          onClose={() => setOpen(null)}
        />
      )}
      {shown && <RevealDialog title={shown.title} note={shown.once ? 'Copy it now. It is not shown again.' : undefined} text={shown.text} onClose={() => setShown(null)} />}
    </>
  )
  return { start, node }
}

// ---- actions every resource has -------------------------------------------

export const labelsAct = (d: Def): Act => ({
  label: 'Labels',
  fields: (r) => [{ key: 'labels', label: 'Labels, one per line', kind: 'lines', optional: true, placeholder: 'env=prod', initial: Object.entries(r.labels ?? {}).map(([k, v]) => (v ? `${k}=${v}` : k)) }],
  submit: 'Save labels',
  run: (r, v) => {
    const pairs = (v.labels as string[]).map((l) => {
      const i = l.indexOf('=')
      return i < 0 ? [l, ''] : [l.slice(0, i).trim(), l.slice(i + 1).trim()]
    })
    return ['PUT', `${d.root}/${idOf(d, r)}`, { labels: Object.fromEntries(pairs) }]
  },
})

function commonActs(d: Def): Act[] {
  const path = (r: Row) => `${d.root}/${idOf(d, r)}`
  const protect = (on: boolean): Act => ({
    label: on ? 'Protect' : 'Remove protection',
    when: (r) => r.protection && r.protection.delete === !on,
    note: on ? 'It cannot be deleted until you remove the protection.' : 'It can then be deleted.',
    run: (r) => ['POST', `${path(r)}/actions/change_protection`, { delete: on }],
  })
  return [
    ...(d.rename === false ? [] : [{ label: 'Rename', fields: (r) => [{ key: 'name', label: 'Name', initial: r.name }], run: (r, v) => ['PUT', path(r), v] } as Act]),
    ...(d.labels === false ? [] : [labelsAct(d)]),
    protect(true),
    protect(false),
  ]
}

const deleteAct = (d: Def): Act => ({
  label: 'Delete',
  danger: true,
  when: (r) => !r.protection?.delete,
  note: d.typed ? 'Everything in it is lost. This cannot be undone.' : 'This cannot be undone.',
  fields: (r) => (d.typed ? [{ key: 'confirm', label: `Type ${nameOf(d, r)} to confirm` }] : []),
  run: (r, v) => {
    if (d.typed && v.confirm !== nameOf(d, r).trim()) throw new Error('The name does not match.')
    return ['DELETE', `${d.root}/${idOf(d, r)}`]
  },
})

const HISTORY: Col[] = [
  { h: 'Action', v: (a) => { const t = commandLabel(a.command); return t === a.command ? t.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase()) : t } },
  { h: 'Result', v: (a) => <Tag cls={`tag ${a.status === 'success' ? 'tag-run' : a.status === 'error' ? 'tag-red' : 'tag-move'}`}>{a.error?.message ?? a.status}</Tag> },
  { h: 'Started', v: (a) => ago(a.started) },
]

// ---- screens ---------------------------------------------------------------

export default function Resource() {
  const { section, id } = useParams()
  const def = RESOURCES.find((d) => d.slug === section)
  if (!def || (id && def.readOnly)) return <Navigate to="/" replace />
  return id ? <Detail key={`${section}/${id}`} def={def} id={id} /> : <List key={section} def={def} />
}

function List({ def }: { def: Def }) {
  const { activeId, canWrite } = useAccounts()
  const desktop = useIsDesktop()
  const [query, setQuery] = useState('')
  const path = def.query ? `${def.root}?${def.query}` : def.root
  const st = useAsync<Row[]>(() => API.hetznerList(path), [activeId, path], { pollMs: 30000, cache: { key: `hz:${activeId}:${path}`, ttlMs: 10000 } })
  const look = useLook(def.look)
  const acts = useActs(look)
  useOnChanged(() => st.reload(true))

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase()
    const all = st.data ?? []
    return q ? all.filter((r) => JSON.stringify(r).toLowerCase().includes(q)) : all
  }, [st.data, query])

  const createButtons = canWrite && def.create?.map((a, i) => (
    <button key={a.label} type="button" className={i === 0 ? 'btn btn-pri' : 'btn'} onClick={() => acts.start(a, {}, a.label)}>
      {i === 0 && <Ic.Plus />}
      {a.label}
    </button>
  ))

  return (
    <ProjectPage slug={def.slug} onRefresh={() => st.reload(true)}>
      <h1 className="sr">{def.title}</h1>
      {st.loading && !st.data ? (
        <SkeletonFleet desktop={desktop} />
      ) : st.error && !st.data ? (
        <ErrorPanel error={st.error} onRetry={() => st.reload()} />
      ) : !st.data?.length ? (
        <div className="card" style={{ padding: desktop ? 32 : 20, maxWidth: 560 }}>
          <p style={{ fontSize: 20, fontWeight: 600, letterSpacing: '-0.02em', margin: 0 }}>No {def.title.replace(/^[A-Z](?=[a-z])/, (c) => c.toLowerCase())} yet</p>
          <p className="t2" style={{ lineHeight: 1.55, margin: '8px 0 0' }}>{def.about}</p>
          {createButtons && <div style={{ display: 'flex', gap: 8, marginTop: 20, flexWrap: 'wrap' }}>{createButtons}</div>}
        </div>
      ) : (
        <>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 20 }}>
            <label className="field" style={{ flex: desktop ? '0 1 340px' : '1 1 280px' }}>
              <span className="t3"><Ic.Search /></span>
              <input type="search" placeholder={`Search ${def.title}`} aria-label={`Search ${def.title}`} value={query} onChange={(e) => setQuery(e.target.value)} />
            </label>
            {createButtons && <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginLeft: desktop ? 'auto' : 0 }} className="creates">{createButtons}</div>}
          </div>
          <Table
            cols={def.cols}
            rows={rows}
            look={look}
            parent={{}}
            rowKey={(r) => idOf(def, r)}
            href={def.readOnly ? undefined : (r) => `/${def.slug}/${encodeURIComponent(idOf(def, r))}`}
            nameCol={(r) => (
              <>
                {nameOf(def, r)}
                {r.protection?.delete && <> <Tag cls="tag tag-warn">Protected</Tag></>}
              </>
            )}
          />
          {rows.length === 0 && <p className="t3">Nothing matches.</p>}
          {st.error && <div style={{ marginTop: 20 }}><ErrorPanel error={st.error} onRetry={() => st.reload()} /></div>}
        </>
      )}
      {acts.node}
    </ProjectPage>
  )
}

function Detail({ def, id }: { def: Def; id: string }) {
  const navigate = useNavigate()
  const { activeId, canWrite } = useAccounts()
  const [firstId] = useState(activeId)
  const desktop = useIsDesktop()
  const st = useAsync<Row>(() => API.hetzner('GET', `${def.root}/${encodeURIComponent(id)}`).then((r) => r[def.single]), [activeId, id], {
    pollMs: 15000,
    cache: { key: `hz:${activeId}:${def.root}/${id}`, ttlMs: 5000 },
  })
  const look = useLook(def.look)
  const acts = useActs(look)
  useOnChanged(() => st.reload(true))
  // the open resource belongs to the previous project
  useEffect(() => {
    if (firstId && activeId !== firstId) navigate(`/${def.slug}`, { replace: true })
  }, [activeId, firstId, def.slug, navigate])

  const r = st.data
  const back = (
    <Link to={`/${def.slug}`} className="t2" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
      <Ic.Back />
      {def.title}
    </Link>
  )
  if (!r) {
    return (
      <ProjectPage slug={def.slug} onRefresh={() => st.reload()}>
        {back}
        <div style={{ marginTop: 20 }}>
          {st.error?.status === 404 ? <p>This {def.one} does not exist anymore.</p> : st.error ? <ErrorPanel error={st.error} onRetry={() => st.reload()} /> : <SkeletonFleet desktop={desktop} />}
        </div>
      </ProjectPage>
    )
  }

  const name = nameOf(def, r)
  const all = [...(def.acts ?? []), ...commonActs(def)].filter((a) => canWrite && (!a.when || a.when(r, {})))
  const del = deleteAct(def)
  return (
    <ProjectPage slug={def.slug} onRefresh={() => st.reload(true)}>
      {back}
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginTop: 14 }}>
        <h1 style={{ margin: 0, fontSize: 28, fontWeight: 600, letterSpacing: '-0.03em', overflowWrap: 'anywhere' }}>{name}</h1>
        {r.protection?.delete && <Tag cls="tag tag-warn">Protected</Tag>}
        {Object.entries(r.labels ?? {}).map(([k, v]) => (
          <Tag key={k} cls="tag">{v ? `${k}=${v}` : k}</Tag>
        ))}
      </div>
      <div className="creates" style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 18 }}>
        {all.map((a) => (
          <button key={a.label} type="button" className="btn btn-sm" onClick={() => acts.start(a, r, `${a.label} · ${name}`)}>
            {a.label}
          </button>
        ))}
        {canWrite && (!del.when || del.when(r, {})) && (
          <button type="button" className="btn btn-sm btn-dng" onClick={() => acts.start(del, r, `Delete ${name}`, {}, () => navigate(`/${def.slug}`))}>
            Delete
          </button>
        )}
      </div>
      <div className="grid1 facts" style={{ marginTop: 24 }}>
        {[...def.cols, ...(def.facts ?? []), { h: 'ID', v: () => <span className="num">{id}</span> }].map((c) => (
          <div key={c.h} style={{ padding: '14px 16px', minWidth: 0 }}>
            <div className="eb">{c.h}</div>
            <div style={{ marginTop: 6, fontSize: 15, overflowWrap: 'anywhere' }}>{c.v(r, look, r)}</div>
          </div>
        ))}
      </div>
      <Sections def={def} row={r} look={look} start={acts.start} />
      {acts.node}
    </ProjectPage>
  )
}

function Sections({ def, row, look, start }: { def: Def; row: Row; look: Look; start: ReturnType<typeof useActs>['start'] }) {
  const history: Section = { title: 'Recent activity', path: (r) => `${def.root}/${idOf(def, r)}/actions?sort=id:desc&per_page=10`, firstPage: true, cols: HISTORY, empty: 'Nothing yet.' }
  return (
    <>
      {[...(def.sections ?? []), ...(def.history === false ? [] : [history])]
        .filter((s) => !s.when || s.when(row))
        .map((s) => (
          <SectionView key={s.title} s={s} row={row} look={look} start={start} />
        ))}
    </>
  )
}

function SectionView({ s, row, look, start }: { s: Section; row: Row; look: Look; start: ReturnType<typeof useActs>['start'] }) {
  const { activeId, canWrite } = useAccounts()
  const path = s.path?.(row)
  const st = useAsync<Row[]>(
    async () => {
      if (!path) return []
      // folders come as plain strings, everything else as objects
      const items = s.firstPage ? (await API.hetzner('GET', path)).actions : await API.hetznerList(path)
      return (items as (Row | string)[]).map((x) => (typeof x === 'string' ? { name: x } : x))
    },
    [activeId, path],
    { skip: !path, cache: { key: `hz:${activeId}:${path}`, ttlMs: 5000 } },
  )
  useOnChanged(() => path && st.reload(true))

  const rows = path ? (s.rows ? s.rows(st.data ?? [], look) : (st.data ?? [])) : (s.rows?.(row, look) ?? [])
  const adds = (canWrite && s.add?.filter((a) => !a.when || a.when(row, {}))) || []
  return (
    <section style={{ marginTop: 32 }}>
      <Sec
        title={s.title}
        right={
          adds.length > 0 && (
            <span style={{ display: 'flex', gap: 8 }}>
              {adds.map((a) => (
                <button key={a.label} type="button" className="btn btn-sm" onClick={() => start(a, row, a.label)}>
                  <Ic.Plus />
                  {a.label}
                </button>
              ))}
            </span>
          )
        }
      />
      {s.view ? (
        s.view(row)
      ) : (
        <div className="card box">
          {st.error && !st.data ? (
            <p className="red" style={{ fontSize: 13 }}>{st.error.message}</p>
          ) : path && st.loading && !st.data ? (
            <p className="t3">Loading…</p>
          ) : rows.length === 0 ? (
            <p className="t3" style={{ margin: '12px 0 16px' }}>{s.empty}</p>
          ) : (
            <Table cols={s.cols} rows={rows} look={look} parent={row} acts={canWrite ? s.acts : undefined} onAct={(a, sub) => start(a, row, `${a.label} · ${s.title.replace(/s$/, '')}`, sub)} rowKey={(r, i) => r.id ?? i} />
          )}
        </div>
      )}
    </section>
  )
}

/** Hetzner's sections of a resource that has its own screen (a server). */
export function ResourceSections({ def, id }: { def: Def; id: number }) {
  const { activeId, canWrite } = useAccounts()
  const st = useAsync<Row>(() => API.hetzner('GET', `${def.root}/${id}`).then((r) => r[def.single]), [activeId, id], { cache: { key: `hz:${activeId}:${def.root}/${id}`, ttlMs: 5000 } })
  const look = useLook(def.look)
  const acts = useActs(look)
  useOnChanged(() => st.reload(true))
  if (st.error && !st.data) return <ErrorPanel error={st.error} onRetry={() => st.reload()} />
  if (!st.data) return null
  const labels = labelsAct(def)
  return (
    <>
      <Sections def={{ ...def, history: false }} row={st.data} look={look} start={acts.start} />
      <section style={{ marginTop: 32 }}>
        <Sec title="Labels" right={canWrite && <button type="button" className="btn btn-sm" onClick={() => acts.start(labels, st.data as Row, 'Labels')}>Edit</button>} />
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {Object.entries(st.data.labels ?? {}).map(([k, v]) => <Tag key={k} cls="tag">{v ? `${k}=${v}` : k}</Tag>)}
          {!Object.keys(st.data.labels ?? {}).length && <span className="t3">No labels.</span>}
        </div>
      </section>
      {acts.node}
    </>
  )
}
