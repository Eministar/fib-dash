'use client'

import { useMemo, useState } from 'react'
import { Send } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { DateField } from '@/components/ui/date-field'
import { Modal } from '@/components/ui/modal'
import { Select } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { useToast } from '@/components/ui/toast'
import { useAuth } from '@/context/auth-context'
import { useApi } from '@/hooks/use-api'
import { useFetch } from '@/hooks/use-fetch'
import { displayBadgeNumber } from '@/lib/agents/badge-number'
import { notifyLiveUpdate } from '@/lib/core/live-updates'
import { hasPermission } from '@/lib/permissions'
import { toLocalDateTimeInput } from '@/lib/utils'

function dateAfterDays(days: number) {
  const date = new Date()
  date.setDate(date.getDate() + days)
  return toLocalDateTimeInput(date).slice(0, 10)
}

/** Eigene Abwesenheit eintragen; mit Personalrechten auch für andere. Bei jedem Öffnen neu einhängen. */
export function AbsenceDialog({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const { user } = useAuth()
  const { addToast } = useToast()
  const { execute, loading } = useApi()
  const canManage = hasPermission(user, 'agents:write')
  const { data: agents } = useFetch<{ id: string; firstName: string; lastName: string; badgeNumber: string }[]>(canManage ? '/api/agents' : null)
  const [agentId, setAgentId] = useState('')
  const [duration, setDuration] = useState('3')
  const [endsAt, setEndsAt] = useState(dateAfterDays(3))
  const [reason, setReason] = useState('')

  const agentOptions = useMemo(() => [
    ...(user?.discordId ? [{ value: '', label: 'Eigene Abmeldung' }] : []),
    ...(agents ?? []).map((agent) => ({ value: agent.id, label: `${agent.firstName} ${agent.lastName} #${displayBadgeNumber(agent.badgeNumber)}` })),
  ], [agents, user?.discordId])

  const submit = async () => {
    try {
      await execute('/api/absences', {
        method: 'POST',
        body: JSON.stringify({ reason: reason.trim(), endsAt, ...(canManage && agentId ? { agentId } : {}) }),
      })
      addToast({ type: 'success', title: 'Abmeldung eingetragen' })
      notifyLiveUpdate()
      onSaved()
      onClose()
    } catch (err) {
      addToast({ type: 'error', title: 'Abmeldung fehlgeschlagen', message: err instanceof Error ? err.message : '' })
    }
  }

  return (
    <Modal open onClose={onClose} title="Abmeldung eintragen" description="Tragen Sie eine Abwesenheit ein. Sie endet automatisch zum gewählten Datum.">
      <div className="space-y-4">
        {canManage && (
          <Select label="Agent" value={agentId} onValueChange={setAgentId} options={agentOptions} placeholder={user?.discordId ? 'Eigene Abmeldung oder Agent wählen' : 'Agent wählen...'} />
        )}
        <Select
          label="Dauer"
          value={duration}
          onValueChange={(value) => { setDuration(value); setEndsAt(dateAfterDays(Number(value))) }}
          options={[
            { value: '1', label: '1 Tag' },
            { value: '2', label: '2 Tage' },
            { value: '3', label: '3 Tage' },
            { value: '5', label: '5 Tage' },
            { value: '7', label: '1 Woche' },
            { value: '14', label: '2 Wochen' },
          ]}
        />
        <DateField label="Abgemeldet bis" value={endsAt} onChange={(value) => { setDuration(''); setEndsAt(value) }} allowClear={false} />
        <Textarea label="Grund" value={reason} onChange={(event) => setReason(event.target.value)} rows={4} placeholder="Grund der Abmeldung..." required />
        <div className="flex justify-end gap-2 pt-1">
          <Button variant="secondary" size="sm" onClick={onClose}>Abbrechen</Button>
          <Button size="sm" onClick={() => void submit()} loading={loading} disabled={!reason.trim() || !endsAt || (!user?.discordId && !agentId)}>
            <Send size={13} strokeWidth={2} />
            Eintragen
          </Button>
        </div>
      </div>
    </Modal>
  )
}
