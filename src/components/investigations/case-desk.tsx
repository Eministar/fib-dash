'use client'

import { ArrowUpRight, FolderOpen } from 'lucide-react'

import { checklistProgress } from '@/lib/investigations/investigation-templates'
import { INVESTIGATION_PRIORITY_LABELS } from '@/lib/investigations/investigations'
import { formatDate, formatDateTime } from '@/lib/utils'
import Link from '@/components/os/kit/app-navigation'
import { Button } from '@/components/ui/button'
import { Markdown } from '@/components/ui/markdown'

import { agentLine, caseKind, caseStamp } from './case-paper'
import { StatusBadge } from './investigation-badges'
import { Paper, PaperSection, PaperTable } from './paper'
import type { InvestigationListItem } from './types'

export function CaseDesk({ cases, selectedId, onSelect }: {
  cases: InvestigationListItem[]
  selectedId: string | null
  onSelect: (id: string) => void
}) {
  const selected = cases.find((item) => item.id === selectedId) ?? cases[0]
  if (!selected) return null
  const href = `/investigations/${selected.id}`
  const progress = checklistProgress(selected.checklist)

  return (
    <div className="os-case-desk">
      <section aria-label="Aktenliste" className="os-case-index">
        <div className="os-case-index-head"><span>Aktenregister</span><span>{cases.length} Treffer</span></div>
        <ul>
          {cases.map((item) => (
            <li key={item.id}>
              <button type="button" className="os-case-row" aria-pressed={item.id === selected.id} onClick={() => onSelect(item.id)}>
                <span className="os-case-row-icon"><FolderOpen size={19} aria-hidden /></span>
                <span className="os-case-row-text">
                  <span className="os-case-number">{item.caseNumber}</span>
                  <strong>{item.title}</strong>
                </span>
                <StatusBadge status={item.status} />
              </button>
            </li>
          ))}
        </ul>
      </section>
      <section className="os-case-preview" aria-label="Aktenvorschau">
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
      </section>
    </div>
  )
}
