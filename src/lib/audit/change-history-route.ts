import { getCurrentAuth, type CurrentAuth } from '@/lib/auth'
import { error, forbidden, notFound, success, unauthorized } from '@/lib/api-response'
import { applyApiChange, applyChangeHistory, ChangeHistoryConflictError } from '@/lib/audit/change-history'
import { hasAnyPermission } from '@/lib/permissions'

/** Benutzerverwalter sehen alle API-Änderungen, ein Token sonst nur seine eigenen. */
export function apiChangeScope(auth: CurrentAuth): { tokenId?: string } {
  if (hasAnyPermission(auth.user, ['users:manage'])) return {}
  if (!auth.api) throw new Error('Forbidden')
  return { tokenId: auth.api.tokenId }
}

export async function requireHistoryAuth(): Promise<CurrentAuth> {
  const auth = await getCurrentAuth()
  if (!auth) throw new Error('Unauthorized')
  if (auth.portal) throw new Error('Forbidden')
  return auth
}

export function changeHistoryError(cause: unknown) {
  const message = cause instanceof Error ? cause.message : 'Serverfehler'
  if (message === 'Unauthorized') return unauthorized()
  if (message === 'Forbidden') return forbidden()
  if (cause instanceof ChangeHistoryConflictError) return error(message, 409)
  return error(message, 500)
}

/** Ohne `changeSetId` die letzte eigene Dashboard-Änderung, sonst die genannte API-Änderung. */
export async function handleChangeHistory(direction: 'undo' | 'redo', changeSetId?: string) {
  try {
    const auth = await requireHistoryAuth()
    const result = changeSetId
      ? await applyApiChange(auth.user.id, direction, changeSetId, apiChangeScope(auth).tokenId)
      : await applyChangeHistory(auth.user.id, direction)
    if (!result) return notFound('Änderung')
    await queueAffectedSyncs(result.affectedModels).catch((cause) => {
      console.error(`[change-history] Resync nach ${direction} fehlgeschlagen:`, cause)
    })
    return success(result.action)
  } catch (cause) {
    return changeHistoryError(cause)
  }
}

async function queueAffectedSyncs(models: string[]) {
  const set = new Set(models)
  const discord = await import('@/lib/discord/discord-integration')
  if ([
    'Agent', 'AgentTraining', 'Rank', 'Training', 'Tier', 'TierRank', 'Unit',
    'UserUnitAssignment', 'SystemSetting', 'RankChangeListEntry', 'PromotionLog', 'Termination',
  ].some((model) => set.has(model))) {
    discord.queueAllAgentRoleSync()
  }
  if (set.has('AbsenceNotice')) discord.queueDiscordAbsenceStatusUpdate()
  if (set.has('DutyTimeSession')) discord.queueDiscordDutyStatusUpdate()
}
