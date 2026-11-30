'use client'

import { ArrowUpDown, Search, ShieldCheck, FileSignature } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'

import { useFetch } from '@/hooks/use-fetch'
import { hasPermission } from '@/lib/permissions'
import { INVESTIGATION_STATUS_LABELS } from '@/lib/investigations/investigations'
import { NOTIFICATION_KIND_LABELS, type NotificationKind } from '@/lib/core/notifications'

import { AppIcon } from './app-icon'
import { useOs, usePrefs } from './core/os-context'
import { api } from './kit/ui'

interface DutyMe { mode: string; linked: boolean; session: { id: string; clockInAt: string; activityCheckDeadline: string | null } | null }
interface Stats {
  dutyTimes: { activeCount: number; totalWeekDurationMs: number; activeRows: { id: string; firstName: string; lastName: string }[] } | null
}
interface MyInvestigation { id: string; caseNumber: string; title: string; status: keyof typeof INVESTIGATION_STATUS_LABELS }

const AVATAR_GRADIENTS = [['#5b8cff', '#2747c7'], ['#ffd27a', '#d18a14'], ['#7ad0ff', '#1b86c7'], ['#b38bff', '#6a3fd1']]

function greeting(date: Date) {
  const hour = date.getHours()
  return hour < 11 ? 'Guten Morgen' : hour < 18 ? 'Guten Tag' : 'Guten Abend'
}

function formatClock(ms: number) {
  const total = Math.max(0, Math.floor(ms / 1000))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

/** Sekundengenaue Uhr – nur solange die Kachel sichtbar ist. */
function useSeconds() {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [])
  return now
}

function WaitingRow({ icon, from, to, title, text, count, onClick }: { icon: ReactNode; from: string; to: string; title: string; text: string; count: number; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="mt-3 flex w-full items-center gap-3 rounded-[8px] p-1 text-left hover:bg-[color:var(--os-hover)]">
      <span className="flex h-[34px] w-[34px] flex-none items-center justify-center rounded-[8px] text-white" style={{ background: `linear-gradient(135deg, ${from}, ${to})` }} aria-hidden>{icon}</span>
      <span className="min-w-0 flex-1"><span className="block font-semibold">{title}</span><span className="block text-[12.5px] text-[color:var(--os-text-2)]">{text}</span></span>
      <span className="text-[20px] font-bold tabular-nums">{count}</span>
    </button>
  )
}

/**
 * Startbildschirm: das Erste nach der Anmeldung und hinter dem Start-Knopf.
 * Alles hier sind echte Daten – nichts wird simuliert.
 */
export function StartHome() {
  const { wm, user, profile, apps, badges, notifications } = useOs()
  const pinned = usePrefs((prefs) => prefs.dock.pinned)
  const canDashboard = hasPermission(user, 'dashboard:view')
  const canInvestigations = hasPermission(user, 'investigations:view')
  const { data: stats } = useFetch<Stats>(canDashboard ? '/api/stats' : null, 60_000)
  const { data: duty, setData: setDuty } = useFetch<DutyMe>('/api/duty-times/me', 30_000)
  const { data: investigations } = useFetch<MyInvestigation[]>(canInvestigations ? '/api/investigations?mine=1&status=OPEN_ONLY' : null, 120_000)
  const [busy, setBusy] = useState(false)
  const [dutyError, setDutyError] = useState<string | null>(null)
  const now = useSeconds()
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => { ref.current?.focus() }, [])

  const close = () => wm.setOverlay(null)
  const open = (appId: string, path?: string) => {
    close()
    if (path) wm.openPath(path)
    else wm.openApp(appId)
  }

  const clock = async (action: 'clock-in' | 'clock-out' | 'confirm') => {
    setBusy(true)
    setDutyError(null)
    try {
      setDuty(await api<DutyMe>('/api/duty-times/me', { method: 'POST', body: { action, sessionId: duty?.session?.id } }))
    } catch (cause) {
      setDutyError(cause instanceof Error ? cause.message : 'Aktion fehlgeschlagen')
    } finally {
      setBusy(false)
    }
  }

  const pinnedApps = useMemo(() => pinned.map((id) => apps.find((app) => app.id === id)).filter((app): app is NonNullable<typeof app> => Boolean(app)).slice(0, 8), [apps, pinned])
  const date = new Date(now)
  const firstName = user.displayName.split('|').pop()?.trim() ?? user.displayName
  const onDuty = Boolean(duty?.session)
  const confirmations = badges['/sanktionen'] ?? 0
  const rankVotes = badges['/promotions'] ?? 0
  const agreements = badges['/vertraege'] ?? 0
  const latest = (notifications.inbox?.items ?? []).slice(0, 3)
  let tileIndex = 0
  const delay = () => ({ animationDelay: `${0.05 + tileIndex++ * 0.07}s` })

  return (
    <>
      <div className="absolute inset-0 z-[9040]" onPointerDown={close} aria-hidden />
      <div
        ref={ref}
        tabIndex={-1}
        role="dialog"
        aria-label="Start"
        className="os-home"
        onKeyDown={(event) => { if (event.key === 'Escape') { event.stopPropagation(); close() } }}
      >
        <button type="button" className="os-home-search" onClick={() => wm.setOverlay('spotlight')}>
          <Search size={16} aria-hidden />
          Agents, Akten, Apps oder Befehle suchen
        </button>

        <div className="mt-6 flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="os-display text-[30px] font-semibold leading-tight">{greeting(date)}, {firstName}</h2>
            <p className="mt-1 text-[14px] text-[color:var(--os-text-2)]">
              {date.toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long' })}
              {profile?.agent ? ` · ${profile.agent.rank?.name ?? ''} · ${profile.agent.badgeNumber}` : ''}
            </p>
          </div>
          {duty?.linked && (
            <span className="flex h-[30px] items-center gap-2 rounded-full px-3 text-[13px]" style={{ background: onDuty ? 'color-mix(in srgb, var(--os-success) 15%, transparent)' : 'var(--os-control)', color: onDuty ? 'var(--os-success)' : 'var(--os-text-2)' }}>
              {onDuty && <span className="os-live-dot" aria-hidden />}
              {onDuty ? 'Du bist im Dienst' : 'Du bist außer Dienst'}
            </span>
          )}
        </div>

        <div className="mt-5 grid gap-3.5 md:grid-cols-3">
          {stats?.dutyTimes && (
            <button type="button" className="os-tile text-left" style={delay()} onClick={() => open('duty')}>
              <div className="flex justify-between os-tile-label"><span>Im Dienst</span><span className="text-[color:var(--os-success)]">● Live</span></div>
              <div className="os-display mt-1.5 text-[52px] font-bold leading-[1.1]">{stats.dutyTimes.activeCount}</div>
              <div className="mt-2 flex">
                {stats.dutyTimes.activeRows.slice(0, 3).map((row, index) => (
                  <span key={row.id} title={`${row.firstName} ${row.lastName}`} className="h-[30px] w-[30px] rounded-full border-2 border-[color:var(--os-surface-solid)]" style={{ marginLeft: index ? -8 : 0, background: `linear-gradient(135deg, ${AVATAR_GRADIENTS[index][0]}, ${AVATAR_GRADIENTS[index][1]})` }} />
                ))}
                {stats.dutyTimes.activeCount > 3 && (
                  <span className="-ml-2 flex h-[30px] w-[30px] items-center justify-center rounded-full border-2 border-[color:var(--os-surface-solid)] bg-[color:var(--os-elevated)] text-[11px]">+{stats.dutyTimes.activeCount - 3}</span>
                )}
              </div>
              <div className="mt-3.5 flex h-9 items-end gap-1" aria-hidden>
                {Array.from({ length: 7 }, (_, index) => (
                  <span key={index} className="os-live-bar h-full" style={{ animationDelay: `${index * 0.3}s`, background: index === 6 ? '#f2b84b' : 'var(--os-accent-strong)' }} />
                ))}
              </div>
            </button>
          )}

          {duty?.linked && (
            <div className="os-tile os-tile-accent" style={delay()}>
              <div className="os-tile-label">Meine Stempeluhr</div>
              {duty.mode === 'manual' ? (
                <>
                  <div className="os-display mt-2.5 text-[44px] font-semibold tabular-nums">
                    {duty.session ? formatClock(now - new Date(duty.session.clockInAt).getTime()) : '0:00:00'}
                  </div>
                  <div className="text-[13px] text-[color:var(--os-text-2)]">
                    {duty.session ? `seit ${new Date(duty.session.clockInAt).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })} Uhr` : 'Nicht eingestempelt'}
                  </div>
                  <div className="mt-4 flex flex-wrap gap-2">
                    {duty.session?.activityCheckDeadline && <button type="button" className="os-button" data-variant="primary" disabled={busy} onClick={() => void clock('confirm')}>Aktivität bestätigen</button>}
                    <button type="button" className="os-button" data-variant="primary" disabled={busy} onClick={() => void clock(duty.session ? 'clock-out' : 'clock-in')}>
                      {duty.session ? 'Ausstempeln' : 'Einstempeln'}
                    </button>
                    <button type="button" className="os-button" onClick={() => open('duty')}>Dienstzeiten</button>
                  </div>
                  {dutyError && <p role="alert" className="mt-2 text-[12px] text-[color:var(--os-danger)]">{dutyError}</p>}
                </>
              ) : (
                <p className="mt-3 text-[13px] text-[color:var(--os-text-2)]">Deine Dienstzeit wird automatisch erfasst.</p>
              )}
            </div>
          )}

          <div className="os-tile" style={delay()}>
            <div className="os-tile-label">Wartet auf dich</div>
            {confirmations + rankVotes + agreements === 0 ? (
              <p className="mt-4 text-[13px] text-[color:var(--os-text-2)]">Nichts offen. Gute Schicht!</p>
            ) : (
              <>
                {confirmations > 0 && <WaitingRow icon={<ShieldCheck size={18} />} from="#ff6b7d" to="#c22b45" title="Vier-Augen-Prüfung" text={`${confirmations} Sanktion(en)`} count={confirmations} onClick={() => open('sanctions')} />}
                {rankVotes > 0 && <WaitingRow icon={<ArrowUpDown size={18} />} from="#ffd06b" to="#d18a14" title="Rangänderungen" text="Abstimmung offen" count={rankVotes} onClick={() => open('rank-changes')} />}
                {agreements > 0 && <WaitingRow icon={<FileSignature size={18} />} from="#7ad0ff" to="#1b86c7" title="Vereinbarungen" text="Offen" count={agreements} onClick={() => open('agreements')} />}
              </>
            )}
          </div>

          {canInvestigations && (
            <div className="os-tile md:col-span-2" style={delay()}>
              <div className="flex justify-between os-tile-label">
                <span>Meine Ermittlungen</span>
                <button type="button" className="text-[color:var(--os-accent)] hover:underline" onClick={() => open('investigations')}>Alle anzeigen</button>
              </div>
              {!investigations ? (
                <p className="mt-4 text-[13px] text-[color:var(--os-text-3)]">Wird geladen …</p>
              ) : investigations.length === 0 ? (
                <p className="mt-4 text-[13px] text-[color:var(--os-text-2)]">Dir ist gerade keine offene Ermittlung zugewiesen.</p>
              ) : (
                <div className="mt-3 grid gap-2.5 sm:grid-cols-3">
                  {investigations.slice(0, 3).map((item) => (
                    <button key={item.id} type="button" onClick={() => open('investigations', `/investigations/${item.id}`)} className="rounded-[8px] bg-[color:var(--os-hover)] p-3.5 text-left hover:bg-[color:var(--os-press)]">
                      <div className="text-[12px] font-semibold text-[color:var(--os-accent)]">{item.caseNumber}</div>
                      <div className="mt-1 truncate font-semibold">{item.title}</div>
                      <span className="mt-2.5 inline-block rounded-full bg-[color:var(--os-control)] px-2 py-0.5 text-[12px]">{INVESTIGATION_STATUS_LABELS[item.status] ?? item.status}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          <div className={`os-tile ${canInvestigations ? '' : 'md:col-span-2'}`} style={delay()}>
            <div className="flex justify-between os-tile-label">
              <span>Mitteilungen</span>
              <button type="button" className="text-[color:var(--os-accent)] hover:underline" onClick={() => { close(); wm.setPanel('notifications') }}>Alle</button>
            </div>
            {latest.length === 0 ? <p className="mt-4 text-[13px] text-[color:var(--os-text-2)]">Keine neuen Mitteilungen.</p> : latest.map((item) => (
              <button key={item.id} type="button" className="mt-3 block w-full text-left text-[13px]" onClick={() => {
                void notifications.markRead([item.id])
                if (item.href) { close(); wm.openPath(item.href) }
              }}>
                <span className="block font-semibold" style={{ opacity: item.read ? 0.7 : 1 }}>{item.title}</span>
                <span className="block text-[color:var(--os-text-2)]">{NOTIFICATION_KIND_LABELS[item.kind as NotificationKind] ?? 'Mitteilung'}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="mt-6 flex justify-between text-[13px]">
          <span className="font-semibold">Angeheftet</span>
          <button type="button" className="text-[color:var(--os-accent)] hover:underline" onClick={() => wm.setOverlay('launchpad')}>Alle Apps ›</button>
        </div>
        <div className="mt-2.5 grid grid-cols-4 gap-1.5 sm:grid-cols-8">
          {pinnedApps.map((app) => (
            <button key={app.id} type="button" className="os-app-tile" onClick={() => open(app.id)}>
              <AppIcon app={app} size={40} />
              <span className="line-clamp-2">{app.name}</span>
            </button>
          ))}
        </div>
      </div>
    </>
  )
}
