'use client'

import Image from 'next/image'
import Link from 'next/link'
import { Power } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

import { BOOT_EMBLEM } from './boot-emblem'

const BOOT_LOG = [
  [220, '0.000000', 'FIB Workstation Firmware'],
  [320, '0.000413', 'video: Konsolensignal erkannt'],
  [430, '0.001826', 'fbcon: Primäre Anzeige initialisiert'],
  [540, '0.008245', 'boot: Starteintrag „FIB OS“ ausgewählt'],
  [665, '0.021672', 'boot: Kernel und Startabbild werden geladen'],
  [875, '0.089334', 'kernel: Systemschnittstellen werden initialisiert'],
  [968, '0.112655', 'clocksource: Systemzeit übernommen'],
  [1035, '0.129701', 'input: Tastatur und Zeigegerät registriert'],
  [1145, '0.203542', 'vfs: Startabbild eingebunden'],
  [1250, '0.274042', 'init: Übergabe an FIB Init (PID 1)'],
  [1470, '....', 'Starten der Systemdienste'],
  [1610, 'OK', 'Lokales Startprofil geladen'],
  [1740, 'OK', 'Bildschirm und Eingabedienste bereit'],
  [1855, 'OK', 'FIB-Systemoberfläche geladen'],
  [1965, 'OK', 'Sitzungsdienst initialisiert'],
  [2130, 'OK', 'Grafische Oberfläche erreicht'],
  [2280, 'OK', 'Übergabe an FIB OS'],
] as const

export function WorkstationPower({ pending, onStart }: { pending: boolean; onStart: () => void }) {
  return (
    <main className="workstation-power">
      <section className="workstation-standby" aria-labelledby="workstation-title">
        <h1 id="workstation-title">FIB-Dienstrechner</h1>
        <p>Standby</p>
        <button type="button" className="workstation-power-button" onClick={onStart} disabled={pending}>
          <Power size={28} aria-hidden />
          <span>Dienstrechner einschalten</span>
        </button>
      </section>
      <Link href="/besucherportal" className="workstation-portal-link">Zum Besucherportal</Link>
    </main>
  )
}

export function WorkstationStartup({ onComplete }: { onComplete: () => void }) {
  const [lines, setLines] = useState(0)
  const [phase, setPhase] = useState<'console' | 'ascii' | 'seal'>('console')
  const heading = useRef<HTMLHeadingElement>(null)
  const consoleRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    heading.current?.focus({ preventScroll: true })
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const timers = reduced
      ? [window.setTimeout(() => setPhase('seal'), 0), window.setTimeout(onComplete, 550)]
      : [
          ...BOOT_LOG.map(([delay], index) => window.setTimeout(() => setLines(index + 1), delay)),
          window.setTimeout(() => setPhase('ascii'), 2680),
          window.setTimeout(() => setPhase('seal'), 3320),
          window.setTimeout(onComplete, 4250),
        ]
    return () => timers.forEach(timer => window.clearTimeout(timer))
  }, [onComplete])

  useEffect(() => {
    const screen = consoleRef.current
    if (screen) screen.scrollTop = screen.scrollHeight
  }, [lines])

  return (
    <main className="workstation-startup" data-phase={phase}>
      <h1 ref={heading} className="sr-only" tabIndex={-1}>FIB OS / Startkonsole</h1>
      <p className="sr-only" role="status">{phase === 'seal' ? 'Startsequenz abgeschlossen' : 'Dienstrechner wird gestartet …'}</p>
      {phase === 'console' && (
        <div className="workstation-console" ref={consoleRef}>
          <ol aria-label="Startprotokoll">
            {BOOT_LOG.slice(0, lines).map(([, stamp, message]) => {
              const service = stamp === 'OK' || stamp === '....'
              return (
                <li key={message}>
                  <span className="workstation-console-stamp" data-service={service} data-ok={stamp === 'OK'}>
                    {service ? `[ ${stamp.padStart(4, ' ')} ]` : `[ ${stamp.padStart(11, ' ')}]`}
                  </span>
                  <span>{message}</span>
                </li>
              )
            })}
          </ol>
          {lines > 0 && <span className="workstation-console-cursor" aria-hidden="true" />}
        </div>
      )}
      {phase === 'ascii' && <pre className="workstation-ascii" aria-hidden="true">{BOOT_EMBLEM}</pre>}
      <div className="workstation-terminal-seal" aria-hidden={phase !== 'seal'}>
        <Image src="/home/fib-seal.png" alt="FIB-Emblem" width={166} height={166} loading="eager" />
        <p>FIB OS</p>
      </div>
    </main>
  )
}
