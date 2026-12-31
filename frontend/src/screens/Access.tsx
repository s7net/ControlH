import { useState } from 'react'
import { Navigate } from 'react-router-dom'
import { Access, BotAPI, type PanelUser } from '../api'
import { useAccounts } from '../accounts'
import { useAsync } from '../hooks'
import { Ic } from '../icons'
import { FormDialog, type Field, type Values } from '../components/form'
import { ErrorPanel } from '../components/states'
import { useToast } from '../components/toast'
import { Face, SettingsPage } from '../components/settings'
import { BotMark, BOTS } from '../components/bot'

interface Form {
  title: string
  note?: string
  fields?: Field[]
  submit: string
  danger?: boolean
  run: (v: Values) => Promise<unknown>
}

/** Owner only: admins with limited access. */
export default function AccessPage() {
  const toast = useToast()
  const { accounts } = useAccounts()
  const [form, setForm] = useState<Form | null>(null)
  const me = useAsync(() => Access.me(), [])
  const owner = !!me.data?.owner
  const users = useAsync(() => Access.users(), [owner], { skip: !owner })

  const editUser = (u?: PanelUser) =>
    setForm({
      title: u ? `Edit ${u.username}` : 'Add admin',
      note: 'They see only the projects you pick. They cannot add projects, admins or S3 keys.',
      fields: [
        { key: 'username', label: 'Username', initial: u?.username },
        { key: 'password', label: u ? 'New password' : 'Password', kind: 'password', optional: !!u, hint: u ? 'Empty keeps the current one. A new one signs them out.' : 'At least 8 characters.' },
        { key: 'projects', label: 'Projects', kind: 'multi', options: accounts.map((a) => ({ value: a.id, label: a.name })), initial: u?.projects.filter((p) => accounts.some((a) => a.id === p)) },
        { key: 'readOnly', label: 'Read only', kind: 'switch', initial: u?.readOnly, hint: 'They can look at everything in these projects but change nothing.' },
      ],
      submit: u ? 'Save' : 'Add admin',
      run: (v) => Access.saveUser(u?.id ?? '', { username: v.username, password: v.password ?? '', readOnly: v.readOnly, projects: v.projects }),
    })

  const bots = useAsync(() => BotAPI.list(), [owner], { skip: !owner })

  if (me.data && !owner) return <Navigate to="/settings/account" replace />

  const reload = () => {
    if (!owner) return
    return Promise.all([users.reload(true), bots.reload(true)])
  }
  const inBots = (name: string) => bots.data?.filter((b) => b.chats.some((c) => c.user === name)).map((b) => (
    <span key={b.kind} className="tag"><BotMark kind={b.kind} />{BOTS[b.kind].name}</span>
  ))

  return (
    <SettingsPage
      title="Admins"
      note="People who can sign in. You choose which projects they see and whether they can change anything."
      action={owner && <button type="button" className="btn btn-pri" onClick={() => editUser()}><Ic.Plus />Add admin</button>}
      onRefresh={reload}
    >
      {(me.error ?? users.error) && <ErrorPanel error={(me.error ?? users.error)!} onRetry={() => { me.reload(); users.reload() }} />}
      {me.data && (
        <div className="card list">
          <div className="item">
            <Face name={me.data.username} />
            <span className="item-text"><b>{me.data.username}</b><span>All projects</span></span>
            <span className="tags">{inBots(me.data.username)}<span className="tag">Owner</span></span>
          </div>
          {users.data?.map((u) => (
            <div key={u.id} className="item">
              <Face name={u.username} />
              <span className="item-text"><b>{u.username}</b><span>{accounts.filter((a) => u.projects.includes(a.id)).map((a) => a.name).join(', ') || 'No projects yet'}</span></span>
              <span className="tags">{inBots(u.username)}<span className="tag">{u.readOnly ? 'Read only' : 'Can change'}</span></span>
              <span className="acts">
                <button type="button" className="btn btn-sm btn-bare" onClick={() => editUser(u)}>Edit</button>
                <button type="button" className="btn btn-sm btn-bare btn-dng" onClick={() => setForm({ title: `Delete ${u.username}`, note: 'They are signed out at once and lose the bots too.', submit: 'Delete admin', danger: true, run: () => Access.removeUser(u.id) })}>Delete</button>
              </span>
            </div>
          ))}
        </div>
      )}
      {form && (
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
            toast.push({ kind: 'success', title: 'Saved' })
            reload()
          }}
        />
      )}
    </SettingsPage>
  )
}
