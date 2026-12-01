'use client'

import { ArrowUpRight, FileText, FolderOpen } from 'lucide-react'

import { displayBadgeNumber } from '@/lib/agents/badge-number'
import { checklistProgress } from '@/lib/investigations/investigation-templates'
import { formatDateTime } from '@/lib/utils'
import Link from '@/components/os/kit/app-navigation'

import { PriorityBadge, StatusBadge } from './investigation-badges'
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
        <div className="os-case-preview-heading">
          <span className="os-case-number"><FileText size={15} aria-hidden />{selected.caseNumber}</span>
          <PriorityBadge priority={selected.priority} />
        </div>
        <h2>{selected.title}</h2>
        <p>{selected.summary || 'Für diese Akte liegt noch keine Zusammenfassung vor.'}</p>
        <dl>
          <div><dt>Fallführung</dt><dd>{selected.leadAgent
            ? `${selected.leadAgent.firstName} ${selected.leadAgent.lastName} · ${displayBadgeNumber(selected.leadAgent.badgeNumber)}`
            : 'Nicht zugewiesen'}</dd></div>
          <div><dt>Aktualisiert</dt><dd>{formatDateTime(selected.updatedAt)}</dd></div>
          {progress && <div><dt>Arbeitsplan</dt><dd>{progress.done} von {progress.total} erledigt</dd></div>}
        </dl>
        <div className="os-case-preview-links">
          <Link href={href}>Chronologie <span>{selected._count.entries}</span></Link>
          <Link href={`${href}?tab=beteiligte`}>Personen <span>{selected._count.persons}</span></Link>
          <Link href={`${href}?tab=medien`}>Bodycams <span>{selected._count.clips}</span></Link>
        </div>
        <Link className="os-case-open" href={href}>Akte öffnen <ArrowUpRight size={16} aria-hidden /></Link>
      </section>
    </div>
  )
}
