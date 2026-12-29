'use client'

import { RefreshCw } from 'lucide-react'

import { useFetch } from '@/hooks/use-fetch'
import type { PlayerField } from '@/lib/duty/player-fields'

type Ingame = {
  state: 'no-agent' | 'not-linked' | 'not-configured' | 'offline' | 'online'
  fields: PlayerField[]
}

const HINTS: Partial<Record<Ingame['state'], string>> = {
  'not-linked': 'In deiner Akte fehlt die Discord-ID. Die Personalabteilung kann sie eintragen.',
  'not-configured': 'Die Verbindung zum Spielserver ist nicht eingerichtet.',
  offline: 'Du bist gerade nicht auf dem Server. Deine Daten erscheinen hier, sobald du verbunden bist.',
}

/** Alles, was der Spielserver über den eigenen Charakter liefert (Konto-Seite). */
export function AgentIngamePanel() {
  const { data, loading, error, refetch } = useFetch<Ingame>('/api/account/ingame', 60_000)
  if (data?.state === 'no-agent') return null

  const money = data?.fields.filter((field) => field.money) ?? []
  const details = data?.fields.filter((field) => !field.money) ?? []
  const hint = error ?? (data ? HINTS[data.state] ?? (data.fields.length === 0 ? 'Der Spielserver liefert keine Angaben zu dir.' : null) : 'Wird geladen …')

  return (
    <section className="glass-panel-elevated rounded-[14px] p-6" aria-labelledby="ingame-title">
      <div className="flex items-center justify-between gap-3 mb-4">
        <div>
          <h3 id="ingame-title" className="text-[13.5px] font-semibold text-[#eee]">Mein Charakter</h3>
          <p className="text-[11.5px] text-[#8e8e93] mt-0.5">Live vom Spielserver, nur für dich sichtbar.</p>
        </div>
        <button type="button" onClick={() => void refetch()} disabled={loading} className="ui-press inline-flex h-9 w-9 items-center justify-center rounded-[6px] hover:bg-[#2c2c2e] disabled:opacity-50" aria-label="Spieldaten aktualisieren" title="Aktualisieren">
          <RefreshCw size={14} className="text-[#8e8e93]" aria-hidden />
        </button>
      </div>

      {hint ? <p role={error ? 'alert' : 'status'} className="text-[12.5px] text-[#8e8e93]">{hint}</p> : (
        <>
          {money.length > 0 && (
            <dl className="mb-4 flex flex-wrap gap-x-8 gap-y-3 border-b border-[#38383a]/60 pb-4">
              {money.map((field) => (
                <div key={field.key}>
                  <dt className="text-[12px] text-[#8e8e93]">{field.label}</dt>
                  <dd className="text-[20px] font-semibold tabular-nums text-[#eee]">{field.value}</dd>
                </div>
              ))}
            </dl>
          )}
          <dl className="grid gap-x-8 gap-y-2.5 text-[12.5px] sm:grid-cols-2">
            {details.map((field) => (
              <div key={field.key} className="min-w-0">
                <dt className="text-[#8e8e93]">{field.label}</dt>
                <dd className="break-words text-[#eee]">{field.value}</dd>
              </div>
            ))}
          </dl>
        </>
      )}
    </section>
  )
}
