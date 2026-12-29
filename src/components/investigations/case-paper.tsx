'use client'

import { displayBadgeNumber } from '@/lib/agents/badge-number'
import Link from '@/components/os/kit/app-navigation'
import { Markdown } from '@/components/ui/markdown'
import { chargeLine, readCharges } from '@/lib/investigations/charges'
import {
  EVIDENCE_KIND_LABELS,
  EVIDENCE_STATUS_LABELS,
  INVESTIGATION_ENTRY_KIND_LABELS,
  INVESTIGATION_PERSON_ROLE_LABELS,
  INVESTIGATION_PRIORITY_LABELS,
  INVESTIGATION_STATUS_LABELS,
  type InvestigationStatusKey,
} from '@/lib/investigations/investigations'
import { formatDate, formatDateTime } from '@/lib/utils'

import { Paper, PaperSection, PaperTable } from './paper'
import type { AgentLite, InvestigationDetail } from './types'

const STAMP_TONES: Record<InvestigationStatusKey, 'green' | 'blue' | 'amber' | 'red'> = {
  OPEN: 'blue', ACTIVE: 'amber', SUSPENDED: 'red', CLOSED: 'green', ARCHIVED: 'green',
}
export const caseStamp = (status: InvestigationStatusKey) => ({ text: INVESTIGATION_STATUS_LABELS[status], tone: STAMP_TONES[status] })

/** Aus dem MDT übernommen = Einsatzakte, bei uns angelegt = Ermittlungsakte. */
export const caseKind = (item: { sourceKey: string | null }) => item.sourceKey ? 'Einsatzakte' : 'Ermittlungsakte'

export const agentLine = (agent: AgentLite) => `${agent.firstName} ${agent.lastName} · ${displayBadgeNumber(agent.badgeNumber)}`

/** Die komplette Einsatzakte als Schriftstück. Bearbeitet wird in den Reitern daneben. */
export function CasePaper({ investigation }: { investigation: InvestigationDetail }) {
  const charges = readCharges(investigation.charges)
  const entries = [...investigation.entries].sort((a, b) => a.occurredAt.localeCompare(b.occurredAt))
  const linked = [
    ...investigation.linksFrom.flatMap((link) => link.to ?? []),
    ...investigation.linksTo.flatMap((link) => link.from ?? []),
  ]
  return (
    <Paper
      kind={caseKind(investigation)}
      reference={investigation.caseNumber}
      title={investigation.title}
      meta={`Angelegt am ${formatDate(investigation.createdAt)}${investigation.createdBy ? ` von ${investigation.createdBy.displayName}` : ''}`}
      stamp={caseStamp(investigation.status)}
    >
      <PaperSection title="Aktendaten">
        <PaperTable rows={[
          ['Status', INVESTIGATION_STATUS_LABELS[investigation.status]],
          ['Priorität', INVESTIGATION_PRIORITY_LABELS[investigation.priority]],
          ['Fallführung', investigation.leadAgent ? agentLine(investigation.leadAgent) : 'Nicht zugewiesen'],
          ['Ermittler', investigation.assignees.map(({ agent }) => agentLine(agent)).join(', ')],
          [investigation.closedAt ? 'Abgeschlossen' : 'Zuletzt geändert', formatDateTime(investigation.closedAt ?? investigation.updatedAt)],
        ]} />
      </PaperSection>

      <PaperSection title="Sachverhalt" empty="Für diese Akte liegt noch keine Zusammenfassung vor.">
        {investigation.summary && <Markdown text={investigation.summary} />}
      </PaperSection>

      {charges.length > 0 && (
        <PaperSection title="Straftatbestände" count={charges.length}>
          <ul className="pd-log">{charges.map((charge) => <li key={charge.ref} data-tone="red"><p>{chargeLine(charge)}</p></li>)}</ul>
        </PaperSection>
      )}

      <PaperSection title="Beteiligte Personen" count={investigation.persons.length} empty="Noch keine Personen zugeordnet.">
        <ul className="pd-log">
          {investigation.persons.map((link) => (
            <li key={link.id}>
              <small>{INVESTIGATION_PERSON_ROLE_LABELS[link.role]} · {link.person.personNumber}</small>
              <p><Link className="paper-link" href={`/investigations/persons?person=${link.person.id}`}>{link.person.firstName} {link.person.lastName}</Link></p>
              {link.note && <Markdown text={link.note} />}
            </li>
          ))}
        </ul>
      </PaperSection>

      {investigation.vehicles.length > 0 && (
        <PaperSection title="Fahrzeuge" count={investigation.vehicles.length}>
          <ul className="pd-log">
            {investigation.vehicles.map(({ id, vehicle, note }) => (
              <li key={id}>
                <p>{[vehicle.plate, vehicle.model, vehicle.color].filter(Boolean).join(' · ') || vehicle.vehicleNumber}</p>
                {note && <Markdown text={note} />}
              </li>
            ))}
          </ul>
        </PaperSection>
      )}

      <PaperSection title="Chronologie" count={entries.length} empty="Noch keine Einträge in dieser Akte.">
        <ol className="pd-log">
          {entries.map((entry) => (
            <li key={entry.id}>
              <time dateTime={entry.occurredAt}>{formatDateTime(entry.occurredAt)} · {INVESTIGATION_ENTRY_KIND_LABELS[entry.kind]}{entry.location ? ` · ${entry.location}` : ''}</time>
              <p><strong>{entry.title}</strong></p>
              {entry.content && <Markdown text={entry.content} />}
              {entry.createdBy && <small>Erfasst von {entry.createdBy.displayName}</small>}
            </li>
          ))}
        </ol>
      </PaperSection>

      {investigation.evidence.length > 0 && (
        <PaperSection title="Asservate" count={investigation.evidence.length}>
          <ul className="pd-log">
            {investigation.evidence.map((item) => (
              <li key={item.id}>
                <small>{item.itemNumber} · {EVIDENCE_KIND_LABELS[item.kind]} · {EVIDENCE_STATUS_LABELS[item.status]}</small>
                <p>{item.quantity ? `${item.quantity} × ` : ''}{item.title}</p>
                {item.description && <Markdown text={item.description} />}
              </li>
            ))}
          </ul>
        </PaperSection>
      )}

      {investigation.photos.length > 0 && (
        <PaperSection title="Lichtbilder" count={investigation.photos.length}>
          <div className="paper-photos">
            {investigation.photos.map((photo, index) => (
              <figure key={photo.id} className="a4-photo">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={`/api/investigations/photos/${photo.id}/image`} alt={photo.title || `Lichtbild ${index + 1}`} />
                <figcaption>Lichtbild {index + 1}{photo.title ? ` · ${photo.title}` : ''}</figcaption>
              </figure>
            ))}
          </div>
        </PaperSection>
      )}

      {(linked.length > 0 || investigation.clips.length > 0) && (
        <PaperSection title="Anlagen">
          <ul className="pd-log">
            {investigation.clips.map((clip) => <li key={clip.id}><small>Bodycam-Aufnahme</small><p>{clip.title}</p></li>)}
            {linked.map((item) => <li key={item.id}><small>Verknüpfte Akte</small><p><Link className="paper-link" href={`/investigations/${item.id}`}>{item.caseNumber} · {item.title}</Link></p></li>)}
          </ul>
        </PaperSection>
      )}
    </Paper>
  )
}
