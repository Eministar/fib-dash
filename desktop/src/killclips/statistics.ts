import { api } from '../api'
import { $, errorText, escapeHtml, initials } from '../dom'

// Kills je Agent und Woche, dieselben Zahlen wie in der Statistik im Dashboard.

interface Statistics {
  weeks: { start: string; label: string }[]
  rows: { agentId: string; name: string; avatarUrl: string | null; kills: number[]; total: number; deaths: number }[]
}

let revision = 0

function tableHtml({ weeks, rows }: Statistics) {
  const max = Math.max(1, ...rows.flatMap((row) => row.kills))
  const head = weeks.map((week, index) => `<th scope="col" title="Woche ab ${escapeHtml(week.label)}">${index === weeks.length - 1 ? 'Aktuell' : escapeHtml(week.label)}</th>`).join('')
  const body = rows.map((row) => {
    const avatar = row.avatarUrl?.startsWith('https://')
      ? `<span class="kc-stats-avatar" style="background-image:url('${escapeHtml(encodeURI(row.avatarUrl))}')"></span>`
      : `<span class="kc-stats-avatar">${escapeHtml(initials(row.name))}</span>`
    // Je mehr Kills, desto kräftiger die Zelle.
    const cells = row.kills.map((kills) => `<td><span class="kc-stats-cell" style="--strength:${kills ? Math.round(15 + 45 * (kills / max)) : 0}%">${kills}</span></td>`).join('')
    return `<tr><th scope="row"><span class="kc-stats-agent">${avatar}<span class="truncate">${escapeHtml(row.name)}</span></span></th>${cells}<td>${row.deaths}</td><td class="type-body-strong">${row.total}</td></tr>`
  }).join('')
  return `<table class="kc-stats"><thead><tr><th scope="col">Agent</th>${head}<th scope="col">Tode</th><th scope="col">Kills</th></tr></thead><tbody>${body}</tbody></table>`
}

export async function showStatistics() {
  const request = ++revision
  const box = $('kc-stats')
  try {
    const data = await api.get<Statistics>('/api/kill-clips/statistics')
    if (request !== revision) return
    box.innerHTML = data.rows.length ? tableHtml(data) : '<div class="empty small">In den letzten acht Wochen gab es keine Kill-Clips.</div>'
  } catch (error) {
    if (request === revision) box.innerHTML = `<div class="empty small">Statistik konnte nicht geladen werden: ${escapeHtml(errorText(error))}</div>`
  }
}
