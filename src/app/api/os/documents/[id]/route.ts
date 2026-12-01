import { error, notFound, success } from '@/lib/api-response'
import { DRAFT_SIZE_LIMIT, documentError, documentId, documentSummary, requireDocumentUser, snapshot } from '@/lib/os/documents-server'
import { prisma } from '@/lib/prisma'
import type { Prisma } from '@/generated/prisma/client'

type Context = { params: Promise<{ id: string }> }

export async function GET(_request: Request, { params }: Context) {
  try {
    const { id: ownerId } = await requireDocumentUser()
    const { id } = await params
    if (!documentId.safeParse(id).success) return notFound('Entwurf')
    const draft = await prisma.osDocument.findUnique({
      where: { id, ownerId },
      select: { ...documentSummary, content: true },
    })
    return draft ? success(draft) : notFound('Entwurf')
  } catch (cause) {
    return documentError(cause)
  }
}

export async function PUT(request: Request, { params }: Context) {
  try {
    const { id: ownerId } = await requireDocumentUser()
    const { id } = await params
    if (!documentId.safeParse(id).success) return notFound('Entwurf')
    const raw = await request.text()
    if (Buffer.byteLength(raw, 'utf8') > DRAFT_SIZE_LIMIT) return error('Dieser Entwurf überschreitet das Speicherlimit.', 413)
    let value: unknown
    try { value = JSON.parse(raw) } catch { return error('Ungültiger Entwurf.') }
    const input = snapshot.safeParse(value)
    if (!input.success) return error('Der Entwurf enthält eine nicht unterstützte Struktur oder einen ungültigen Titel.')
    const { title, revision } = input.data
    const content = input.data.content as Prisma.InputJsonObject

    if (revision === 0) {
      return success(await prisma.osDocument.create({ data: { id, ownerId, title, content }, select: documentSummary }), 201)
    }
    const saved = await prisma.osDocument.updateMany({
      where: { id, ownerId, revision },
      data: { title, content, revision: { increment: 1 } },
    })
    if (!saved.count) {
      const current = await prisma.osDocument.findUnique({ where: { id, ownerId }, select: { id: true } })
      return current ? error('Der Entwurf wurde inzwischen in einem anderen Fenster geändert.', 409) : notFound('Entwurf')
    }
    return success({ id, title, revision: revision + 1 })
  } catch (cause) {
    return documentError(cause)
  }
}
