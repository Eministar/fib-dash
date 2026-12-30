import { api } from '../api'
import { $, errorText, fillOptions, selectValue, type DropdownElement } from '../dom'

// Einstellungen → Konto: eigener Geburtstag für die Glückwünsche in Discord.

type Birthday = { hasAgent: boolean; day: string | null }

const NOTE = 'Freiwillig und ohne Jahr. An diesem Tag wird Ihnen in Discord gratuliert.'
const MONTHS = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember']
const two = (value: number) => String(value).padStart(2, '0')

let saved: string | null = null

function render({ hasAgent, day }: Birthday) {
  saved = day
  $('s-birthday').hidden = !hasAgent
  $('s-birthday-note').textContent = NOTE
  $('s-birthday-clear').hidden = !day
  selectValue($<DropdownElement>('s-birthday-month'), day?.slice(0, 2) ?? null)
  selectValue($<DropdownElement>('s-birthday-day'), day?.slice(3) ?? null)
}

async function save(day: string | null) {
  try {
    render(await api.put<Birthday>('/api/desktop/birthday', { day }))
  } catch (error) {
    $('s-birthday-note').textContent = errorText(error)
  }
}

export function initBirthday() {
  fillOptions('s-birthday-day-options', Array.from({ length: 31 }, (_, i) => ({ id: two(i + 1), label: `${i + 1}.` })))
  fillOptions('s-birthday-month-options', MONTHS.map((label, i) => ({ id: two(i + 1), label })))
  const changed = () => {
    const [month, day] = [$<DropdownElement>('s-birthday-month').value, $<DropdownElement>('s-birthday-day').value]
    if (month && day && `${month}-${day}` !== saved) void save(`${month}-${day}`)
  }
  $('s-birthday-day').addEventListener('change', changed)
  $('s-birthday-month').addEventListener('change', changed)
  $('s-birthday-clear').addEventListener('click', () => void save(null))
}

/** Beim Öffnen der Einstellungen. Ältere Server kennen den Geburtstag noch nicht, dann bleibt die Zeile weg. */
export async function loadBirthday() {
  render(await api.get<Birthday>('/api/desktop/birthday').catch(() => ({ hasAgent: false, day: null })))
}
