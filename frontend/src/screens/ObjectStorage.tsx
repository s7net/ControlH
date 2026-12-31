import { useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { Storage, notifyChanged, type Bucket, type ObjectPage } from '../api'
import { useAccounts } from '../accounts'
import { useAsync, useIsDesktop, useOnChanged } from '../hooks'
import { Ic } from '../icons'
import { FormDialog, type Field, type Values } from '../components/form'
import { ErrorPanel, SkeletonFleet } from '../components/states'
import { useToast } from '../components/toast'
import { Flag, Sec } from '../components/ui'
import { ago } from '../format'
import { size } from '../resources'
import { ProjectPage, RevealDialog } from './Resource'

const LOCATIONS = [
  { value: 'fsn1', label: 'FSN1 · Falkenstein, DE' },
  { value: 'nbg1', label: 'NBG1 · Nuremberg, DE' },
  { value: 'hel1', label: 'HEL1 · Helsinki, FI' },
]
const country = (loc: string) => (loc === 'hel1' ? 'FI' : 'DE')

const KEY_FIELDS: Field[] = [
  { key: 'access', label: 'Access key' },
  { key: 'secret', label: 'Secret key', kind: 'password' },
]

interface Form {
  title: string
  note?: React.ReactNode
  fields?: Field[]
  submit: string
  danger?: boolean
  done?: string
  run: (v: Values) => Promise<unknown>
}

/** One open dialog and its result toast. */
function useForm() {
  const toast = useToast()
  const [form, setForm] = useState<Form | null>(null)
  const node = form && (
    <FormDialog
      title={form.title}
      note={form.note}
      fields={form.fields ?? []}
      submitLabel={form.submit}
      danger={form.danger}
      onClose={() => setForm(null)}
      onSubmit={async (v) => {
        await form.run(v)
        setForm(null)
        if (form.done) toast.push({ kind: 'success', title: form.done })
        notifyChanged()
      }}
    />
  )
  return { open: setForm, node }
}

export default function ObjectStorage() {
  const { location, bucket } = useParams()
  const { activeId } = useAccounts()
  return location && bucket ? <Files key={`${activeId}/${location}/${bucket}`} bucket={{ location, name: bucket, created: '' }} /> : <Buckets />
}

function Buckets() {
  const { active, activeId, loaded, reload, me, canWrite } = useAccounts()
  const desktop = useIsDesktop()
  const connected = !!active?.s3KeyHint
  const st = useAsync(() => Storage.buckets(), [activeId, connected], { skip: !connected, cache: { key: `hz:${activeId}:buckets`, ttlMs: 10000 } })
  const form = useForm()
  useOnChanged(() => connected && st.reload(true))

  const keys = () =>
    form.open({
      title: connected ? 'Change S3 keys' : 'Connect Object Storage',
      note: 'Create them in the Hetzner console: open this project, then Security, S3 Credentials, Generate credentials.',
      fields: KEY_FIELDS,
      submit: 'Check and save',
      done: 'Object Storage connected',
      run: (v) => Storage.setKeys(v.access, v.secret).then(reload),
    })
  const create = () =>
    form.open({
      title: 'Create bucket',
      note: 'Hetzner bills Object Storage by the hour once you have a bucket, even an empty one.',
      fields: [
        { key: 'name', label: 'Name', hint: '3 to 63 lowercase letters, digits and dashes. Unique across all Hetzner customers.' },
        { key: 'location', label: 'Location', kind: 'select', options: LOCATIONS },
        { key: 'public', label: 'Anyone can read the files', kind: 'switch' },
        { key: 'lock', label: 'Object lock', kind: 'switch', hint: 'Lets you block deletion for a set time. Can only be chosen now.' },
      ],
      submit: 'Create bucket',
      done: 'Bucket created',
      run: (v) => Storage.create(v as Parameters<typeof Storage.create>[0]),
    })

  return (
    <ProjectPage slug="object-storage" onRefresh={() => connected && st.reload(true)}>
      <h1 className="sr">Object Storage</h1>
      {!loaded ? (
        <SkeletonFleet desktop={desktop} />
      ) : !connected ? (
        <div className="card" style={{ padding: desktop ? 32 : 20, maxWidth: 560 }}>
          <p style={{ fontSize: 20, fontWeight: 600, letterSpacing: '-0.02em', margin: 0 }}>Connect Object Storage</p>
          <p className="t2" style={{ lineHeight: 1.55, margin: '8px 0 20px' }}>
            Hetzner opens buckets only with S3 keys, not with the API token. Each project needs its own pair.
          </p>
          {me?.owner ? <button type="button" className="btn btn-pri" onClick={keys}><Ic.Key />Add S3 keys</button> : <p style={{ margin: 0 }}>Ask the owner of this panel to add them.</p>}
        </div>
      ) : (
        <>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 20 }}>
            {canWrite && <button type="button" className="btn btn-pri" onClick={create}><Ic.Plus />Create bucket</button>}
            {me?.owner && <button type="button" className="btn" onClick={keys}>Change keys</button>}
            {me?.owner && <button type="button" className="btn btn-dng" onClick={() => form.open({ title: 'Remove S3 keys', note: 'The panel forgets the keys. Your buckets stay as they are.', submit: 'Remove keys', danger: true, run: () => Storage.setKeys('', '').then(reload) })}>Remove keys</button>}
          </div>
          {st.data && st.data.failed.length > 0 && <p className="tag-warn" style={{ color: 'var(--warn-text)' }}>No answer from {st.data.failed.join(', ').toUpperCase()}. Buckets there are missing from this list.</p>}
          {st.error && !st.data ? (
            <ErrorPanel error={st.error} onRetry={() => st.reload()} />
          ) : !st.data ? (
            <SkeletonFleet desktop={desktop} />
          ) : st.data.buckets.length === 0 ? (
            <p className="t3">No buckets yet.</p>
          ) : (
            <table className="rt">
              <thead><tr><th>Name</th><th>Location</th><th>Created</th><th aria-label="Actions" /></tr></thead>
              <tbody>
                {st.data.buckets.map((b) => (
                  <tr key={b.name}>
                    <td data-h=""><Link className="nm" to={`/object-storage/${b.location}/${b.name}`}>{b.name}</Link></td>
                    <td data-h="Location"><span><Flag country={country(b.location)} size={18} /> <span className="num">{b.location.toUpperCase()}</span></span></td>
                    <td data-h="Created"><span>{ago(b.created)}</span></td>
                    <td data-h="">
                      {canWrite && <span className="acts">
                        <button type="button" className="btn btn-sm btn-bare btn-dng" onClick={() => form.open(emptyBucket(b))}>Empty</button>
                        <button type="button" className="btn btn-sm btn-bare btn-dng" onClick={() => form.open({ title: `Delete ${b.name}`, note: 'Only an empty bucket can be deleted.', submit: 'Delete bucket', danger: true, done: 'Bucket deleted', run: () => Storage.remove(b) })}>Delete</button>
                      </span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </>
      )}
      {form.node}
    </ProjectPage>
  )
}

const emptyBucket = (b: Bucket): Form => ({
  title: `Empty ${b.name}`,
  note: 'Deletes every file and every old version in this bucket. This cannot be undone.',
  fields: [{ key: 'name', label: `Type ${b.name} to confirm` }],
  submit: 'Delete all files',
  danger: true,
  done: 'Bucket emptied',
  run: async (v) => {
    if (v.name !== b.name) throw new Error('The name does not match.')
    await Storage.removeObjects(b, '')
  },
})

const SETTINGS: { name: string; label: string; note: string }[] = [
  { name: 'policy', label: 'Policy', note: 'Bucket policy as JSON. Empty removes it.' },
  { name: 'cors', label: 'CORS', note: 'CORS rules as XML. Empty removes them.' },
  { name: 'lifecycle', label: 'Lifecycle', note: 'Lifecycle rules as XML, for example to delete old files. Empty removes them.' },
  { name: 'object-lock', label: 'Object lock', note: 'Default retention as XML. Only for buckets created with object lock.' },
]

function Files({ bucket: b }: { bucket: Bucket }) {
  const toast = useToast()
  const { canWrite } = useAccounts()
  const form = useForm()
  const [prefix, setPrefix] = useState('')
  const [more, setMore] = useState<ObjectPage[]>([])
  const [link, setLink] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const st = useAsync(() => Storage.objects(b, prefix), [prefix])
  const reload = () => {
    setMore([])
    return st.reload(true)
  }
  useOnChanged(reload)

  const pages = st.data ? [st.data, ...more] : []
  const next = pages[pages.length - 1]?.next
  const go = (p: string) => {
    setMore([])
    setPrefix(p)
  }
  const fail = (title: string, err: unknown) => toast.push({ kind: 'error', title, detail: err instanceof Error ? err.message : String(err) })

  const upload = async (files: File[]) => {
    for (const file of files) {
      const id = toast.push({ kind: 'progress', title: `Uploading ${file.name}`, tag: '0%' })
      try {
        await Storage.upload(b, prefix + file.name, file, (p) => toast.update(id, { progress: p, tag: `${p}%` }))
        toast.update(id, { kind: 'success', progress: 100, title: `Uploaded ${file.name}`, tag: '' })
        window.setTimeout(() => toast.dismiss(id), 2000)
      } catch (err) {
        toast.dismiss(id)
        fail(`${file.name} was not uploaded`, err)
      }
    }
    reload()
  }
  const download = async (key: string) => {
    try {
      window.location.assign(await Storage.link(b, key, 10))
    } catch (err) {
      fail('Download failed', err)
    }
  }
  const share = (key: string) =>
    form.open({
      title: 'Share a link',
      note: 'Anyone with the link can download the file until it expires.',
      fields: [{ key: 'minutes', label: 'Valid for', kind: 'select', options: [{ value: 60, label: '1 hour' }, { value: 1440, label: '1 day' }, { value: 10080, label: '7 days' }] }],
      submit: 'Create link',
      run: async (v) => setLink(await Storage.link(b, key, v.minutes)),
    })
  const remove = (key: string) =>
    form.open({ title: `Delete ${key}`, note: key.endsWith('/') ? 'Deletes the folder and everything in it.' : 'This cannot be undone.', submit: 'Delete', danger: true, done: 'Deleted', run: () => Storage.removeObjects(b, key) })

  const setting = async (name: string, label: string, note: string) => {
    try {
      const value = await Storage.config(b, name)
      form.open({ title: label, note, fields: [{ key: 'value', label, kind: 'area', optional: true, initial: value }], submit: 'Save', done: `${label} saved`, run: (v) => Storage.setConfig(b, name, v.value ?? '') })
    } catch (err) {
      fail(`${label} could not be read`, err)
    }
  }
  const visibility = async () => {
    try {
      const open = (await Storage.config(b, 'acl')).includes('AllUsers')
      form.open({ title: 'Visibility', note: 'A change can take up to 15 minutes.', fields: [{ key: 'public', label: 'Anyone can read the files', kind: 'switch', initial: open }], submit: 'Save', done: 'Visibility saved', run: (v) => Storage.setConfig(b, 'acl', v.public ? 'public-read' : 'private') })
    } catch (err) {
      fail('Visibility could not be read', err)
    }
  }
  const versioning = async () => {
    try {
      const on = (await Storage.config(b, 'versioning')).includes('Enabled')
      form.open({
        title: 'Versioning',
        note: 'Keeps old copies when a file is replaced or deleted. They count as used storage.',
        fields: [{ key: 'on', label: 'Keep old versions', kind: 'switch', initial: on }],
        submit: 'Save',
        done: 'Versioning saved',
        run: (v) => Storage.setConfig(b, 'versioning', `<VersioningConfiguration xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><Status>${v.on ? 'Enabled' : 'Suspended'}</Status></VersioningConfiguration>`),
      })
    } catch (err) {
      fail('Versioning could not be read', err)
    }
  }

  const crumbs = prefix.split('/').filter(Boolean)
  return (
    <ProjectPage slug="object-storage" onRefresh={reload}>
      <Link to="/object-storage" className="t2" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><Ic.Back />Object Storage</Link>
      <h1 style={{ margin: '14px 0 0', fontSize: 28, fontWeight: 600, letterSpacing: '-0.03em', overflowWrap: 'anywhere' }}>{b.name}</h1>
      <p className="t3 m" style={{ margin: '8px 0 0', overflowWrap: 'anywhere' }}><Flag country={country(b.location)} size={16} /> https://{b.name}.{b.location}.your-objectstorage.com</p>
      {canWrite && <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 18 }}>
        <button type="button" className="btn btn-sm" onClick={() => void visibility()}>Visibility</button>
        <button type="button" className="btn btn-sm" onClick={() => void versioning()}>Versioning</button>
        {SETTINGS.map((s) => <button key={s.name} type="button" className="btn btn-sm" onClick={() => void setting(s.name, s.label, s.note)}>{s.label}</button>)}
        <button type="button" className="btn btn-sm btn-dng" onClick={() => form.open(emptyBucket(b))}>Empty</button>
      </div>}

      <section style={{ marginTop: 28 }}>
        <Sec
          title="Files"
          right={
            canWrite && <span style={{ display: 'flex', gap: 8 }}>
              <button type="button" className="btn btn-sm" onClick={() => form.open({ title: 'New folder', fields: [{ key: 'name', label: 'Name' }], submit: 'Create folder', run: (v) => Storage.upload(b, `${prefix}${v.name.replace(/\/+$/, '')}/`, new File([], ''), () => {}) })}>New folder</button>
              <button type="button" className="btn btn-sm btn-pri" onClick={() => input.current?.click()}>Upload</button>
              <input ref={input} type="file" multiple hidden onChange={(e) => { const files = [...(e.target.files ?? [])]; e.target.value = ''; void upload(files) }} />
            </span>
          }
        />
        <nav aria-label="Folder" style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 12 }}>
          <button type="button" className="ln crumb" onClick={() => go('')}>{b.name}</button>
          {crumbs.map((c, i) => <span key={i}>/ <button type="button" className="ln crumb" onClick={() => go(`${crumbs.slice(0, i + 1).join('/')}/`)}>{c}</button></span>)}
        </nav>
        <div className="card box">
          {st.error && !st.data ? (
            <p className="red">{st.error.message}</p>
          ) : st.loading ? (
            <p className="t3">Loading…</p>
          ) : pages.every((p) => !p.objects.length && !p.folders.length) ? (
            <p className="t3" style={{ margin: '12px 0 16px' }}>Nothing here yet.</p>
          ) : (
            <table className="rt">
              <thead><tr><th>Name</th><th>Size</th><th>Changed</th><th aria-label="Actions" /></tr></thead>
              <tbody>
                {pages.flatMap((p) => p.folders).map((f) => (
                  <tr key={f}>
                    <td data-h=""><button type="button" className="ln crumb" onClick={() => go(f)}>{f.slice(prefix.length)}</button></td>
                    <td data-h="Size"><span>Folder</span></td>
                    <td data-h="Changed"><span>—</span></td>
                    <td data-h="">{canWrite && <span className="acts"><button type="button" className="btn btn-sm btn-bare btn-dng" onClick={() => remove(f)}>Delete</button></span>}</td>
                  </tr>
                ))}
                {pages.flatMap((p) => p.objects).map((o) => (
                  <tr key={o.key}>
                    <td data-h=""><span>{o.key.slice(prefix.length)}</span></td>
                    <td data-h="Size"><span className="num">{size(o.size)}</span></td>
                    <td data-h="Changed"><span>{ago(o.lastModified)}</span></td>
                    <td data-h="">
                      <span className="acts">
                        <button type="button" className="btn btn-sm btn-bare" onClick={() => void download(o.key)}>Download</button>
                        <button type="button" className="btn btn-sm btn-bare" onClick={() => share(o.key)}>Share</button>
                        {canWrite && <button type="button" className="btn btn-sm btn-bare btn-dng" onClick={() => remove(o.key)}>Delete</button>}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {next && <button type="button" className="btn btn-sm" style={{ margin: '12px 0' }} onClick={() => void Storage.objects(b, prefix, next).then((p) => setMore((m) => [...m, p]), (e) => fail('Could not load more', e))}>Load more</button>}
        </div>
      </section>
      {form.node}
      {link && <RevealDialog title="Link" text={link} onClose={() => setLink('')} />}
    </ProjectPage>
  )
}
