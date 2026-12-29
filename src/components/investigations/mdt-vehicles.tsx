'use client'

import type { ReactNode } from 'react'

import Link from '@/components/os/kit/app-navigation'
import { Badge } from '@/components/ui/badge'
import { ListSkeleton } from '@/components/ui/loading'
import { useFetch } from '@/hooks/use-fetch'
import type { DirectoryVehicle, VehicleDirectory } from '@/lib/mdt/mdt'

/** Trefferliste der MDT-Fahrzeuge. Was mit einem Treffer passiert, bestimmt der Aufrufer. */
export function MdtVehicleList({ search, action }: { search: string; action: (vehicle: DirectoryVehicle) => ReactNode }) {
  const { data, error, loading } = useFetch<VehicleDirectory>(`/api/mdt/vehicles?${new URLSearchParams({ search: search.trim() })}`)
  if (loading && !data) return <ListSkeleton rows={3} />
  const problem = error || data?.error || (data && !data.configured ? 'Das MDT ist nicht verbunden.' : null)
  if (problem) return <p role="alert" className="py-3 text-[12.5px] text-[#98989d]">{problem}</p>
  if (!data?.total) return <p className="py-3 text-[12.5px] text-[#98989d]">Kein Fahrzeug im MDT gefunden.</p>
  return (
    <>
      <ul className="divide-y divide-[#2c2c2e]">
        {data.items.map((vehicle) => (
          <li key={vehicle.plate} className="flex flex-wrap items-center justify-between gap-3 py-2.5">
            <div className="min-w-0">
              <p className="flex flex-wrap items-center gap-2 text-[13.5px] font-semibold text-white">
                {vehicle.plate}{vehicle.wanted?.active && <Badge variant="warning">Fahndung</Badge>}
              </p>
              <p className="text-[12.5px] text-[#98989d]">
                {vehicle.model_label ?? vehicle.model ?? 'Modell unbekannt'} · {vehicle.owner?.identifier
                  ? <Link href={`/investigations/persons?mdt=${encodeURIComponent(vehicle.owner.identifier)}`}>{vehicle.owner.name ?? 'Halter öffnen'}</Link>
                  : vehicle.owner?.name ?? 'Halter unbekannt'}
              </p>
            </div>
            {action(vehicle)}
          </li>
        ))}
      </ul>
      {data.total > data.items.length && <p className="pt-2 text-[12px] text-[#98989d]">{data.items.length} von {data.total.toLocaleString('de-DE')} Fahrzeugen. Suche eingrenzen, um weitere zu sehen.</p>}
    </>
  )
}
