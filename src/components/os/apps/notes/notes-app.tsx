'use client'

import { Lock, Pin, PinOff, Plus, Trash2 } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from 'react'

import { useFetch } from '@/hooks/use-fetch'
import { hasPermission } from '@/lib/permissions'
import { matchesSearch } from '@/lib/core/search-match'

import { useOs } from '../../core/os-context'
import { ConfirmAction, HrEmpty, HrSearch, HrWindow, Pill, shortName } from '../../kit/hr'
import { ErrorState, Loading, api, relativeTime } from '../../kit/ui'
import { useWindowChrome } from '../../kit/window-chrome'
import { displayBadge } from '../personnel/types'

interface Note {
  id: string
  title: string | null
  content: string
  pinned: boolean
  private: boolean
  createdAt: string
  updatedAt: string
  authorId: string | null
  agentId: string | null
  author: { displayName: string } | null
  agent: { firstName: string; lastName: string; badgeNumber: string } | null
}

type Scope = 'all' | 'pinned' | 'mine' | 'agents'
type SaveState = 'idle' | 'dirty' | 'saving' | 'saved' | 'error'

const NEW_ID = '__new__'

function preview(note: Pick<Note, 'title' | 'content'>) {
  const lines = note.content.split('\n').map((line) => line.trim()).filter(Boolean)
  const title = note.title?.trim() || lines[0] || 'Ohne Titel'
  const body = (note.title?.trim() ? lines : lines.slice(1)).join(' ')
  return { title, body }
}

function dayGroup(value: string) {
  const date = new Date(value)
  const today = new Date()
  today.setHours(0, 0, 0, 0)
  const diff = (today.getTime() - new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()) / 86_400_000
  if (diff <= 0) return 'Heute'
  if (diff === 1) return 'Gestern'
  if (diff < 7) return 'Letzte 7 Tage'
  if (diff < 30) return 'Letzte 30 Tage'
  return date.toLocaleDateString('de-DE', { month: 'long', year: 'numeric' })
}

export function NotesApp() {
  const { user } = useOs()
  const chrome = useWindowChrome()
  const canManageAll = hasPermission(user, 'notes:manage')
  const canWrite = canManageAll
  const { data, error, refetch, setData } = useFetch<Note[]>('/api/notes', 60_000)
  const [scope, setScope] = useState<Scope>('all')
  const [search, setSearch] = useState('')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [draft, setDraft] = useState<{ title: string; content: string } | null>(null)
  const [save, setSave] = useState<SaveState>('idle')
  const [message, setMessage] = useState<string | null>(null)
  const timer = useRef<number | null>(null)
  const contentRef = useRef<HTMLTextAreaElement>(null)

  const notes = useMemo(() => data ?? [], [data])
  const selected = selectedId === NEW_ID ? null : notes.find((note) => note.id === selectedId) ?? null
  const editable = selectedId === NEW_ID || Boolean(selected && (selected.authorId === user.id || canManageAll))

  const filtered = useMemo(() => notes.filter((note) => {
    if (scope === 'pinned' && !note.pinned) return false
    if (scope === 'mine' && note.authorId !== user.id) return false
    if (scope === 'agents' && !note.agentId) return false
    if (!search.trim()) return true
    return matchesSearch(search, [note.title ?? '', note.content, note.agent ? `${note.agent.firstName} ${note.agent.lastName}` : '', note.author?.displayName ?? ''])
  }), [notes, scope, search, user.id])

  const groups = useMemo(() => {
    const map = new Map<string, Note[]>()
    for (const note of [...filtered].sort((a, b) => Number(b.pinned) - Number(a.pinned) || +new Date(b.updatedAt) - +new Date(a.updatedAt))) {
      const key = note.pinned ? 'Angeheftet' : dayGroup(note.updatedAt)
      map.set(key, [...(map.get(key) ?? []), note])
    }
    return [...map.entries()]
  }, [filtered])

  // Erste Notiz vorwählen, damit der Editor nicht leer startet.
  useEffect(() => {
    if (selectedId || !data?.length) return
    setSelectedId(data[0].id)
  }, [data, selectedId])

  // Beim Wechsel die gespeicherte Fassung in den Editor laden.
  useEffect(() => {
    if (selectedId === NEW_ID) return
    if (!selected) { setDraft(null); return }
    setDraft({ title: selected.title ?? '', content: selected.content })
    setSave('idle')
    setMessage(null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId, selected?.id])

  useEffect(() => { chrome.setDirty(save === 'dirty' || save === 'saving') }, [chrome, save])

  const persist = useCallback(async (id: string, next: { title: string; content: string }) => {
    if (!next.content.trim()) { setSave('dirty'); setMessage('Eine Notiz braucht Text, damit sie gespeichert wird.'); return }
    setSave('saving')
    setMessage(null)
    try {
      if (id === NEW_ID) {
        const created = await api<Note>('/api/notes', { method: 'POST', body: { title: next.title.trim() || null, content: next.content } })
        setData((current) => [{ ...created, author: created.author ?? { displayName: user.displayName }, agent: null }, ...(current ?? [])])
        setSelectedId(created.id)
      } else {
        const original = notes.find((note) => note.id === id)
        const updated = await api<Note>(`/api/notes/${id}`, { method: 'PATCH', body: { title: next.title.trim() || null, content: next.content } })
        setData((current) => (current ?? []).map((note) => note.id === id ? { ...note, ...updated, agent: original?.agent ?? note.agent } : note))
      }
      setSave('saved')
    } catch (cause) {
      setSave('error')
      setMessage(cause instanceof Error ? cause.message : 'Speichern fehlgeschlagen.')
    }
  }, [notes, setData, user.displayName])

  const edit = (patch: Partial<{ title: string; content: string }>) => {
    if (!draft || !selectedId || !editable) return
    const next = { ...draft, ...patch }
    setDraft(next)
    setSave('dirty')
    if (timer.current) window.clearTimeout(timer.current)
    const id = selectedId
    timer.current = window.setTimeout(() => void persist(id, next), 900)
  }

  // Ausstehende Änderung beim Wechsel sofort speichern.
  const flush = () => {
    if (timer.current && draft && selectedId && save === 'dirty') {
      window.clearTimeout(timer.current)
      timer.current = null
      void persist(selectedId, draft)
    }
  }

  const select = (event: MouseEvent<HTMLButtonElement>) => {
    const id = event.currentTarget.dataset.noteId
    if (!id) return
    if (id === selectedId) return
    flush()
    setSelectedId(id)
  }

  const createNote = () => {
    flush()
    setSelectedId(NEW_ID)
    setDraft({ title: '', content: '' })
    setSave('idle')
    setMessage(null)
    window.setTimeout(() => contentRef.current?.focus(), 0)
  }

  const togglePin = async () => {
    if (!selected || !draft) return
    try {
      const updated = await api<Note>(`/api/notes/${selected.id}`, { method: 'PATCH', body: { title: draft.title.trim() || null, content: draft.content, pinned: !selected.pinned } })
      setData((current) => (current ?? []).map((note) => note.id === selected.id ? { ...note, ...updated, agent: note.agent } : note))
    } catch (cause) {
      setMessage(cause instanceof Error ? cause.message : 'Anheften fehlgeschlagen.')
    }
  }

  const remove = async () => {
    if (!selected) return
    try {
      await api(`/api/notes/${selected.id}`, { method: 'DELETE' })
      setData((current) => (current ?? []).filter((note) => note.id !== selected.id))
      setSelectedId(null)
      setDraft(null)
    } catch (cause) {
      setMessage(cause instanceof Error ? cause.message : 'Löschen fehlgeschlagen.')
    }
  }

  const counts = {
    all: notes.length,
    pinned: notes.filter((note) => note.pinned).length,
    mine: notes.filter((note) => note.authorId === user.id).length,
    agents: notes.filter((note) => note.agentId).length,
  }

  const saveLabel = save === 'saving' ? 'Wird gespeichert …' : save === 'dirty' ? 'Ungespeicherte Änderungen' : save === 'saved' ? 'Gespeichert' : save === 'error' ? 'Nicht gespeichert' : ''
  const words = draft?.content.trim() ? draft.content.trim().split(/\s+/).length : 0

  return (
    <HrWindow
      title="Notizen"
      meta={`${notes.length} Notizen, davon ${counts.mine} von dir`}
      actions={canWrite && <button type="button" className="hr-btn" data-variant="primary" onClick={createNote}><Plus size={15} /> Neue Notiz</button>}
      tabs={[
        { id: 'all', label: 'Alle', count: counts.all },
        { id: 'pinned', label: 'Angeheftet', count: counts.pinned },
        { id: 'mine', label: 'Von mir', count: counts.mine },
        { id: 'agents', label: 'Zu Agents', count: counts.agents },
      ]}
      tab={scope}
      onTab={(id) => setScope(id as Scope)}
      flush
    >
      {error && !data ? <ErrorState message={error} onRetry={() => void refetch()} /> : !data ? <Loading /> : (
        <div className="notes">
          <aside className="notes-list">
            <div className="notes-list-search"><HrSearch value={search} onChange={setSearch} placeholder="Notizen durchsuchen" /></div>
            {groups.length === 0 ? (
              <p className="notes-list-empty">{search ? 'Keine Notiz passt zur Suche.' : 'Hier gibt es noch keine Notizen.'}</p>
            ) : groups.map(([label, items]) => (
              <section key={label}>
                <h2>{label}</h2>
                <ul>
                  {items.map((note) => {
                    const { title, body } = preview(note)
                    return (
                      <li key={note.id}>
                        <button type="button" data-note-id={note.id} aria-current={selectedId === note.id ? 'true' : undefined} onClick={select}>
                          <strong>{note.pinned && <Pin size={11} aria-label="Angeheftet" />}{note.private && <Lock size={11} aria-label="Persönlich" />}{title}</strong>
                          <span><time>{relativeTime(note.updatedAt)}</time>{body || 'Kein weiterer Text'}</span>
                          {note.agent && <small>{note.agent.firstName} {note.agent.lastName}</small>}
                        </button>
                      </li>
                    )
                  })}
                </ul>
              </section>
            ))}
          </aside>

          <section className="notes-editor">
            {!draft ? (
              <HrEmpty
                title={notes.length ? 'Keine Notiz ausgewählt' : 'Noch keine Notizen'}
                text={notes.length ? 'Wähle links eine Notiz aus.' : canWrite ? 'Halte Beobachtungen, Absprachen und Hinweise fest. Notizen sieht das ganze Team.' : undefined}
                action={canWrite ? <button type="button" className="hr-btn" data-variant="primary" onClick={createNote}><Plus size={15} /> Neue Notiz</button> : undefined}
              />
            ) : (
              <>
                <header className="notes-editor-bar">
                  <div className="notes-editor-meta">
                    {selected ? <>
                      <span>{shortName(selected.author?.displayName)}, zuletzt geändert {relativeTime(selected.updatedAt)}</span>
                      {selected.private && <Pill tone="violet">Persönlich</Pill>}
                      {selected.agent && <Pill tone="blue">{selected.agent.firstName} {selected.agent.lastName}, FIB-{displayBadge(selected.agent.badgeNumber)}</Pill>}
                    </> : <span>Neue Notiz</span>}
                  </div>
                  <span className="notes-save" data-state={save} role="status">{saveLabel}</span>
                  {selected && editable && (
                    <div className="notes-editor-actions">
                      <button type="button" className="hr-btn" data-size="sm" onClick={() => void togglePin()}>
                        {selected.pinned ? <><PinOff size={13} /> Lösen</> : <><Pin size={13} /> Anheften</>}
                      </button>
                      <ConfirmAction label="Löschen" confirmLabel="Notiz löschen" icon={<Trash2 size={13} />} onConfirm={() => void remove()} />
                    </div>
                  )}
                </header>
                <div className="notes-paper">
                  <input
                    className="notes-title"
                    value={draft.title}
                    readOnly={!editable}
                    maxLength={191}
                    placeholder="Titel"
                    aria-label="Titel"
                    onChange={(event) => edit({ title: event.target.value })}
                    onBlur={flush}
                  />
                  <textarea
                    ref={contentRef}
                    className="notes-body"
                    value={draft.content}
                    readOnly={!editable}
                    placeholder="Text der Notiz"
                    aria-label="Text der Notiz"
                    onChange={(event) => edit({ content: event.target.value })}
                    onBlur={flush}
                    onKeyDown={(event) => { if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') { event.preventDefault(); flush() } }}
                  />
                </div>
                <footer className="notes-foot">
                  <span>{words} {words === 1 ? 'Wort' : 'Wörter'}</span>
                  {!editable && <span>Nur lesen: Diese Notiz gehört {shortName(selected?.author?.displayName)}.</span>}
                  {message && <span role="alert" className="notes-error">{message}</span>}
                </footer>
              </>
            )}
          </section>
        </div>
      )}
    </HrWindow>
  )
}
