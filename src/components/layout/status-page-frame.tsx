'use client'

import type { ReactNode } from 'react'
import Image from 'next/image'
import Link, { type LinkProps } from 'next/link'
import type { LucideIcon } from 'lucide-react'

import { useInsideDashboard } from '@/components/os/core/os-context'
import { IMPRINT_URL } from '@/lib/site'
import '@/components/portal/public-portal.css'

export function StatusLink({ children, ...props }: LinkProps & { children: ReactNode }) {
  return <Link className="public-retro-button" {...props}>{children}</Link>
}

type StatusPageFrameProps = {
  icon: LucideIcon
  kicker: string
  code?: string
  title: string
  description: string
  children?: ReactNode
}

/** Fehler- und Hinweisseiten im Rahmen der Website. Ohne PublicShell, weil dieser Rahmen auch ohne Provider (global-error) stehen muss. */
export function StatusPageFrame({ icon: Icon, kicker, code, title, description, children }: StatusPageFrameProps) {
  const content = (
    <div className="public-retro-main">
      <div className="public-retro-title"><h1>{title}</h1></div>
      <div className="public-retro-box">
        <h2 className="flex items-center gap-2"><Icon size={16} aria-hidden />{kicker}{code && ` · ${code}`}</h2>
        <p className="mt-2">{description}</p>
        <div className="public-retro-actions">{children}</div>
      </div>
    </div>
  )

  // „Kein Zugriff“ erscheint auch mitten im Dashboard, dort steht der Rahmen schon.
  if (useInsideDashboard()) return <div className="public-retro">{content}</div>

  return (
    <div className="public-retro">
      <div className="public-retro-frame">
        <Link href="/" className="public-retro-masthead">
          <Image src="/home/fib-seal.png" alt="" width={86} height={86} />
          <span>Federal<br className="public-retro-mobile-break" /> Investigation Bureau<small>Nerowood</small></span>
        </Link>
        {content}
        <footer className="public-retro-footer"><span>Federal Investigation Bureau · Nerowood</span><a href={IMPRINT_URL} target="_blank" rel="noopener noreferrer">Impressum</a></footer>
      </div>
    </div>
  )
}
