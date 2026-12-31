import { useState } from 'react'
import { API } from '../api'
import { useAccounts } from '../accounts'
import { daysToInvoice, isoDay, lastInvoice } from '../format'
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

  return (
    <div className="invoice">
      <span className={paid && left <= 3 ? 'cal-soon' : undefined}>
        {paid ? `Next invoice ${dueText(left)}` : ago === 0 ? 'Invoice today' : `Invoice came ${ago === 1 ? 'yesterday' : `${ago} days ago`}, not paid yet`}
      </span>
      {me?.owner && (
        <label>
          <input type="checkbox" checked={paid} disabled={busy} onChange={() => void tick()} />
          {paid ? 'Last one paid' : 'Paid'}
        </label>
      )}
    </div>
  )
}
