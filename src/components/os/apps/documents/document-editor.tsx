'use client'

import TextAlign from '@tiptap/extension-text-align'
import { EditorContent, useEditor, useEditorState, type Editor, type JSONContent } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import {
  AlignCenter, AlignLeft, AlignRight, Archive, Bold, Download, FileText, Italic, List, ListOrdered,
  Redo2, Save, Strikethrough, Underline, Undo2,
} from 'lucide-react'
import { useState, type ReactNode } from 'react'

import { useConfirm } from '@/components/ui/confirm-dialog'
import { useFetch } from '@/hooks/use-fetch'

import { useOs } from '../../core/os-context'
import { ErrorState, Loading, api } from '../../kit/ui'
import { useWindowChrome } from '../../kit/window-chrome'

const EMPTY: JSONContent = { type: 'doc', content: [{ type: 'paragraph' }] }
const EXTENSIONS = [
  StarterKit.configure({
    heading: { levels: [1, 2, 3] },
    link: false, blockquote: false, code: false, codeBlock: false, horizontalRule: false,
  }),
  TextAlign.configure({ types: ['heading', 'paragraph'], alignments: ['left', 'center', 'right'] }),
]
export const HTML_STYLES = 'body{font-family:Georgia,serif;color:#182234;line-height:1.55}h1,h2,h3{line-height:1.2}'

type Draft = { id: string; title: string; revision: number; content: JSONContent }
type EditorProps = { draftId: string | null; onSaved: (id: string, title: string) => void }

export function DocumentEditor({ draftId, onSaved }: EditorProps) {
  const { data, error, loading, refetch } = useFetch<Draft>(draftId ? `/api/os/documents/${encodeURIComponent(draftId)}` : null, 300_000)
  // Ein Hintergrundabruf darf ein geladenes Dokument mit lokalen Eingaben nicht ersetzen.
  if (draftId && !data) {
    if (error) return <ErrorState message={error} onRetry={() => void refetch()} />
    if (loading) return <Loading label="Entwurf wird geöffnet …" />
    return <ErrorState message="Dieser Entwurf ist nicht verfügbar." />
  }
  return <EditorDesk draft={data} onSaved={onSaved} />
}

export function documentName(value: string) {
  return value.trim().replace(/[<>:"/\\|?*\p{Cc}]/gu, '_').replace(/[. ]+$/, '') || 'Dokument'
}

function documentMarkup(title: string, content: string) {
  const heading = title.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
  return `<!doctype html><html lang="de"><head><meta charset="utf-8"><title>${heading}</title><style>${HTML_STYLES}</style></head><body>${content}</body></html>`
}

export function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob)
  const anchor = Object.assign(document.createElement('a'), { href: url, download: name })
  anchor.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function measure(editor: Editor) {
  const text = editor.getText({ blockSeparator: '\n' }).trim()
  return { words: text ? text.split(/\s+/).length : 0, characters: text.length }
}

function EditorDesk({ draft, onSaved }: { draft: Draft | null; onSaved: EditorProps['onSaved'] }) {
  const { wm } = useOs()
  const { windowId } = useWindowChrome()
  const confirm = useConfirm()
  const [id] = useState(() => draft?.id ?? crypto.randomUUID())
  const [title, setTitle] = useState(draft?.title ?? 'Unbenanntes Dokument')
  const [revision, setRevision] = useState(draft?.revision ?? 0)
  const [dirty, setDirty] = useState(false)
  const [textInfo, setTextInfo] = useState({ words: 0, characters: 0 })
  const [busy, setBusy] = useState<'save' | 'export' | 'archive' | null>(null)
  const [notice, setNotice] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null)
  const markDirty = () => {
    setDirty(true)
    wm.reportDirty(windowId, true)
    setNotice(null)
  }
  const editor = useEditor({
    extensions: EXTENSIONS,
    content: draft?.content ?? EMPTY,
    immediatelyRender: false,
    shouldRerenderOnTransaction: false,
    editorProps: { attributes: { role: 'textbox', 'aria-label': 'Dokumenttext', 'aria-multiline': 'true', spellcheck: 'true' } },
    onCreate: ({ editor }) => setTextInfo(measure(editor)),
    onUpdate: ({ editor }) => {
      setTextInfo(measure(editor))
      markDirty()
    },
  })

  const run = async (task: NonNullable<typeof busy>) => {
    if (!editor || busy) return
    const name = title.trim()
    if (!name) {
      setNotice({ tone: 'error', text: 'Geben Sie dem Dokument einen Namen.' })
      return
    }
    if (task === 'archive' && !await confirm({
      title: 'In die Dateiablage übernehmen?',
      description: 'Die HTML-Fassung erscheint in der gemeinsamen Dateiablage und ist für Personen mit Zugriff auf Dokumente sichtbar.',
      confirmLabel: 'In Dateiablage ablegen',
    })) return
    setBusy(task)
    setNotice(null)
    editor.setEditable(false, false)
    try {
      if (task === 'save') {
        const saved = await api<Pick<Draft, 'id' | 'revision' | 'title'>>(`/api/os/documents/${id}`, {
          method: 'PUT',
          body: { title: name, revision, content: editor.getJSON() },
        })
        setRevision(saved.revision)
        setDirty(false)
        wm.reportDirty(windowId, false)
        setNotice({ tone: 'ok', text: 'Entwurf gespeichert' })
        onSaved(saved.id, saved.title)
      } else if (task === 'export') {
        const [{ Document, Packer }, { htmlToContent }] = await Promise.all([import('docx'), import('docx/html')])
        const blob = await Packer.toBlob(new Document({ title: name, sections: [{
          properties: { page: { size: { width: 11906, height: 16838 } } },
          children: htmlToContent(editor.getHTML(), { stylesheet: HTML_STYLES }),
        }] }))
        download(blob, `${documentName(name)}.docx`)
        setNotice({ tone: 'ok', text: 'Word-Datei exportiert' })
      } else {
        const form = new FormData()
        form.append('file', new File([documentMarkup(name, editor.getHTML())], `${documentName(name)}.html`, { type: 'text/html' }))
        form.append('title', name)
        form.append('category', 'Schreibplatz')
        const response = await fetch('/api/files', { method: 'POST', body: form })
        const result = await response.json().catch(() => null)
        if (!response.ok || !result?.success) throw new Error(result?.error || 'Die Datei konnte nicht abgelegt werden.')
        setNotice({ tone: 'ok', text: 'In der Dateiablage gespeichert' })
      }
    } catch (cause) {
      setNotice({ tone: 'error', text: cause instanceof Error ? cause.message : 'Die Aktion ist fehlgeschlagen.' })
    } finally {
      if (!editor.isDestroyed) editor.setEditable(true, false)
      setBusy(null)
    }
  }

  return (
    <section className="os-writing" aria-label="Dokument bearbeiten" onKeyDown={(event) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
        event.preventDefault()
        void run('save')
      }
    }}>
      <header className="os-writing-header">
        <div className="os-writing-title"><FileText size={20} aria-hidden />
          <input value={title} aria-label="Dokumentname" maxLength={160} disabled={Boolean(busy)} onChange={(event) => { setTitle(event.target.value); markDirty() }} />
        </div>
        <div className="os-writing-actions">
          <button type="button" className="os-writing-save" disabled={Boolean(busy) || !editor || Boolean(revision && !dirty)} onClick={() => void run('save')}><Save size={16} aria-hidden />{busy === 'save' ? 'Speichert …' : 'Entwurf speichern'}</button>
          <button type="button" disabled={Boolean(busy) || !textInfo.words} onClick={() => void run('export')}><Download size={16} aria-hidden />.docx</button>
          <button type="button" disabled={Boolean(busy) || !textInfo.words} onClick={() => void run('archive')}><Archive size={16} aria-hidden />In Dateiablage</button>
        </div>
      </header>
      {editor ? <FormattingBar editor={editor} disabled={Boolean(busy)} /> : <div className="os-writing-tools" />}
      <div className="os-writing-canvas">
        <div className="os-writing-ruler" aria-hidden><span>0</span><span>5</span><span>10</span><span>15 cm</span></div>
        <div className="os-writing-paper">
          <EditorContent editor={editor} />
          {editor && !textInfo.characters && <p className="os-writing-placeholder" aria-hidden>Beginnen Sie hier mit Ihrem Dokument.</p>}
        </div>
      </div>
      <footer className="os-writing-footer">
        <span role={notice?.tone === 'error' ? 'alert' : 'status'} data-tone={notice?.tone}>{notice?.text ?? (dirty ? 'Ungespeicherte Änderungen' : revision ? 'Entwurf gespeichert' : 'Neuer Entwurf')}</span>
        <span>{textInfo.words} Wörter <span aria-hidden>·</span> {textInfo.characters} Zeichen</span>
      </footer>
    </section>
  )
}

function Tool({ label, pressed, disabled, onClick, children }: { label: string; pressed?: boolean; disabled?: boolean; onClick: () => void; children: ReactNode }) {
  return <button type="button" title={label} aria-label={label} aria-pressed={pressed} disabled={disabled} onMouseDown={(event) => event.preventDefault()} onClick={onClick}>{children}</button>
}

/** Formatierungsleiste des Schreibplatzes. `simple`: nur was sich als Markdown speichern lässt. */
export function FormattingBar({ editor, disabled, simple = false }: { editor: Editor; disabled: boolean; simple?: boolean }) {
  const current = useEditorState({ editor, selector: ({ editor }) => ({
    heading: ([1, 2, 3] as const).find((level) => editor.isActive('heading', { level })) ?? 0,
    bold: editor.isActive('bold'), italic: editor.isActive('italic'), underline: editor.isActive('underline'), strike: editor.isActive('strike'),
    bullet: editor.isActive('bulletList'), ordered: editor.isActive('orderedList'),
    alignment: ['center', 'right'].find((textAlign) => editor.isActive({ textAlign })) ?? 'left',
    canUndo: editor.can().undo(), canRedo: editor.can().redo(),
  }) })

  return (
    <div className="os-writing-tools" aria-label="Textformatierung" role="group">
      <div>
        <Tool label="Rückgängig" disabled={disabled || !current.canUndo} onClick={() => editor.chain().focus().undo().run()}><Undo2 size={17} /></Tool>
        <Tool label="Wiederholen" disabled={disabled || !current.canRedo} onClick={() => editor.chain().focus().redo().run()}><Redo2 size={17} /></Tool>
      </div>
      <div><select aria-label="Absatzformat" disabled={disabled} value={current.heading} onChange={(event) => {
        const level = Number(event.target.value) as 0 | 1 | 2 | 3
        editor.view.dom.focus({ preventScroll: true })
        const chain = editor.chain().focus()
        if (level) chain.setHeading({ level }).run()
        else chain.setParagraph().run()
      }}><option value={0}>Standard</option><option value={1}>Titel</option><option value={2}>Überschrift</option><option value={3}>Unterüberschrift</option></select></div>
      <div>
        <Tool label="Fett" pressed={current.bold} disabled={disabled} onClick={() => editor.chain().focus().toggleBold().run()}><Bold size={17} /></Tool>
        <Tool label="Kursiv" pressed={current.italic} disabled={disabled} onClick={() => editor.chain().focus().toggleItalic().run()}><Italic size={17} /></Tool>
        {!simple && <Tool label="Unterstrichen" pressed={current.underline} disabled={disabled} onClick={() => editor.chain().focus().toggleUnderline().run()}><Underline size={17} /></Tool>}
        <Tool label="Durchgestrichen" pressed={current.strike} disabled={disabled} onClick={() => editor.chain().focus().toggleStrike().run()}><Strikethrough size={17} /></Tool>
      </div>
      {!simple && <div>
        {([{ value: 'left', label: 'Linksbündig', Icon: AlignLeft }, { value: 'center', label: 'Zentriert', Icon: AlignCenter }, { value: 'right', label: 'Rechtsbündig', Icon: AlignRight }] as const).map(({ value, label, Icon }) => (
          <Tool key={value} label={label} pressed={current.alignment === value} disabled={disabled} onClick={() => editor.chain().focus().setTextAlign(value).run()}><Icon size={17} /></Tool>
        ))}
      </div>}
      <div>
        <Tool label="Aufzählung" pressed={current.bullet} disabled={disabled} onClick={() => editor.chain().focus().toggleBulletList().run()}><List size={17} /></Tool>
        <Tool label="Nummerierte Liste" pressed={current.ordered} disabled={disabled} onClick={() => editor.chain().focus().toggleOrderedList().run()}><ListOrdered size={17} /></Tool>
      </div>
    </div>
  )
}
