'use client'

import { useEffect, useMemo, useState } from 'react'
import { useAppSearchParams as useSearchParams } from '@/components/os/kit/app-navigation'
import Link from '@/components/os/kit/app-navigation'
import Image from 'next/image'
import { Car, Network, Pencil, Plus, Trash2 } from 'lucide-react'

import { PageHeader } from '@/components/layout/page-header'
import { UnauthorizedContent } from '@/components/layout/unauthorized-content'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { PageLoader, ListSkeleton } from '@/components/ui/loading'
import { Modal } from '@/components/ui/modal'
import { EmptyState } from '@/components/ui/empty-state'
import { FilterBar, SearchInput } from '@/components/ui/filter-bar'
import { useAuth } from '@/context/auth-context'
import { useApi } from '@/hooks/use-api'
import { useFetch } from '@/hooks/use-fetch'
import { hasPermission } from '@/lib/permissions'
import { PriorityBadge, StatusBadge } from '@/components/investigations/investigation-badges'
import { useInvestigationMutation } from '@/components/investigations/use-investigation-mutation'
import { useInvestigationToast } from '@/components/investigations/use-investigation-toast'
import { vehicleLabel } from '@/components/investigations/investigation-vehicles'
import {
  VehicleFormFields,
  emptyVehicleForm,
  vehicleFormFrom,
  vehicleFormIsComplete,
  type VehicleForm,
} from '@/components/investigations/vehicle-form'

const catalogPhotoUrl = (id: string) => `/api/investigations/photos/${id}/image`
import type {
  InvestigationListItem,
  Person,
  Vehicle,
} from '@/components/investigations/types'
import type { VehicleDirectory } from '@/lib/mdt/mdt'
import { useUrlState } from '@/hooks/use-url-state'
import { useDebouncedValue } from '@/hooks/use-debounced-value'
import { usePageAction } from '@/hooks/use-page-action'
import { CrossHitHint, vehicleCrossHitQuery } from '@/components/investigations/cross-hits'

type VehicleDetail = Vehicle & {
  investigations: {
    id: string
    note: string | null
    investigation: Pick<
      InvestigationListItem,
      'id' | 'caseNumber' | 'title' | 'status' | 'priority' | 'updatedAt'
    >
  }[]
}

type CardVehicle = Pick<Vehicle, 'plate' | 'model' | 'color' | 'vehicleNumber' | 'photoId' | 'stolen' | 'wanted'>
  & Partial<Pick<Vehicle, 'ownerPerson' | '_count'>> & { /** Name des Halters laut MDT. */ owner?: string | null }

function VehicleCard({ vehicle, onOpen, disabled }: { vehicle: CardVehicle; onOpen: () => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      onClick={onOpen} disabled={disabled}
      className="rounded-[12px] border border-[#3a3a3c] bg-[#161617] p-3.5 text-left transition-colors hover:border-[#48484a] hover:bg-[#1c1c1e]"
    >
      <div className="flex items-start gap-4">
        <div className="relative flex h-20 w-28 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-[#2c2c2e]">
          {vehicle.photoId ? <Image unoptimized src={catalogPhotoUrl(vehicle.photoId)} alt={`Fahrzeug ${vehicle.plate || vehicle.model || vehicle.vehicleNumber}`} fill sizes="112px" className="object-cover" /> : <Car className="h-8 w-8 text-[#98989d]" />}
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-xs text-[#98989d]">Kennzeichen</p>
          <p className="break-words text-lg font-semibold text-white">{vehicle.plate || 'Nicht erfasst'}</p>
          <p className="text-xs text-[#98989d]">{vehicle.vehicleNumber}</p>
          <div className="mt-2 flex flex-wrap gap-2">{vehicle.stolen && <Badge variant="danger">Gestohlen</Badge>}{vehicle.wanted && <Badge variant="warning">Fahndung</Badge>}{!vehicle.stolen && !vehicle.wanted && <span className="text-xs text-[#98989d]">Keine Warnhinweise erfasst</span>}</div>
        </div>
      </div>
      <dl className="mt-4 grid grid-cols-2 gap-3 border-t border-[#38383a] pt-3 text-sm">
        <div><dt className="text-xs text-[#98989d]">Modell</dt><dd className="text-[#e4e4e4]">{vehicle.model || 'Nicht erfasst'}</dd></div>
        <div><dt className="text-xs text-[#98989d]">Farbe</dt><dd className="text-[#e4e4e4]">{vehicle.color || 'Nicht erfasst'}</dd></div>
        <div><dt className="text-xs text-[#98989d]">Halter</dt><dd className="text-[#e4e4e4]">{vehicle.ownerPerson ? `${vehicle.ownerPerson.firstName} ${vehicle.ownerPerson.lastName}` : vehicle.owner ?? 'Unbekannt'}</dd></div>
        <div><dt className="text-xs text-[#98989d]">Verknüpfte Ermittlungen</dt><dd className="text-[#e4e4e4]">{vehicle._count?.investigations ?? 0}</dd></div>
      </dl>
    </button>
  )
}

export function VehicleRegister() {
  const { user } = useAuth()

  const canView = hasPermission(user, 'investigations:view')
  const canManage = hasPermission(user, 'investigations:manage')
  const canDelete = hasPermission(user, 'investigations:delete')

  const [search, setSearch] = useUrlState('q', '')
  const debouncedSearch = useDebouncedValue(search)
  const [flaggedOnly, setFlaggedOnly] = useState(false)
  const [createOpen, setCreateOpen] = useState(false)
  const [form, setForm] = useState<VehicleForm>(emptyVehicleForm)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  /** Gefüllt, solange die geöffnete Fahrzeugakte bearbeitet wird. */
  const [edit, setEdit] = useState<VehicleForm | null>(null)
  const [deleting, setDeleting] = useState(false)
  const searchParams = useSearchParams()

  // Direktsprung auf eine Fahrzeugakte, z. B. aus dem Hinweis „Bereits erfasst“.
  useEffect(() => {
    const requested = searchParams.get('vehicle')
    if (requested) setSelectedId(requested)
  }, [searchParams])
  usePageAction(
    'new',
    () => {
      setForm(emptyVehicleForm())
      setCreateOpen(true)
    },
    canManage,
  )

  const query = useMemo(() => {
    const params = new URLSearchParams()
    if (debouncedSearch.trim()) params.set('search', debouncedSearch.trim())
    if (flaggedOnly) params.set('flagged', 'true')
    const suffix = params.toString()
    return suffix ? `?${suffix}` : ''
  }, [debouncedSearch, flaggedOnly])

  const { data, loading, refetch } = useFetch<Vehicle[]>(canView ? `/api/vehicles${query}` : null)
  const { data: mdt, loading: mdtLoading, error: mdtError, refetch: refetchMdt } = useFetch<VehicleDirectory>(canView ? `/api/mdt/vehicles${query}` : null)
  // Das Halterfeld braucht die Personenliste in beiden Modalen.
  const { data: persons } = useFetch<Person[]>((createOpen || edit) && canManage ? '/api/persons' : null)
  const {
    data: detail,
    loading: detailLoading,
    refetch: refetchDetail,
  } = useFetch<VehicleDetail>(selectedId ? `/api/vehicles/${selectedId}` : null)
  const { mutate, saving: mutating } = useInvestigationMutation(refetch)
  const { execute, loading: opening } = useApi()
  const { toastError } = useInvestigationToast()
  const saving = mutating || opening

  if (!canView) return <UnauthorizedContent />

  const closeDetail = () => {
    setSelectedId(null)
    setEdit(null)
    setDeleting(false)
  }

  const handleCreate = async () => {
    const ok = await mutate('/api/vehicles', {
      body: { ...form, ownerPersonId: form.ownerPersonId || null },
      successTitle: 'Fahrzeug erfasst',
      errorTitle: 'Anlegen fehlgeschlagen',
    })
    if (ok) {
      setForm(emptyVehicleForm())
      setCreateOpen(false)
    }
  }

  /** Die Akte eines MDT-Fahrzeugs entsteht beim ersten Öffnen: 30.000 Datensätze auf Vorrat würden jede Liste ausbremsen. */
  const handleOpenMdt = async (plate: string) => {
    try {
      const { id } = await execute('/api/mdt/vehicles', { method: 'POST', body: JSON.stringify({ plate }) }) as { id: string }
      setSelectedId(id)
      await Promise.all([refetch(), refetchMdt()])
    } catch (cause) {
      toastError('Fahrzeugakte konnte nicht geöffnet werden', cause instanceof Error ? cause.message : 'Unbekannter Fehler')
    }
  }

  const handleUpdate = async () => {
    if (!detail || !edit) return
    const ok = await mutate(`/api/vehicles/${detail.id}`, {
      method: 'PATCH',
      body: { ...edit, ownerPersonId: edit.ownerPersonId || null },
      successTitle: 'Fahrzeugakte gespeichert',
      errorTitle: 'Speichern fehlgeschlagen',
    })
    if (ok) {
      setEdit(null)
      await refetchDetail()
    }
  }

  const handleDelete = async () => {
    if (!detail) return
    const ok = await mutate(`/api/vehicles/${detail.id}`, {
      method: 'DELETE',
      successTitle: 'Fahrzeug gelöscht',
      errorTitle: 'Löschen fehlgeschlagen',
    })
    if (ok) closeDetail()
  }

  const vehicles = data ?? []
  const mdtVehicles = (mdt?.items ?? []).filter((vehicle) => !vehicle.vehicleId)
  const mdtProblem = mdtError || mdt?.error

  return (
    <div className="mx-auto max-w-6xl pb-2">

      <PageHeader
        eyebrow="Ermittlungen"
        title="Fahrzeugregister"
        description="Fallübergreifende Fahrzeugakten mit Halter, Fahndungsstatus und beteiligten Ermittlungen."
        action={
          canManage ? (
            <Button onClick={() => setCreateOpen(true)}>
              <Plus className="h-4 w-4" />
              Neues Fahrzeug
            </Button>
          ) : null
        }
      />

      <FilterBar>
        <SearchInput
          value={search}
          onChange={setSearch}
          label="Fahrzeug suchen"
          placeholder="Kennzeichen, Modell, Halter oder FZG-Nummer"
        />
        <Checkbox
          checked={flaggedOnly}
          onCheckedChange={setFlaggedOnly}
          label="Nur Fahndung / gestohlen"
        />
      </FilterBar>

      {(loading && !data) || (mdtLoading && !mdt) ? (
        <ListSkeleton rows={6} />
      ) : vehicles.length + mdtVehicles.length === 0 ? (
        <EmptyState
          icon={Car}
          title={search || flaggedOnly ? 'Kein Fahrzeug passt zu diesem Filter.' : 'Noch keine Fahrzeuge im Register.'}
          hint={
            search || flaggedOnly
              ? 'Andere Schreibweise probieren oder den Filter zurücksetzen.'
              : 'Fahrzeugakten lassen sich an Einsatzakten und Familienakten hängen.'
          }
          action={
            search || flaggedOnly ? (
              <Button variant="outline" onClick={() => { setSearch(''); setFlaggedOnly(false) }}>
                Filter zurücksetzen
              </Button>
            ) : null
          }
        />
      ) : (
        <div className="grid gap-2.5 sm:grid-cols-2">
          {vehicles.map((vehicle) => (
            <VehicleCard key={vehicle.id} vehicle={vehicle} onOpen={() => setSelectedId(vehicle.id)} />
          ))}
          {mdtVehicles.map((vehicle) => (
            <VehicleCard
              key={vehicle.plate}
              disabled={saving}
              onOpen={() => handleOpenMdt(vehicle.plate)}
              vehicle={{
                plate: vehicle.plate, model: vehicle.model_label ?? vehicle.model, color: null, vehicleNumber: 'MDT', photoId: null, stolen: false,
                wanted: vehicle.wanted?.active ?? false, owner: vehicle.owner?.name,
              }}
            />
          ))}
        </div>
      )}
      {mdtProblem && <p role="alert" className="mt-3 text-[12.5px] text-[#98989d]">Fahrzeuge aus dem MDT fehlen gerade: {mdtProblem}</p>}
      {mdt && mdt.total > mdt.items.length && <p className="mt-3 text-[12px] text-[#98989d]">Das MDT kennt {mdt.total.toLocaleString('de-DE')} passende Fahrzeuge. Suche eingrenzen, um weitere zu sehen.</p>}

      {/* Fahrzeugakte */}
      <Modal
        open={Boolean(selectedId)}
        onClose={saving ? () => {} : closeDetail}
        title={detail ? vehicleLabel(detail) : 'Fahrzeugakte'}
        description={detail?.vehicleNumber}
        size="lg"
      >
        {detailLoading || !detail ? (
          <PageLoader />
        ) : edit ? (
          <div className="space-y-4">
            <VehicleFormFields form={edit} persons={persons ?? []} onChange={setEdit} />
            <div className="flex justify-end gap-2 pt-1">
              <Button variant="ghost" disabled={saving} onClick={() => setEdit(null)}>
                Abbrechen
              </Button>
              <Button onClick={handleUpdate} loading={saving} disabled={!vehicleFormIsComplete(edit)}>
                Änderungen speichern
              </Button>
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap gap-2">
                {detail.stolen && <Badge variant="danger">Als gestohlen gemeldet</Badge>}
                {detail.wanted && <Badge variant="warning">Zur Fahndung ausgeschrieben</Badge>}
              </div>
              <div className="flex flex-wrap gap-2">
                <Link href={`/investigations/graph?focus=vehicle:${detail.id}`}>
                  <Button variant="outline" size="sm">
                    <Network className="h-3.5 w-3.5" />
                    Netzwerk
                  </Button>
                </Link>
                {canManage && (
                  <>
                    <Button variant="outline" size="sm" onClick={() => setEdit(vehicleFormFrom(detail))}>
                      <Pencil className="h-3.5 w-3.5" />
                      Akte bearbeiten
                    </Button>
                    {canDelete && (
                      <Button variant="ghost" size="sm" onClick={() => setDeleting(true)}>
                        <Trash2 className="h-3.5 w-3.5" />
                        Löschen
                      </Button>
                    )}
                  </>
                )}
              </div>
            </div>

            {detail.photoId && (
              <Image
                unoptimized
                src={catalogPhotoUrl(detail.photoId)}
                alt={vehicleLabel(detail)}
                width={1000}
                height={560}
                className="max-h-72 w-full rounded-lg object-contain"
              />
            )}

            <dl className="grid gap-x-6 gap-y-2 text-[12.5px] sm:grid-cols-2">
              {detail.plate && (
                <div>
                  <dt className="text-[#8e8e93]">Kennzeichen</dt>
                  <dd className="font-mono text-[#e4e4e4]">{detail.plate}</dd>
                </div>
              )}
              {detail.model && (
                <div>
                  <dt className="text-[#8e8e93]">Modell</dt>
                  <dd className="text-[#e4e4e4]">{detail.model}</dd>
                </div>
              )}
              {detail.color && (
                <div>
                  <dt className="text-[#8e8e93]">Farbe</dt>
                  <dd className="text-[#e4e4e4]">{detail.color}</dd>
                </div>
              )}
              <div>
                <dt className="text-[#8e8e93]">Halter</dt>
                <dd className="text-[#e4e4e4]">
                  {detail.ownerPerson ? (
                    <Link
                      href={`/investigations/persons?person=${detail.ownerPerson.id}`}
                      className="text-[#c4b5fd] hover:underline"
                    >
                      {detail.ownerPerson.firstName} {detail.ownerPerson.lastName}
                    </Link>
                  ) : (
                    'Unbekannt'
                  )}
                </dd>
              </div>
            </dl>

            {detail.notes && (
              <div>
                <p className="mb-1 text-[12px] font-medium text-[#98989d]">Notizen</p>
                <p className="whitespace-pre-wrap text-[12.5px] leading-relaxed text-[#c7c7cc]">
                  {detail.notes}
                </p>
              </div>
            )}

            <div>
              <p className="mb-2 text-[12px] font-medium text-[#98989d]">
                Ermittlungen ({detail.investigations.length})
              </p>
              {detail.investigations.length === 0 ? (
                <p className="text-[12.5px] text-[#8e8e93]">Keiner Akte zugeordnet.</p>
              ) : (
                <ul className="space-y-2">
                  {detail.investigations.map((link) => (
                    <li key={link.id}>
                      <Link
                        href={`/investigations/${link.investigation.id}`}
                        className="block rounded-[9px] border border-[#2c2c2e] bg-[#161617] p-2.5 transition-colors hover:border-[#48484a]"
                      >
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-[11.5px] text-[#d4af37]">
                            {link.investigation.caseNumber}
                          </span>
                          <StatusBadge status={link.investigation.status} />
                          <PriorityBadge priority={link.investigation.priority} />
                        </div>
                        <p className="mt-1 text-[13px] text-white">{link.investigation.title}</p>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        )}
      </Modal>

      {/* Fahrzeug löschen */}
      <Modal
        open={deleting}
        onClose={saving ? () => {} : () => setDeleting(false)}
        title="Fahrzeugakte löschen"
      >
        <div className="space-y-4">
          <p className="text-[13px] text-[#c7c7cc]">
            „{detail ? vehicleLabel(detail) : 'Fahrzeug'}“ endgültig löschen? Fahrzeuge, die noch an einer
            Akte hängen, lassen sich nicht löschen – dort zuerst die Verknüpfung lösen.
          </p>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" disabled={saving} onClick={() => setDeleting(false)}>
              Abbrechen
            </Button>
            <Button variant="danger" loading={saving} onClick={handleDelete}>
              Löschen
            </Button>
          </div>
        </div>
      </Modal>

      {/* Fahrzeug anlegen */}
      <Modal
        open={createOpen}
        onClose={saving ? () => {} : () => setCreateOpen(false)}
        title="Neues Fahrzeug"
        description="Kennzeichen oder Modell genügt; die Registernummer wird automatisch vergeben."
        size="lg"
      >
        <div className="space-y-4">
          <VehicleFormFields form={form} persons={persons ?? []} onChange={setForm} />
          <CrossHitHint query={vehicleCrossHitQuery(form.plate)} />
          <div className="flex justify-end gap-2 pt-1">
            <Button variant="ghost" disabled={saving} onClick={() => setCreateOpen(false)}>
              Abbrechen
            </Button>
            <Button onClick={handleCreate} loading={saving} disabled={!vehicleFormIsComplete(form)}>
              Fahrzeug anlegen
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  )
}
