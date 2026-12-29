'use client'

import type { ReactNode } from 'react'

import Link from '@/components/os/kit/app-navigation'
import { Markdown } from '@/components/ui/markdown'
import { INVESTIGATION_PERSON_ROLE_LABELS, type InvestigationPersonRoleKey } from '@/lib/investigations/investigations'
import { profileName, type MdtPersonFile } from '@/lib/mdt/mdt'
import { formatDate } from '@/lib/utils'

import { MdtPersonSections } from './mdt-paper'
import { Paper, PaperSection, PaperTable } from './paper'
import type { InvestigationListItem, Person, PersonLink, Vehicle } from './types'

export type PersonDetail = Person & {
  vehiclesOwned: Vehicle[]
  linksFrom: (PersonLink & { toPerson: Person })[]
  linksTo: (PersonLink & { fromPerson: Person })[]
  investigations: {
    id: string
    role: string
    note: string | null
    investigation: Pick<
      InvestigationListItem,
      'id' | 'caseNumber' | 'title' | 'status' | 'priority' | 'updatedAt'
    >
  }[]
}

const SEX: Record<string, string> = { male: 'Männlich', m: 'Männlich', female: 'Weiblich', f: 'Weiblich' }

export function personTitle(person: PersonDetail | null, mdt: MdtPersonFile | null) {
  if (person) return `${person.firstName} ${person.lastName}`
  const name = mdt?.profile && profileName(mdt.profile)
  return name ? `${name.first} ${name.last}`.trim() : 'Name zensiert'
}

/** Personenakte als Schriftstück: eigene Erkenntnisse und Daten aus dem MDT in einem Blatt. */
export function PersonPaper({ person, mdt, mdtLoading, photo, actions, onOpenCase }: {
  /** `null`: Person steht nur im MDT, hat aber noch keinen eigenen Eintrag. */
  person: PersonDetail | null
  mdt: MdtPersonFile | null
  mdtLoading: boolean
  photo?: ReactNode
  actions?: ReactNode
  onOpenCase: (id: number) => void
}) {
  const profile = mdt?.profile ?? null
  const warrants = profile?.warrants?.filter((warrant) => warrant.active).length ?? profile?.active_warrants ?? 0
  const wanted = person?.wanted || warrants > 0
  const notice = [
    person?.dangerous && 'Als gefährlich eingestuft.',
    warrants > 0 && `${warrants === 1 ? 'Ein aktiver Haftbefehl' : `${warrants} aktive Haftbefehle`} im MDT.`,
    mdt?.matchedBy === 'name' && 'Die MDT-Daten sind nur über den gleichen Namen zugeordnet. Bitte prüfen.',
    mdt?.partial && 'Das MDT antwortet gerade nicht vollständig. Strafakten und Lizenzen fehlen deshalb.',
    mdt?.stale && 'Das MDT ist gerade nicht erreichbar. Gezeigt wird der letzte bekannte Stand.',
  ].filter(Boolean)
  const job = profile?.job

  return (
    <Paper
      kind="Personenakte"
      reference={person?.personNumber ?? 'MDT'}
      title={personTitle(person, mdt)}
      photo={photo}
      meta={[person?.alias && `Alias „${person.alias}“`, profile?.online && 'Gerade in der Stadt'].filter(Boolean).join(' · ')}
      stamp={wanted ? { text: 'Fahndung', tone: 'red' } : null}
      notice={notice.length > 0 && notice.join(' ')}
      actions={actions}
    >
      <PaperSection title="Stammdaten">
        <PaperTable rows={[
          ['Geburtsdatum', (profile?.dateofbirth || person?.dateOfBirth) && formatDate(profile?.dateofbirth ?? person?.dateOfBirth)],
          ['Geschlecht', profile?.sex && (SEX[profile.sex.toLowerCase()] ?? profile.sex)],
          ['Größe', profile?.height && `${profile.height} cm`],
          ['Beruf', person?.occupation || (job && [job.label ?? job.name, job.grade_label].filter(Boolean).join(' · '))],
          ['Dienstnummer', profile?.badge_number],
          ['Organisation', person?.organization],
          ['Rang / Position', person?.rank],
          ['Telefon', person?.phone],
          ['Kennung', profile?.identifier ?? person?.identifier],
        ]} />
      </PaperSection>

      {person && (
        <>
          <PaperSection title="Erkenntnisse des FIB" empty="Noch keine Notizen.">
            {person.notes && <Markdown text={person.notes} />}
          </PaperSection>
          <PaperSection title="Einsatzakten" count={person.investigations.length} empty="Diese Person ist keiner Einsatzakte zugeordnet.">
            {person.investigations.map((link) => (
              <Link key={link.id} href={`/investigations/${link.investigation.id}`} className="a4-link-row">
                <span className="a4-link-no">{link.investigation.caseNumber}</span>
                <span className="a4-link-title">{link.investigation.title}<small>{INVESTIGATION_PERSON_ROLE_LABELS[link.role as InvestigationPersonRoleKey] ?? link.role}</small></span>
                <span aria-hidden>→</span>
              </Link>
            ))}
          </PaperSection>
          {person.vehiclesOwned.length > 0 && (
            <PaperSection title="Fahrzeuge im FIB-Register" count={person.vehiclesOwned.length}>
              <PaperTable rows={person.vehiclesOwned.map((vehicle) => [vehicle.vehicleNumber, [vehicle.plate, vehicle.model, vehicle.stolen && 'gestohlen', vehicle.wanted && 'zur Fahndung'].filter(Boolean).join(' · ')])} />
            </PaperSection>
          )}
        </>
      )}

      {profile
        ? <MdtPersonSections profile={profile} onOpenCase={onOpenCase} />
        : (
          <PaperSection
            title="MDT"
            empty={mdt?.error
              ?? (mdtLoading ? 'Daten aus dem MDT werden geladen …'
                : mdt?.configured === false ? 'Das MDT ist nicht verbunden.' : 'Keine passende Person im MDT gefunden. Mit der richtigen Kennung wird die Akte verknüpft.')}
          />
        )}
    </Paper>
  )
}
