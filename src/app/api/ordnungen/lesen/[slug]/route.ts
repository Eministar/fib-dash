import { requireAuth } from '@/lib/auth'
import { error, forbidden, notFound, success, unauthorized } from '@/lib/api-response'
import { buildSectionOutline, renderMarkdownDocument } from '@/lib/core/markdown'
import { prisma } from '@/lib/prisma'

export async function GET(_request: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params

  try {
    await requireAuth()
    const regulation = await prisma.ordnung.findUnique({
      where: { slug },
      select: { slug: true, title: true, description: true, updatedAt: true, content: true, category: { select: { label: true } } },
    })
    if (!regulation) return notFound('Dienstvorschrift')
    const { content, ...metadata } = regulation
    const document = renderMarkdownDocument(content)
    return success({ ...metadata, html: document.html, outline: buildSectionOutline(document.headings) })
  } catch (cause) {
    if (cause instanceof Error && cause.message === 'Unauthorized') return unauthorized()
    if (cause instanceof Error && cause.message === 'Forbidden') return forbidden()
    return error('Die Dienstvorschrift konnte nicht geladen werden.', 500)
  }
}
