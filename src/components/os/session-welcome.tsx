'use client'

import Image from 'next/image'
import { Check, LockKeyhole } from 'lucide-react'
import { useEffect, useState } from 'react'

import { useOs, usePrefs } from './core/os-context'

export function SessionWelcome({ via, ready, onComplete }: { via: 'discord' | 'session'; ready: boolean; onComplete: () => void }) {
  const { profile, user } = useOs()
  const motion = usePrefs((preferences) => preferences.appearance.motion)
  const [leaving, setLeaving] = useState(false)
  const [minimumElapsed, setMinimumElapsed] = useState(false)

  useEffect(() => {
    const reduced = motion === 'reduced' || window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const timer = window.setTimeout(() => setMinimumElapsed(true), reduced ? 500 : 1550)
    return () => window.clearTimeout(timer)
  }, [motion])

  useEffect(() => {
    if (!ready || !minimumElapsed) return
    const reduced = motion === 'reduced' || window.matchMedia('(prefers-reduced-motion: reduce)').matches
    if (reduced) {
      onComplete()
      return
    }
    const frame = window.requestAnimationFrame(() => setLeaving(true))
    const timer = window.setTimeout(onComplete, 620)
    return () => { window.cancelAnimationFrame(frame); window.clearTimeout(timer) }
  }, [minimumElapsed, motion, onComplete, ready])

  const agent = profile?.agent
  const name = agent ? `Agent ${agent.name}` : user.displayName.split('|').at(-1)?.trim() || user.username

  return (
    <div className="fib-welcome" data-leaving={leaving} data-reduced={motion === 'reduced'}>
      <header className="fib-welcome-brand"><Image src="/home/fib-seal.png" width={33} height={33} alt="" /> FIB OS</header>
      <main className="fib-welcome-content" role="status" aria-live="polite">
        <div className="fib-welcome-avatar" data-via={via}>
          {via === 'discord'
            ? <Image src="/os/discord-symbol.svg" width={38} height={29} alt="Discord" unoptimized />
            : <Image src="/home/fib-seal.png" width={52} height={52} alt="" />}
        </div>
        <h1>Willkommen, {name}</h1>
        {agent && <p className="fib-welcome-duty">{agent.badgeNumber}{agent.rank ? ` · ${agent.rank.name}` : ''}</p>}
        <div className="fib-welcome-pass">
          <span>Passwort</span>
          <div className="fib-welcome-mask" aria-hidden="true">
            <LockKeyhole size={15} />
            <span>{Array.from({ length: 8 }, (_, digit) => <i key={digit} style={{ animationDelay: `${180 + digit * 58}ms` }} />)}</span>
            <Check size={17} className="fib-welcome-check" />
          </div>
          <small>{via === 'discord' ? 'Von Discord bestätigt' : 'Gespeicherte Anmeldung bestätigt'}</small>
        </div>
      </main>
      <div className="fib-welcome-horizon" aria-hidden />
    </div>
  )
}
