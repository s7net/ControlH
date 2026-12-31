import { useEffect, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import type RFB from '@novnc/novnc'
import { API } from '../api'
import { Ic } from '../icons'

const SHIFT = 0xffe1
const ENTER = 0xff0d

/** The server's screen, straight from Hetzner over a one-minute link. */
export default function Console() {
  const { id } = useParams()
  const navigate = useNavigate()
  const screen = useRef<HTMLDivElement>(null)
  const rfb = useRef<RFB | null>(null)
  const [state, setState] = useState<'connecting' | 'open' | 'closed'>('connecting')
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [text, setText] = useState('')

  useEffect(() => {
    let gone = false
    setState('connecting')
    setError('')
    void (async () => {
      try {
        // loaded only here: nobody else pays for the viewer
        const [{ default: Viewer }, res] = await Promise.all([import('@novnc/novnc'), API.hetzner('POST', `servers/${id}/actions/request_console`)])
        if (gone || !screen.current) return
        const view = new Viewer(screen.current, res.wss_url, { credentials: { password: res.password } })
        view.scaleViewport = true
        view.background = '#000'
        view.addEventListener('connect', () => {
          setState('open')
          view.focus()
        })
        view.addEventListener('disconnect', () => {
          if (!gone) setState('closed')
        })
        view.addEventListener('securityfailure', () => setError('Hetzner did not accept the console password.'))
        rfb.current = view
      } catch (err) {
        if (gone) return
        setError(err instanceof Error ? err.message : String(err))
        setState('closed')
      }
    })()
    return () => {
      gone = true
      rfb.current?.disconnect()
      rfb.current = null
    }
  }, [id, attempt])

  // shortcut: assumes a US keyboard on the server, like most images; add a
  // layout choice when someone needs another one
  const send = (e: React.FormEvent) => {
    e.preventDefault()
    const view = rfb.current
    if (!view) return
    for (const ch of text) {
      const code = ch.codePointAt(0)!
      const shift = /[A-Z~!@#$%^&*()_+{}|:"<>?]/.test(ch)
      if (shift) view.sendKey(SHIFT, 'ShiftLeft', true)
      view.sendKey(code < 0x100 ? code : 0x01000000 | code, null)
      if (shift) view.sendKey(SHIFT, 'ShiftLeft', false)
    }
    view.sendKey(ENTER, 'Enter')
    setText('')
  }

  return (
    <div className="page page--d" style={{ height: '100dvh', minHeight: 0, display: 'flex', flexDirection: 'column' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '10px 16px', flexWrap: 'wrap' }}>
        <button type="button" className="btn btn-bare" onClick={() => navigate(`/servers/${id}/manage`)}>
          <Ic.Back />
          Console
        </button>
        <form onSubmit={send} style={{ display: 'flex', gap: 8, flex: '1 1 260px' }}>
          <label className="field" style={{ flex: 1, minWidth: 0 }}>
            <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Type or paste, then send" aria-label="Text to send to the server" autoComplete="off" autoCapitalize="off" autoCorrect="off" spellCheck={false} />
          </label>
          <button type="submit" className="btn" disabled={state !== 'open'}>Send</button>
        </form>
        <button type="button" className="btn" disabled={state !== 'open'} onClick={() => rfb.current?.sendCtrlAltDel()}>
          Ctrl+Alt+Del
        </button>
      </div>
      <div style={{ position: 'relative', flex: 1, minHeight: 0, background: '#000' }}>
        <div ref={screen} style={{ position: 'absolute', inset: 0 }} />
        {state !== 'open' && (
          <div role="status" style={{ position: 'absolute', inset: 0, display: 'grid', placeContent: 'center', justifyItems: 'center', gap: 14, padding: 20, color: '#EDEDED', textAlign: 'center' }}>
            {state === 'connecting' ? 'Connecting to the server…' : error || 'The console is closed.'}
            {state === 'closed' && (
              <button type="button" className="btn btn-pri" onClick={() => setAttempt((n) => n + 1)}>Connect again</button>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
