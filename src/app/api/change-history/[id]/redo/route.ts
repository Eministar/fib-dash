import { handleChangeHistory } from '@/lib/audit/change-history-route'

/** Führt eine zurückgenommene API-Änderung wieder aus. */
export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  return handleChangeHistory('redo', (await params).id)
}
