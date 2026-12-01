import Image from 'next/image'
import type { ReactNode } from 'react'

const DATE = new Intl.DateTimeFormat('de-DE', { weekday: 'long', day: 'numeric', month: 'long' })
const TIME = new Intl.DateTimeFormat('de-DE', { hour: '2-digit', minute: '2-digit' })

export function SessionScreen({ children, now, status, locked = false, centered = false }: {
  children: ReactNode
  now: Date | null
  status: string
  locked?: boolean
  centered?: boolean
}) {
  return (
    <div className="fib-session" data-centered={centered} role={locked ? 'dialog' : undefined} aria-modal={locked || undefined} aria-label={locked ? 'Bildschirm gesperrt' : undefined}>
      <div className="fib-session-main">
        <div className="fib-session-brand">
          <Image src="/home/fib-seal.png" width={84} height={84} alt="" priority />
          <div><p>FIB <b>OS</b></p><span>Federal Investigation Bureau</span></div>
        </div>
        <section className="fib-session-panel">{children}</section>
      </div>
      <footer className="fib-session-tray">
        <span><i aria-hidden />{status}</span>
        <time dateTime={now?.toISOString()}>{now ? <><span>{DATE.format(now)}</span><strong>{TIME.format(now)}</strong></> : null}</time>
      </footer>
    </div>
  )
}
