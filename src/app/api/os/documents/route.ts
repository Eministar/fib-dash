import { success } from '@/lib/api-response'
import { documentError, documentSummary, requireDocumentUser } from '@/lib/os/documents-server'
import { prisma } from '@/lib/prisma'

export async function GET() {
  try {
    const { id: ownerId } = await requireDocumentUser()
    const drafts = await prisma.osDocument.findMany({
      where: { ownerId },
      select: documentSummary,
      orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
    })
    return success(drafts)
  } catch (cause) {
    return documentError(cause)
  }
}
