import { listen } from '@tauri-apps/api/event'
import { backend, type PcCheckStep } from '../backend'
import { $, errorText, escapeHtml, showMessage, type ButtonElement } from '../dom'
import { icon, type IconName } from '../icons'

const STATE: Record<PcCheckStep['state'], { icon: IconName; label: string }> = {
  ok: { icon: 'checkmarkCircle', label: 'In Ordnung' },
  warn: { icon: 'warning', label: 'Hinweis' },
  error: { icon: 'errorCircle', label: 'Problem' },
}

let steps: PcCheckStep[] = []

function render(running: boolean) {
  const rows = steps.map((step) => `
    <div class="kc-check ${step.state}">
      <span class="kc-event-icon" role="img" aria-label="${STATE[step.state].label}">${icon(STATE[step.state].icon)}</span>
      <span class="kc-event-text"><span>${escapeHtml(step.title)}</span><span class="type-caption muted">${escapeHtml(step.text)}</span></span>
    </div>`)
  if (running) rows.push('<div class="kc-check"><fluent-spinner size="tiny"></fluent-spinner><span class="muted">Wird geprüft …</span></div>')
  const list = $('kc-check-list')
  list.innerHTML = rows.join('')
  list.hidden = !rows.length
}

async function run() {
  const button = $<ButtonElement>('kc-check')
  button.disabled = true
  steps = []
  showMessage('kc-check-error', null)
  render(true)
  try {
    steps = await backend.pcCheck()
    const problems = steps.filter((step) => step.state === 'error').length
    $('kc-check-state').textContent = problems
      ? `${problems} ${problems === 1 ? 'Problem' : 'Probleme'} gefunden`
      : steps.some((step) => step.state === 'warn') ? 'Funktioniert, mit Hinweisen' : 'Alles in Ordnung'
  } catch (error) {
    showMessage('kc-check-error', errorText(error))
  } finally {
    render(false)
    button.disabled = false
  }
}

export function initPcCheck() {
  $('kc-check').addEventListener('click', () => void run())
  void listen<PcCheckStep>('pc-check', (event) => {
    steps.push(event.payload)
    render(true)
  })
}
