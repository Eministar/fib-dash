import type { TicketSnippet } from '../storage/tickets'
import { TICKET_CATEGORIES } from './ticket-support'

const bodies: Record<string, string> = {
  "APPLICATION": "Bitte fülle deine allgemeine Bewerbung strukturiert aus:\n\n- RP-Name und Discord-Name\n- Alter und bisherige Erfahrung\n- Gewünschter Bereich\n- Motivation für deine Bewerbung\n- Relevante Nachweise oder Rückfragen\n\nSobald alles vollständig ist, prüft das Team deine Angaben.",
  "FIB_APPLICATION": "Bitte sende deine FIB-Bewerbung mit folgenden Punkten:\n\n- Vollständiger RP-Name\n- Alter und Telefonnummer\n- Bisherige Behörden- oder Ermittlungserfahrung\n- Motivation für den FIB-Dienst\n- Stärken, Schwächen und Verfügbarkeiten\n\nDanach kann das HR-Team deine Bewerbung sauber prüfen.",
  "UNIT_APPLICATION": "Bitte ergänze deine Unit-Bewerbung mit diesen Angaben:\n\n- RP-Name und aktuelle Dienststelle\n- Gewünschte Unit oder Abteilung\n- Bisherige Erfahrung in diesem Bereich\n- Warum du für diese Unit geeignet bist\n- Relevante Trainings, Nachweise oder Referenzen\n\nDie zuständige Unit-Leitung meldet sich danach bei dir.",
  "APPOINTMENT": "Bitte nenne uns für den Termin:\n\n- Worum es genau geht\n- Bevorzugte Tage und Uhrzeiten\n- Personen, die dabei sein sollen\n- Ob Unterlagen oder Nachweise benötigt werden\n\nWir melden uns mit einem passenden Vorschlag zurück.",
  "REPORT": "Bitte reiche deine Beschwerde oder Meldung vollständig ein:\n\n- Beteiligte Personen\n- Datum, Uhrzeit und Ort\n- Kurze, sachliche Beschreibung\n- Beweise wie Clips, Screenshots oder Logs\n- Was du dir als Klärung wünschst\n\nOhne Nachweise kann die Bearbeitung länger dauern.",
  "UNIT_AFFAIRS": "Bitte beschreibe dein Unit-Anliegen mit:\n\n- Betroffene Unit oder Abteilung\n- Thema und aktueller Stand\n- Beteiligte Personen oder Ansprechpartner\n- Was geprüft, geändert oder entschieden werden soll\n- Relevante Nachweise oder Vorgeschichte\n\nDanach wird das Anliegen an die zuständige Unit-Leitung weitergegeben.",
  "AGENCY_AFFAIRS": "Bitte beschreibe dein Behördenanliegen mit:\n\n- Behörde oder Ansprechpartner\n- Zweck der Anfrage\n- Benötigte Freigaben, Akten oder Informationen\n- Relevante Fristen\n- Gewünschter nächster Schritt\n\nDanach wird das Anliegen an die passende Stelle weitergegeben.",
  "LEADERSHIP": "Bitte formuliere dein Anliegen an die Leitungsebene:\n\n- Thema und betroffene Personen\n- Aktueller Stand\n- Was entschieden oder geprüft werden soll\n- Relevante Nachweise oder Vorgeschichte\n\nDie zuständige Leitung wird sich darum kümmern.",
  "CHIEF_LEVEL": "Bitte halte dein Anliegen an die Leadership-Ebene vertraulich und strukturiert:\n\n- Thema\n- Beteiligte Personen oder Abteilungen\n- Warum die Leadership-Ebene benötigt wird\n- Relevante Nachweise\n- Gewünschte Entscheidung oder Rückmeldung\n\nDas Anliegen wird nur durch berechtigte Personen bearbeitet.",
  "PROMOTION": "Bitte ergänze deinen Antrag zur Beförderung oder zum Dienstgrad:\n\n- RP-Name und aktueller Dienstgrad\n- Gewünschter Dienstgrad oder Anliegen\n- Begründung\n- Leistungen, Trainings oder Nachweise\n- Rückfragen zur Laufbahn\n\nDie Leitung prüft deinen Antrag anschließend.",
  "TRANSFER": "Bitte sende deinen Versetzungsantrag mit:\n\n- Aktuelle Behörde oder Abteilung\n- Gewünschte Zielbehörde oder Zielabteilung\n- Grund für die Versetzung\n- Aktueller Dienstgrad und Erfahrung\n- Gewünschter Zeitpunkt\n\nDanach wird geprüft, ob die Versetzung möglich ist."
}

export function defaultSnippets(guildId: string, createdById: string): TicketSnippet[] {
  return TICKET_CATEGORIES.map((category) => ({ guildId, createdById, snippetKey: category.key, categoryKey: category.key, title: category.label + ' - Vorlage', body: bodies[category.id] }))
}
