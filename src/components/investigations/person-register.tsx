'use client'

import { useEffect, useMemo, useState } from 'react'
import Link from '@/components/os/kit/app-navigation'
import { useAppSearchParams as useSearchParams } from '@/components/os/kit/app-navigation'
import { usePageAction } from '@/hooks/use-page-action'
import { CrossHitHint, personCrossHitQuery } from '@/components/investigations/cross-hits'
import { AlertTriangle, ArrowLeft, FolderPlus, Link2, Network, Pencil, Plus, Trash2, UserSearch } from 'lucide-react'

import { PageHeader } from '@/components/layout/page-header'
import { UnauthorizedContent } from '@/components/layout/unauthorized-content'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { PageLoader, ListSkeleton } from '@/components/ui/loading'
import { Modal } from '@/components/ui/modal'
import { Textarea } from '@/components/ui/textarea'
import { useAuth } from '@/context/auth-context'
import { useApi } from '@/hooks/use-api'
import { useFetch } from '@/hooks/use-fetch'
import { hasPermission } from '@/lib/permissions'
import { formatDate } from '@/lib/utils'
import { EmptyState } from '@/components/ui/empty-state'
import { FilterBar, SearchInput } from '@/components/ui/filter-bar'
import { ImportCodeDialog } from '@/components/investigations/import-code-dialog'
import { MDT_REFRESH_MS, MdtCasePaper } from '@/components/investigations/mdt-paper'
import { PersonPaper, personTitle, type PersonDetail } from '@/components/investigations/person-paper'
import type { MdtPersonFile, PersonDirectory } from '@/lib/mdt/mdt'
import { PersonLinks } from '@/components/investigations/person-links'
import { PersonPortrait, PersonPortraitField } from './person-portrait'
import { DEFAULT_CROP, type PhotoCrop } from '@/lib/investigations/person-profile'
import { PersonDossiers } from '@/components/investigations/dossiers-workspace'
import { useInvestigationToast } from '@/components/investigations/use-investigation-toast'
import type { Person } from '@/components/investigations/types'
import { useConfirm } from '@/components/ui/confirm-dialog'
import { useUrlState } from '@/hooks/use-url-state'
import { useTrackRecentItem } from '@/hooks/use-recent-items'
import { useDebouncedValue } from '@/hooks/use-debounced-value'

/** Zeilen je „Mehr anzeigen“; mehr als `MAX_ROWS` liefert die API nicht, dann hilft die Suche. */
const PAGE = 60
const MAX_ROWS = 600

const catalogPhotoUrl = (id: string) => `/api/investigations/photos/${id}/image`
/** Neue Fotos kommen aus dem Katalog; `photoUrl` bleibt für Altbestände. */
const personPhoto = (person: { photoId: string | null; photoUrl: string | null }) =>
  person.photoId ? catalogPhotoUrl(person.photoId) : person.photoUrl

type PersonForm = {
  firstName: string
  lastName: string
  alias: string
  occupation: string
  organization: string
  rank: string
  photoCrop: PhotoCrop
  photoUrl: string | null
  identifier: string
  dateOfBirth: string
  phone: string
  photoId: string | null
  notes: string
  wanted: boolean
  dangerous: boolean
}

function formFromPerson(person: PersonDetail): PersonForm {
  return {
    firstName: person.firstName,
    lastName: person.lastName,
    alias: person.alias ?? '',
    occupation: person.occupation ?? '',
    organization: person.organization ?? '',
    rank: person.rank ?? '',
    photoCrop: person.photoCrop ?? { ...DEFAULT_CROP },
    photoUrl: person.photoUrl,
    identifier: person.identifier ?? '',
    // Das native Date-Input akzeptiert ausschließlich `YYYY-MM-DD`.
    dateOfBirth: person.dateOfBirth ? new Date(person.dateOfBirth).toISOString().slice(0, 10) : '',
    phone: person.phone ?? '',
    photoId: person.photoId ?? null,
    notes: person.notes ?? '',
    wanted: person.wanted,
    dangerous: person.dangerous,
  }
}

function emptyForm(): PersonForm {
  return {
    firstName: '',
    lastName: '',
    alias: '',
    occupation: '',
    organization: '',
    rank: '',
    photoCrop: { ...DEFAULT_CROP },
    photoUrl: null,
    identifier: '',
    dateOfBirth: '',
    phone: '',
    photoId: null,
    notes: '',
    wanted: false,
    dangerous: false,
  }
}

export function PersonRegister() {
  const { user } = useAuth()
  const searchParams = useSearchParams()
  const { toastSuccess, toastError } = useInvestigationToast()
  const confirm = useConfirm()
  const { execute, loading: saving } = useApi()

  const canView = hasPermission(user, 'investigations:view')
  const canManage = hasPermission(user, 'investigations:manage')
  const canDelete = hasPermission(user, 'investigations:delete')

  const [search, setSearch] = useUrlState('q', '')
  const debouncedSearch = useDebouncedValue(search)
  const [wantedOnly, setWantedOnly] = useState(false)
  const [limit, setLimit] = useState(PAGE)
  // `null` = Editor geschlossen, sonst der Modus. Anlegen und Bearbeiten teilen
  // sich dasselbe Formular, damit die Felder nicht auseinanderlaufen.
  const [editor, setEditor] = useState<'create' | 'edit' | null>(null)
  const [form, setForm] = useState<PersonForm>(emptyForm)
  /** Geöffnete Personenakte: eigener Eintrag (`id`) oder Person, die nur im MDT steht (`mdt`). */
  const [selected, setSelected] = useState<{ id: string } | { mdt: string } | null>(null)
  const selectedId = selected && 'id' in selected ? selected.id : null
  const selectedMdt = selected && 'mdt' in selected ? selected.mdt : null
  /** Strafakte aus dem MDT, die gerade statt der Personenakte gezeigt wird. */
  const [caseId, setCaseId] = useState<number | null>(null)
  const [importCase, setImportCase] = useState<number | null>(null)
  const open = (next: typeof selected) => { setSelected(next); setCaseId(null) }
  usePageAction(
    'new',
    () => {
      setForm(emptyForm())
      setEditor('create')
    },
    canManage,
  )

  // Erlaubt den Direktsprung aus einer Akte auf eine bestimmte Personenakte.
  useEffect(() => {
    const requested = searchParams.get('person')
    const mdt = searchParams.get('mdt')
    if (requested) setSelected({ id: requested })
    else if (mdt) setSelected({ mdt })
    if (requested || mdt) setCaseId(null)
  }, [searchParams])

  const query = useMemo(() => {
    const params = new URLSearchParams()
    if (debouncedSearch.trim()) params.set('search', debouncedSearch.trim())
    if (wantedOnly) params.set('wanted', 'true')
    if (limit > PAGE) params.set('limit', String(limit))
    const suffix = params.toString()
    return `/api/mdt/persons${suffix ? `?${suffix}` : ''}`
  }, [debouncedSearch, wantedOnly, limit])

  const { data, loading, refetch } = useFetch<PersonDirectory>(canView ? query : null, MDT_REFRESH_MS)
  const { data: detailData, error: detailError, refetch: refetchDetail } = useFetch<PersonDetail>(selectedId ? `/api/persons/${selectedId}` : null)
  const { data: mdtData, loading: mdtLoading, error: mdtError, refetch: refetchMdt } = useFetch<MdtPersonFile>(
    selectedId ? `/api/persons/${selectedId}/mdt` : selectedMdt ? `/api/mdt/person?identifier=${encodeURIComponent(selectedMdt)}` : null,
    MDT_REFRESH_MS,
  )
  // Für Verbindungen zwischen Personen: Auswahl aus den eigenen Akten.
  const { data: localPersons } = useFetch<Person[]>(canManage && selectedId ? '/api/persons' : null)
  // Beim Wechsel liefert useFetch kurz noch die vorige Person.
  const detail = detailData && detailData.id === selectedId ? detailData : null
  const mdt = mdtData && (selectedId ? mdtData.personId === selectedId : mdtData.profile?.identifier === selectedMdt) ? mdtData : null
  useTrackRecentItem(detail ? {
    href: `/investigations/persons?person=${encodeURIComponent(detail.id)}`,
    title: `${detail.firstName} ${detail.lastName}`,
    subtitle: detail.personNumber,
    kind: 'person',
  } : null)

  if (!canView) return <UnauthorizedContent />

  const handleSave = async () => {
    if (!form.firstName.trim() || !form.lastName.trim()) {
      toastError('Name fehlt', 'Vor- und Nachname sind erforderlich.')
      return
    }

    const editing = editor === 'edit' && detail
    try {
      await execute(editing ? `/api/persons/${detail.id}` : '/api/persons', {
        method: editing ? 'PATCH' : 'POST',
        body: JSON.stringify({
          ...form,
          alias: form.alias.trim() || null,
          identifier: form.identifier.trim() || null,
          phone: form.phone.trim() || null,
          photoId: form.photoId,
          notes: form.notes.trim() || null,
          dateOfBirth: form.dateOfBirth ? new Date(form.dateOfBirth).toISOString() : null,
        }),
      })
      toastSuccess(
        editing ? 'Personenakte gespeichert' : 'Person angelegt',
        editing ? 'Die Änderungen wurden übernommen.' : 'Die Personenakte wurde erstellt.',
      )
      setEditor(null)
      setForm(emptyForm())
      await refetch()
      if (editing) await Promise.all([refetchDetail(), refetchMdt()])
    } catch (cause) {
      toastError(
        editing ? 'Speichern fehlgeschlagen' : 'Anlegen fehlgeschlagen',
        cause instanceof Error ? cause.message : 'Unbekannter Fehler',
      )
    }
  }

  const handleDelete = async () => {
    if (!detail) return
    if (
      !(await confirm({
        title: `Personenakte ${detail.personNumber} endgültig löschen?`,
        description: `${detail.firstName} ${detail.lastName} wird mit allen Verknüpfungen aus dem Register entfernt.`,
        tone: 'danger',
      }))
    ) {
      return
    }

    try {
      await execute(`/api/persons/${detail.id}`, { method: 'DELETE' })
      toastSuccess('Personenakte gelöscht', `${detail.personNumber} wurde entfernt.`)
      open(null)
      await refetch()
    } catch (cause) {
      // Die API blockt das Löschen, solange die Person noch an Akten hängt –
      // diese Begründung ist für den Benutzer die eigentliche Information.
      toastError('Löschen fehlgeschlagen', cause instanceof Error ? cause.message : 'Unbekannter Fehler')
    }
  }

  /** Eigenen Eintrag zur MDT-Person anlegen bzw. die Kennung an der vorhandenen Akte speichern. */
  const adopt = async (identifier: string) => {
    try {
      const person = await execute('/api/mdt/person', { method: 'POST', body: JSON.stringify({ identifier }) }) as { id: string; personNumber: string }
      toastSuccess('Personenakte verknüpft', `${person.personNumber} ist mit dem MDT verbunden.`)
      if (person.id === selectedId) await Promise.all([refetchDetail(), refetchMdt()])
      else open({ id: person.id })
      await refetch()
    } catch (cause) {
      toastError('Verknüpfen fehlgeschlagen', cause instanceof Error ? cause.message : 'Unbekannter Fehler')
    }
  }

  const persons = data?.items ?? []
  const mdtProblem = data && (data.configured ? data.error : 'Das MDT ist nicht verbunden (MDT_API_KEY fehlt). Gezeigt werden nur eigene Personenakten.')
  const title = detail || mdt ? personTitle(detail, mdt) : 'Personenakte'

  return (
    <div className="mx-auto max-w-6xl pb-2">

      <PageHeader
        eyebrow="Ermittlungen"
        title="Personenregister"
        description="Alle Personen aus dem MDT zusammen mit den eigenen Erkenntnissen des FIB."
        action={
          canManage ? (
            <Button
              onClick={() => {
                setForm(emptyForm())
                setEditor('create')
              }}
            >
              <Plus className="h-4 w-4" />
              Neue Person
            </Button>
          ) : null
        }
      />

      <FilterBar>
        <SearchInput
          value={search}
          onChange={(value) => { setSearch(value); setLimit(PAGE) }}
          label="Person suchen"
          placeholder="Name, Kennzeichen, Beruf, Organisation oder Registernummer"
        />
        <Checkbox checked={wantedOnly} onCheckedChange={setWantedOnly} label="Nur zur Fahndung" />
      </FilterBar>

      {mdtProblem && <p role="status" className="mb-3 text-[12.5px] text-[#98989d]">{mdtProblem}</p>}
      {data && persons.length > 0 && <p className="mb-2 text-[12px] text-[#98989d]">{data.total.toLocaleString('de-DE')} Personen</p>}

      {loading && !data ? (
        <ListSkeleton rows={6} />
      ) : persons.length === 0 ? (
        <EmptyState
          icon={UserSearch}
          title={search || wantedOnly ? 'Keine Person passt zu diesem Filter.' : 'Noch keine Personen im Register.'}
          hint={
            search || wantedOnly
              ? 'Andere Schreibweise probieren oder den Filter zurücksetzen.'
              : 'Personen aus diesem Register lassen sich in beliebig vielen Einsatzakten verknüpfen.'
          }
          action={
            search || wantedOnly ? (
              <Button variant="outline" onClick={() => { setSearch(''); setWantedOnly(false) }}>
                Filter zurücksetzen
              </Button>
            ) : canManage ? (
              <Button onClick={() => { setForm(emptyForm()); setEditor('create') }}>
                <Plus className="h-4 w-4" />
                Neue Person
              </Button>
            ) : null
          }
        />
      ) : (
        <div className="grid gap-2.5 sm:grid-cols-2">
          {persons.map((person) => (
            <button
              key={person.key}
              type="button"
              onClick={() => open(person.personId ? { id: person.personId } : { mdt: person.key })}
              className="rounded-[12px] border border-[#3a3a3c] bg-[#161617] p-3.5 text-left transition-colors hover:border-[#48484a] hover:bg-[#1c1c1e]"
            >
              <div className="flex items-start gap-4">
                <PersonPortrait src={personPhoto(person)} name={`${person.firstName} ${person.lastName}`} crop={person.photoCrop} size={56} />
                <div className="min-w-0 flex-1">
                  <p className="text-base font-semibold text-white">{person.firstName} {person.lastName}</p>
                  <p className="text-xs text-[#98989d]">{person.personNumber ?? 'Aus dem MDT'}{person.alias ? ` · Alias: ${person.alias}` : ''}</p>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {person.activeWarrants > 0 && <Badge variant="danger">{person.activeWarrants === 1 ? 'Haftbefehl' : `${person.activeWarrants} Haftbefehle`}</Badge>}
                    {person.wanted && <Badge variant="danger">Fahndung</Badge>}
                    {person.dangerous && <Badge variant="warning"><AlertTriangle className="mr-1 h-3 w-3" />Gefährlich</Badge>}
                    {person.online && <Badge variant="success">In der Stadt</Badge>}
                  </div>
                </div>
              </div>
              <dl className="mt-3 grid grid-cols-3 gap-3 border-t border-[#38383a] pt-3 text-sm">
                <div><dt className="text-xs text-[#98989d]">Geburtsdatum</dt><dd className="text-[#e4e4e4]">{person.dateOfBirth ? formatDate(person.dateOfBirth) : 'Nicht erfasst'}</dd></div>
                <div><dt className="text-xs text-[#98989d]">Beruf</dt><dd className="text-[#e4e4e4]">{person.occupation || 'Nicht erfasst'}</dd></div>
                <div><dt className="text-xs text-[#98989d]">Einsatzakten</dt><dd className="text-[#e4e4e4]">{person.investigations}</dd></div>
              </dl>
            </button>
          ))}
        </div>
      )}
      {data && data.total > persons.length && limit < MAX_ROWS && (
        <div className="mt-4 text-center"><Button variant="outline" onClick={() => setLimit(limit + PAGE)}>Mehr anzeigen</Button></div>
      )}

      {/* Personenakte */}
      <Modal
        // Solange der Editor offen ist, tritt die Akte zurück – zwei
        // gestapelte Dialoge würden sich um den Fokus streiten.
        open={Boolean(selected) && editor !== 'edit' && importCase === null}
        onClose={() => open(null)}
        title={caseId ? `Strafakte #${caseId}` : title}
        className="sm:max-w-[980px]"
      >
        {caseId ? (
          <div className="space-y-3">
            <Button variant="ghost" size="sm" onClick={() => setCaseId(null)}><ArrowLeft className="h-3.5 w-3.5" />Zurück zu {title}</Button>
            <MdtCasePaper id={caseId} canImport={canManage} onImport={setImportCase} onOpenCase={setCaseId} onOpenPerson={(identifier) => open({ mdt: identifier })} />
          </div>
        ) : (selectedId ? !detail : !mdt) ? (
          (selectedId ? detailError : mdtError)
            ? <p role="alert" className="py-8 text-center text-sm text-[#98989d]">{selectedId ? detailError : mdtError}</p>
            : <PageLoader />
        ) : (
          <div className="space-y-4">
            <PersonPaper
              person={detail}
              mdt={mdt}
              mdtLoading={mdtLoading}
              onOpenCase={setCaseId}
              photo={detail && personPhoto(detail) ? <PersonPortrait src={personPhoto(detail)} name={title} crop={detail.photoCrop} size={120} /> : undefined}
              actions={
                <>
                  {canManage && mdt?.profile && (!mdt.personId || mdt.matchedBy === 'name') && (
                    <Button size="sm" loading={saving} onClick={() => void adopt(mdt.profile!.identifier)}>
                      {mdt.personId ? <Link2 className="h-3.5 w-3.5" /> : <FolderPlus className="h-3.5 w-3.5" />}
                      {mdt.personId ? 'Zuordnung bestätigen' : 'Eigene Erkenntnisse erfassen'}
                    </Button>
                  )}
                  {!detail && mdt?.personId && <Button size="sm" onClick={() => open({ id: mdt.personId! })}>FIB-Akte öffnen</Button>}
                  {detail && (
                    <Link href={`/investigations/graph?focus=person:${detail.id}`}>
                      <Button variant="outline" size="sm"><Network className="h-3.5 w-3.5" />Netzwerk</Button>
                    </Link>
                  )}
                  {detail && canManage && (
                    <Button variant="outline" size="sm" onClick={() => { setForm(formFromPerson(detail)); setEditor('edit') }}>
                      <Pencil className="h-3.5 w-3.5" />Bearbeiten
                    </Button>
                  )}
                  {detail && canDelete && (
                    <Button variant="danger" size="sm" loading={saving} onClick={handleDelete}><Trash2 className="h-3.5 w-3.5" />Akte löschen</Button>
                  )}
                </>
              }
            />
            {detail && (
              <>
                <PersonDossiers personId={detail.id} />
                <PersonLinks
                  personId={detail.id}
                  linksFrom={detail.linksFrom}
                  linksTo={detail.linksTo}
                  persons={localPersons ?? []}
                  canManage={canManage}
                  onChanged={refetchDetail}
                />
              </>
            )}
          </div>
        )}
      </Modal>

      {canManage && importCase !== null && (
        <ImportCodeDialog open initialCode={String(importCase)} onClose={() => setImportCase(null)} />
      )}

      {/* Person anlegen / bearbeiten */}
      <Modal
        open={editor !== null}
        onClose={() => { if (!saving) setEditor(null) }}
        title={editor === 'edit' ? 'Personenakte bearbeiten' : 'Neue Person'}
        description={
          editor === 'edit' ? detail?.personNumber : 'Die Personenaktennummer wird automatisch vergeben.'
        }
        size="lg"
      >
        <div className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Input
              label="Vorname"
              value={form.firstName}
              onChange={(event) => setForm((prev) => ({ ...prev, firstName: event.target.value }))}
            />
            <Input
              label="Nachname"
              value={form.lastName}
              onChange={(event) => setForm((prev) => ({ ...prev, lastName: event.target.value }))}
            />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Input
              label="Alias"
              value={form.alias}
              onChange={(event) => setForm((prev) => ({ ...prev, alias: event.target.value }))}
            />
            <Input
              label="Kennung im MDT"
              value={form.identifier}
              onChange={(event) => setForm((prev) => ({ ...prev, identifier: event.target.value }))}
            />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Input
              label="Geburtsdatum"
              type="date"
              value={form.dateOfBirth}
              onChange={(event) => setForm((prev) => ({ ...prev, dateOfBirth: event.target.value }))}
            />
            <Input
              label="Telefon"
              value={form.phone}
              onChange={(event) => setForm((prev) => ({ ...prev, phone: event.target.value }))}
            />
          </div>
          {editor === 'create' && <CrossHitHint query={personCrossHitQuery(form)} />}
          <fieldset className="space-y-4 rounded-xl border border-[#38383a] p-4">
            <legend className="px-2 text-sm font-semibold text-white">Beruf und Zugehörigkeit</legend>
            <p className="text-xs text-[#98989d]">Rang oder Position innerhalb der Organisation. Die Rolle als Zeuge oder Verdächtiger wird pro Ermittlung vergeben.</p>
            <Input label="Beruf / Tätigkeit" maxLength={120} value={form.occupation} onChange={e => setForm(prev => ({ ...prev, occupation: e.target.value }))} placeholder="z. B. Mechaniker" />
            <div className="grid gap-4 sm:grid-cols-2">
              <Input label="Organisation / Arbeitgeber" maxLength={120} value={form.organization} onChange={e => setForm(prev => ({ ...prev, organization: e.target.value }))} />
              <Input label="Rang / Position" maxLength={120} value={form.rank} onChange={e => setForm(prev => ({ ...prev, rank: e.target.value }))} placeholder="z. B. Werkstattleiter" />
            </div>
          </fieldset>
          <PersonPortraitField value={form.photoId ? catalogPhotoUrl(form.photoId) : form.photoUrl} crop={form.photoCrop} onPhoto={photo => setForm(prev => ({ ...prev, photoId: photo?.id ?? null, photoUrl: null, photoCrop: { ...DEFAULT_CROP } }))} onCrop={photoCrop => setForm(prev => ({ ...prev, photoCrop }))} />
          <Textarea
            label="Notizen"
            value={form.notes}
            onChange={(event) => setForm((prev) => ({ ...prev, notes: event.target.value }))}
            rows={4}
          />
          <div className="flex flex-wrap gap-4">
            <Checkbox
              checked={form.wanted}
              onCheckedChange={(checked) => setForm((prev) => ({ ...prev, wanted: checked }))}
              label="Zur Fahndung ausgeschrieben"
            />
            <Checkbox
              checked={form.dangerous}
              onCheckedChange={(checked) => setForm((prev) => ({ ...prev, dangerous: checked }))}
              label="Als gefährlich eingestuft"
            />
          </div>

          <div className="flex justify-end gap-2 pt-1">
            <Button variant="ghost" disabled={saving} onClick={() => setEditor(null)}>
              Abbrechen
            </Button>
            <Button onClick={handleSave} loading={saving}>
              {editor === 'edit' ? 'Änderungen speichern' : 'Person anlegen'}
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  )
}
