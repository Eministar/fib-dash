'use client'

import Link from 'next/link'
import { useState, type ReactNode } from 'react'

import { AbsenceDialog } from '@/components/dashboard/absence-dialog'
import { displayBadge } from '@/components/os/apps/personnel/types'
import { useOs } from '@/components/os/core/os-context'
import { hours, shortName } from '@/components/os/kit/hr'
import { ErrorState, Loading, formatDate, relativeTime } from '@/components/os/kit/ui'
import { PublicPageTitle } from '@/components/portal/public-shell'
import { useToast } from '@/components/ui/toast'
import { useConfirm } from '@/components/ui/confirm-dialog'
import { useApi } from '@/hooks/use-api'
import { useFetch } from '@/hooks/use-fetch'
import { usePageAction } from '@/hooks/use-page-action'
import { notifyLiveUpdate } from '@/lib/core/live-updates'
import { dashboardAreas } from '@/lib/dashboard-areas'
import { hasPermission } from '@/lib/permissions'

interface AgentPreview { id: string; badgeNumber: string; firstName: string; lastName: string; hireDate?: string; lastOnline?: string | null }
interface Stats {
  activeAgents: number
  awayAgents: number
  inactiveAgents: number
  recentPromotions: number
  recentTerminations: number
  trainingCompletionRate: number
  recentWindowDays: number
  dutyTimes: { activeCount: number; totalWeekDurationMs: number } | null
  activeAbsences: { id: string; endsAt: string; reason: string; agent: AgentPreview & { discordId?: string | null } }[]
  attentionAgents: AgentPreview[]
  recentHires: AgentPreview[]
  recentActivity: { id: string; action: string; details: string | null; createdAt: string; user: { displayName: string } | null; agent: { id: string; firstName: string; lastName: string } | null }[]
  notifications: { id: string; severity: 'info' | 'warning' | 'error'; title: string; description: string; href: string }[]
}
interface DutyRow { id: string; badgeNumber: string; firstName: string; lastName: string; activeSession: { clockInAt: string } | null }
interface CalendarEvent { id: string; title: string; startsAt: string; location: string | null }

const time = (value: string) => new Date(value).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })
const day = (value: string) => new Date(value).toLocaleDateString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit' })

function greeting() {
  const hour = new Date().getHours()
  return hour < 5 ? 'Gute Nacht' : hour < 11 ? 'Guten Morgen' : hour < 18 ? 'Guten Tag' : 'Guten Abend'
}

/** Technische Kürzel aus Protokolltexten entfernen. */
function cleanDetails(text: string) {
  return text.replace(/__terminated__?\w*/g, '').replace(/\bTERMINATED\b/g, 'gekündigt').replace(/\bACTIVE\b/g, 'aktiv')
}

function Section({ title, more, empty, children }: { title: string; more?: { href: string; label: string }; empty?: string; children?: ReactNode[] }) {
  return (
    <section className="public-retro-section">
      <h2 className="dash-band">{title}{more && <Link href={more.href}>{more.label}</Link>}</h2>
      <ul className="public-retro-list">{children?.length ? children : <li>{empty}</li>}</ul>
    </section>
  )
}

function AgentLink({ agent }: { agent: AgentPreview }) {
  return <Link href={`/agents/${agent.id}`}>{agent.firstName} {agent.lastName}</Link>
}

/** Was liegt an, wer ist da, was kommt: alles führt mit einem Klick zur richtigen Seite. */
export function StartPage() {
  const { user, profile, apps, badges } = useOs()
  const [absenceOpen, setAbsenceOpen] = useState(false)
  const confirm = useConfirm()
  const { addToast } = useToast()
  const { execute } = useApi()
  const canManageAbsences = hasPermission(user, 'agents:write')
  const canEnterAbsence = Boolean(user.discordId) || canManageAbsences
  usePageAction('absence', () => setAbsenceOpen(true), canEnterAbsence)
  const canStats = hasPermission(user, 'dashboard:view')
  const canDuty = hasPermission(user, 'duty-times:view')
  const canCalendar = hasPermission(user, 'calendar:view')
  const { data, error, refetch } = useFetch<Stats>(canStats ? '/api/stats' : null, 60_000)
  const { data: duty } = useFetch<{ rows: DutyRow[] }>(canDuty ? '/api/duty-times' : null, 60_000)
  const from = new Date()
  from.setHours(0, 0, 0, 0)
  const { data: events } = useFetch<CalendarEvent[]>(canCalendar ? `/api/calendar-events?from=${encodeURIComponent(from.toISOString())}&to=${encodeURIComponent(new Date(from.getTime() + 8 * 86_400_000).toISOString())}` : null, 120_000)

  const endAbsence = async (absence: Stats['activeAbsences'][number]) => {
    if (!await confirm({
      title: 'Abmeldung beenden?',
      description: `${absence.agent.firstName} ${absence.agent.lastName} gilt danach sofort wieder als anwesend.`,
      confirmLabel: 'Beenden',
      tone: 'danger',
    })) return
    try {
      await execute(`/api/absences/${absence.id}`, { method: 'DELETE' })
      addToast({ type: 'success', title: 'Abmeldung beendet' })
      notifyLiveUpdate()
      await refetch()
    } catch (err) {
      addToast({ type: 'error', title: 'Abmeldung konnte nicht beendet werden', message: err instanceof Error ? err.message : '' })
    }
  }

  const onDuty = (duty?.rows ?? []).filter((row) => row.activeSession)
  const tasks = [
    ...Object.entries(badges).flatMap(([path, count]) => {
      const app = apps.find((item) => item.path === path)
      return app ? [{ id: path, href: path, title: app.name, text: count === 1 ? 'Ein Vorgang wartet auf Bearbeitung.' : `${count} Vorgänge warten auf Bearbeitung.`, urgent: false }] : []
    }),
    ...(data?.notifications ?? []).map((note) => ({ id: note.id, href: note.href, title: note.title, text: note.description, urgent: note.severity !== 'info' })),
  ]
  const quick = [
    { href: '/agents/new', label: 'Agent einstellen', show: hasPermission(user, 'agents:write') },
    { href: '/sanktionen/neu', label: 'Sanktion erlassen', show: hasPermission(user, 'sanctions:manage') },
    { href: '/investigations?action=new', label: 'Neue Ermittlungsakte', show: hasPermission(user, 'investigations:manage') },
    { href: '/uploads/schreiben', label: 'Dokument schreiben', show: hasPermission(user, 'uploads:view') || hasPermission(user, 'uploads:manage') },
  ].filter((item) => item.show)

  return (
    <div className="dash-start">
      <PublicPageTitle
        title={`${greeting()}, ${profile?.agent?.name ?? shortName(user.displayName)}`}
        description={new Date().toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}
      />
      {(quick.length > 0 || canEnterAbsence) && <div className="public-retro-actions">{quick.map((item) => <Link key={item.href} href={item.href} className="public-retro-button">{item.label}</Link>)}{canEnterAbsence && <button type="button" className="public-retro-button" onClick={() => setAbsenceOpen(true)}>Abmeldung eintragen</button>}</div>}
      {absenceOpen && <AbsenceDialog onClose={() => setAbsenceOpen(false)} onSaved={() => void refetch()} />}

      {error && !data && <ErrorState message={error} onRetry={() => void refetch()} />}
      {canStats && !data && !error && <Loading label="Übersicht wird geladen …" />}

      <div className="dash-start-columns">
        <div>
          {(data || !canStats) && (
            <Section title="Das wartet auf dich" empty="Nichts offen. Alles erledigt.">
              {tasks.map((task) => <li key={task.id} data-urgent={task.urgent}><Link href={task.href}>{task.title}</Link><p>{task.text}</p></li>)}
            </Section>
          )}
          {data && (
            <Section title="Letzte Vorkommnisse" empty="Noch keine Einträge." more={hasPermission(user, 'logs:view') ? { href: '/logs', label: 'Ganzes Protokoll' } : undefined}>
              {data.recentActivity.slice(0, 8).map((item) => (
                <li key={item.id}>
                  <p>{item.agent && <><Link href={`/agents/${item.agent.id}`}>{item.agent.firstName} {item.agent.lastName}</Link>: </>}{cleanDetails(item.details || item.action)}</p>
                  <span className="public-retro-meta">{relativeTime(item.createdAt)} · {shortName(item.user?.displayName ?? 'System')}</span>
                </li>
              ))}
            </Section>
          )}
          {!canStats && (
            <Section title="Ihre Bereiche" empty="Für Ihr Konto ist noch kein Bereich freigeschaltet.">
              {dashboardAreas(apps).flatMap((area) => area.apps).map((app) => <li key={app.id}><Link href={app.path!}>{app.name}</Link><p>{app.description}</p></li>)}
            </Section>
          )}
        </div>
        <div>
          {canDuty && (
            <Section title={`Im Dienst (${onDuty.length})`} more={{ href: '/duty-times', label: 'Dienstzeiten' }} empty={duty ? 'Gerade ist niemand eingestempelt.' : 'Wird geladen …'}>
              {onDuty.slice(0, 10).map((row) => <li key={row.id}><AgentLink agent={row} /><span className="public-retro-meta">FIB-{displayBadge(row.badgeNumber)} · seit {time(row.activeSession!.clockInAt)}</span></li>)}
            </Section>
          )}
          {canCalendar && (
            <Section title="Nächste Termine" more={{ href: '/calendar', label: 'Kalender' }} empty={events ? 'In den nächsten sieben Tagen steht nichts an.' : 'Wird geladen …'}>
              {(events ?? []).slice(0, 5).map((event) => <li key={event.id}><Link href="/calendar">{event.title}</Link><span className="public-retro-meta">{day(event.startsAt)}, {time(event.startsAt)}{event.location ? ` · ${event.location}` : ''}</span></li>)}
            </Section>
          )}
          {data && (
            <section className="public-retro-section">
              <h2 className="dash-band">Personallage<Link href="/statistics">Statistik</Link></h2>
              <dl className="dash-facts">
                <div><dt>Bestand</dt><dd>{data.activeAgents} aktiv, {data.awayAgents} abgemeldet, {data.inactiveAgents} inaktiv</dd></div>
                {data.dutyTimes && <div><dt>Diese Woche</dt><dd>{hours(data.dutyTimes.totalWeekDurationMs, 0)} im Dienst</dd></div>}
                <div><dt>Letzte {data.recentWindowDays} Tage</dt><dd>{data.recentPromotions} Beförderungen, {data.recentTerminations} Austritte</dd></div>
                <div><dt>Ausbildung</dt><dd>{Math.round(data.trainingCompletionRate)} % abgeschlossen</dd></div>
              </dl>
            </section>
          )}
          {data && data.activeAbsences.length > 0 && (
            <Section title="Abwesend">
              {data.activeAbsences.slice(0, 6).map((absence) => <li key={absence.id}><AgentLink agent={absence.agent} /><span className="public-retro-meta">bis {formatDate(absence.endsAt)} · {absence.reason}</span>{(canManageAbsences || (user.discordId && absence.agent.discordId === user.discordId)) && <button type="button" className="public-retro-button" onClick={() => void endAbsence(absence)}>Beenden</button>}</li>)}
            </Section>
          )}
          {data && data.recentHires.length > 0 && (
            <Section title="Neu im Bureau">
              {data.recentHires.slice(0, 5).map((agent) => <li key={agent.id}><AgentLink agent={agent} /><span className="public-retro-meta">FIB-{displayBadge(agent.badgeNumber)}{agent.hireDate ? ` · seit ${formatDate(agent.hireDate)}` : ''}</span></li>)}
            </Section>
          )}
          {data && data.attentionAgents.length > 0 && (
            <Section title="Lange nicht gesehen">
              {data.attentionAgents.slice(0, 5).map((agent) => <li key={agent.id}><AgentLink agent={agent} /><span className="public-retro-meta">{relativeTime(agent.lastOnline)}</span></li>)}
            </Section>
          )}
        </div>
      </div>
    </div>
  )
}
