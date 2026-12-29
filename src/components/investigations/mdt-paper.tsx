'use client'

import Link from '@/components/os/kit/app-navigation'
import { Button } from '@/components/ui/button'
import { PageLoader } from '@/components/ui/loading'
import { Markdown } from '@/components/ui/markdown'
import { useFetch } from '@/hooks/use-fetch'
import type { MdtCase, MdtCaseFull, MdtProfileFull, MdtRef, MdtTotals } from '@/lib/mdt/mdt'
import { formatDate, formatDateTime } from '@/lib/utils'

import { Paper, PaperSection, PaperTable } from './paper'

/** MDT-Daten ändern sich selten; öfter als alle 5 Minuten hat der Mirror nichts Neues. */
export const MDT_REFRESH_MS = 5 * 60_000

const UNAVAILABLE = 'Vom MDT gerade nicht abrufbar oder für unseren Zugang nicht freigegeben.'
const money = (value: number) => `${value.toLocaleString('de-DE')} $`
const refName = (ref: MdtRef | null) => ref?.name ?? (ref ? 'Zensiert' : 'Unbekannt')
const caseTitle = (item: Pick<MdtCase, 'title' | 'is_test'>) => `${item.is_test ? '[Testakte] ' : ''}${item.title ?? 'Titel zensiert'}`
const webUrl = (url: string) => (/^https?:\/\//i.test(url) ? url : null)
const isImage = (url: string) => /\.(png|jpe?g|webp|gif)(\?|$)/i.test(url)
const paragraph = (value: string | null) => (value ? `§${value.replace(/^§\s*/, '')} ` : '')

export function penalty(totals: Pick<MdtTotals, 'fine' | 'jail_time'>) {
  return [totals.fine ? money(totals.fine) : '', totals.jail_time ? `${totals.jail_time} Mo. Haft` : ''].filter(Boolean).join(', ')
}

function CaseRows({ cases, identifier, onOpen }: { cases: MdtCase[]; identifier: string; onOpen: (id: number) => void }) {
  return cases.map((item) => {
    const own = item.criminals.find((criminal) => criminal.identifier === identifier)
    const offenses = own?.offenses?.map((offense) => offense.name).join(', ')
    return (
      <button key={item.id} type="button" className="a4-link-row" onClick={() => onOpen(item.id)}>
        <span className="a4-link-no">#{item.id}</span>
        <span className="a4-link-title">
          {caseTitle(item)}
          <small>{[formatDate(item.incident.date ?? item.created_at), item.department, item.status, own && penalty(own.totals)].filter(Boolean).join(' · ')}</small>
          {offenses && <small>{offenses}</small>}
        </span>
        <span aria-hidden>→</span>
      </button>
    )
  })
}

/** Rubriken einer Person aus dem MDT: Haftbefehle, Strafakten, Vergehen, Fahrzeuge, Lizenzen. */
export function MdtPersonSections({ profile, onOpenCase }: { profile: MdtProfileFull; onOpenCase: (id: number) => void }) {
  const warrants = profile.warrants && [...profile.warrants].sort((a, b) => Number(b.active) - Number(a.active))
  const cases = profile.cases
  const licenses = profile.licenses
  return (
    <>
      <PaperSection title="Haftbefehle" count={warrants?.length} empty={warrants ? 'Keine Haftbefehle im MDT.' : UNAVAILABLE}>
        {warrants && (
          <ul className="pd-log">
            {warrants.map((warrant) => (
              <li key={warrant.id} data-tone={warrant.active ? 'red' : 'muted'}>
                <small>{formatDate(warrant.created_at)} · {warrant.active ? 'Aktiv' : 'Erledigt'} · Priorität {warrant.priority} · {refName(warrant.created_by)}</small>
                <p><strong>{warrant.type}</strong> ({warrant.status})</p>
                {warrant.description && <Markdown text={warrant.description} />}
              </li>
            ))}
          </ul>
        )}
      </PaperSection>

      <PaperSection title="Strafakten" count={cases?.as_criminal.length} empty={cases ? 'Keine Strafakten im MDT.' : UNAVAILABLE}>
        {cases && <CaseRows cases={cases.as_criminal} identifier={profile.identifier} onOpen={onOpenCase} />}
      </PaperSection>
      {cases && cases.as_officer.length + cases.as_trainer.length > 0 && (
        <details>
          <summary>Als Beamter beteiligt ({cases.as_officer.length + cases.as_trainer.length})</summary>
          <CaseRows cases={[...cases.as_officer, ...cases.as_trainer]} identifier={profile.identifier} onOpen={onOpenCase} />
        </details>
      )}

      {profile.offenses && profile.offenses.length > 0 && (
        <PaperSection title="Vergehen" count={profile.totals?.offenses ?? profile.offenses.length}>
          <ul className="pd-log">
            {profile.offenses.map((offense) => <li key={offense.id}><p>{offense.times} × {paragraph(offense.paragraph)}{offense.name}</p>{offense.last_at && <small>Zuletzt am {formatDate(offense.last_at)}</small>}</li>)}
          </ul>
          {profile.totals && <p className="pd-hint">Insgesamt {penalty(profile.totals) || 'ohne Geld- oder Haftstrafe'}</p>}
        </PaperSection>
      )}

      <PaperSection title="Fahrzeuge" count={profile.vehicles?.length} empty={profile.vehicles ? 'Keine Fahrzeuge auf diese Person zugelassen.' : UNAVAILABLE}>
        {profile.vehicles && (
          <PaperTable rows={profile.vehicles.map((vehicle) => [vehicle.plate, (
            <>
              {vehicle.model_label ?? vehicle.model ?? 'Unbekanntes Modell'}
              {vehicle.wanted?.active && <strong> · Zur Fahndung ausgeschrieben{vehicle.wanted.reason ? `: ${vehicle.wanted.reason}` : ''}</strong>}
            </>
          )])} />
        )}
      </PaperSection>

      <PaperSection title="Lizenzen" count={licenses?.length} empty={licenses ? 'Keine Lizenzen eingetragen.' : UNAVAILABLE}>
        {licenses && <PaperTable rows={licenses.map((license) => [license.label ?? license.type, license.blocked ? <strong>Gesperrt</strong> : 'Gültig'])} />}
      </PaperSection>
      {profile.license_actions && profile.license_actions.length > 0 && (
        <ul className="pd-log">
          {profile.license_actions.map((action) => (
            <li key={action.id} data-tone={action.active ? 'red' : 'muted'}>
              <small>{formatDate(action.created_at)}{action.expires_at ? ` · bis ${formatDate(action.expires_at)}` : ''} · {action.active ? 'Aktiv' : 'Erledigt'}</small>
              <p>{action.license_label ?? action.license}: {action.action}{action.reason ? ` · ${action.reason}` : ''}</p>
            </li>
          ))}
        </ul>
      )}

      {profile.confiscations && profile.confiscations.length > 0 && (
        <PaperSection title="Beschlagnahmungen" count={profile.confiscations.length}>
          <ul className="pd-log">
            {profile.confiscations.map((item) => (
              <li key={item.id}><small>{formatDateTime(item.created_at)} · {refName(item.officer)} · {item.outcome}</small><p>{item.amount} × {item.label}{item.serial ? ` · Seriennummer ${item.serial}` : ''}</p></li>
            ))}
          </ul>
        </PaperSection>
      )}

      {profile.notes && profile.notes.length > 0 && (
        <PaperSection title="Notizen im MDT" count={profile.notes.length}>
          <ul className="pd-log">{profile.notes.map((note) => <li key={note.id}><small>{formatDateTime(note.created_at)} · {refName(note.author)}</small><Markdown text={note.note} /></li>)}</ul>
        </PaperSection>
      )}
    </>
  )
}

/** Eine Strafakte aus dem MDT als Schriftstück. */
export function MdtCasePaper({ id, canImport, onImport, onOpenCase, onOpenPerson }: {
  id: number
  canImport: boolean
  onImport: (id: number) => void
  onOpenCase: (id: number) => void
  onOpenPerson: (identifier: string) => void
}) {
  const { data, error } = useFetch<{ file: MdtCaseFull; families: { id: string; title: string }[]; imported: { id: string; caseNumber: string } | null }>(`/api/mdt/cases/${id}`, MDT_REFRESH_MS)
  // Beim Wechsel der Akte liefert useFetch kurz noch die vorige.
  const file = data?.file.id === id ? data.file : null
  if (!file) return error ? <p role="alert" className="py-8 text-center text-sm text-[#98989d]">{error}</p> : <PageLoader />

  const person = (ref: MdtRef) => ref.identifier && ref.name
    ? <button type="button" className="paper-link" onClick={() => onOpenPerson(ref.identifier!)}>{ref.name}</button>
    : refName(ref)
  const names = (refs: MdtRef[]) => refs.map(refName).join(', ')
  return (
    <Paper
      kind={file.department === 'FIB' ? 'Einsatzakte' : 'MDT-Strafakte'}
      reference={`#${file.id}`}
      title={caseTitle(file)}
      meta={`Angelegt am ${formatDateTime(file.created_at)}${file.created_by ? ` von ${refName(file.created_by)}` : ''}`}
      stamp={file.status ? { text: file.status, tone: file.finalized ? 'green' : 'amber' } : null}
      actions={data?.imported
        ? <Link href={`/investigations/${data.imported.id}`}><Button size="sm">Einsatzakte {data.imported.caseNumber} öffnen</Button></Link>
        : canImport && <Button size="sm" onClick={() => onImport(id)}>Als Einsatzakte übernehmen</Button>}
    >
      <PaperSection title="Aktendaten">
        <PaperTable rows={[
          ['Behörde', file.department],
          ['Tatzeit', file.incident.date && `${formatDate(file.incident.date)}${file.incident.time ? `, ${file.incident.time.slice(0, 5)} Uhr` : ''}`],
          ['Tatort (PLZ)', file.incident.postal_code],
          ['Zugehörigkeit', file.affiliation && <>
            {file.affiliation}
            {data?.families.map((family) => <span key={family.id}> · <Link className="paper-link" href={`/investigations/dossiers?id=${family.id}`}>Familienakte {family.title}</Link></span>)}
          </>],
          ['Beamte', names(file.officers)],
          ['Ausbilder', names(file.trainers)],
          ['Strafmaß gesamt', penalty(file.totals)],
        ]} />
      </PaperSection>
      <PaperSection title="Beschuldigte" count={file.criminals.length} empty="Keine Beschuldigten eingetragen.">
        <ul className="pd-log">
          {file.criminals.map((criminal, index) => (
            <li key={criminal.identifier ?? index} data-tone="red">
              <p>{person(criminal)}</p>
              {criminal.offenses?.map((offense) => <p key={offense.id}><small>{paragraph(offense.paragraph)}{offense.name}{penalty(offense) && ` (${penalty(offense)})`}</small></p>)}
            </li>
          ))}
        </ul>
      </PaperSection>
      {file.civilians.length > 0 && <PaperSection title="Zivilisten" count={file.civilians.length}><ul className="pd-log">{file.civilians.map((civilian, index) => <li key={civilian.identifier ?? index}><p>{person(civilian)}</p></li>)}</ul></PaperSection>}
      {file.warrants.length > 0 && <PaperSection title="Haftbefehle" count={file.warrants.length}><ul className="pd-log">{file.warrants.map((warrant) => <li key={warrant.id} data-tone="red"><p>{warrant.type} ({warrant.status}) · {refName(warrant.person)}</p></li>)}</ul></PaperSection>}
      {file.vehicles.length > 0 && <PaperSection title="Fahrzeuge" count={file.vehicles.length}><PaperTable rows={file.vehicles.map((vehicle) => [vehicle.plate, `${vehicle.model_label ?? vehicle.model ?? 'Unbekanntes Modell'}${vehicle.owner ? ` · Halter: ${refName(vehicle.owner)}` : ''}`])} /></PaperSection>}
      {file.items.length > 0 && <PaperSection title="Gegenstände" count={file.items.length}><ul className="pd-log">{file.items.map((item) => <li key={item.id}><p>{item.amount} × {item.label ?? item.item}{item.returned ? ' (zurückgegeben)' : ''}</p></li>)}</ul></PaperSection>}
      {file.evidence.length > 0 && (
        <PaperSection title="Beweise" count={file.evidence.length}>
          <div className="paper-photos">
            {file.evidence.map((item) => {
              const url = webUrl(item.url)
              return (
                <figure key={item.id} className="a4-photo">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  {url && isImage(url) && <a href={url} target="_blank" rel="noopener noreferrer"><img src={url} alt={item.description || `Beweis ${item.id}`} loading="lazy" referrerPolicy="no-referrer" /></a>}
                  <figcaption>
                    {item.description || `Beweis ${item.id}`}{item.street ? ` · ${item.street}` : ''}{item.added_by ? ` · ${refName(item.added_by)}` : ''}
                    {url && !isImage(url) && <> · <a className="paper-link" href={url} target="_blank" rel="noopener noreferrer">Öffnen</a></>}
                  </figcaption>
                </figure>
              )
            })}
          </div>
        </PaperSection>
      )}
      {file.linked_cases.length > 0 && (
        <PaperSection title="Verknüpfte Strafakten" count={file.linked_cases.length}>
          {file.linked_cases.map((item) => <button key={item.id} type="button" className="a4-link-row" onClick={() => onOpenCase(item.id)}><span className="a4-link-no">#{item.id}</span><span className="a4-link-title">{item.title ?? 'Titel zensiert'}</span><span aria-hidden>→</span></button>)}
        </PaperSection>
      )}
    </Paper>
  )
}
