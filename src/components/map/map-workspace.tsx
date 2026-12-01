'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { List, MapPin } from 'lucide-react'

import { PageHeader } from '@/components/layout/page-header'
import { useAppSearchParams } from '@/components/os/kit/app-navigation'
import { UnauthorizedContent } from '@/components/layout/unauthorized-content'
import { Button } from '@/components/ui/button'
import { PageLoader } from '@/components/ui/loading'
import { Modal } from '@/components/ui/modal'
import { useAuth } from '@/context/auth-context'
import { useApi } from '@/hooks/use-api'
import { useFetch } from '@/hooks/use-fetch'
import { hasPermission } from '@/lib/permissions'
import { MAP_LAYERS, mapLayer, type MapLayer, type MapSpot } from '@/lib/investigations/map-spots'
import { CityMap, type CityMapHandle } from '@/components/map/city-map'
import { MapLegend } from '@/components/map/map-legend'
import { SpotDetailDialog } from '@/components/map/spot-detail-dialog'
import { SpotEditorDialog, type SpotFormValues } from '@/components/map/spot-editor-dialog'
import { SpotList } from '@/components/map/spot-list'
import { DossierFilter, filterSpotsByDossier } from '@/components/map/dossier-filter'
import { useInvestigationToast } from '@/components/investigations/use-investigation-toast'
import { useConfirm } from '@/components/ui/confirm-dialog'

export function MapWorkspace() {
  const { user } = useAuth()
  const { toastSuccess, toastError } = useInvestigationToast()
  const confirm = useConfirm()
  const { execute, loading: saving } = useApi()

  const canView = hasPermission(user, 'map:view')
  const canManage = hasPermission(user, 'map:manage')

  const deepLinkOpened = useRef<string | null>(null)
  const selectedSpotId = useAppSearchParams().get('spot')
  const mapRef = useRef<CityMapHandle | null>(null)
  const [editorSpot, setEditorSpot] = useState<MapSpot | null>(null)
  const [pendingPosition, setPendingPosition] = useState<{ x: number; y: number } | null>(null)
  const [editorOpen, setEditorOpen] = useState(false)
  const [detailSpotId, setDetailSpotId] = useState<string | null>(null)
  const [movingSpot, setMovingSpot] = useState<MapSpot | null>(null)
  const [listOpen, setListOpen] = useState(false)
  const [layer, setLayer] = useState<MapLayer>('routes')
  const [dossierId, setDossierId] = useState<string | null>(null)

  const { data, loading, refetch } = useFetch<MapSpot[]>(canView ? '/api/map/spots' : null)
  const allSpots = data ?? []
  // Der Filter wirkt auf Karte, Legende und Liste gemeinsam – sonst zeigt die
  // Legende Zahlen, die auf der Karte nicht zu finden sind.
  const spots = filterSpotsByDossier(allSpots.filter(spot => mapLayer(spot.category) === layer), dossierId)
  // Aus der Liste abgeleitet statt kopiert: nach dem Nachladen zeigt der
  // Dialog sofort die neuen Beobachtungen.
  const detailSpot = allSpots.find((spot) => spot.id === detailSpotId) ?? null

  useEffect(() => {
    const spot = data?.find((item) => item.id === selectedSpotId)
    if (spot && spot.id !== deepLinkOpened.current) { deepLinkOpened.current = spot.id; setLayer(mapLayer(spot.category)); setDetailSpotId(spot.id) }
  }, [data, selectedSpotId])

  const focus = useCallback((spot: MapSpot) => {
    mapRef.current?.focusSpot(spot.id)
  }, [])

  if (!canView) return <UnauthorizedContent />

  const closeEditor = () => {
    setEditorOpen(false)
    setEditorSpot(null)
    setPendingPosition(null)
  }

  const handlePlace = (position: { x: number; y: number }) => {
    setEditorSpot(null)
    setPendingPosition(position)
    setEditorOpen(true)
  }

  const handleSubmit = async (values: SpotFormValues) => {
    const editing = editorSpot
    // Fehler bewusst nicht abfangen: der Dialog zeigt sie am Formular an.
    await execute(editing ? `/api/map/spots/${editing.id}` : '/api/map/spots', {
      method: editing ? 'PATCH' : 'POST',
      body: JSON.stringify({
        ...values,
        icon: values.icon.trim() || null,
        ...(editing ? {} : pendingPosition),
      }),
    })
    toastSuccess(
      editing ? 'Markierung gespeichert' : 'Markierung gesetzt',
      editing ? 'Die Änderungen wurden übernommen.' : 'Die Markierung wurde angelegt.',
    )
    setLayer(mapLayer(values.category))
    closeEditor()
    setDetailSpotId(null)
    await refetch()
  }

  const handleMoveTo = async (position: { x: number; y: number }) => {
    if (!movingSpot) return
    try {
      await execute(`/api/map/spots/${movingSpot.id}`, {
        method: 'PATCH',
        body: JSON.stringify(position),
      })
      toastSuccess('Markierung verschoben', `„${movingSpot.title}“ liegt jetzt an der neuen Position.`)
      setMovingSpot(null)
      await refetch()
    } catch (cause) {
      toastError('Verschieben fehlgeschlagen', cause instanceof Error ? cause.message : 'Unbekannter Fehler')
    }
  }

  const handleDelete = async () => {
    if (!detailSpot) return
    if (!(await confirm({ title: `Markierung „${detailSpot.title}“ löschen?`, tone: 'danger' }))) return
    try {
      await execute(`/api/map/spots/${detailSpot.id}`, { method: 'DELETE' })
      toastSuccess('Markierung gelöscht', `„${detailSpot.title}“ wurde entfernt.`)
      setDetailSpotId(null)
      await refetch()
    } catch (cause) {
      toastError('Löschen fehlgeschlagen', cause instanceof Error ? cause.message : 'Unbekannter Fehler')
    }
  }

  return (
    <div className="mx-auto flex min-h-0 max-w-[1600px] flex-col pb-2">
      <PageHeader
        eyebrow="Einsatzmittel"
        title="Karten"
        description={
          canManage
            ? 'Routen, Verarbeiter, Anwesen und Fraktionen auf getrennten Karten. Klicken Sie auf eine freie Stelle, um eine Nadel zu setzen.'
            : 'Routen, Verarbeiter, Anwesen und Fraktionen auf getrennten Karten. Rechtsklick auf eine Nadel öffnet die Details.'
        }
        action={
          <Button variant="outline" className="lg:hidden" onClick={() => setListOpen(true)}>
            <List className="h-4 w-4" />
            Markierungen
          </Button>
        }
      />

      <div className="mb-4 flex flex-wrap gap-2" aria-label="Karte auswählen">
        {MAP_LAYERS.map(item => <Button key={item.id} variant={layer === item.id ? 'primary' : 'outline'} aria-pressed={layer === item.id} onClick={() => {
          setLayer(item.id); setMovingSpot(null); setDetailSpotId(null); setDossierId(null); closeEditor()
        }}>{item.label} ({allSpots.filter(spot => mapLayer(spot.category) === item.id).length})</Button>)}
      </div>
      {loading ? (
        <PageLoader />
      ) : (
        <div className="grid min-h-0 gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
          <div className="h-[calc(100dvh-16rem)] min-h-[420px]">
            <CityMap
              ref={mapRef}
              spots={spots}
              canManage={canManage}
              onPlace={handlePlace}
              onOpenDetail={(spot) => setDetailSpotId(spot.id)}
              movingSpot={movingSpot}
              moving={saving}
              onMoveTo={handleMoveTo}
              onCancelMove={() => setMovingSpot(null)}
              pendingPosition={editorOpen ? pendingPosition : null}
            />
          </div>

          <div className="hidden min-h-0 flex-col gap-4 lg:flex">
            <DossierFilter spots={allSpots} value={dossierId} onChange={setDossierId} />
            <MapLegend spots={spots} layer={layer} />
            <SpotList
              spots={spots}
              className="min-h-0 flex-1"
              onFocus={focus}
              onOpenDetail={(spot) => setDetailSpotId(spot.id)}
            />
          </div>
        </div>
      )}

      {/* Auf schmalen Bildschirmen ist rechts kein Platz – dort wandert die Liste in einen Dialog. */}
      <Modal open={listOpen} onClose={() => setListOpen(false)} title="Markierungen" size="lg">
        <div className="mb-3"><DossierFilter spots={allSpots} value={dossierId} onChange={setDossierId} /></div>
        <div className="h-[65dvh]">
          <SpotList
            spots={spots}
            className="border-0 bg-transparent"
            onFocus={(spot) => {
              setListOpen(false)
              focus(spot)
            }}
            onOpenDetail={(spot) => {
              setListOpen(false)
              setDetailSpotId(spot.id)
            }}
          />
        </div>
      </Modal>

      <SpotEditorDialog
        layer={layer}
        open={editorOpen}
        spot={editorSpot}
        position={editorSpot ? { x: editorSpot.x, y: editorSpot.y } : pendingPosition}
        saving={saving}
        onClose={closeEditor}
        onSubmit={handleSubmit}
      />

      <SpotDetailDialog
        // Beim Verschieben und Bearbeiten tritt die Detailansicht zurück, damit
        // die Karte bzw. der Editor frei liegt.
        spot={movingSpot || editorOpen ? null : detailSpot}
        canManage={canManage}
        busy={saving}
        onClose={() => setDetailSpotId(null)}
        onFocus={() => {
          if (detailSpot) focus(detailSpot)
          setDetailSpotId(null)
        }}
        onEdit={() => {
          setEditorSpot(detailSpot)
          setPendingPosition(null)
          setEditorOpen(true)
        }}
        onMove={() => {
          if (!detailSpot) return
          setMovingSpot(detailSpot)
          focus(detailSpot)
        }}
        onDelete={handleDelete}
        onChanged={() => void refetch()}
      />

      {spots.length === 0 && !loading && dossierId && (
        <p className="mt-3 text-[12px] text-[#8e8e93]">
          Diese Familienakte hat auf dieser Karte keine Punkte.{' '}
          <button type="button" className="text-[#c4b5fd] hover:underline" onClick={() => setDossierId(null)}>
            Filter lösen
          </button>
        </p>
      )}

      {spots.length === 0 && !dossierId && !loading && canManage && (
        <p className="mt-3 flex items-center gap-2 text-[12px] text-[#8e8e93]">
          <MapPin className="h-3.5 w-3.5" />
          Auf dieser Karte sind noch keine Markierungen. Klicken Sie auf die Karte, um die erste zu setzen.
        </p>
      )}
    </div>
  )
}
