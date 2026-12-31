import { useState } from 'react'
import { daysToInvoice } from '../format'
import { Ic } from '../icons'

const WEEK = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su']

export const dueText = (left: number) => (left === 0 ? 'today' : left === 1 ? 'tomorrow' : `in ${left} days`)

/** A calendar for something that comes back every month: pick a date, its day
 *  of the month is kept. value 0 = not set. */
export function InvoiceDay({ id, value, onChange }: { id: string; value: number; onChange: (day: number) => void }) {
  const [open, setOpen] = useState(false)
  const [ahead, setAhead] = useState(0) // 0 = this month, 1 = the next
  const now = new Date()
  const left = value ? daysToInvoice(value, now) : 0
  const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + left)
  const first = new Date(now.getFullYear(), now.getMonth() + ahead, 1)
  const days = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate()

  // the month the next invoice falls in: this one or the one after
  const monthOf = (day: number) => (day && daysToInvoice(day, now) > new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate() - now.getDate() ? 1 : 0)

  return (
    <div>
      <button type="button" id={id} className="field cal-field" aria-expanded={open} onClick={() => { setOpen(!open); setAhead(monthOf(value)) }}>
        <Ic.Calendar />
        {value ? (
          <>
            <span>{next.toLocaleDateString('en-GB', { day: 'numeric', month: 'long' })}</span>
            <span className={left <= 3 ? 'cal-left cal-soon' : 'cal-left'}>{dueText(left)}</span>
          </>
        ) : (
          <span className="t3">Pick the next invoice date</span>
        )}
      </button>
      {open && (
        <div className="cal">
          <div className="cal-head">
            <b aria-live="polite">{first.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })}</b>
            <button type="button" className="btn btn-sm btn-ico btn-bare" aria-label="Previous month" disabled={ahead === 0} onClick={() => setAhead(0)}>
              <span style={{ display: 'inline-flex', transform: 'rotate(90deg)' }}><Ic.ChevronDown /></span>
            </button>
            <button type="button" className="btn btn-sm btn-ico btn-bare" aria-label="Next month" disabled={ahead === 1} onClick={() => setAhead(1)}>
              <span style={{ display: 'inline-flex', transform: 'rotate(-90deg)' }}><Ic.ChevronDown /></span>
            </button>
          </div>
          <div className="cal-grid">
            {WEEK.map((d) => <span key={d} className="cal-week" aria-hidden="true">{d}</span>)}
            {Array.from({ length: days }, (_, i) => {
              const day = i + 1
              const on = value > 0 && day === Math.min(value, days)
              const date = new Date(first.getFullYear(), first.getMonth(), day)
              const between = value > 0 && date > now && date < next // the days still to go
              const today = ahead === 0 && day === now.getDate()
              return (
                <button
                  key={day}
                  type="button"
                  className={`cal-day${on ? ' cal-on' : ''}${today ? ' cal-today' : ''}${between ? ' cal-between' : ''}`}
                  style={day === 1 ? { gridColumnStart: ((first.getDay() + 6) % 7) + 1 } : undefined}
                  aria-pressed={on}
                  aria-label={date.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })}
                  disabled={ahead === 0 && day < now.getDate()}
                  onClick={() => { onChange(day); setAhead(monthOf(day)) }}
                >
                  {day}
                </button>
              )
            })}
          </div>
          <div className="cal-foot">
            <span className="t3">{value ? (value > 28 ? `Repeats on day ${value}, or the month's last day` : `Repeats on day ${value} of every month`) : 'It repeats every month'}</span>
            {value > 0 && <button type="button" className="btn btn-sm btn-bare" onClick={() => onChange(0)}>Clear</button>}
          </div>
        </div>
      )}
    </div>
  )
}
