'use client'

import { ChevronDown, ChevronUp, Minus, Plus, Printer, X } from 'lucide-react'
import { useCallback, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'

import { A4PageView, PAGE_H, PAGE_W, usePagination, type A4Section } from '@/components/investigations/binder/a4-pages'

const TAB_COLORS = ['#c9a227', '#3f7cc0', '#3e9a6b', '#b8543e', '#7d5bbf', '#2f8f9d', '#a8466f', '#6b7280']
const GAP = 22
/** Schriftgrößen auf dem Blatt (px bei Originalgröße). Die Seite wird beim Lesen verkleinert – daher größer als im Druck. */
const SIZES = [15, 17, 19, 21, 23]
const SIZE_KEY = 'fib-os:binder-size'

function initialSize() {
  try {
    const stored = Number(window.localStorage.getItem(SIZE_KEY))
    if (SIZES.includes(stored)) return stored
  } catch { /* Standard */ }
  return 19
}

/**
 * Lese-Ordner für das OS: dieselben DIN-A4-Seiten wie die Aktenfreigabe,
 * aber untereinander zum Scrollen, mit festem Register links. Seiten
 * füllen die Fensterbreite; die Schrift ist einstellbar und die Seiten
 * werden für jede Größe neu umbrochen.
 */
export function ScrollBinder({ title, eyebrow, color, sections, header, footer, onClose, closeLabel = 'Schließen', actions }: {
  title: string
  eyebrow: string
  color: string
  sections: A4Section[]
  header: ReactNode
  footer: ReactNode
  onClose: () => void
  closeLabel?: string
  actions?: ReactNode
}) {
  const [size, setSize] = useState(initialSize)
  const change = (direction: -1 | 1) => {
    const next = SIZES[Math.max(0, Math.min(SIZES.length - 1, SIZES.indexOf(size) + direction))]
    setSize(next)
    try { window.localStorage.setItem(SIZE_KEY, String(next)) } catch { /* nur für diese Sitzung */ }
  }

  return (
    <div
      className="sb"
      style={{ '--binder': color, '--sb-fs': `${size}px` } as CSSProperties}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || (event.target instanceof HTMLElement && /^(INPUT|TEXTAREA|SELECT)$/.test(event.target.tagName))) return
        event.stopPropagation()
        onClose()
      }}
    >
      <div className="binder-toolbar">
        <div className="min-w-0">
          <p className="binder-eyebrow" style={{ color }}>{eyebrow}</p>
          <h2 className="binder-title">{title}</h2>
        </div>
        <div className="flex shrink-0 flex-wrap items-center justify-end gap-1.5">
          {actions}
          <span className="sb-size" role="group" aria-label="Schriftgröße">
            <button type="button" onClick={() => change(-1)} disabled={size === SIZES[0]} aria-label="Schrift kleiner"><Minus size={14} /></button>
            <span aria-hidden>A</span>
            <button type="button" onClick={() => change(1)} disabled={size === SIZES[SIZES.length - 1]} aria-label="Schrift größer"><Plus size={14} /></button>
          </span>
          <button type="button" className="binder-tool" onClick={() => window.print()} title="Alle Seiten drucken oder als PDF speichern"><Printer size={16} /><span className="hidden sm:inline">Drucken</span></button>
          <button type="button" className="binder-tool" onClick={onClose} title={`${closeLabel} (Esc)`}><X size={16} /><span className="hidden sm:inline">{closeLabel}</span></button>
        </div>
      </div>
      {/* Neu umbrechen, sobald sich die Schriftgröße ändert. */}
      <Pages key={size} sections={sections} header={header} footer={footer} />
    </div>
  )
}

function Pages({ sections, header, footer }: { sections: A4Section[]; header: ReactNode; footer: ReactNode }) {
  const { pages, measurer, ready } = usePagination(sections)
  const scrollRef = useRef<HTMLDivElement>(null)
  const [scale, setScale] = useState(0.8)
  const [index, setIndex] = useState(0)
  const total = pages.length
  const step = PAGE_H * scale + GAP

  useLayoutEffect(() => {
    const element = scrollRef.current
    if (!element) return
    const update = () => setScale(Math.max(0.42, Math.min((element.clientWidth - 56) / PAGE_W, 1.15)))
    update()
    const observer = new ResizeObserver(update)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  const onScroll = useCallback(() => {
    const element = scrollRef.current
    if (!element) return
    setIndex(Math.max(0, Math.min(total - 1, Math.floor((element.scrollTop + element.clientHeight * 0.3) / step))))
  }, [step, total])

  const go = useCallback((target: number) => {
    const element = scrollRef.current
    if (!element) return
    element.scrollTo({ top: Math.max(0, Math.min(total - 1, target)) * step, behavior: 'smooth' })
  }, [step, total])

  const tabs = sections.map((section, position) => ({
    section,
    color: TAB_COLORS[position % TAB_COLORS.length],
    first: pages.findIndex((page) => page.section.id === section.id),
  })).filter((tab) => tab.first >= 0)
  const activeSection = pages[index]?.section.id

  return (
    <>
      {measurer}
      <div className="sb-body">
        <nav className="sb-index" aria-label="Register">
          {tabs.map((tab) => (
            <button key={tab.section.id} type="button" onClick={() => go(tab.first)} aria-current={activeSection === tab.section.id} style={{ '--tab': tab.color } as CSSProperties}>
              <span>{tab.section.title}</span>
              <small>S. {tab.first + 1}</small>
            </button>
          ))}
        </nav>

        <div className="sb-scroll" ref={scrollRef} onScroll={onScroll} tabIndex={-1}>
          {!ready ? <p className="binder-loading">Seiten werden gesetzt …</p> : (
            <div className="sb-pages" style={{ gap: GAP }}>
              {pages.map((page) => (
                <div key={page.index} className="sb-page" style={{ width: PAGE_W * scale, height: PAGE_H * scale }}>
                  <div style={{ width: PAGE_W, height: PAGE_H, transform: `scale(${scale})`, transformOrigin: 'top left' }}>
                    <A4PageView page={page} total={total} header={header} footer={footer} />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="sb-pager">
          <button type="button" onClick={() => go(index - 1)} disabled={index === 0} aria-label="Vorherige Seite"><ChevronUp size={18} /></button>
          <span aria-live="polite">{total ? `${index + 1} / ${total}` : '…'}</span>
          <button type="button" onClick={() => go(index + 1)} disabled={index >= total - 1} aria-label="Nächste Seite"><ChevronDown size={18} /></button>
        </div>
      </div>

      <div className="binder-print" aria-hidden>
        {pages.map((page) => <A4PageView key={page.index} page={page} total={total} header={header} footer={footer} />)}
      </div>
    </>
  )
}
