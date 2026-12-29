'use client'

import { Printer } from 'lucide-react'
import { useRef, type ReactNode } from 'react'

import { Button } from '@/components/ui/button'

/** Druckt nur das Blatt: Es wird dafür kurz direkt unter `body` gelegt (siehe `.paper-print`). */
function printSheet(sheet: HTMLElement) {
  const host = document.createElement('div')
  host.className = 'paper-print'
  host.append(sheet.cloneNode(true))
  document.body.append(host)
  window.addEventListener('afterprint', () => host.remove(), { once: true })
  window.print()
}

/** Akte als Schriftstück, im selben Aufbau wie Personalakte und Sanktionsbescheid. */
export function Paper({ kind, reference, title, meta, photo, stamp, notice, footer, actions, children }: {
  kind: string
  reference: string
  title: string
  meta?: ReactNode
  /** Passbild links neben dem Namen. */
  photo?: ReactNode
  stamp?: { text: string; tone: 'green' | 'blue' | 'amber' | 'red' } | null
  notice?: ReactNode
  footer?: ReactNode
  /** Knöpfe über dem Blatt; werden nicht mitgedruckt. */
  actions?: ReactNode
  children: ReactNode
}) {
  const sheet = useRef<HTMLElement>(null)
  return (
    <div className="paper-host">
      <div className="paper-tools">
        {actions}
        <Button variant="outline" size="sm" onClick={() => sheet.current && printSheet(sheet.current)} title="Drucken oder als PDF speichern">
          <Printer className="h-3.5 w-3.5" aria-hidden />Drucken
        </Button>
      </div>
      <article className="os-paper pd-sheet" ref={sheet}>
        <header className="a4-header">
          <div className="a4-mark">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/shield.webp" alt="" aria-hidden />
            <div><p className="a4-dept">Federal Investigation Bureau</p><p className="a4-division">Ermittlungsabteilung · Los Santos</p></div>
          </div>
          <div className="a4-header-meta"><span>{kind}</span><strong>{reference}</strong></div>
        </header>
        <div className={photo ? 'pd-ident' : 'pd-ident paper-ident-plain'}>
          {photo && <figure className="pd-passbild">{photo}</figure>}
          <div className="pd-ident-text">
            <p className="a4-cover-kind">{kind}</p>
            <h2>{title}</h2>
            {meta && <p className="pd-ident-meta">{meta}</p>}
          </div>
          {stamp && <div className="pd-stamp" data-tone={stamp.tone}>{stamp.text}</div>}
        </div>
        {notice && <div className="pd-notice">{notice}</div>}
        {children}
        <footer className="a4-footer"><span>{footer ?? `FIB · ${kind} ${reference}`}</span><span>Nur für den Dienstgebrauch</span></footer>
      </article>
    </div>
  )
}

/** Rubrik; ohne Inhalt steht der Hinweis, damit eine Lücke nicht wie ein Fehler aussieht. */
export function PaperSection({ title, count, empty, children }: { title: string; count?: number; empty?: string; children?: ReactNode }) {
  return (
    <section>
      <h3 className="pd-h">{title}{count !== undefined && <span>{count}</span>}</h3>
      {count === 0 || !children ? <p className="pd-hint">{empty}</p> : children}
    </section>
  )
}

/** Zeilen ohne Wert entfallen. */
export function PaperTable({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <table className="a4-table pd-facts">
      <tbody>{rows.filter(([, value]) => value !== null && value !== undefined && value !== '').map(([label, value]) => <tr key={label}><th>{label}</th><td>{value}</td></tr>)}</tbody>
    </table>
  )
}
