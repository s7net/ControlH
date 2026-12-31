/** The two messengers: name, address and mark. */
export const BOTS = {
  telegram: {
    name: 'Telegram',
    color: '#2481CC',
    link: 'https://t.me/',
    mark: <svg viewBox="0 0 24 24" aria-hidden="true"><path fill="#fff" d="M20.7 4.2 3.4 10.9c-1 .4-1 1.4-.1 1.7l4.3 1.4 1.7 5.2c.2.7 1 .8 1.5.3l2.4-2.3 4.4 3.3c.6.4 1.3.1 1.5-.6l2.8-14.4c.2-1-.4-1.6-1.2-1.3ZM9.9 14.6l-.4 3-1.2-4 8.8-5.7-7.2 6.7Z" /></svg>,
  },
  bale: {
    name: 'Bale',
    color: '#00856B',
    link: 'https://ble.ir/',
    mark: <svg viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 4v8a8 8 0 1 0 5-7.4" /><path d="m8.5 12 2.7 2.7 5-5.4" /></svg>,
  },
}

export function BotMark({ kind }: { kind: keyof typeof BOTS }) {
  return <span className="bot-mark" style={{ background: BOTS[kind].color }}>{BOTS[kind].mark}</span>
}
