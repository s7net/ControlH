import { useState, type ReactNode } from 'react'
import { Overlay } from './sheets'
import { BTN, DialogButtons } from './confirm'
import { Spinner, Sw } from './ui'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Values = Record<string, any>
export interface Option {
  value: string | number
  label: string
}

export interface Field {
  key: string
  label: string
  /** text (default) · password · number · area · lines (one value per line) ·
   *  select · multi (check list) · switch */
  kind?: 'text' | 'password' | 'number' | 'area' | 'lines' | 'select' | 'multi' | 'switch'
  options?: Option[]
  initial?: unknown
  optional?: boolean
  hint?: string
  placeholder?: string
  /** shown only while this holds */
  when?: (v: Values) => boolean
}

/** Text of a field → the value the API gets; blank = undefined (left out). */
function parse(f: Field, raw: unknown): unknown {
  if (f.kind === 'switch' || f.kind === 'multi') return raw
  if (f.kind === 'select') return f.options?.find((o) => String(o.value) === String(raw))?.value
  const text = String(raw ?? '')
  if (f.kind === 'lines') return text.split('\n').map((l) => l.trim()).filter(Boolean)
  if (f.kind === 'password' || f.kind === 'area') return text === '' ? undefined : text
  const t = text.trim()
  if (t === '') return undefined
  return f.kind === 'number' ? Number(t) : t
}

function start(f: Field): unknown {
  if (f.kind === 'switch') return f.initial ?? false
  if (f.kind === 'multi') return f.initial ?? []
  if (f.kind === 'lines') return ((f.initial as string[] | undefined) ?? []).join('\n')
  if (f.kind === 'select') return f.initial ?? (f.optional ? '' : (f.options?.[0]?.value ?? ''))
  return f.initial ?? ''
}

export function FieldInput({ field: f, value, onChange }: { field: Field; value: unknown; onChange: (v: unknown) => void }) {
  const id = `f-${f.key}`
  if (f.kind === 'switch') {
    return (
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 16 }}>
        <span>
          <span style={{ fontSize: 14 }}>{f.label}</span>
          {f.hint && <span className="t3" style={{ display: 'block', fontSize: 12, marginTop: 2, lineHeight: 1.5 }}>{f.hint}</span>}
        </span>
        <Sw on={!!value} label={f.label} onToggle={() => onChange(!value)} />
      </div>
    )
  }
  const label = f.optional ? `${f.label} (optional)` : f.label
  let input: ReactNode
  if (f.kind === 'multi') {
    const picked = value as (string | number)[]
    input = (
      <div className="picks" role="group" aria-label={f.label}>
        {(f.options ?? []).map((o) => (
          <label key={o.value}>
            <input
              type="checkbox"
              checked={picked.includes(o.value)}
              onChange={() => onChange(picked.includes(o.value) ? picked.filter((p) => p !== o.value) : [...picked, o.value])}
            />
            {o.label}
          </label>
        ))}
        {!f.options?.length && <span className="t3">Nothing to choose from</span>}
      </div>
    )
  } else if (f.kind === 'select') {
    input = (
      <div className="field">
        <select id={id} value={String(value ?? '')} onChange={(e) => onChange(e.target.value)}>
          {(f.optional || !f.options?.length) && <option value="">{f.options?.length ? '—' : 'Nothing to choose from'}</option>}
          {f.options?.map((o) => (
            <option key={o.value} value={String(o.value)}>
              {o.label}
            </option>
          ))}
        </select>
      </div>
    )
  } else if (f.kind === 'area' || f.kind === 'lines') {
    input = (
      <textarea
        id={id}
        className="area m"
        rows={f.kind === 'area' ? 10 : 4}
        spellCheck={false}
        placeholder={f.placeholder}
        value={String(value ?? '')}
        onChange={(e) => onChange(e.target.value)}
      />
    )
  } else {
    input = (
      <div className="field">
        <input
          id={id}
          type={f.kind === 'password' ? 'password' : 'text'}
          inputMode={f.kind === 'number' ? 'numeric' : undefined}
          autoComplete={f.kind === 'password' ? 'new-password' : 'off'}
          placeholder={f.placeholder}
          value={String(value ?? '')}
          onChange={(e) => onChange(e.target.value)}
        />
      </div>
    )
  }
  return (
    <div>
      {f.kind === 'multi' ? <span className="lbl">{label}</span> : <label className="lbl" htmlFor={id}>{label}</label>}
      {input}
      {f.hint && <p className="t3" style={{ fontSize: 12, margin: '6px 0 0', lineHeight: 1.5 }}>{f.hint}</p>}
    </div>
  )
}

/** One dialog for every create, edit and confirm step. Mount it to open it. */
export function FormDialog({
  title,
  note,
  fields,
  submitLabel,
  danger,
  onSubmit,
  onClose,
}: {
  title: string
  note?: ReactNode
  fields: Field[]
  submitLabel: string
  danger?: boolean
  /** throws to keep the dialog open and show the message */
  onSubmit: (v: Values) => Promise<void>
  onClose: () => void
}) {
  const [raw, setRaw] = useState<Values>(() => Object.fromEntries(fields.map((f) => [f.key, start(f)])))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const values = Object.fromEntries(fields.map((f) => [f.key, parse(f, f.key in raw ? raw[f.key] : start(f))]))
  const shown = fields.filter((f) => !f.when || f.when(values))

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (busy) return
    for (const f of shown) {
      const v = values[f.key]
      const blank = v === undefined || (Array.isArray(v) && v.length === 0)
      if (blank && !f.optional) return setError(`${f.label} is required.`)
      if (typeof v === 'number' && Number.isNaN(v)) return setError(`${f.label} must be a number.`)
    }
    setBusy(true)
    setError('')
    try {
      await onSubmit(Object.fromEntries(shown.map((f) => [f.key, values[f.key]])))
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      setBusy(false)
    }
  }

  return (
    <Overlay open onClose={busy ? () => {} : onClose} kind="dialog" label={title} width={520}>
      <form onSubmit={submit} style={{ padding: '20px 20px 20px' }}>
        <h2 style={{ margin: 0, fontSize: 20, fontWeight: 600, letterSpacing: '-0.02em' }}>{title}</h2>
        {note && <div className="t2" style={{ fontSize: 13.5, lineHeight: 1.55, marginTop: 8 }}>{note}</div>}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16, marginTop: shown.length ? 18 : 0 }}>
          {shown.map((f) => (
            <FieldInput key={f.key} field={f} value={f.key in raw ? raw[f.key] : start(f)} onChange={(v) => setRaw((r) => ({ ...r, [f.key]: v }))} />
          ))}
        </div>
        {error && (
          <p role="alert" className="red" style={{ fontSize: 13, margin: '14px 0 0', lineHeight: 1.5, overflowWrap: 'anywhere' }}>
            {error}
          </p>
        )}
        <DialogButtons
          onCancel={onClose}
          confirm={
            <button type="submit" disabled={busy} className={danger ? 'btn btn-del' : 'btn btn-pri'} style={BTN}>
              {busy && <Spinner />}
              {submitLabel}
            </button>
          }
        />
      </form>
    </Overlay>
  )
}
