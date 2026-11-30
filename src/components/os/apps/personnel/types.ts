export const STATUS_LABEL: Record<string, string> = {
  ACTIVE: 'Aktiv',
  AWAY: 'Abgemeldet',
  ON_LEAVE: 'Beurlaubt',
  INACTIVE: 'Inaktiv',
  TERMINATED: 'Gekündigt',
}

export const STATUS_TONE: Record<string, 'success' | 'info' | 'warning' | 'muted' | 'danger'> = {
  ACTIVE: 'success',
  AWAY: 'info',
  ON_LEAVE: 'info',
  INACTIVE: 'muted',
  TERMINATED: 'danger',
}

export const STATUS_STAMP: Record<string, 'green' | 'blue' | 'gray' | 'red'> = {
  ACTIVE: 'green',
  AWAY: 'blue',
  ON_LEAVE: 'blue',
  INACTIVE: 'gray',
  TERMINATED: 'red',
}

export const FLAG_COLOR: Record<string, string> = {
  RED: '#ff453a',
  ORANGE: '#ff9f0a',
  YELLOW: '#ffd60a',
  BLUE: '#64d2ff',
  PURPLE: '#bf5af2',
}

export const SANCTION_STATUS: Record<string, string> = {
  ISSUED: 'Ausgesprochen',
  EXECUTED: 'Vollzogen',
  IN_COURT: 'Einspruch',
  UPHELD: 'Bestätigt',
  REVOKED: 'Aufgehoben',
}

export interface Rank { id: string; name: string; sortOrder: number; color: string }

export interface AgentTraining { id: string; completed: boolean; training: { id: string; label: string; sortOrder: number } }

export interface ListAgent {
  id: string
  badgeNumber: string
  firstName: string
  lastName: string
  rank: Rank
  rankId: string
  status: string
  unit: string | null
  units: string[] | null
  flag: string | null
  onLeave?: boolean
  promotionBlocked?: boolean
  hireDate: string
  lastOnline: string | null
  discordId: string | null
  avatarUrl: string | null
  trainings: AgentTraining[]
}

export interface AgentDetail extends ListAgent {
  promotionBlocked: boolean
  onLeaveSince: string | null
  onLeaveReason: string | null
  notes: string | null
  phoneNumber: string | null
  promotionLogs: { id: string; note: string | null; createdAt: string; oldRank: Rank; newRank: Rank; performedBy: { displayName: string } | null }[]
  sanctions: { id: string; reason: string; penalGrade: string; level: string; penalty: string | null; status: string; createdAt: string; issuedBy: { displayName: string } | null }[]
  agentNotes: { id: string; title: string | null; content: string; createdAt: string; author: { displayName: string } | null }[]
  dutyTime?: {
    activeSession: { clockInAt: string; currentDurationMs: number } | null
    weekDurationMs: number
    totalDurationMs: number
    sessionCount: number
    averageSessionMs: number
    lastSeenAt: string | null
  }
  absences?: {
    active: { id: string; startsAt: string; endsAt: string; reason: string } | null
    upcoming: { id: string; startsAt: string; endsAt: string; reason: string }[]
    recent: { id: string; startsAt: string; endsAt: string; reason: string }[]
  }
}

export interface TimelineEntry {
  id: string
  category: string
  tone: 'positive' | 'negative' | 'neutral'
  title: string
  description: string | null
  occurredAt: string
  details: { label: string; value: string }[]
}

export function displayBadge(value: string | null | undefined) {
  const trimmed = (value ?? '').replace(/__terminated__.*$/, '').trim()
  if (!trimmed) return '—'
  return trimmed.replace(/(\d+)$/, (digits) => digits.padStart(2, '0'))
}

export function fullName(agent: { firstName: string; lastName: string }) {
  return `${agent.firstName} ${agent.lastName}`.trim()
}
