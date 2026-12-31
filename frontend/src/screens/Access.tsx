import { useState } from 'react'
import { Navigate, useNavigate } from 'react-router-dom'
import { Access, session, type PanelUser } from '../api'
import { useAccounts } from '../accounts'
import { useAsync, useIsDesktop } from '../hooks'
import { Ic } from '../icons'
import { FormDialog, type Field, type Values } from '../components/form'
import { ErrorPanel } from '../components/states'
import { useToast } from '../components/toast'
import { ProfileTabs, TopBar } from '../components/topbar'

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
  const navigate = useNavigate()
  const desktop = useIsDesktop()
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

  if (me.data && !owner) return <Navigate to="/profile" replace />

  const reload = () => {
    if (owner) users.reload(true)
  }

  return (
    <div className={desktop ? 'page page--d' : 'page'}>
      <TopBar onRefresh={reload} onSignOut={() => { session.clear(); navigate('/signin', { replace: true }) }} />
      <div style={{ padding: desktop ? '12px 40px 64px' : '8px 16px 64px', maxWidth: 900 }}>
        <ProfileTabs />
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
          <h1 className="d" style={{ margin: 0 }}>Admins</h1>
          {owner && <button type="button" className="btn btn-pri" onClick={() => editUser()}><Ic.Plus />Add admin</button>}
        </div>
        <p className="t2" style={{ margin: '6px 0 0' }}>People who can sign in with limited access.</p>
        {me.error && <div style={{ marginTop: 20 }}><ErrorPanel error={me.error} onRetry={() => me.reload()} /></div>}

        {owner && (
          <section style={{ marginTop: 28 }}>
            <div className="card box">
              {users.error ? (
                <p className="red">{users.error.message}</p>
              ) : !users.data?.length ? (
                <p className="t3" style={{ margin: '12px 0 16px' }}>Only you can sign in.</p>
              ) : (
                <table className="rt">
                  <thead><tr><th>Username</th><th>Projects</th><th>Access</th><th aria-label="Actions" /></tr></thead>
                  <tbody>
                    {users.data.map((u) => (
                      <tr key={u.id}>
                        <td data-h=""><b>{u.username}</b></td>
                        <td data-h="Projects"><span>{accounts.filter((a) => u.projects.includes(a.id)).map((a) => a.name).join(', ') || 'None'}</span></td>
                        <td data-h="Access"><span>{u.readOnly ? 'Read only' : 'Read and change'}</span></td>
                        <td data-h="">
                          <span className="acts">
                            <button type="button" className="btn btn-sm btn-bare" onClick={() => editUser(u)}>Edit</button>
                            <button type="button" className="btn btn-sm btn-bare btn-dng" onClick={() => setForm({ title: `Delete ${u.username}`, note: 'They are signed out at once.', submit: 'Delete admin', danger: true, run: () => Access.removeUser(u.id) })}>Delete</button>
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </section>
        )}

      </div>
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
    </div>
  )
}
