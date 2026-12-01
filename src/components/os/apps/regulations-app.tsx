'use client'

import { ArrowLeft, ArrowUpRight, BookOpen, FileText, Pencil, RefreshCw, Trash2 } from 'lucide-react'
import { useId, useRef, useState, type MouseEvent } from 'react'

import { OrdnungenManager, type OrdnungenManagerHandle } from '@/components/ordnungen/ordnungen-manager'
import { useFetch } from '@/hooks/use-fetch'
import type { buildSectionOutline } from '@/lib/core/markdown'
import { matchesSearch } from '@/lib/core/search-match'
import { hasPermission } from '@/lib/permissions'
import type { OrdnungCategoryDTO, OrdnungenPayload } from '@/lib/publications/ordnungen'

import { useOs } from '../core/os-context'
import { AppShell, EmptyState, ErrorState, Loading, SearchField, ToolbarButton, ToolbarSpacer, ToolbarTitle, formatDate } from '../kit/ui'
import { useWindowChrome } from '../kit/window-chrome'

type Regulation = {
  slug: string
  title: string
  description: string
  updatedAt: string
  category: { label: string }
  html: string
  outline: ReturnType<typeof buildSectionOutline>
}

export function RegulationsApp() {
  const chrome = useWindowChrome()
  const { user } = useOs()
  const rawSlug = /^\/ordnungen\/([^/?#]+)\/?(?:[?#]|$)/.exec(chrome.path ?? '')?.[1]
  const slug = rawSlug
  const searchId = useId()
  const manager = useRef<OrdnungenManagerHandle>(null)
  const [search, setSearch] = useState('')
  const [categoryId, setCategoryId] = useState<string | null>(null)
  const { data, loading, error, refetch } = useFetch<OrdnungenPayload>('/api/ordnungen', 60_000)
  const canManage = hasPermission(user, 'ordnungen:manage')
  const categories = data?.categories ?? []
  const documents = data?.ordnungen ?? []
  const selected = documents.find((item) => item.slug === slug)
  const activeCategory = categories.find((category) => category.id === categoryId)
  const visible = documents.filter((document) => {
    const category = categories.find((item) => item.id === document.categoryId)
    return (!activeCategory || document.categoryId === activeCategory.id)
      && matchesSearch(search, [document.title, document.description, category?.label])
  })
  const open = (next: string, title: string) => chrome.navigate(`/ordnungen/${encodeURIComponent(next)}`, title)
  const back = () => chrome.navigate('/ordnungen', 'Dienstvorschriften')

  const categoryControls = (category: OrdnungCategoryDTO) => (
    <span className="os-reading-admin">
      <ToolbarButton icon={<Pencil size={14} />} label={`${category.label} bearbeiten`} onClick={() => manager.current?.openEditCategory(category)} />
      <ToolbarButton icon={<Trash2 size={14} />} label={`${category.label} löschen`} onClick={() => manager.current?.deleteCategory(category.id, category.label)} />
    </span>
  )

  return (
    <AppShell toolbar={<>
      {slug && <ToolbarButton icon={<ArrowLeft size={17} />} label="Zur Bibliothek" onClick={back} />}
      <ToolbarTitle title="Dienstvorschriften" />
      <ToolbarSpacer />
      <ToolbarButton icon={<RefreshCw size={15} />} label="Bibliothek aktualisieren" onClick={() => void refetch()} />
      {canManage && selected && <ToolbarButton icon={<Pencil size={15} />} label="Vorschrift bearbeiten" onClick={() => manager.current?.openEditOrdnung(selected.id)} />}
    </>}>
      <div className="os-reading-room" data-reader={Boolean(slug)}>
        <aside className="os-reading-index" aria-label="Bibliothek">
          <div className="os-reading-search">
            <label id={searchId}>Dienstbibliothek</label>
            <div role="search" aria-labelledby={searchId}><SearchField value={search} onChange={(value) => { setSearch(value); if (slug) back() }} placeholder="Vorschrift suchen" /></div>
          </div>
          <nav aria-label="Kategorien">
            <button type="button" aria-pressed={!activeCategory} onClick={() => { setCategoryId(null); back() }}><BookOpen size={16} aria-hidden />Alle Vorschriften <span>{documents.length}</span></button>
            {categories.map((category) => (
              <button type="button" key={category.id} aria-pressed={activeCategory?.id === category.id && !slug} onClick={() => { setCategoryId(category.id); back() }}>
                <FileText size={15} aria-hidden />{category.label}<span>{documents.filter((document) => document.categoryId === category.id).length}</span>
              </button>
            ))}
          </nav>
          {data && canManage && <div className="os-reading-manager"><OrdnungenManager ref={manager} payload={data} canManage onChanged={() => void refetch()} /></div>}
        </aside>

        {slug ? <RegulationReader key={slug} slug={slug} hash={chrome.path?.split('#')[1]} onSection={(id) => chrome.navigate(`/ordnungen/${slug}#${encodeURIComponent(id)}`, selected?.title)} /> : (
          <section className="os-reading-library">
            <header><h1>{activeCategory?.label ?? 'Dienstvorschriften'}</h1>{activeCategory?.description && <p>{activeCategory.description}</p>}</header>
            {error ? <ErrorState message={error} onRetry={() => void refetch()} />
              : loading && !data ? <Loading />
              : visible.length === 0 ? <EmptyState icon={<BookOpen size={28} />} title={search ? 'Keine passende Vorschrift gefunden' : 'Hier liegen noch keine Vorschriften'} />
              : categories.filter((category) => visible.some((document) => document.categoryId === category.id)).map((category) => (
                <section key={category.id} className="os-reading-category">
                  <header><h2>{category.label}</h2>{canManage && categoryControls(category)}</header>
                  <ul>
                    {visible.filter((document) => document.categoryId === category.id).map((document) => (
                      <li key={document.id}>
                        <button className="os-reading-document" type="button" onClick={() => open(document.slug, document.title)}>
                          <FileText size={20} aria-hidden /><span><strong>{document.title}</strong>{document.description && <small>{document.description}</small>}</span><ArrowUpRight size={16} aria-hidden />
                        </button>
                        {canManage && <span className="os-reading-admin">
                          <ToolbarButton icon={<Pencil size={14} />} label={`${document.title} bearbeiten`} onClick={() => manager.current?.openEditOrdnung(document.id)} />
                          <ToolbarButton icon={<Trash2 size={14} />} label={`${document.title} löschen`} onClick={() => manager.current?.deleteOrdnung(document.id, document.title)} />
                        </span>}
                      </li>
                    ))}
                  </ul>
                </section>
              ))}
            {canManage && categories.filter((category) => !documents.some((document) => document.categoryId === category.id)).map((category) => (
              (!activeCategory || activeCategory.id === category.id) && <section className="os-reading-category" key={category.id}>
                <header><h2>{category.label}</h2>{categoryControls(category)}</header>
              </section>
            ))}
          </section>
        )}
      </div>
    </AppShell>
  )
}

function RegulationReader({ slug, hash, onSection }: { slug: string; hash?: string; onSection: (id: string) => void }) {
  const { data, loading, error, refetch } = useFetch<Regulation>(`/api/ordnungen/lesen/${slug}`, 60_000)
  const article = useRef<HTMLElement>(null)
  const articleId = useId()
  const scopeId = (id: string) => `${articleId}-${id}`
  const jump = (id: string) => {
    const heading = document.getElementById(scopeId(id))
    if (!heading) return
    heading.scrollIntoView({ block: 'start' })
    heading.focus({ preventScroll: true })
  }

  const bindArticle = (element: HTMLElement | null) => {
    if (!element || article.current === element) return
    article.current = element
    for (const heading of element.querySelectorAll<HTMLElement>('[id]')) {
      if (!heading.id.startsWith(`${articleId}-`)) heading.id = scopeId(heading.id)
      heading.tabIndex = -1
    }
    if (hash) queueMicrotask(() => { try { jump(decodeURIComponent(hash)) } catch { /* ungültige Sprungmarke */ } })
    return () => { article.current = null }
  }

  const onArticleClick = (event: MouseEvent<HTMLElement>) => {
    const href = (event.target as Element).closest('a')?.getAttribute('href')
    if (!href?.startsWith('#')) return
    try {
      const id = decodeURIComponent(href.slice(1))
      if (!document.getElementById(scopeId(id))) return
      event.preventDefault()
      jump(id)
      onSection(id)
    } catch { /* ungültige Sprungmarke */ }
  }

  if (error) return <ErrorState message={error} onRetry={() => void refetch()} />
  if (loading && !data) return <Loading />
  if (!data) return <EmptyState title="Dienstvorschrift nicht gefunden" />

  return (
    <section className="os-reading-view" aria-label={data.title}>
      {data.outline.length > 0 && <nav className="os-reading-outline" aria-label="Inhaltsverzeichnis">
        <h2>Inhalt</h2>
        {data.outline.map((heading) => <button key={heading.id} type="button" data-depth={heading.depth} aria-current={hash === encodeURIComponent(heading.id) ? 'location' : undefined} onClick={() => { jump(heading.id); onSection(heading.id) }}>{heading.text}</button>)}
      </nav>}
      <div className="os-reading-paper">
        <header><p>{data.category.label} · Stand {formatDate(data.updatedAt)}</p><h1>{data.title}</h1>{data.description && <p>{data.description}</p>}</header>
        <article ref={bindArticle} onClick={onArticleClick} className="markdown-document" dangerouslySetInnerHTML={{ __html: data.html }} />
      </div>
    </section>
  )
}
