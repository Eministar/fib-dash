import 'server-only'

import { z } from 'zod'

import { error, forbidden, unauthorized } from '@/lib/api-response'
import { requireAuth } from '@/lib/auth'

const MARKS = ['bold', 'italic', 'underline', 'strike'] as const
const ALIGNMENT = ['left', 'center', 'right'] as const
const TYPES = ['doc', 'paragraph', 'heading', 'text', 'hardBreak', 'bulletList', 'orderedList', 'listItem'] as const

// Begrenze die Verschachtelung vor der rekursiven Validierung des Dokuments.
const node = z.object({
  type: z.enum(TYPES),
  text: z.string().max(120_000).optional(),
  marks: z.array(z.object({ type: z.enum(MARKS) }).strict()).max(MARKS.length).optional(),
  attrs: z.object({
    level: z.number().int().min(1).max(3).optional(),
    textAlign: z.enum(ALIGNMENT).nullable().optional(),
    start: z.number().int().min(1).max(100_000).optional(),
    type: z.enum(['1', 'a', 'A', 'i', 'I']).nullable().optional(),
  }).strict().optional(),
  content: z.array(z.unknown()).optional(),
}).strict()

function isDocument(content: unknown) {
  const tree = node.safeParse(content)
  if (!tree.success || tree.data.type !== 'doc' || !tree.data.content?.length) return false
  const children: Partial<Record<typeof TYPES[number], readonly (typeof TYPES[number])[]>> = {
    doc: ['paragraph', 'heading', 'bulletList', 'orderedList'],
    paragraph: ['text', 'hardBreak'],
    heading: ['text', 'hardBreak'],
    bulletList: ['listItem'],
    orderedList: ['listItem'],
    listItem: ['paragraph', 'heading', 'bulletList', 'orderedList'],
  }
  const pending = [{ value: content, depth: 0 }]
  let count = 0
  while (pending.length) {
    const item = pending.pop()!
    if (++count > 6000 || item.depth > 18) return false
    const parsed = node.safeParse(item.value)
    if (!parsed.success) return false
    const current = parsed.data
    if (current.type === 'text' && !current.text) return false
    if (current.type === 'listItem' && (current.content?.[0] as { type?: string } | undefined)?.type !== 'paragraph') return false
    if ((current.type === 'bulletList' || current.type === 'orderedList') && !current.content?.length) return false
    for (const child of current.content ?? []) {
      if (!children[current.type]?.includes((child as { type?: typeof TYPES[number] } | null)?.type ?? 'doc')) return false
      pending.push({ value: child, depth: item.depth + 1 })
    }
  }
  return true
}

export const documentId = z.uuid()
export const snapshot = z.object({
  title: z.string().trim().min(1).max(160),
  revision: z.number().int().min(0).max(2_000_000_000),
  content: z.custom<Record<string, unknown>>(isDocument),
}).strict()

export const DRAFT_SIZE_LIMIT = 256 * 1024
export const documentSummary = { id: true, title: true, revision: true, updatedAt: true } as const

export const requireDocumentUser = () => requireAuth(undefined, ['uploads:view', 'uploads:manage'])

export function documentError(cause: unknown) {
  const message = cause instanceof Error ? cause.message : ''
  if (message === 'Unauthorized') return unauthorized()
  if (message === 'Forbidden') return forbidden()
  const code = (cause as { code?: string } | null)?.code
  if (code === 'P2002') return error('Für diesen Entwurf existiert bereits ein gespeicherter Stand.', 409)
  if (code === 'P2021') return error('Die Entwurfsablage ist auf diesem Server noch nicht eingerichtet.', 503)
  return error('Der Entwurf konnte nicht verarbeitet werden.', 500)
}
