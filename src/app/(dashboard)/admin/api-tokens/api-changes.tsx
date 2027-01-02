'use client'

import { format } from 'date-fns'
import { de } from 'date-fns/locale'
import { Redo2, Undo2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useConfirm } from '@/components/ui/confirm-dialog'
import { useToast } from '@/components/ui/toast'
import { useApi } from '@/hooks/use-api'
import { useFetch } from '@/hooks/use-fetch'
import type { ApiChange as StoredApiChange } from '@/lib/audit/change-history'

type ApiChange = Omit<StoredApiChange, 'createdAt' | 'undoneAt'> & { createdAt: string; undoneAt: string | null }

const COUNT_LABELS = { created: 'neu', updated: 'geändert', deleted: 'gelöscht' } as const

function summarize(change: ApiChange): string {
  return change.changes.map((entry) => {
    const counts = (Object.keys(COUNT_LABELS) as (keyof typeof COUNT_LABELS)[])
      .filter((kind) => entry[kind] > 0)
      .map((kind) => `${entry[kind]} ${COUNT_LABELS[kind]}`)
    return `${entry.model}: ${counts.join(', ')}`
  }).join(' · ')
}

/** Letzte Änderungen über API-Tokens, jede einzeln zurücknehmbar. */
export function ApiChanges() {
  const { data, loading, error, refetch } = useFetch<ApiChange[]>('/api/change-history/api-changes')
  const { execute, loading: saving } = useApi()
  const { addToast } = useToast()
  const confirm = useConfirm()

  const apply = async (change: ApiChange, direction: 'undo' | 'redo') => {
    const undo = direction === 'undo'
    const confirmed = await confirm({
      title: undo ? 'Änderung zurücknehmen?' : 'Änderung wiederherstellen?',
      description: change.hasExternalSideEffects
        ? 'Die Daten im Dashboard werden angepasst. Bereits verschickte Discord-Nachrichten bleiben bestehen.'
        : 'Die Daten im Dashboard werden angepasst.',
      confirmLabel: undo ? 'Zurücknehmen' : 'Wiederherstellen',
    })
    if (!confirmed) return
    try {
      await execute(`/api/change-history/${change.id}/${direction}`, { method: 'POST' })
      addToast({ type: 'success', title: undo ? 'Änderung zurückgenommen' : 'Änderung wiederhergestellt' })
    } catch (cause) {
      addToast({ type: 'error', title: 'Nicht möglich', message: cause instanceof Error ? cause.message : '' })
    }
    await refetch()
  }

  return (
    <section className="rounded-[10px] bg-[#1c1c1e] border border-[#38383a] overflow-hidden">
      <div className="px-5 py-3.5 border-b border-[#38383a]">
        <h2 className="text-[13.5px] font-medium text-[#eee]">Änderungen über die API</h2>
        <p className="text-[11.5px] text-[#8e8e93]">Der alte Stand bleibt dauerhaft gespeichert. Hier stehen die letzten 50 Änderungen.</p>
      </div>
      {!data?.length ? (
        <p className="px-5 py-6 text-[12.5px] text-[#8e8e93]">
          {loading ? 'Wird geladen …' : error ?? 'Noch keine Änderungen über die API.'}
        </p>
      ) : (
        <ul className="divide-y divide-[#38383a]">
          {data.map((change) => {
            const undone = change.status === 'UNDONE'
            return (
              <li key={change.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3.5">
                <div className="flex-1 min-w-[220px]">
                  <p className="text-[13.5px] font-medium text-[#eee]">
                    {change.label}
                    {undone && <span className="ml-2 text-[11.5px] font-normal text-[#8e8e93]">zurückgenommen</span>}
                  </p>
                  <p className="text-[11.5px] text-[#8e8e93]">
                    {format(new Date(change.createdAt), 'dd.MM.yyyy HH:mm', { locale: de })} · {change.token}
                    {change.actor && ` · ${change.actor}`}
                  </p>
                  <p className="text-[11.5px] text-[#8e8e93] break-words">
                    <code className="font-mono">{change.method} {change.path}</code>
                    {change.changes.length > 0 && ` · ${summarize(change)}`}
                  </p>
                </div>
                <Button size="sm" variant="secondary" disabled={saving} onClick={() => apply(change, undone ? 'redo' : 'undo')}>
                  {undone ? <Redo2 size={14} /> : <Undo2 size={14} />}
                  {undone ? 'Wiederherstellen' : 'Zurücknehmen'}
                </Button>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
