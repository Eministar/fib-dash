'use client'

import { useMemo, useState } from 'react'
import { ArrowDown, ArrowUp, Search } from 'lucide-react'
import type { PublicationTable } from '@/lib/publications/publications'

const collator = new Intl.Collator('de', { numeric: true, sensitivity: 'base' })

/** Öffentliche Tabelle: durchsuchbar und per Klick auf die Überschrift sortierbar. */
export function PublicTable({ table }: { table: PublicationTable }) {
  const [search, setSearch] = useState('')
  const [sort, setSort] = useState<{ column: number; descending: boolean } | null>(null)

  const rows = useMemo(() => {
    const query = search.trim().toLowerCase()
    const filtered = query ? table.rows.filter((row) => row.some((cell) => cell.toLowerCase().includes(query))) : table.rows
    if (!sort) return filtered
    return [...filtered].sort((a, b) => collator.compare(a[sort.column] ?? '', b[sort.column] ?? '') * (sort.descending ? -1 : 1))
  }, [table.rows, search, sort])

  const toggleSort = (column: number) => setSort((current) => (
    current?.column === column ? (current.descending ? null : { column, descending: true }) : { column, descending: false }
  ))

  return (
    <div>
      {table.rows.length > 8 && (
        <label className="mb-3 flex items-center gap-2 border border-[#aebdcb] bg-[#f3f6f8] px-3">
          <Search size={15} className="text-[#4a5c6e]" aria-hidden />
          <span className="sr-only">Tabelle durchsuchen</span>
          <input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Tabelle durchsuchen …"
            className="h-10 w-full bg-transparent text-[13.5px] text-[#183650] outline-none placeholder:text-[#4a5c6e]"
          />
        </label>
      )}
      <div className="overflow-x-auto border border-[#aebdcb]">
        <table className="w-full border-collapse text-left text-[13px]">
          <thead className="bg-[#e5ecf2]">
            <tr>
              {table.columns.map((column, index) => (
                <th key={index} scope="col" aria-sort={sort?.column === index ? (sort.descending ? 'descending' : 'ascending') : undefined} className="border-b border-[#aebdcb] p-0 font-medium text-[#183650]">
                  <button type="button" onClick={() => toggleSort(index)} className="flex w-full items-center gap-1.5 whitespace-nowrap px-3 py-2.5 text-left hover:text-[#752f18] focus-visible:outline focus-visible:outline-2">
                    {column}
                    {sort?.column === index && (sort.descending ? <ArrowDown size={13} /> : <ArrowUp size={13} />)}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, rowIndex) => (
              <tr key={rowIndex} className="border-b border-[#cdd7de] last:border-0 even:bg-[#f3f6f8]">
                {row.map((cell, cellIndex) => <td key={cellIndex} className="whitespace-pre-wrap px-3 py-2.5 align-top text-[#233344]">{cell}</td>)}
              </tr>
            ))}
          </tbody>
        </table>

      </div>
      {rows.length === 0 && <p className="px-3 py-6 text-center text-[13px] text-[#4a5c6e]">{search ? 'Keine Treffer.' : 'Die Tabelle ist leer.'}</p>}
      <p className="mt-2 text-[12px] text-[#4a5c6e]">{rows.length} von {table.rows.length} Einträgen</p>
    </div>
  )
}
