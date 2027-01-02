import { handleChangeHistory } from '@/lib/audit/change-history-route'

export async function POST() {
  return handleChangeHistory('undo')
}
