'use client'

import { ArrowUpRight, FolderOpen } from 'lucide-react'

import { checklistProgress } from '@/lib/investigations/investigation-templates'
import { INVESTIGATION_PRIORITY_LABELS } from '@/lib/investigations/investigations'
import type { MdtCaseRow } from '@/lib/mdt/mdt'
import { formatDate, formatDateTime } from '@/lib/utils'
import Link from '@/components/os/kit/app-navigation'
import { Button } from '@/components/ui/button'
import { Markdown } from '@/components/ui/markdown'

import { agentLine, caseKind, caseStamp } from './case-paper'
import { StatusBadge } from './investigation-badges'
import { MdtCasePaper } from './mdt-paper'
import { Paper, PaperSection, PaperTable } from './paper'
import type { InvestigationListItem } from './types'

export function CaseDesk({ cases, mdtCases, selectedId, onSelect, canImport, onImport, onOpenPerson }: {
  cases: InvestigationListItem[]
  mdtCases: MdtCaseRow[]
  selectedId: string | null
  onSelect: (id: string) => void
  canImport: boolean
  onImport: (id: number) => void
  onOpenPerson: (identifier: string) => void
}) {
  const rows = [
    ...cases.map((item) => ({ key: item.id, number: item.caseNumber, title: item.title, status: item.status, date: Date.parse(item.updatedAt) })),
    ...mdtCases.map((item) => ({
      key: `mdt:${item.id}`, number: [`MDT #${item.id}`, ...item.families].join(' · '), title: item.title ?? 'Titel zensiert',
      status: item.finalized ? 'CLOSED' as const : 'OPEN' as const, date: Date.parse(item.created_at),
    })),
  ].sort((a, b) => b.date - a.date)
  // Auch eine verknüpfte MDT-Akte, die nicht in der Liste steht, lässt sich öffnen.
  const current = selectedId?.startsWith('mdt:') || rows.some((row) => row.key === selectedId) ? selectedId! : rows[0]?.key
  if (!current) return null
  const selected = cases.find((item) => item.id === current)

  return (
    <div className="os-case-desk">
      <section aria-label="Aktenliste" className="os-case-index">
        <div className="os-case-index-head"><span>Aktenregister</span><span>{rows.length} Treffer</span></div>
        <ul>
          {rows.map((item) => (
            <li key={item.key}>
              <button type="button" className="os-case-row" aria-pressed={item.key === current} onClick={() => onSelect(item.key)}>
                <span className="os-case-row-icon"><FolderOpen size={19} aria-hidden /></span>
                <span className="os-case-row-text">
                  <span className="os-case-number">{item.number}</span>
                  <strong>{item.title}</strong>
                </span>
                <StatusBadge status={item.status} />
              </button>
            </li>
          ))}
        </ul>
      </section>
      <section className="os-case-preview" aria-label="Aktenvorschau">
        {selected
          ? <OwnCasePreview selected={selected} />
          : <MdtCasePaper id={Number(current.slice(4))} canImport={canImport} onImport={onImport} onOpenCase={(id) => onSelect(`mdt:${id}`)} onOpenPerson={onOpenPerson} />}
      </section>
    </div>
  )
}

function OwnCasePreview({ selected }: { selected: InvestigationListItem }) {
  const href = `/investigations/${selected.id}`
  const progress = checklistProgress(selected.checklist)
  return (
    <>
      <div className="os-case-preview-links">
        <Link href={`${href}?tab=chronologie`}>Chronologie <span>{selected._count.entries}</span></Link>
        <Link href={`${href}?tab=beteiligte`}>Personen <span>{selected._count.persons}</span></Link>
        <Link href={`${href}?tab=medien`}>Bodycams <span>{selected._count.clips}</span></Link>
      </div>
      <Paper
        kind={caseKind(selected)}
        reference={selected.caseNumber}
        title={selected.title}
        meta={`Angelegt am ${formatDate(selected.createdAt)}`}
        stamp={caseStamp(selected.status)}
        actions={<Link href={href}><Button size="sm">Akte öffnen <ArrowUpRight className="h-3.5 w-3.5" aria-hidden /></Button></Link>}
      >
        <PaperSection title="Sachverhalt" empty="Für diese Akte liegt noch keine Zusammenfassung vor.">
          {selected.summary && <Markdown text={selected.summary} />}
        </PaperSection>
        <PaperSection title="Aktendaten">
          <PaperTable rows={[
            ['Priorität', INVESTIGATION_PRIORITY_LABELS[selected.priority]],
            ['Fallführung', selected.leadAgent ? agentLine(selected.leadAgent) : 'Nicht zugewiesen'],
            ['Aktualisiert', formatDateTime(selected.updatedAt)],
            ['Arbeitsplan', progress && `${progress.done} von ${progress.total} erledigt`],
          ]} />
        </PaperSection>
      </Paper>
    </>
  )
}
