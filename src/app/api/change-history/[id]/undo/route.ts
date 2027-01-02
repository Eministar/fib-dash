import { handleChangeHistory } from '@/lib/audit/change-history-route'

/** Nimmt eine API-Änderung zurück. Die ID steht in der Antwort der Änderung im Header `X-Change-Id`. */
export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  return handleChangeHistory('undo', (await params).id)
}
