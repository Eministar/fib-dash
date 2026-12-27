'use client'

import { useFetch } from '@/hooks/use-fetch'
import { cn } from '@/lib/utils'
import type { KillClipStatsPayload } from '@/lib/kill-clips/kill-clip-stats'

/** Kills je Agent und Woche. Je mehr Kills, desto kräftiger die Zelle. */
export function KillClipStatistics() {
  const { data, loading, error } = useFetch<KillClipStatsPayload>('/api/kill-clips/statistics')
  const max = Math.max(1, ...(data?.rows ?? []).flatMap((row) => row.kills))

  return (
    <section className="rounded-[12px] bg-[#1c1c1e] p-4 sm:p-5">
      <h2 className="text-[14px] font-semibold text-white">Kills pro Agent und Woche</h2>
      <p className="mt-0.5 text-[12px] leading-relaxed text-[#98989d]">
        Letzte acht Wochen, unabhängig vom Zeitraum oben. Gezählt werden Kills aus veröffentlichten Kill-Clips.
      </p>
      {!data ? (
        <p className="py-4 text-[12.5px] text-[#8e8e93]">{loading ? 'Wird geladen …' : error ?? 'Die Kills konnten nicht geladen werden.'}</p>
      ) : data.rows.length === 0 ? (
        <p className="py-4 text-[12.5px] text-[#8e8e93]">In den letzten acht Wochen wurden keine Kill-Clips veröffentlicht.</p>
      ) : (
        <div className="-mx-4 mt-4 max-h-[480px] overflow-auto sm:-mx-5">
          <table className="w-full min-w-[720px] border-collapse text-left text-[12.5px]">
            <thead className="sticky top-0 bg-[#1c1c1e]">
              <tr className="text-[12px] text-[#8e8e93]">
                <th scope="col" className="px-4 py-2 font-medium sm:pl-5">Agent</th>
                {data.weeks.map((week, index) => (
                  <th key={week.start} scope="col" className="px-1 py-2 text-center font-medium" title={`Woche ab ${week.label}`}>
                    {index === data.weeks.length - 1 ? 'Aktuell' : `ab ${week.label}`}
                  </th>
                ))}
                <th scope="col" className="px-3 py-2 text-right font-medium">Tode</th>
                <th scope="col" className="px-3 py-2 pr-4 text-right font-medium text-[#c7c7cc] sm:pr-5">Kills</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.045]">
              {data.rows.map((row) => (
                <tr key={row.agentId}>
                  <th scope="row" className="px-4 py-1.5 font-medium text-[#e5e5e5] sm:pl-5">
                    <span className="flex items-center gap-2.5">
                      {row.avatarUrl ? (
                        <span className="h-7 w-7 shrink-0 rounded-full bg-cover bg-center" style={{ backgroundImage: `url(${row.avatarUrl})` }} aria-hidden />
                      ) : (
                        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#3a3a3c] text-[11px] font-semibold text-[#d4d4d4]" aria-hidden>{row.name.charAt(0)}</span>
                      )}
                      <span className="max-w-[200px] truncate">{row.name}</span>
                    </span>
                  </th>
                  {row.kills.map((value, index) => (
                    <td key={data.weeks[index].start} className="px-1 py-1.5">
                      <span
                        className={cn('block rounded-[5px] py-1 text-center tabular-nums', value ? 'font-medium text-white' : 'bg-[#2c2c2e] text-[#8e8e93]')}
                        style={value ? { backgroundColor: `rgba(10, 132, 255, ${0.2 + 0.45 * (value / max)})` } : undefined}
                      >
                        {value}
                      </span>
                    </td>
                  ))}
                  <td className={cn('px-3 py-1.5 text-right tabular-nums', row.deaths ? 'text-[#e5e5e5]' : 'text-[#636366]')}>{row.deaths}</td>
                  <td className="px-3 py-1.5 pr-4 text-right font-semibold text-white tabular-nums sm:pr-5">{row.total}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}
