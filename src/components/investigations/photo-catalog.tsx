'use client'

import { useRef, useState } from 'react'
import Image from 'next/image'
import { ImageIcon, RefreshCw, Upload } from 'lucide-react'
import { useFetch } from '@/hooks/use-fetch'
import { useApi } from '@/hooks/use-api'
import { useAuth } from '@/context/auth-context'
import { uploadInChunks } from '@/lib/media/chunked-upload'
import { hasPermission } from '@/lib/permissions'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Button } from '@/components/ui/button'
import { Modal } from '@/components/ui/modal'
import { PageHeader } from '@/components/layout/page-header'
import { UnauthorizedContent } from '@/components/layout/unauthorized-content'
import { InvestigationsNavigation } from './investigations-navigation'
import { ImageLightbox } from '@/components/ui/image-lightbox'
import { cn } from '@/lib/utils'
import { useUrlState } from '@/hooks/use-url-state'
import { useDebouncedValue } from '@/hooks/use-debounced-value'
import { ListSkeleton } from '@/components/ui/loading'

export type CatalogPhoto = { id: string; title: string; url: string; description?: string | null }

/** Bilddatei in Chunks hochladen und anschließend mit Beschreibung speichern. */
export function PhotoUploadButton({ onUploaded }: { onUploaded: (photo: CatalogPhoto) => void }) {
  const inputRef = useRef<HTMLInputElement | null>(null)
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [description, setDescription] = useState('')

  const upload = async (file: File) => {
    setBusy(true)
    setFailure('')
    try {
      // Auch kleine Bilder gehen ueber den Chunk-Weg: ein Upload-Pfad statt zwei.
      const ticket = await uploadInChunks(file, 'PHOTO')
      const response = await fetch('/api/investigations/photos/upload', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          uploadId: ticket.uploadId,
          title: file.name.replace(/\.[a-z0-9]+$/i, '').slice(0, 200) || 'Upload',
          description,
        }),
      })
      const parsed = (await response.json().catch(() => null)) as { success?: boolean; error?: string; data?: CatalogPhoto } | null
      if (!response.ok || !parsed?.success || !parsed.data) {
        throw new Error(parsed?.error || `Upload fehlgeschlagen (HTTP ${response.status})`)
      }
      setFile(null)
      setDescription('')
      onUploaded(parsed.data)
    } catch (cause) {
      setFailure(cause instanceof Error ? cause.message : 'Upload fehlgeschlagen')
    } finally {
      setBusy(false)
    }
  }

  return <div className="space-y-2">
    <input ref={inputRef} type="file" accept="image/png,image/jpeg,image/webp,image/gif" className="hidden"
      onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; if (file) { setFile(file); setDescription(''); setFailure('') } }} />
    <Button type="button" size="sm" variant="outline" loading={busy} onClick={() => inputRef.current?.click()}>
      <Upload size={14} />Bild hochladen
    </Button>
    <Modal open={file !== null} onClose={() => { if (!busy) setFile(null) }} title="Bild hochladen">
      <div className="space-y-4">
        <p className="break-all text-sm text-[#98989d]">{file?.name}</p>
        <Textarea label="Beschreibung (optional)" value={description} onChange={event => setDescription(event.target.value)} maxLength={5000} rows={5} disabled={busy} />
        {failure && <p role="alert" className="text-sm text-red-300">{failure}</p>}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" disabled={busy} onClick={() => setFile(null)}>Abbrechen</Button>
          <Button type="button" loading={busy} onClick={() => { if (file) void upload(file) }}>Hochladen</Button>
        </div>
      </div>
    </Modal>
  </div>
}

export function PhotoGrid({ onSelect, selectedIds = [], onUpload }: { onSelect?: (photo: CatalogPhoto) => void; selectedIds?: string[]; onUpload?: (photo: CatalogPhoto) => void }) {
  const { user } = useAuth()
  const canManage = hasPermission(user, 'investigations:manage')
  const [editing, setEditing] = useState<CatalogPhoto | null>(null)
  const [search, setSearch] = useUrlState('q', '')
  const debouncedSearch = useDebouncedValue(search)
  const [page, setPage] = useState(1)
  const [preview, setPreview] = useState<string | null>(null)
  const { data, error, loading, refetch } = useFetch<{ items: CatalogPhoto[]; total: number }>(`/api/investigations/photos?search=${encodeURIComponent(debouncedSearch)}&page=${page}`)
  return <div className="space-y-4">
    <Input aria-label="Bild suchen" placeholder="Nach Titel oder Beschreibung suchen …" value={search} onChange={e => { setSearch(e.target.value); setPage(1) }} />
    {onUpload && canManage && <PhotoUploadButton onUploaded={photo => { onUpload(photo); setSearch(''); setPage(1); void refetch() }} />}
    {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
    {loading && !data ? <ListSkeleton /> : !data?.items.length ? <p className="py-8 text-sm text-[#8e8e93]">Noch keine passenden Bilder. Laden Sie ein Bild hoch oder posten Sie es im eingerichteten Discord-Kanal.</p> : <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
      {data.items.map(photo => <div key={photo.id} className="min-w-0"><button type="button" onClick={() => onSelect ? onSelect(photo) : setPreview(photo.id)} aria-pressed={selectedIds.includes(photo.id)} className={cn(
        'w-full overflow-hidden rounded-xl bg-[#1c1c1e] text-left border hover:border-[#a78bfa] focus-visible:outline-2 focus-visible:outline-[#a78bfa]',
        selectedIds.includes(photo.id) ? 'border-[#a78bfa] ring-2 ring-[#a78bfa]/40' : 'border-[#38383a]',
      )}>
        <Image unoptimized src={photo.url} alt={photo.title} width={320} height={240} className="aspect-[4/3] w-full object-cover" />
        <p className="truncate px-3 py-2 text-xs text-[#d4d4d4]">{photo.title}</p>
        {photo.description && <p className="line-clamp-3 whitespace-pre-wrap break-words px-3 pb-3 text-xs text-[#98989d]">{photo.description}</p>}
      </button>
      {canManage && <Button type="button" size="sm" variant="ghost" aria-label={`Beschreibung für ${photo.title} bearbeiten`} onClick={() => setEditing(photo)}>{photo.description ? 'Beschreibung bearbeiten' : 'Beschreibung hinzufügen'}</Button>}
      </div>)}
    </div>}
    <div className="flex items-center justify-between gap-3"><span className="text-xs text-[#8e8e93]">{data?.total ?? 0} Bilder · Seite {page}</span><div className="flex gap-2"><Button size="sm" variant="outline" disabled={page === 1 || loading} onClick={() => setPage(page - 1)}>Zurück</Button><Button size="sm" variant="outline" disabled={page * 30 >= (data?.total ?? 0) || loading} onClick={() => setPage(page + 1)}>Weiter</Button></div></div>
    {/* Ein gemeinsamer Betrachter statt einer eigenen Vorschau je Ansicht. */}
    <ImageLightbox images={data?.items ?? []} startId={preview} onClose={() => setPreview(null)} />
    {editing && <PhotoDescriptionEditor photo={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); void refetch() }} />}
  </div>
}

function PhotoDescriptionEditor({ photo, onClose, onSaved }: { photo: CatalogPhoto; onClose: () => void; onSaved: () => void }) {
  const [description, setDescription] = useState(photo.description ?? '')
  const [failure, setFailure] = useState('')
  const { execute, loading } = useApi<CatalogPhoto>()
  const save = async () => {
    setFailure('')
    try {
      await execute(`/api/investigations/photos/${photo.id}`, { method: 'PATCH', body: JSON.stringify({ description }) })
      onSaved()
    } catch (cause) { setFailure(cause instanceof Error ? cause.message : 'Speichern fehlgeschlagen') }
  }
  return <Modal open onClose={() => { if (!loading) onClose() }} title="Bildbeschreibung bearbeiten">
    <div className="space-y-4">
      <p className="break-words text-sm text-[#98989d]">{photo.title}</p>
      <Textarea label="Beschreibung (optional)" value={description} onChange={event => setDescription(event.target.value)} maxLength={5000} rows={6} disabled={loading} />
      {failure && <p role="alert" className="text-sm text-red-300">{failure}</p>}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" disabled={loading} onClick={onClose}>Abbrechen</Button>
        <Button type="button" loading={loading} onClick={() => void save()}>Speichern</Button>
      </div>
    </div>
  </Modal>
}

export function PhotoField({ value, onChange, readOnly = false, preview }: { value: string | null; onChange: (photo: CatalogPhoto | null) => void; readOnly?: boolean; preview?: React.ReactNode }) {
  const [open, setOpen] = useState(false)
  return <div className="space-y-2">
    <p className="text-[12.5px] font-medium text-[#98989d]">Foto</p>
    {preview ?? (value ? <Image unoptimized src={value} alt="Aktenfoto" width={400} height={300} className="max-h-56 rounded-lg object-contain" /> : <div className="flex h-24 items-center gap-2 rounded-lg border border-dashed border-[#38383a] px-4 text-sm text-[#8e8e93]"><ImageIcon size={20} />Kein Foto ausgewählt</div>)}
    {!readOnly && <div className="flex flex-wrap items-center gap-2">
      <Button type="button" size="sm" variant="outline" onClick={() => setOpen(true)}>Aus Bildkatalog wählen</Button>
      <PhotoUploadButton onUploaded={photo => onChange(photo)} />
      {value && <Button type="button" size="sm" variant="ghost" onClick={() => onChange(null)}>Foto entfernen</Button>}
    </div>}
    <Modal open={open} onClose={() => setOpen(false)} title="Foto aus Bildkatalog auswählen" size="xl">
      <PhotoGrid onSelect={photo => { onChange(photo); setOpen(false) }} onUpload={photo => { onChange(photo); setOpen(false) }} />
      <div className="mt-4 flex justify-end border-t border-[#2c2c2e] pt-4"><Button type="button" variant="ghost" onClick={() => setOpen(false)}>Abbrechen</Button></div>
    </Modal>
  </div>
}

/** Mehrfachauswahl für Akten, die mehrere Bilder führen. Ein Upload wird
 *  sofort mit ausgewählt – sonst müsste man ihn direkt danach suchen. */
export function PhotoPicker({ value, onChange }: { value: CatalogPhoto[]; onChange: (photos: CatalogPhoto[]) => void }) {
  const [open, setOpen] = useState(false)
  const toggle = (photo: CatalogPhoto) =>
    onChange(value.some(entry => entry.id === photo.id) ? value.filter(entry => entry.id !== photo.id) : [...value, photo])

  return <div className="space-y-3">
    {value.length === 0
      ? <div className="flex h-24 items-center gap-2 rounded-lg border border-dashed border-[#38383a] px-4 text-sm text-[#8e8e93]"><ImageIcon size={20} />Noch keine Bilder ausgewählt</div>
      : <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">{value.map(photo => <div key={photo.id} className="relative overflow-hidden rounded-lg border border-[#38383a]">
          <Image unoptimized src={photo.url} alt={photo.title} width={200} height={150} className="aspect-[4/3] w-full object-cover" />
          <button type="button" aria-label={`${photo.title} entfernen`} onClick={() => toggle(photo)} className="absolute right-1 top-1 rounded bg-[#161617]/80 px-1.5 text-xs text-[#fca5a5]">×</button>
        </div>)}</div>}
    <div className="flex flex-wrap items-center gap-2">
      <Button type="button" size="sm" variant="outline" onClick={() => setOpen(true)}>Bilder auswählen</Button>
      <PhotoUploadButton onUploaded={photo => onChange([...value, photo])} />
    </div>
    <Modal open={open} onClose={() => setOpen(false)} title="Bilder auswählen" size="xl">
      <PhotoGrid selectedIds={value.map(photo => photo.id)} onSelect={toggle} onUpload={photo => onChange([...value, photo])} />
      <div className="mt-4 flex justify-end"><Button type="button" onClick={() => setOpen(false)}>Fertig ({value.length})</Button></div>
    </Modal>
  </div>
}

export function PhotoCatalogPage() {
  const { user } = useAuth()
  const { execute, loading } = useApi<{ imported: number }>()
  const [message, setMessage] = useState('')
  const [revision, setRevision] = useState(0)
  if (!hasPermission(user, 'investigations:view')) return <UnauthorizedContent />
  return <div><PageHeader title="Bildkatalog" description="Fotos aus dem Discord-Bilderchannel für Personenakten, Familien und Anwesen." action={hasPermission(user, 'settings:manage') && <Button variant="outline" loading={loading} onClick={async () => { try { const result = await execute('/api/investigations/photos/sync', { method: 'POST' }); setMessage(`${result?.imported ?? 0} neue Bilder importiert.`); setRevision(revision + 1) } catch (cause) { setMessage(cause instanceof Error ? cause.message : 'Import fehlgeschlagen') } }}><RefreshCw size={14} />Jetzt abgleichen</Button>} /><InvestigationsNavigation active="photos" />{message && <p role="status" className="mb-4 text-sm text-[#98989d]">{message}</p>}<PhotoGrid key={revision} onUpload={() => setRevision(value => value + 1)} /></div>
}
