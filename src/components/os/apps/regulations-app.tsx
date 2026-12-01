'use client'

import { Pencil, RefreshCw, Search, Trash2 } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'

import { type A4Section } from '@/components/investigations/binder/a4-pages'
import { ScrollBinder } from '../kit/scroll-binder'
import { PageHeader } from '@/components/investigations/binder/record-binder'
import { OrdnungenManager, type OrdnungenManagerHandle } from '@/components/ordnungen/ordnungen-manager'
import { useFetch } from '@/hooks/use-fetch'
import { matchesSearch } from '@/lib/core/search-match'
import { hasPermission } from '@/lib/permissions'
import type { OrdnungenPayload } from '@/lib/publications/ordnungen'

import { useOs } from '../core/os-context'
import { ErrorState, Loading } from '../kit/ui'
import { TrafficLights, useWindowChrome } from '../kit/window-chrome'

type Regulation = { slug: string; title: string; description: string; updatedAt: string; category: { label: string }; html: string }

const longDate = new Intl.DateTimeFormat('de-DE', { day: '2-digit', month: 'long', year: 'numeric' })

/** Dienstvorschriften: Regal mit einem Ordner je Vorschrift, geöffnet als A4-Ordner mit Registern je Paragraf. */
export function RegulationsApp() {
  const chrome = useWindowChrome()
  const { user } = useOs()
  const slug = /^\/ordnungen\/([^/?#]+)\/?(?:[?#]|$)/.exec(chrome.path ?? '')?.[1]
  const manager = useRef<OrdnungenManagerHandle>(null)
  const [search, setSearch] = useState('')
  const { data, error, refetch } = useFetch<OrdnungenPayload>('/api/ordnungen', 60_000)
  const canManage = hasPermission(user, 'ordnungen:manage')

  const shelves = useMemo(() => {
    const categories = [...(data?.categories ?? [])].sort((a, b) => a.sortOrder - b.sortOrder)
    return categories.map((category) => ({
      category,
      items: (data?.ordnungen ?? [])
        .filter((item) => item.categoryId === category.id && matchesSearch(search, [item.title, item.description, category.label]))
        .sort((a, b) => a.sortOrder - b.sortOrder),
    })).filter((shelf) => shelf.items.length || (canManage && !search))
  }, [canManage, data, search])

  const open = (next: string, title: string) => chrome.navigate(`/ordnungen/${encodeURIComponent(next)}`, title)
  const back = () => chrome.navigate('/ordnungen', 'Dienstvorschriften')
  const selected = data?.ordnungen.find((item) => item.slug === slug)
  const category = selected ? data?.categories.find((item) => item.id === selected.categoryId) : undefined

  return (
    <div className="os-reg-host">
      {slug ? (
        <>
        {data && canManage && <div hidden><OrdnungenManager ref={manager} payload={data} canManage onChanged={() => void refetch()} /></div>}
        <RegulationBinder
          slug={slug}
          color={category?.color || '#6b5a3a'}
          onClose={back}
          onEdit={canManage && selected ? () => manager.current?.openEditOrdnung(selected.id) : undefined}
        />
        </>
      ) : (
        <div className="share-room os-shelf-room">
          <div className="os-shelf-bar" {...chrome.dragHandlers}>
            <span className="os-shelf-bar-title">Dienstvorschriften</span>
            <TrafficLights chrome={chrome} />
          </div>
          <div className="os-shelf-scroll">
            <header className="share-head">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/shield.webp" alt="" aria-hidden className="share-crest" />
              <div className="min-w-0 flex-1">
                <p className="share-eyebrow">Federal Investigation Bureau · Dienstbibliothek</p>
                <h1 className="share-title">Dienstvorschriften</h1>
                <p className="share-sub">{data ? `${data.ordnungen.length} Vorschriften in ${data.categories.length} Kategorien` : 'Bibliothek wird geöffnet …'}</p>
              </div>
              <div className="os-shelf-actions">
                <button type="button" className="binder-tool" aria-label="Aktualisieren" onClick={() => void refetch()}><RefreshCw size={15} /></button>
                {data && canManage && <span className="os-reg-manager"><OrdnungenManager ref={manager} payload={data} canManage onChanged={() => void refetch()} /></span>}
              </div>
            </header>
            <div className="os-shelf-filters">
              <div className="share-search">
                <Search size={15} aria-hidden />
                <input aria-label="Vorschriften durchsuchen" placeholder="Vorschrift oder Kategorie suchen …" value={search} onChange={(event) => setSearch(event.target.value)} />
              </div>
            </div>
            {error && !data ? <ErrorState message={error} onRetry={() => void refetch()} /> : !data ? <Loading label="Bibliothek wird geöffnet …" /> : shelves.length === 0 ? (
              <p className="os-shelf-empty">{search ? `Keine Vorschrift passt zu „${search}“.` : 'Die Bibliothek ist leer.'}</p>
            ) : shelves.map(({ category: shelfCategory, items }) => (
              <section key={shelfCategory.id} className="shelf" aria-label={shelfCategory.label}>
                <h2 className="shelf-label">
                  <i className="os-shelf-dot" style={{ background: shelfCategory.color }} aria-hidden />{shelfCategory.label} <span>{items.length}</span>
                  {canManage && (
                    <span className="os-reg-cat-tools">
                      <button type="button" aria-label={`${shelfCategory.label} bearbeiten`} onClick={() => manager.current?.openEditCategory(shelfCategory)}><Pencil size={12} /></button>
                      <button type="button" aria-label={`${shelfCategory.label} löschen`} onClick={() => manager.current?.deleteCategory(shelfCategory.id, shelfCategory.label)}><Trash2 size={12} /></button>
                    </span>
                  )}
                </h2>
                <div className="shelf-row os-reg-row">
                  {items.map((item) => (
                    <button key={item.id} type="button" className="binder os-reg-binder" style={{ ['--binder' as string]: shelfCategory.color || '#6b5a3a' }} onClick={() => open(item.slug, item.title)} aria-label={`${item.title} öffnen`}>
                      <span className="binder-label">
                        <span className="binder-label-kind">{shelfCategory.label}</span>
                        <span className="binder-label-title">{item.title}</span>
                        {item.description && <span className="os-reg-desc">{item.description}</span>}
                      </span>
                      <span className="binder-hole" aria-hidden />
                    </button>
                  ))}
                  {items.length === 0 && <p className="os-reg-empty">Noch keine Vorschrift in dieser Kategorie.</p>}
                </div>
                <div className="shelf-board" aria-hidden />
              </section>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

/* ───────── Geöffnete Vorschrift ───────── */

function RegulationBinder({ slug, color, onClose, onEdit }: { slug: string; color: string; onClose: () => void; onEdit?: () => void }) {
  const chrome = useWindowChrome()
  const { data, error, refetch } = useFetch<Regulation>(`/api/ordnungen/lesen/${encodeURIComponent(slug)}`, 300_000)

  useEffect(() => {
    if (data && chrome.path) chrome.navigate(chrome.path, data.title)
  }, [data?.slug]) // eslint-disable-line react-hooks/exhaustive-deps

  const sections = useMemo<A4Section[]>(() => {
    if (!data) return []
    const cover: A4Section = {
      id: 'cover', title: 'Deckblatt', bare: true,
      blocks: [{
        key: 'cover',
        node: (
          <div className="a4-cover">
            <div className="a4-letterhead">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/shield.webp" alt="" aria-hidden />
              <div><p className="a4-dept">Federal Investigation Bureau</p><p className="a4-division">Dienstbibliothek · Los Santos</p></div>
            </div>
            <div className="a4-cover-main">
              <p className="a4-cover-kind">{data.category.label}</p>
              <h1 className="a4-cover-title">{data.title}</h1>
              <div className="a4-cover-rule" />
              <dl className="a4-cover-meta">
                <div><dt>Stand</dt><dd>{longDate.format(new Date(data.updatedAt))}</dd></div>
                {data.description && <div><dt>Gegenstand</dt><dd>{data.description}</dd></div>}
              </dl>
            </div>
            <div className="a4-stamp" aria-hidden style={{ borderColor: 'rgba(31, 110, 52, 0.8)', color: 'rgba(31, 110, 52, 0.85)' }}>
              <span>In Kraft</span>
              <small>verbindlich</small>
            </div>
            <p className="a4-cover-foot">{data.title} · Dienstvorschrift · Nur für den Dienstgebrauch</p>
          </div>
        ),
      }],
    }
    return [cover, ...splitIntoSections(data.html, data.title)]
  }, [data])

  if (error && !data) return <div className="os-binder-host"><Bar title="Dienstvorschrift" /><ErrorState message={error} onRetry={() => void refetch()} /></div>
  if (!data) return <div className="os-binder-host"><Bar title="Dienstvorschrift" /><Loading label="Vorschrift wird aus dem Regal geholt …" /></div>

  return (
    <div className="os-binder-host">
      <Bar title={data.category.label} />
      <div className="os-binder-desk">
        <ScrollBinder
          title={data.title}
          eyebrow={`Dienstvorschrift · ${data.category.label}`}
          color={color}
          sections={sections}
          header={<PageHeader reference={data.title} label={data.category.label} division="Dienstbibliothek · Los Santos" />}
          footer={<>{data.title} · Stand {new Date(data.updatedAt).toLocaleDateString('de-DE')}</>}
          onClose={onClose}
          closeLabel="Ins Regal"
          actions={onEdit && <button type="button" className="binder-tool" onClick={onEdit}><Pencil size={15} /><span className="hidden sm:inline">Bearbeiten</span></button>}
        />
      </div>
    </div>
  )
}

function Bar({ title }: { title: string }) {
  const chrome = useWindowChrome()
  return (
    <div className="os-shelf-bar" {...chrome.dragHandlers}>
      <span className="os-shelf-bar-title">{title}</span>
      <TrafficLights chrome={chrome} />
    </div>
  )
}

/** Gerendertes Markdown an den Überschriften in Register zerlegen; jedes Element wird ein Block für den Seitenumbruch. */
function splitIntoSections(html: string, title: string): A4Section[] {
  const doc = new DOMParser().parseFromString(`<div>${html}</div>`, 'text/html')
  const root = doc.body.firstElementChild
  if (!root) return []
  const elements = [...root.children]
  const level = elements.some((element) => element.tagName === 'H2') ? 'H2' : elements.some((element) => element.tagName === 'H3') ? 'H3' : null
  const sections: A4Section[] = []
  let current: A4Section = { id: 'intro', title: 'Vorbemerkung', blocks: [] }
  elements.forEach((element, index) => {
    if (element.tagName === 'H1' && element.textContent?.trim() === title.trim()) return
    if (level && element.tagName === level) {
      if (current.blocks.length) sections.push(current)
      current = { id: `s-${index}`, title: element.textContent?.trim() || `Abschnitt ${sections.length + 1}`, blocks: [] }
      return
    }
    const heading = /^H[1-6]$/.test(element.tagName)
    current.blocks.push({
      key: `b-${index}`,
      keepWithNext: heading,
      node: <div className="os-reg-block" dangerouslySetInnerHTML={{ __html: element.outerHTML }} />,
    })
  })
  if (current.blocks.length) sections.push(current)
  if (!sections.length) sections.push({ id: 'text', title: 'Wortlaut', blocks: [{ key: 'empty', node: <p className="a4-muted">Diese Vorschrift hat noch keinen Text.</p> }] })
  return sections
}
