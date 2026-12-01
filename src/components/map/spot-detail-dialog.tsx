'use client'

import { useAuth } from '@/context/auth-context'
import { hasPermission } from '@/lib/permissions'
import { FamilyDossierField } from '@/components/leadership/family-dossier-field'
import { useState } from 'react'
import Link from '@/components/os/kit/app-navigation'
import { LocateFixed, Move, Pencil, Plus, Trash2 } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Modal } from '@/components/ui/modal'
import { Textarea } from '@/components/ui/textarea'
import { useApi } from '@/hooks/use-api'
import { MAP_SPOT_LIMITS, mapCategory, type MapSpot } from '@/lib/investigations/map-spots'
import { formatDateTime } from '@/lib/utils'

function localDateTimeValue(date = new Date()) {
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000)
  return local.toISOString().slice(0, 16)
}

export function SpotDetailDialog({
  spot,
  canManage,
  busy,
  onClose,
  onFocus,
  onEdit,
  onMove,
  onDelete,
  onChanged,
}: {
  spot: MapSpot | null
  canManage: boolean
  busy: boolean
  onClose: () => void
  onFocus: () => void
  onEdit: () => void
  onMove: () => void
  onDelete: () => void
  onChanged: () => void
}) {
  const { user } = useAuth()
  const canLink = hasPermission(user, 'investigations:manage')
  const category = spot ? mapCategory(spot.category) : null
  const [note, setNote] = useState('')
  const [observedAt, setObservedAt] = useState(localDateTimeValue)
  const [failure, setFailure] = useState('')
  const { execute, loading: savingNote } = useApi()

  const linkDossier = async (dossierId: string, linked: boolean) => {
    if (!spot) return
    setFailure('')
    try {
      await execute(`/api/map/spots/${spot.id}/dossiers`, { method: 'POST', body: JSON.stringify({ dossierId, linked }) })
      onChanged()
    } catch (cause) { setFailure(cause instanceof Error ? cause.message : 'Verknüpfung fehlgeschlagen') }
  }

  const addObservation = async () => {
    if (!spot || !note.trim()) return
    setFailure('')
    try {
      await execute(`/api/map/spots/${spot.id}/observations`, {
        method: 'POST',
        body: JSON.stringify({ note, observedAt: new Date(observedAt).toISOString() }),
      })
      setNote('')
      setObservedAt(localDateTimeValue())
      onChanged()
    } catch (cause) {
      setFailure(cause instanceof Error ? cause.message : 'Speichern fehlgeschlagen')
    }
  }

  const removeObservation = async (id: string) => {
    if (!spot) return
    setFailure('')
    try {
      await execute(`/api/map/spots/${spot.id}/observations/${id}`, { method: 'DELETE' })
      onChanged()
    } catch (cause) {
      setFailure(cause instanceof Error ? cause.message : 'Löschen fehlgeschlagen')
    }
  }

  return (
    <Modal open={Boolean(spot)} onClose={onClose} title={spot?.title ?? 'Markierung'} size="xl">
      {spot && category && (
        <div className="grid gap-5 md:grid-cols-[1fr_1fr]">
          {/* Kartenausschnitt: dasselbe Bild, stark vergrößert und auf die
              Koordinate zentriert – spart eine zweite, kleinere Kartendatei. */}
          <div className="relative min-h-56 overflow-hidden rounded-[11px] border border-[#3a3a3c] bg-[#161617]">
            <div
              className="absolute inset-0"
              style={{
                backgroundImage: `url(/api/map/image?v=${process.env.NEXT_PUBLIC_MAP_VERSION})`,
                backgroundRepeat: 'no-repeat',
                backgroundSize: '420%',
                backgroundPosition: `${spot.x}% ${spot.y}%`,
              }}
            />
            <span
              className="absolute grid h-9 w-9 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full border-[3px] border-[#f5f5f7] text-[15px] leading-none shadow-md"
              style={{ background: category.hex, left: `${spot.x}%`, top: `${spot.y}%` }}
            >
              {spot.icon ?? category.icon}
            </span>
          </div>

          <div className="flex min-w-0 flex-col">
            <div className="flex items-center gap-2 text-[12px] font-medium text-[#98989d]">
              <span className="h-2 w-2 rounded-full" style={{ background: category.hex }} />
              {category.label}
              <span className="ml-auto font-mono text-[11px] text-[#8e8e93]">
                {spot.x.toFixed(1)} / {spot.y.toFixed(1)}
              </span>
            </div>

            <p className="mt-4 flex-1 whitespace-pre-wrap text-[12.5px] leading-relaxed text-[#c7c7cc]">
              {spot.description || 'Für diese Markierung wurden keine Notizen hinterlegt.'}
            </p>

            {(spot.dossiers.length > 0 || spot.investigations.length > 0) && (
              <div className="mt-4 space-y-2 border-t border-[#2c2c2e] pt-3">
                <p className="text-[11.5px] font-medium text-[#98989d]">Verknüpfte Akten</p>
                <ul className="space-y-1">
                  {spot.dossiers.map((dossier) => (
                    <li key={dossier.id}>
                      <Link
                        href={`/investigations/dossiers?id=${encodeURIComponent(dossier.id)}`}
                        className="text-[12.5px] text-[#c4b5fd] hover:underline"
                      >
                        {dossier.title}
                      </Link>
                      {canLink && <Button size="sm" variant="ghost" disabled={savingNote} onClick={() => linkDossier(dossier.id, false)}>Verknüpfung lösen</Button>}
                    </li>
                  ))}
                  {spot.investigations.map((investigation) => (
                    <li key={investigation.id} className="flex flex-wrap items-center gap-2">
                      <Link
                        href={`/investigations/${investigation.id}`}
                        className="text-[12.5px] text-[#c4b5fd] hover:underline"
                      >
                        {investigation.caseNumber} · {investigation.title}
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {canLink && <div className="mt-3"><FamilyDossierField disabled={savingNote} onChange={id => { if (id) void linkDossier(id, true) }} /></div>}

            {/* Chronologie des Punkts: was hier wann beobachtet wurde. Belegt
                über die Zeit, wer eine Route oder einen Sammler beansprucht. */}
            <div className="mt-4 space-y-2 border-t border-[#2c2c2e] pt-3">
              <p className="text-[11.5px] font-medium text-[#98989d]">
                Beobachtungen
                {spot.observations.length > 0 && (
                  <span className="ml-2 font-mono text-[11px] text-[#8e8e93]">{spot.observations.length}</span>
                )}
              </p>

              {spot.observations.length === 0 ? (
                <p className="text-[12px] text-[#8e8e93]">Noch nichts beobachtet.</p>
              ) : (
                <ul className="max-h-40 space-y-2 overflow-y-auto pr-1">
                  {spot.observations.map((entry) => (
                    <li key={entry.id} className="rounded-[8px] border border-[#2c2c2e] bg-[#161617] p-2.5">
                      <div className="flex items-start justify-between gap-2">
                        <span className="font-mono text-[11px] text-[#a78bfa]">
                          {formatDateTime(entry.observedAt)}
                        </span>
                        {canManage && (
                          <button
                            type="button"
                            onClick={() => void removeObservation(entry.id)}
                            disabled={savingNote}
                            className="shrink-0 text-[#8e8e93] hover:text-[#fca5a5] disabled:opacity-50"
                            aria-label="Beobachtung löschen"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                      <p className="mt-1 whitespace-pre-wrap text-[12px] leading-relaxed text-[#c7c7cc]">{entry.note}</p>
                      <p className="mt-1 text-[11px] text-[#8e8e93]">{entry.createdByName}</p>
                    </li>
                  ))}
                </ul>
              )}

              {canManage && (
                <div className="space-y-2 pt-1">
                  <Textarea
                    aria-label="Beobachtung"
                    rows={2}
                    maxLength={MAP_SPOT_LIMITS.observation}
                    value={note}
                    onChange={(event) => setNote(event.target.value)}
                    placeholder="z. B. zwei Fahrzeuge, Übergabe, 20 Minuten …"
                  />
                  <div className="flex flex-wrap items-center gap-2">
                    <Input
                      type="datetime-local"
                      aria-label="Zeitpunkt der Beobachtung"
                      value={observedAt}
                      onChange={(event) => setObservedAt(event.target.value)}
                      className="max-w-[210px]"
                    />
                    <Button
                      size="sm"
                      loading={savingNote}
                      disabled={!note.trim()}
                      onClick={() => void addObservation()}
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Notieren
                    </Button>
                  </div>
                  {failure && <p role="alert" className="text-[11.5px] text-red-300">{failure}</p>}
                </div>
              )}
            </div>

            <p className="mt-5 border-t border-[#2c2c2e] pt-3 text-[11.5px] text-[#8e8e93]">
              {spot.createdByName} · {formatDateTime(spot.createdAt)}
            </p>

            <div className="mt-4 flex flex-wrap gap-2">
              <Button onClick={onFocus}>
                <LocateFixed className="h-4 w-4" />
                Auf Karte zeigen
              </Button>
              {canManage && (
                <>
                  <Button variant="outline" onClick={onEdit}>
                    <Pencil className="h-3.5 w-3.5" />
                    Bearbeiten
                  </Button>
                  <Button variant="outline" onClick={onMove}>
                    <Move className="h-3.5 w-3.5" />
                    Verschieben
                  </Button>
                  <Button variant="danger" loading={busy} onClick={onDelete}>
                    <Trash2 className="h-3.5 w-3.5" />
                    Löschen
                  </Button>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </Modal>
  )
}
