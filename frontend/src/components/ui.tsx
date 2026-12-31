import type { CSSProperties, ReactNode } from 'react'

export function Sq({ cls, size = 10 }: { cls: string; size?: number }) {
  return <span className={cls} style={size !== 10 ? { width: size, height: size } : undefined} />
}

export function Tag({ cls, children, style }: { cls: string; children: ReactNode; style?: CSSProperties }) {
  return (
    <span className={cls} style={style}>
      {children}
    </span>
  )
}

export function Sec({ title, right }: { title: string; right?: ReactNode }) {
  return (
    <div className="sec">
      <h2>
        {title}
      </h2>
      {right}
    </div>
  )
}

export function Sw({
  on,
  onToggle,
  label,
  disabled,
}: {
  on: boolean
  onToggle: () => void
  label: string
  disabled?: boolean
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      disabled={disabled}
      className={on ? 'sw sw-on' : 'sw'}
      onClick={onToggle}
      style={disabled ? { opacity: 0.38 } : undefined}
    />
  )
}

/** The logo at work: a quarter turn at a time, its tiles drawn in and let go (styles.css). */
export function Spinner({ size = 16 }: { size?: number }) {
  return (
    <svg className="spin" viewBox="0 0 32 32" width={size} height={size} aria-hidden="true" fill="currentColor">
      <rect x="3" y="3" width="11.5" height="11.5" rx="3" />
      <circle cx="23.25" cy="8.75" r="5.75" />
      <rect x="17.5" y="17.5" width="11.5" height="11.5" rx="3" />
      <rect x="3" y="17.5" width="11.5" height="11.5" rx="3" />
    </svg>
  )
}

// Drawn here, not emoji: Windows browsers show flag emoji as two letters.
const FLAGS: Record<string, ReactNode> = {
  DE: (
    <>
      <path fill="#000" d="M0 0h20v5H0z" />
      <path fill="#D00" d="M0 5h20v5H0z" />
      <path fill="#FFCE00" d="M0 10h20v5H0z" />
    </>
  ),
  FI: (
    <>
      <path fill="#fff" d="M0 0h20v15H0z" />
      <path fill="#003580" d="M5.5 0h4v15h-4zM0 5.5h20v4H0z" />
    </>
  ),
  US: (
    <>
      <path fill="#fff" d="M0 0h20v15H0z" />
      <path stroke="#B22234" strokeWidth="1.154" d="M0 .58h20M0 2.89h20M0 5.19h20M0 7.5h20M0 9.81h20M0 12.12h20M0 14.42h20" />
      <path fill="#3C3B6E" d="M0 0h9v8.08H0z" />
      <path stroke="#fff" strokeWidth=".8" strokeLinecap="round" strokeDasharray="0 1.7" d="M1.1 1.4h7M1.1 3.1h7M1.1 4.8h7M1.1 6.5h7" />
    </>
  ),
  SG: (
    <>
      <path fill="#fff" d="M0 0h20v15H0z" />
      <path fill="#EF3340" d="M0 0h20v7.5H0z" />
      <circle cx="4.4" cy="3.75" r="2.7" fill="#fff" />
      <circle cx="5.6" cy="3.75" r="2.4" fill="#EF3340" />
      <path stroke="#fff" strokeWidth=".9" strokeLinecap="round" d="M7 2.1h0M5.6 3.2h0M8.4 3.2h0M6.1 4.9h0M7.9 4.9h0" />
    </>
  ),
}

/** Country flag of a Hetzner location; nothing for a country we have no drawing of. */
export function Flag({ country, size = 20 }: { country: string; size?: number }) {
  const art = FLAGS[country.toUpperCase()]
  if (!art) return null
  return (
    <svg viewBox="0 0 20 15" width={size} height={(size * 3) / 4} role="img" aria-label={country} className="flag">
      {art}
    </svg>
  )
}
