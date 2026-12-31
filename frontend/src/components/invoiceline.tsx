import { useState } from 'react'
import { API } from '../api'
import { useAccounts } from '../accounts'
import { daysToInvoice, isoDay, lastInvoice } from '../format'
import { Ic } from '../icons'
import type { AccountInfo } from '../types'
import { dueText } from './invoiceday'
import { useToast } from './toast'

/** When the project's next invoice comes, or that the last one is still open. */
export function InvoiceLine({ acc }: { acc: AccountInfo }) {
  const { me, reload } = useAccounts()
  const toast = useToast()
  const [busy, setBusy] = useState(false)
  if (!(acc.invoiceDay > 0)) return null

  const now = new Date()
  const due = lastInvoice(acc.invoiceDay, now)
  const paid = (acc.invoicePaid ?? '') >= isoDay(due)
  const ago = Math.round((new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime() - due.getTime()) / 864e5)
  // paid on the day itself: the next one is what matters
  const left = paid && ago === 0 ? daysToInvoice(acc.invoiceDay, new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)) + 1 : daysToInvoice(acc.invoiceDay, now)

  const tick = async () => {
    setBusy(true)
    try {
      await API.accountUpdate(acc.id, { invoicePaid: isoDay(paid ? new Date(due.getFullYear(), due.getMonth(), due.getDate() - 1) : due) })
      await reload()
    } catch (err) {
      toast.push({ kind: 'error', title: 'Not saved', detail: err instanceof Error ? err.message : String(err) })
    } finally {
      setBusy(false)
    }
  }

  const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + left)
  const date = (d: Date) => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long' })

  return (
    <div className={paid ? (left <= 3 ? 'invoice soon' : 'invoice') : 'invoice due'}>
      <span className="invoice-ico"><Ic.Calendar /></span>
      <span className="invoice-text">
        <b>{paid ? `Next invoice ${dueText(left)}` : ago === 0 ? 'Invoice today' : `Invoice came ${ago === 1 ? 'yesterday' : `${ago} days ago`}`}</b>
        <span>{paid ? date(next) : `${date(due)}, not paid yet`}</span>
      </span>
      {me?.owner && (
        <label title={paid ? `The invoice of ${date(due)} is paid` : undefined}>
          <input type="checkbox" className="sr" checked={paid} disabled={busy} onChange={() => void tick()} />
          <span className="tick" aria-hidden="true"><Ic.Check /></span>
          {paid ? 'Paid' : 'Mark as paid'}
        </label>
      )}
      {paid && <span className="invoice-bar" aria-hidden="true"><i style={{ width: `${Math.round((ago / (ago + left || 1)) * 100)}%` }} /></span>}
    </div>
  )
}
