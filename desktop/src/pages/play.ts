import { api } from '../api'
import { backend } from '../backend'
import { $, errorText, escapeHtml, fillOptions, initials, selectValue, showMessage, type ButtonElement, type DropdownElement } from '../dom'
import { formatBytes } from '../format'
import { analyseLag, type LagCause, type LagMoment, type LagSession } from '../lag'

// Spielen: Spielstart per Knopf, „Wer zockt heute“ und Lag-Finder.

type Plan = { canJoin: boolean; myTime: string | null; players: { id: string; name: string; badge: string; avatarUrl: string | null; time: string }[] }

const REFRESH_MS = 30_000
const CLOSE_KEY = 'fib-desktop.close-programs'
const DEFAULT_TIME = '20:00'
/** 12:00 bis 01:30 in halben Stunden. */
const TIMES = Array.from({ length: 28 }, (_, i) => `${String((12 + Math.floor(i / 2)) % 24).padStart(2, '0')}:${i % 2 ? '30' : '00'}`)

let timer: number | undefined

// ── Spielstart ──────────────────────────────────────────

function toClose(): string[] {
  try {
    return JSON.parse(localStorage.getItem(CLOSE_KEY) ?? '[]')
  } catch {
    return []
  }
}

const programName = (exe: string) => exe.replace(/\.exe$/, '')

function renderCloseNote() {
  const names = toClose().map(programName)
  $('play-close-note').textContent = names.length ? `Schließt vorher: ${names.join(', ')}` : 'Schließt nichts. Unten können Sie bremsende Programme auswählen.'
}

async function loadPrograms() {
  try {
    const chosen = toClose()
    const programs = await backend.launchPrograms()
    // Gemerkte Programme bleiben abwählbar, auch wenn sie gerade nicht laufen.
    for (const exe of chosen) if (!programs.some((program) => program.exe === exe)) programs.push({ exe, memoryBytes: 0 })
    $('play-programs').innerHTML = programs
      .map(({ exe, memoryBytes }, i) => `<div class="play-program">
        <div class="checkbox-field"><fluent-checkbox id="play-program-${i}" data-exe="${escapeHtml(exe)}"></fluent-checkbox><label for="play-program-${i}">${escapeHtml(programName(exe))}</label></div>
        <span class="type-caption muted">${memoryBytes ? formatBytes(memoryBytes) : 'läuft nicht'}</span></div>`)
      .join('') || '<p class="muted">Gerade läuft nichts, was bremsen könnte.</p>'
    for (const box of $('play-programs').querySelectorAll<HTMLElement & { checked: boolean }>('[data-exe]')) box.checked = chosen.includes(box.dataset.exe!)
  } catch (error) {
    $('play-programs').textContent = errorText(error)
  }
}

async function launch() {
  const button = $<ButtonElement>('play-start')
  button.disabled = true
  $('play-steps').textContent = 'Wird gestartet …'
  try {
    const steps = await backend.launchGame(toClose())
    $('play-steps').innerHTML = steps
      .map((step) => `<div><span class="pill tone-${step.ok ? 'success' : 'warning'}">${escapeHtml(step.label)}</span> ${escapeHtml(step.note)}</div>`)
      .join('')
  } catch (error) {
    $('play-steps').textContent = errorText(error)
  } finally {
    button.disabled = false
    void loadPrograms()
  }
}

// ── Wer zockt heute ─────────────────────────────────────

function renderPlan(plan: Plan) {
  $('play-join').textContent = plan.myTime ? 'Zeit ändern' : 'Bin dabei'
  $('play-plan-form').hidden = !plan.canJoin
  // Erst sichtbar kennt das Dropdown seine Optionen; eine begonnene Auswahl bleibt stehen.
  const time = $<DropdownElement>('play-time')
  if (!time.value) selectValue(time, plan.myTime ?? DEFAULT_TIME)
  $('play-leave').hidden = !plan.myTime
  $('play-players').innerHTML = plan.players
    .map((player) => {
      const image = player.avatarUrl ? `<img class="avatar-img" src="${escapeHtml(player.avatarUrl)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : ''
      return `<div class="play-player"><span class="avatar">${escapeHtml(initials(player.name))}${image}</span>
        <span>${escapeHtml(player.name)} <span class="type-caption muted">${escapeHtml(player.badge)}</span></span><strong>ab ${escapeHtml(player.time)} Uhr</strong></div>`
    })
    .join('') || '<p class="muted">Noch hat sich niemand eingetragen.</p>'
}

async function loadPlan() {
  try {
    renderPlan(await api.get<Plan>('/api/desktop/game-plan'))
    showMessage('play-plan-error', null)
  } catch (error) {
    showMessage('play-plan-error', errorText(error))
  }
}

async function savePlan(time: string | null) {
  try {
    renderPlan(await api.put<Plan>('/api/desktop/game-plan', { time }))
    showMessage('play-plan-error', null)
  } catch (error) {
    showMessage('play-plan-error', errorText(error))
  }
}

// ── Lag-Finder ──────────────────────────────────────────

const CAUSES: Record<LagCause, { name: string; title: string; hint: string }> = {
  internet: { name: 'Internet', title: 'Schuld war Ihr Internet', hint: 'Auch andere Ziele im Netz waren in diesen Momenten langsam oder weg. Oft hilft LAN statt WLAN oder ein pausierter Download.' },
  server: { name: 'Server', title: 'Schuld war der Server', hint: 'Ihr Internet war in Ordnung, aber der Spielserver hat zu langsam geantwortet. Auf Ihrem PC müssen Sie nichts ändern.' },
  gpu: { name: 'Grafikkarte', title: 'Schuld war Ihre Grafikkarte', hint: 'Sie war in diesen Momenten voll ausgelastet. Niedrigere Schatten, Gras und Auflösung bringen am meisten.' },
  ram: { name: 'Arbeitsspeicher', title: 'Schuld war der volle Arbeitsspeicher', hint: 'Schließen Sie vor dem Spielen andere Programme, zum Beispiel mit dem Spielstart oben.' },
  cpu: { name: 'Prozessor', title: 'Schuld war Ihr Prozessor', hint: 'Alle Kerne waren voll ausgelastet. Meist arbeitet ein anderes Programm im Hintergrund mit.' },
  game: { name: 'Spiel', title: 'Schuld war das Spiel selbst', hint: 'Internet, Grafikkarte und Arbeitsspeicher hatten noch Luft. Meist sind es Server-Skripte, viele Leute an einem Ort oder nachladende Fahrzeuge.' },
}

const clock = (ms: number) => new Date(ms).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })

function duration(seconds: number) {
  const minutes = Math.round(seconds / 60)
  return minutes < 60 ? `${minutes} Min.` : `${Math.floor(minutes / 60)} Std. ${minutes % 60} Min.`
}

function momentText({ cause, seconds, fps, hang, ping }: LagMoment) {
  const length = seconds === 1 ? '1 Sekunde' : `${seconds} Sekunden`
  if (cause === 'internet' || cause === 'server') return `${length}, ${ping === -1 ? 'keine Antwort' : `Ping bis ${ping} ms`}`
  return `${length}, ${hang >= 1000 ? `Bild stand bis zu ${(hang / 1000).toFixed(1).replace('.', ',')} s` : `nur ${Math.round(fps)} FPS`}`
}

function renderLag(session: LagSession | null) {
  const report = session && analyseLag(session.samples)
  if (!session || !report) {
    $('play-lag').innerHTML = `<p class="muted">${session?.running ? 'Die Messung läuft. Ein Ergebnis gibt es nach ein paar Minuten auf dem Server.' : 'Noch keine Messung. Spielen Sie einfach, die App misst von selbst mit.'}</p>`
    return
  }
  const cause = report.cause && CAUSES[report.cause]
  const fact = (label: string, value: string) => `<div><span class="type-caption muted">${label}</span><span class="type-subtitle">${value}</span></div>`
  const others = (Object.entries(report.bad) as [LagCause, number][]).filter(([, seconds]) => seconds > 0).sort((a, b) => b[1] - a[1])
  const limit = !cause && report.gpu >= 95 ? ' Ihre Grafikkarte läuft aber durchgehend am Limit: Weniger Grafik bringt mehr FPS.' : ''
  $('play-lag').innerHTML = `
    <div><strong class="type-subtitle">${cause ? cause.title : others.length ? 'Lief fast durchgehend flüssig' : 'Lief flüssig'}</strong>
      <p class="muted">${cause ? cause.hint : `${others.length ? 'Es gab nur einzelne kurze Aussetzer.' : 'Es gab keine Aussetzer.'}${limit}`}</p></div>
    <div class="tw-res-facts">
      ${fact('FPS', String(Math.round(report.fps)))}
      ${fact('Grafikkarte', `${Math.round(report.gpu)} %`)}${fact('Ping zum Server', report.ping === null ? 'unbekannt' : `${report.ping} ms`)}
    </div>
    ${others.length ? `<div>${others.map(([key, seconds]) => `<span class="pill tone-neutral">${CAUSES[key].name}: ${seconds} s</span>`).join(' ')}</div>` : ''}
    ${report.moments.map((moment) => `<div class="play-moment"><strong>${clock(session.startedAt + moment.from * 1000)}</strong><span>${CAUSES[moment.cause].name}</span><span class="muted">${momentText(moment)}</span></div>`).join('')}
    <p class="type-caption muted">${session.running ? 'Läuft gerade' : 'Letzte Sitzung'}: ${new Date(session.startedAt).toLocaleDateString('de-DE')}, ${clock(session.startedAt)} Uhr, ausgewertet ${duration(report.seconds)}</p>`
}

async function loadLag() {
  try {
    renderLag(await backend.lagSession())
  } catch (error) {
    $('play-lag').textContent = errorText(error)
  }
}

export function initPlay() {
  fillOptions('play-time-options', TIMES.map((time) => ({ id: time, label: `${time} Uhr` })))
  $('play-start').addEventListener('click', () => void launch())
  $('play-join').addEventListener('click', () => void savePlan($<DropdownElement>('play-time').value ?? DEFAULT_TIME))
  $('play-leave').addEventListener('click', () => void savePlan(null))
  $('play-programs').addEventListener('change', (event) => {
    const box = (event.target as HTMLElement).closest<HTMLElement & { checked: boolean }>('[data-exe]')
    if (!box) return
    const rest = toClose().filter((exe) => exe !== box.dataset.exe)
    localStorage.setItem(CLOSE_KEY, JSON.stringify(box.checked ? [...rest, box.dataset.exe] : rest))
    renderCloseNote()
  })
}

export function showPlay() {
  renderCloseNote()
  void loadPrograms()
  const refresh = () => {
    if (document.querySelector<HTMLElement>('[data-page="play"]')!.hidden) return window.clearInterval(timer)
    if (document.visibilityState !== 'visible') return
    void loadPlan()
    void loadLag()
  }
  window.clearInterval(timer)
  timer = window.setInterval(refresh, REFRESH_MS)
  refresh()
}
