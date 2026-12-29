'use client'

import { useState } from 'react'

import { SearchInput } from '@/components/ui/filter-bar'
import { useDebouncedValue } from '@/hooks/use-debounced-value'
import { useFetch } from '@/hooks/use-fetch'
import type { DirectoryPerson, MdtPersonFile, PersonDirectory } from '@/lib/mdt/mdt'
import { formatDate } from '@/lib/utils'

import { MDT_REFRESH_MS, penalty } from './mdt-paper'

const personLine = (person: DirectoryPerson) => [
  person.personNumber ?? 'Aus dem MDT',
  person.dateOfBirth && `geb. ${formatDate(person.dateOfBirth)}`,
  person.occupation,
].filter(Boolean).join(' · ')

/** Personensuche über MDT und eigene Akten. */
export function PersonPicker({ exclude = [], onPick }: { exclude?: string[]; onPick: (person: DirectoryPerson) => void }) {
  const [search, setSearch] = useState('')
  const query = useDebouncedValue(search).trim()
  const { data, loading, error } = useFetch<PersonDirectory>(query.length >= 2 ? `/api/mdt/persons?limit=8&search=${encodeURIComponent(query)}` : null, MDT_REFRESH_MS)
  const items = data?.items.filter((person) => !exclude.includes(person.key)) ?? []
  return (
    <div className="space-y-2">
      <SearchInput value={search} onChange={setSearch} label="Person suchen" placeholder="Name, Kennzeichen oder Kennung" />
      {query.length >= 2 && (
        error || data?.error ? <p role="alert" className="text-[12.5px] text-red-400">{error ?? data?.error}</p>
          : !data && loading ? <p className="text-[12.5px] text-[#98989d]">Suche läuft …</p>
            : items.length === 0 && <p className="text-[12.5px] text-[#98989d]">Keine Person gefunden.</p>
      )}
      {query.length >= 2 && items.length > 0 && (
        <ul className="divide-y divide-[#2c2c2e] rounded-[10px] border border-[#38383a]">
          {items.map((person) => (
            <li key={person.key}>
              <button type="button" className="block w-full px-3 py-2 text-left hover:bg-[#2c2c2e]" onClick={() => { onPick(person); setSearch('') }}>
                <span className="block text-[13.5px] font-medium text-white">{person.firstName} {person.lastName}{person.activeWarrants > 0 && <span className="ml-2 text-[11.5px] text-red-400">Haftbefehl aktiv</span>}</span>
                <span className="block text-[11.5px] text-[#98989d]">{personLine(person)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

/** Gewählte Person mit dem Wichtigsten aus dem MDT: Haftbefehle, Strafakten, Fahrzeuge. */
export function PickedPerson({ person }: { person: DirectoryPerson }) {
  const { data, error } = useFetch<MdtPersonFile>(person.inMdt && person.identifier ? `/api/mdt/person?identifier=${encodeURIComponent(person.identifier)}` : null, MDT_REFRESH_MS)
  const profile = data?.profile
  const cases = profile?.cases?.as_criminal
  return (
    <div className="min-w-0 space-y-1.5">
      <p className="text-[13.5px] font-medium text-white">{person.firstName} {person.lastName}</p>
      <p className="text-[11.5px] text-[#98989d]">{personLine(person)}</p>
      {!person.inMdt ? <p className="text-[12px] text-[#98989d]">Nicht im MDT gefunden.</p>
        : error ? <p role="alert" className="text-[12px] text-red-400">{error}</p>
          : !profile ? <p className="text-[12px] text-[#98989d]">MDT-Daten werden geladen …</p> : (
            <>
              <p className="text-[12.5px] text-[#d4d4d4]">
                {[
                  cases ? `${cases.length} Strafakten` : 'Strafakten nicht abrufbar',
                  person.activeWarrants === 1 ? '1 aktiver Haftbefehl' : `${person.activeWarrants} aktive Haftbefehle`,
                  profile.vehicles && `${profile.vehicles.length} Fahrzeuge`,
                  profile.totals && penalty(profile.totals),
                ].filter(Boolean).join(' · ')}
              </p>
              {cases && cases.length > 0 && <ul className="list-disc pl-4 text-[12px] text-[#c7c7cc]">{cases.slice(0, 4).map((item) => <li key={item.id}>#{item.id} {item.title ?? 'Titel zensiert'}</li>)}{cases.length > 4 && <li>und {cases.length - 4} weitere</li>}</ul>}
              {profile.vehicles && profile.vehicles.length > 0 && <p className="text-[12px] text-[#c7c7cc]">{profile.vehicles.slice(0, 6).map((vehicle) => `${vehicle.model_label ?? vehicle.model ?? 'Fahrzeug'} (${vehicle.plate})`).join(', ')}{profile.vehicles.length > 6 ? ` und ${profile.vehicles.length - 6} weitere` : ''}</p>}
            </>
          )}
    </div>
  )
}
