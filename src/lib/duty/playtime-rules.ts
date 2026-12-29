/**
 * Regeln für Beginn und Ende einer Spielzeit-Sitzung.
 * Bewusst ohne DB-Abhängigkeiten, damit sie testbar bleiben.
 */

/** Ohne erfolgreiche Abfrage über diese Dauer hinaus ist unbekannt, ob jemand im Dienst war. */
export const MAX_SYNC_GAP_MS = 5 * 60_000

/**
 * `connectedAt` ist der Beginn der Verbindung, nicht des Dienstes. Nach einem
 * Jobwechsel darf die neue Sitzung deshalb weder in die vorige hineinreichen
 * noch vor dem letzten Abruf beginnen, bei dem der Agent nicht im Dienst war.
 */
export function newSessionStart(input: { reportedStart: Date; lastEndedAt: Date | null; lastOffDutyAt: number | null; now: Date }) {
  const start = Math.max(input.reportedStart.getTime(), input.lastEndedAt?.getTime() ?? 0, input.lastOffDutyAt ?? 0)
  return new Date(Math.min(start, input.now.getTime()))
}

/** Nach einem Ausfall endet die Sitzung beim letzten bestätigten Lebenszeichen, sonst zählt der Ausfall als Dienst. */
export function sessionEnd(lastSeenAt: Date, reportedEnd: Date) {
  return reportedEnd.getTime() - lastSeenAt.getTime() > MAX_SYNC_GAP_MS ? lastSeenAt : reportedEnd
}

/** Während eines Ausfalls getrennt und neu verbunden: Das ist eine neue Sitzung. */
export function reconnectedDuringGap(lastSeenAt: Date, connectedAt: Date | null, now: Date) {
  return connectedAt !== null
    && connectedAt.getTime() > lastSeenAt.getTime()
    && now.getTime() - lastSeenAt.getTime() > MAX_SYNC_GAP_MS
}
