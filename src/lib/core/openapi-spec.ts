/**
 * OpenAPI 3.1 Specification für die FIB API.
 *
 * Welche Endpunkte es gibt und welches Recht sie verlangen, kommt aus dem
 * Routenkatalog (`npm run api:routes`). Die Einträge hier ergänzen ihn um
 * Beschreibungen, Parameter und Beispiele.
 */
import catalog from './api-routes.generated.json'

export type JsonSchema = {
  type?: string | string[]
  format?: string
  description?: string
  enum?: unknown[]
  properties?: Record<string, JsonSchema>
  required?: string[]
  items?: JsonSchema
  additionalProperties?: JsonSchema
  anyOf?: JsonSchema[]
}

/** Aus dem Code gelesene Route, siehe scripts/generate-api-routes.mjs. */
export interface ApiRoute {
  method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE'
  path: string
  /** `none`: kein API-Token nötig (öffentlich, per Link oder mit eigenem Schlüssel geschützt). */
  auth: 'token' | 'none'
  permissions: string[]
  description?: string
  query: string[]
  form?: string[]
  body?: JsonSchema
  status: number
  response: JsonSchema | null
  errors: Record<string, string[]>
}

export const API_ROUTES = catalog as unknown as ApiRoute[]

export const API_VERSION = '2.0.0'

export interface ParamSpec {
  name: string
  in: 'path' | 'query' | 'header'
  required?: boolean
  description: string
  schema: { type: string; enum?: string[]; format?: string; example?: unknown }
}

export interface FieldSpec {
  name: string
  type: string
  required: boolean
  description: string
  example?: unknown
  enumValues?: string[]
}

/** Von Hand gepflegte Ergänzung zu einer Route. */
export interface EndpointSpec {
  id: string
  method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE'
  path: string
  summary: string
  description?: string
  category: string
  scope?: string
  body?: { description: string; fields: FieldSpec[] }
  params?: ParamSpec[]
  responseFields?: FieldSpec[]
  responseExample?: unknown
  exampleRequest?: string
  notes?: string[]
}

const DOCUMENTED: EndpointSpec[] = [
  // ============ Agents ============
  {
    id: 'list-agents',
    method: 'GET',
    path: '/agents',
    category: 'Agents',
    summary: 'Agents auflisten',
    description:
      'Liefert alle Agents (ausgenommen `TERMINATED` standardmäßig). Unterstützt Volltextsuche und Filter. Liefert zusätzlich das Flag, ob der Agent in der Discord-Gilde ist.',
    scope: 'agents:view',
    params: [
      { name: 'search', in: 'query', description: 'Volltextsuche (Vor-/Nachname, Dienstnummer, Discord-ID).', schema: { type: 'string' } },
      { name: 'status', in: 'query', description: 'Status-Filter (ACTIVE, AWAY, ON_LEAVE, INACTIVE, TERMINATED).', schema: { type: 'string', enum: ['ACTIVE', 'AWAY', 'ON_LEAVE', 'INACTIVE', 'TERMINATED'] } },
      { name: 'rankId', in: 'query', description: 'Filter auf Rang-ID.', schema: { type: 'string' } },
    ],
    responseFields: [
      { name: 'id', type: 'string', required: true, description: 'Agent-ID' },
      { name: 'badgeNumber', type: 'string', required: true, description: 'Dienstnummer' },
      { name: 'firstName', type: 'string', required: true, description: 'Vorname' },
      { name: 'lastName', type: 'string', required: true, description: 'Nachname' },
      { name: 'rank', type: 'Rank', required: true, description: 'Aktueller Rang (eingebettet)' },
      { name: 'status', type: 'AgentStatus', required: true, description: 'Status' },
      { name: 'discordId', type: 'string | null', required: true, description: 'Discord-Snowflake' },
      { name: 'unit', type: 'string | null', required: true, description: 'Primäre Unit' },
      { name: 'units', type: 'string[]', required: false, description: 'Alle zugewiesenen Units' },
      { name: 'flag', type: 'AgentFlag | null', required: true, description: 'Optionales Flag' },
      { name: 'discordMember.inGuild', type: 'boolean', required: false, description: 'Ob der Agent aktuell in der Discord-Gilde ist' },
      { name: 'trainings', type: 'AgentTraining[]', required: false, description: 'Ausbildungsstatus' },
    ],
  },
  {
    id: 'create-agent',
    method: 'POST',
    path: '/agents',
    category: 'Agents',
    summary: 'Agent anlegen',
    description:
      'Legt einen neuen Agent an. Wenn keine `badgeNumber` übergeben wird, wird automatisch die nächste freie Nummer im Bereich des Rangs vergeben.',
    scope: 'agents:write',
    body: {
      description: 'Agent-Daten',
      fields: [
        { name: 'firstName', type: 'string', required: true, description: 'Vorname' },
        { name: 'lastName', type: 'string', required: true, description: 'Nachname' },
        { name: 'rankId', type: 'string', required: true, description: 'Rang-ID' },
        { name: 'badgeNumber', type: 'string', required: false, description: 'Dienstnummer (optional, sonst automatisch)' },
        { name: 'discordId', type: 'string', required: false, description: 'Discord-Snowflake' },
        { name: 'unit', type: 'string', required: false, description: 'Primäre Unit (Legacy)' },
        { name: 'units', type: 'string[]', required: false, description: 'Unit-Keys' },
        { name: 'flag', type: 'AgentFlag', required: false, description: 'RED, ORANGE, YELLOW, BLUE, PURPLE', enumValues: ['RED', 'ORANGE', 'YELLOW', 'BLUE', 'PURPLE'] },
        { name: 'status', type: 'AgentStatus', required: false, description: 'Default: ACTIVE' },
        { name: 'notes', type: 'string', required: false, description: 'Interne Notizen' },
        { name: 'hireDate', type: 'string', required: false, description: 'Einstellungsdatum (ISO-8601)' },
      ],
    },
    responseExample: { id: 'ckxxx', badgeNumber: '1234', firstName: 'Max', lastName: 'Muster', rank: { id: 'r1', name: 'Agent I' } },
    notes: [
      'Löst automatisch eine Discord-Statusaktualisierung und einen "Neuer Beitritt"-Event aus.',
      'Erstellt AgentTraining-Rows für alle Trainings, die der neue Rang erfüllt.',
    ],
  },
  {
    id: 'get-agent',
    method: 'GET',
    path: '/agents/{id}',
    category: 'Agents',
    summary: 'Agent abrufen',
    description: 'Liefert einen einzelnen Agent inkl. Rang und Ausbildungen.',
    scope: 'agents:view',
    params: [{ name: 'id', in: 'path', required: true, description: 'Agent-ID', schema: { type: 'string' } }],
  },
  {
    id: 'update-agent',
    method: 'PATCH',
    path: '/agents/{id}',
    category: 'Agents',
    summary: 'Agent aktualisieren',
    description: 'Aktualisiert Felder eines Agents. Nur die übermittelten Felder werden geändert.',
    scope: 'agents:write',
    params: [{ name: 'id', in: 'path', required: true, description: 'Agent-ID', schema: { type: 'string' } }],
  },
  {
    id: 'delete-agent',
    method: 'DELETE',
    path: '/agents/{id}',
    category: 'Agents',
    summary: 'Agent löschen',
    description: 'Löscht einen Agent (Hard-Delete). Empfohlen ist `POST /terminations` für saubere Kündigungen.',
    scope: 'agents:delete',
    params: [{ name: 'id', in: 'path', required: true, description: 'Agent-ID', schema: { type: 'string' } }],
  },
  {
    id: 'agent-timeline',
    method: 'GET',
    path: '/agents/{id}/timeline',
    category: 'Agents',
    summary: 'Agent-Timeline',
    description: 'Personalakte als Zeitstrahl: Einstellung, Beförderungen, Sanktionen, Ausbildungen, Abmeldungen, Notizen, Akteneinträge, Kündigungen, Probezeit, Termine, Dienstzeiten, Audit-Logs. Jeder Eintrag hat `category`, `tone`, `title`, `description`, `occurredAt` und beschriftete `details` (`label`/`value`). `type` und `createdAt` bleiben aus Kompatibilitätsgründen erhalten.',
    scope: 'agents:view',
    params: [{ name: 'id', in: 'path', required: true, description: 'Agent-ID', schema: { type: 'string' } }],
  },
  {
    id: 'update-agent-trainings',
    method: 'PUT',
    path: '/agents/{id}/trainings',
    category: 'Trainings',
    summary: 'Ausbildungen setzen',
    description: 'Überschreibt den Ausbildungsstatus eines Agents.',
    scope: 'agent-trainings:manage',
    params: [{ name: 'id', in: 'path', required: true, description: 'Agent-ID', schema: { type: 'string' } }],
    body: {
      description: 'Trainings-Update',
      fields: [
        { name: 'trainings', type: 'Array<{ trainingId: string, completed: boolean }>', required: true, description: 'Vollständige Liste der Ausbildungen' },
      ],
    },
  },
  {
    id: 'move-agent',
    method: 'POST',
    path: '/agents/{id}/move',
    category: 'Agents',
    summary: 'Agent in Unit verschieben',
    description: 'Setzt die primäre Unit eines Agents.',
    scope: 'agents:write',
    params: [{ name: 'id', in: 'path', required: true, description: 'Agent-ID', schema: { type: 'string' } }],
    body: {
      description: 'Move-Operation',
      fields: [
        { name: 'unitKey', type: 'string', required: true, description: 'Unit-Key' },
      ],
    },
  },

  // ============ Ranks ============
  {
    id: 'list-ranks',
    method: 'GET',
    path: '/ranks',
    category: 'Ranks',
    summary: 'Ränge auflisten',
    description: 'Alle Ränge sortiert nach `sortOrder`.',
    scope: 'ranks:view',
  },
  {
    id: 'create-rank',
    method: 'POST',
    path: '/ranks',
    category: 'Ranks',
    summary: 'Rang anlegen',
    description: 'Erstellt einen neuen Rang.',
    scope: 'ranks:manage',
    body: {
      description: 'Rang-Daten',
      fields: [
        { name: 'name', type: 'string', required: true, description: 'Anzeigename (eindeutig)' },
        { name: 'sortOrder', type: 'integer', required: true, description: 'Sortierung (kleinere Zahl = niedriger)' },
        { name: 'color', type: 'string', required: false, description: 'Hex-Farbe (Default: #3B82F6)' },
        { name: 'badgeMin', type: 'integer', required: false, description: 'Inklusive Untergrenze für Dienstnummern' },
        { name: 'badgeMax', type: 'integer', required: false, description: 'Inklusive Obergrenze' },
      ],
    },
  },
  {
    id: 'update-rank',
    method: 'PATCH',
    path: '/ranks/{id}',
    category: 'Ranks',
    summary: 'Rang aktualisieren',
    scope: 'ranks:manage',
    params: [{ name: 'id', in: 'path', required: true, description: 'Rang-ID', schema: { type: 'string' } }],
  },
  {
    id: 'delete-rank',
    method: 'DELETE',
    path: '/ranks/{id}',
    category: 'Ranks',
    summary: 'Rang löschen',
    scope: 'ranks:manage',
    params: [{ name: 'id', in: 'path', required: true, description: 'Rang-ID', schema: { type: 'string' } }],
  },

  // ============ Trainings ============
  {
    id: 'list-trainings',
    method: 'GET',
    path: '/trainings',
    category: 'Trainings',
    summary: 'Ausbildungen auflisten',
    description: 'Alle verfügbaren Ausbildungen mit Mindest-Rang.',
    scope: 'trainings:view',
  },
  {
    id: 'create-training',
    method: 'POST',
    path: '/trainings',
    category: 'Trainings',
    summary: 'Ausbildung anlegen',
    scope: 'trainings:manage',
    body: {
      description: 'Ausbildung',
      fields: [
        { name: 'key', type: 'string', required: true, description: 'Stabiler Schlüssel' },
        { name: 'label', type: 'string', required: true, description: 'Anzeigename' },
        { name: 'sortOrder', type: 'integer', required: false, description: 'Sortierung' },
        { name: 'minRankId', type: 'string', required: false, description: 'Mindest-Rang-ID' },
      ],
    },
  },
  {
    id: 'update-training',
    method: 'PATCH',
    path: '/trainings/{id}',
    category: 'Trainings',
    summary: 'Ausbildung aktualisieren',
    scope: 'trainings:manage',
    params: [{ name: 'id', in: 'path', required: true, description: 'Ausbildungs-ID', schema: { type: 'string' } }],
  },
  {
    id: 'delete-training',
    method: 'DELETE',
    path: '/trainings/{id}',
    category: 'Trainings',
    summary: 'Ausbildung löschen',
    scope: 'trainings:manage',
    params: [{ name: 'id', in: 'path', required: true, description: 'Ausbildungs-ID', schema: { type: 'string' } }],
  },

  // ============ Units ============
  {
    id: 'list-units',
    method: 'GET',
    path: '/units',
    category: 'Units',
    summary: 'Units auflisten',
    scope: 'units:view',
  },
  {
    id: 'create-unit',
    method: 'POST',
    path: '/units',
    category: 'Units',
    summary: 'Unit anlegen',
    scope: 'units:manage',
    body: {
      description: 'Unit',
      fields: [
        { name: 'key', type: 'string', required: true, description: 'Stabiler Schlüssel' },
        { name: 'name', type: 'string', required: true, description: 'Anzeigename' },
        { name: 'color', type: 'string', required: false, description: 'Hex-Farbe' },
        { name: 'sortOrder', type: 'integer', required: false, description: 'Sortierung' },
      ],
    },
  },
  {
    id: 'update-unit',
    method: 'PATCH',
    path: '/units/{id}',
    category: 'Units',
    summary: 'Unit aktualisieren',
    scope: 'units:manage',
    params: [{ name: 'id', in: 'path', required: true, description: 'Unit-ID', schema: { type: 'string' } }],
  },
  {
    id: 'delete-unit',
    method: 'DELETE',
    path: '/units/{id}',
    category: 'Units',
    summary: 'Unit löschen',
    scope: 'units:manage',
    params: [{ name: 'id', in: 'path', required: true, description: 'Unit-ID', schema: { type: 'string' } }],
  },

  // ============ Sanctions ============
  {
    id: 'list-sanctions',
    method: 'GET',
    path: '/sanctions',
    category: 'Sanctions',
    summary: 'Sanktionen auflisten',
    description:
      'Liefert die 1000 neuesten Sanktionen inkl. Agent und Aussteller, neueste zuerst. Erfordert nur eine gültige Authentifizierung — kein zusätzlicher Scope.',
  },
  {
    id: 'create-sanction',
    method: 'POST',
    path: '/sanctions',
    category: 'Sanctions',
    summary: 'Sanktion ausstellen',
    description:
      'Stellt eine neue Sanktion nach dem Sanktionskatalog v1.0 aus. Die Zuständigkeit wird anhand des Ranges der handelnden Person geprüft, der Entscheidungs-Check muss vollständig bestätigt sein. Discord-Statusaktualisierung erfolgt automatisch.',
    scope: 'sanctions:manage',
    body: {
      description: 'Sanktion',
      fields: [
        { name: 'agentId', type: 'string', required: true, description: 'Agent-ID' },
        { name: 'reason', type: 'string', required: true, description: 'Begründung' },
        { name: 'penalGrade', type: 'string', required: true, description: 'Penal Grade (1–6)', enumValues: ['1', '2', '3', '4', '5', '6'] },
        { name: 'level', type: 'string', required: false, description: 'Sanktionsstufe; ohne Angabe die Regelsanktion des Grades', enumValues: ['01', '02', '03', '04', '05', '06', '07'] },
        { name: 'violationCode', type: 'string', required: false, description: 'Verstoß-Code aus dem Katalog, z. B. `pg2.dienstweg`' },
        { name: 'checklist', type: 'object', required: true, description: 'Entscheidungs-Check; alle neun Punkte müssen `true` sein' },
        { name: 'mitigating', type: 'array', required: false, description: 'Mildernde Umstände aus dem Katalog' },
        { name: 'aggravating', type: 'array', required: false, description: 'Erschwerende Umstände aus dem Katalog' },
        { name: 'suspensionHours', type: 'integer', required: false, description: 'Dauer der Suspendierung in Stunden (1–8760), nur bei Stufe 05' },
        { name: 'penalty', type: 'string', required: false, description: 'Zusätzliche Folge im Klartext' },
      ],
    },
  },
  {
    id: 'sanction-repeat-check',
    method: 'GET',
    path: '/sanctions/repeat-check',
    category: 'Sanctions',
    summary: 'Wiederholungsprüfung',
    description:
      'Prüft gleichartige Vorverstöße eines Agents anhand des Verstoß-Codes und schlägt nach Abschnitt 04 des Katalogs die Sanktionsstufe vor.',
    scope: 'sanctions:manage',
    params: [
      { name: 'agentId', in: 'query', required: true, description: 'Agent-ID', schema: { type: 'string' } },
      { name: 'penalGrade', in: 'query', required: true, description: 'Penal Grade (1–6)', schema: { type: 'string' } },
      { name: 'violationCode', in: 'query', required: false, description: 'Verstoß-Code aus dem Katalog', schema: { type: 'string' } },
    ],
  },
  {
    id: 'sanction-catalog',
    method: 'GET',
    path: '/sanctions/catalog',
    category: 'Sanctions',
    summary: 'Sanktionskatalog abrufen',
    description:
      'Liefert Penal Grades, Sanktionsstufen, Verstöße, Wiederholungsregeln, Zuständigkeiten, Verfahrensschritte und Entscheidungs-Check. Erfordert nur eine gültige Authentifizierung.',
  },
  {
    id: 'update-sanction',
    method: 'PATCH',
    path: '/sanctions/{id}',
    category: 'Sanctions',
    summary: 'Sanktion aktualisieren',
    description:
      'Felder ändern oder eine Aktion auslösen: `EXECUTE` (Maßnahme vollzogen), `CONFIRM` (Vier-Augen-Bestätigung bei Penal Grade 5/6), `UPHOLD`, `REVOKE`.',
    scope: 'sanctions:manage',
    params: [{ name: 'id', in: 'path', required: true, description: 'Sanktion-ID', schema: { type: 'string' } }],
  },

  // ============ Promotions / Demotions ============
  {
    id: 'list-promotions',
    method: 'GET',
    path: '/promotions',
    category: 'Promotions',
    summary: 'Beförderungs-Historie',
    description: 'Alle Beförderungen in der Historie (Pagination optional).',
    scope: 'rank-changes:view',
  },
  {
    id: 'list-rank-change-lists',
    method: 'GET',
    path: '/rank-change-lists',
    category: 'Promotions',
    summary: 'Beförderungs-/Degradierungslisten',
    description: 'Drafts und abgeschlossene Listen.',
    scope: 'rank-changes:view',
  },
  {
    id: 'create-rank-change-list',
    method: 'POST',
    path: '/rank-change-lists',
    category: 'Promotions',
    summary: 'Liste erstellen',
    description: 'Erstellt eine neue Rangänderungsliste (Draft). Up-Ranks und D-Ranks liegen gemeinsam in einer Liste; die Richtung ergibt sich pro Eintrag aus dem Zielrang.',
    scope: 'rank-changes:manage',
    body: {
      description: 'Liste',
      fields: [
        { name: 'name', type: 'string', required: true, description: 'Name der Liste' },
        { name: 'description', type: 'string', required: false, description: 'Beschreibung' },
        { name: 'type', type: 'string', required: false, description: 'Veraltet. Standard MIXED (gemischte Liste).', enumValues: ['MIXED', 'PROMOTION', 'DEMOTION'] },
      ],
    },
  },
  {
    id: 'update-rank-change-list',
    method: 'PATCH',
    path: '/rank-change-lists/{id}',
    category: 'Promotions',
    summary: 'Liste aktualisieren',
    description: 'Ändert Name, Beschreibung, Status oder sperrt die Liste für neue Einreichungen.',
    scope: 'rank-changes:manage',
    params: [{ name: 'id', in: 'path', required: true, description: 'Listen-ID', schema: { type: 'string' } }],
    body: {
      description: 'Änderungen',
      fields: [
        { name: 'name', type: 'string', required: false, description: 'Name der Liste' },
        { name: 'description', type: 'string', required: false, description: 'Beschreibung' },
        { name: 'status', type: 'string', required: false, description: 'DRAFT oder COMPLETED', enumValues: ['DRAFT', 'COMPLETED'] },
        { name: 'submissionsClosed', type: 'boolean', required: false, description: 'true sperrt neue Einträge; offene Einträge bleiben durchführbar.' },
      ],
    },
  },
  {
    id: 'add-rank-change-entry',
    method: 'POST',
    path: '/rank-change-lists/{id}/entries',
    category: 'Promotions',
    summary: 'Eintrag zur Liste hinzufügen',
    scope: 'rank-changes:manage',
    params: [{ name: 'id', in: 'path', required: true, description: 'Listen-ID', schema: { type: 'string' } }],
    body: {
      description: 'Eintrag',
      fields: [
        { name: 'agentId', type: 'string', required: true, description: 'Agent-ID' },
        { name: 'proposedRankId', type: 'string', required: true, description: 'Neuer Rang' },
        { name: 'newBadgeNumber', type: 'string', required: false, description: 'Neue Dienstnummer (optional)' },
        { name: 'note', type: 'string', required: false, description: 'Notiz' },
      ],
    },
  },
  {
    id: 'vote-rank-change-entry',
    method: 'PATCH',
    path: '/rank-change-lists/{id}/entries/{entryId}/vote',
    category: 'Promotions',
    summary: 'Für Rangänderung abstimmen',
    description: 'Setzt oder entfernt die eigene Up-/Down-Stimme für einen noch offenen Up- oder D-Rank.',
    scope: 'rank-changes:view',
    params: [
      { name: 'id', in: 'path', required: true, description: 'Listen-ID', schema: { type: 'string' } },
      { name: 'entryId', in: 'path', required: true, description: 'Eintrags-ID', schema: { type: 'string' } },
    ],
    body: {
      description: 'Gewünschte eigene Stimme',
      fields: [
        { name: 'vote', type: 'string | null', required: true, description: 'UP, DOWN oder null zum Entfernen', enumValues: ['UP', 'DOWN'] },
      ],
    },
  },
  {
    id: 'get-rank-change-entry',
    method: 'GET',
    path: '/rank-change-entries/{id}',
    category: 'Promotions',
    summary: 'Rangänderungsakte öffnen',
    description: 'Liefert den Eintrag mit Kommentaren, Vorschlägen, Versionsverlauf und den effektiven Bearbeitungsrechten.',
    scope: 'rank-changes:view',
    params: [{ name: 'id', in: 'path', required: true, description: 'Eintrags-ID', schema: { type: 'string' } }],
  },
  {
    id: 'update-rank-change-entry',
    method: 'PATCH',
    path: '/rank-change-entries/{id}',
    category: 'Promotions',
    summary: 'Rangänderung bearbeiten',
    description: 'Direkte Bearbeitung durch den Ersteller oder mit `rank-changes:full-access`; die vorige Fassung wird versioniert.',
    scope: 'rank-changes:view',
    params: [{ name: 'id', in: 'path', required: true, description: 'Eintrags-ID', schema: { type: 'string' } }],
  },
  {
    id: 'comment-rank-change-entry',
    method: 'POST',
    path: '/rank-change-entries/{id}/comments',
    category: 'Promotions',
    summary: 'Rangänderung kommentieren',
    scope: 'rank-changes:view',
    params: [{ name: 'id', in: 'path', required: true, description: 'Eintrags-ID', schema: { type: 'string' } }],
  },
  {
    id: 'propose-rank-change-entry-update',
    method: 'POST',
    path: '/rank-change-entries/{id}/proposals',
    category: 'Promotions',
    summary: 'Änderung vorschlagen',
    description: 'Speichert eine versionierte Vorher-/Nachher-Fassung zur Prüfung durch Ersteller oder Vollzugriff.',
    scope: 'rank-changes:view',
    params: [{ name: 'id', in: 'path', required: true, description: 'Eintrags-ID', schema: { type: 'string' } }],
  },
  {
    id: 'review-rank-change-entry-proposal',
    method: 'PATCH',
    path: '/rank-change-entries/{id}/proposals/{proposalId}',
    category: 'Promotions',
    summary: 'Änderungsvorschlag prüfen',
    description: 'Nimmt einen aktuellen Vorschlag an oder lehnt ihn ab. Veraltete Vorschläge können nicht übernommen werden.',
    scope: 'rank-changes:view',
    params: [
      { name: 'id', in: 'path', required: true, description: 'Eintrags-ID', schema: { type: 'string' } },
      { name: 'proposalId', in: 'path', required: true, description: 'Vorschlags-ID', schema: { type: 'string' } },
    ],
  },
  {
    id: 'execute-rank-change-list',
    method: 'POST',
    path: '/rank-change-lists/{id}/execute',
    category: 'Promotions',
    summary: 'Liste ausführen',
    description: 'Führt alle Einträge der Liste aus — Beförderungen werden in `PromotionLog` geschrieben.',
    scope: 'rank-change-lists:execute',
    params: [{ name: 'id', in: 'path', required: true, description: 'Listen-ID', schema: { type: 'string' } }],
  },
  {
    id: 'undo-rank-change-entry',
    method: 'POST',
    path: '/rank-change-lists/{id}/entries/{entryId}/undo',
    category: 'Promotions',
    summary: 'Eintrag rückgängig',
    description: 'Macht eine bereits ausgeführte Beförderung/Degradierung rückgängig.',
    scope: 'rank-change-lists:execute',
    params: [
      { name: 'id', in: 'path', required: true, description: 'Listen-ID', schema: { type: 'string' } },
      { name: 'entryId', in: 'path', required: true, description: 'Eintrags-ID', schema: { type: 'string' } },
    ],
  },

  // ============ Terminations ============
  {
    id: 'list-terminations',
    method: 'GET',
    path: '/terminations',
    category: 'Terminations',
    summary: 'Kündigungen auflisten',
    scope: 'terminations:view',
  },
  {
    id: 'create-termination',
    method: 'POST',
    path: '/terminations',
    category: 'Terminations',
    summary: 'Agent kündigen',
    description: 'Setzt Agent auf `TERMINATED` und schreibt einen Termination-Eintrag.',
    scope: 'terminations:manage',
    body: {
      description: 'Kündigung',
      fields: [
        { name: 'agentId', type: 'string', required: true, description: 'Agent-ID' },
        { name: 'reason', type: 'string', required: true, description: 'Kündigungsgrund' },
      ],
    },
  },

  // ============ Probations ============
  {
    id: 'list-probations',
    method: 'GET',
    path: '/probations',
    category: 'Probations',
    summary: 'Probezeiten auflisten',
    scope: 'probations:view',
    params: [
      { name: 'status', in: 'query', description: 'Status-Filter.', schema: { type: 'string', enum: ['ACTIVE', 'PASSED', 'EXTENDED', 'FAILED'] } },
      { name: 'type', in: 'query', description: 'Probezeit-Typ.', schema: { type: 'string', enum: ['ROOKIE', 'SERGEANT_SUPERVISOR', 'LEADERSHIP', 'CHIEF'] } },
    ],
  },
  {
    id: 'create-probation',
    method: 'POST',
    path: '/probations',
    category: 'Probations',
    summary: 'Probezeit anlegen',
    scope: 'probations:manage',
    body: {
      description: 'Probezeit-Daten',
      fields: [
        { name: 'agentId', type: 'string', required: true, description: 'Agent-ID' },
        { name: 'type', type: 'string', required: false, description: 'ROOKIE, SERGEANT_SUPERVISOR, LEADERSHIP oder CHIEF', enumValues: ['ROOKIE', 'SERGEANT_SUPERVISOR', 'LEADERSHIP', 'CHIEF'] },
        { name: 'startsAt', type: 'string', required: false, description: 'Startdatum (ISO-8601)' },
        { name: 'endsAt', type: 'string', required: true, description: 'Enddatum (ISO-8601)' },
      ],
    },
  },
  {
    id: 'update-probation',
    method: 'PATCH',
    path: '/probations/{id}',
    category: 'Probations',
    summary: 'Probezeit aktualisieren / entscheiden',
    description: 'Setzt Status (PASSED / FAILED / EXTENDED) und optional `resultNote`.',
    scope: 'probations:manage',
    params: [{ name: 'id', in: 'path', required: true, description: 'Probezeit-ID', schema: { type: 'string' } }],
  },
  {
    id: 'create-probation-entry',
    method: 'POST',
    path: '/probations/{id}/entries',
    category: 'Probations',
    summary: 'Probezeit-Historieneintrag anlegen',
    description: 'Schreibt einen positiven oder negativen Kommentar in die Historie einer Probezeit.',
    scope: 'probations:manage',
    params: [{ name: 'id', in: 'path', required: true, description: 'Probezeit-ID', schema: { type: 'string' } }],
    body: {
      description: 'Historieneintrag',
      fields: [
        { name: 'rating', type: 'string', required: true, description: 'POSITIVE oder NEGATIVE', enumValues: ['POSITIVE', 'NEGATIVE'] },
        { name: 'comment', type: 'string', required: true, description: 'Kommentar' },
      ],
    },
  },

  // ============ Calendar ============
  {
    id: 'list-calendar-events',
    method: 'GET',
    path: '/calendar-events',
    category: 'Calendar',
    summary: 'Kalender-Events auflisten',
    scope: 'calendar:view',
  },
  {
    id: 'create-calendar-event',
    method: 'POST',
    path: '/calendar-events',
    category: 'Calendar',
    summary: 'Kalender-Event anlegen',
    scope: 'calendar:manage',
  },
  {
    id: 'update-calendar-event',
    method: 'PATCH',
    path: '/calendar-events/{id}',
    category: 'Calendar',
    summary: 'Kalender-Event aktualisieren',
    scope: 'calendar:manage',
    params: [{ name: 'id', in: 'path', required: true, description: 'Event-ID', schema: { type: 'string' } }],
  },
  {
    id: 'delete-calendar-event',
    method: 'DELETE',
    path: '/calendar-events/{id}',
    category: 'Calendar',
    summary: 'Kalender-Event löschen',
    scope: 'calendar:manage',
    params: [{ name: 'id', in: 'path', required: true, description: 'Event-ID', schema: { type: 'string' } }],
  },

  // ============ Duty Times ============
  {
    id: 'list-duty-times',
    method: 'GET',
    path: '/duty-times',
    category: 'Duty Times',
    summary: 'Dienstzeiten auflisten',
    description: 'Aktive und vergangene Dienst-Shifts.',
    scope: 'duty-times:view',
  },
  {
    id: 'duty-time-discord-message',
    method: 'POST',
    path: '/duty-times/discord-message',
    category: 'Duty Times',
    summary: 'Discord-Message triggern',
    description: 'Löst eine Discord-Aktualisierungs-Message für eine Dienst-Session aus.',
    scope: 'duty-times:manage',
  },

  // ============ Absences ============
  {
    id: 'list-absences',
    method: 'GET',
    path: '/absences',
    category: 'Absences',
    summary: 'Abwesenheiten auflisten',
    scope: 'agents:view',
  },
  {
    id: 'create-absence',
    method: 'POST',
    path: '/absences',
    category: 'Absences',
    summary: 'Abwesenheit anlegen',
    scope: 'agents:write',
  },
  {
    id: 'delete-absence',
    method: 'DELETE',
    path: '/absences/{id}',
    category: 'Absences',
    summary: 'Abwesenheit löschen',
    scope: 'agents:write',
    params: [{ name: 'id', in: 'path', required: true, description: 'Abwesenheits-ID', schema: { type: 'string' } }],
  },

  // ============ Kummerkasten ============
  {
    id: 'submit-kummerkasten',
    method: 'POST',
    path: '/kummerkasten',
    category: 'Kummerkasten',
    summary: 'Einsendung einreichen (PD-Bot)',
    description:
      'Nimmt eine Kummerkasten-Einsendung als `multipart/form-data` an und legt im eingestellten Forum einen Beitrag an. Nur per API-Token, **ohne** `X-Discord-Id`. Bei `anonymous=true` werden alle Absenderfelder verworfen.',
    scope: 'kummerkasten:submit',
    body: {
      description: 'multipart/form-data',
      fields: [
        { name: 'subject', type: 'string', required: true, description: 'Betreff (max. 120 Zeichen)', example: 'Umgang bei Verkehrskontrolle' },
        { name: 'message', type: 'string', required: true, description: 'Text (max. 4000 Zeichen)' },
        { name: 'anonymous', type: 'boolean', required: true, description: '`true` = anonym, Absenderfelder werden ignoriert' },
        { name: 'authorName', type: 'string', required: false, description: 'Server-Nickname (nur wenn nicht anonym)', example: '[12] Max Muster' },
        { name: 'authorDiscordId', type: 'string', required: false, description: 'Discord-ID (nur wenn nicht anonym)' },
        { name: 'authorAvatarUrl', type: 'string', required: false, description: 'Avatar-URL von cdn.discordapp.com (optional)' },
        { name: 'attachment', type: 'file', required: false, description: 'Ein Bild (JPG/PNG, max. 8 MB)' },
      ],
    },
    responseExample: { success: true, data: { id: 42, number: 'KK-0042' } },
    notes: ['Gibt 403 zurück, wenn der Request per Cookie oder mit `X-Discord-Id` kommt.'],
  },
  {
    id: 'list-kummerkasten',
    method: 'GET',
    path: '/kummerkasten',
    category: 'Kummerkasten',
    summary: 'Einsendungen auflisten',
    scope: 'kummerkasten:view',
    params: [{ name: 'status', in: 'query', description: 'Status-Filter', schema: { type: 'string', enum: ['OPEN', 'IN_PROGRESS', 'DONE'] } }],
  },
  {
    id: 'update-kummerkasten',
    method: 'PATCH',
    path: '/kummerkasten/{id}',
    category: 'Kummerkasten',
    summary: 'Status einer Einsendung ändern',
    scope: 'kummerkasten:manage',
    params: [{ name: 'id', in: 'path', required: true, description: 'Laufende Nummer', schema: { type: 'integer' } }],
    body: { description: 'JSON', fields: [{ name: 'status', type: 'string', required: true, description: 'Neuer Status', enumValues: ['OPEN', 'IN_PROGRESS', 'DONE'] }] },
  },

  // ============ Notes ============
  {
    id: 'list-notes',
    method: 'GET',
    path: '/notes',
    category: 'Notes',
    summary: 'Notizen auflisten',
    scope: 'notes:view',
  },
  {
    id: 'create-note',
    method: 'POST',
    path: '/notes',
    category: 'Notes',
    summary: 'Notiz anlegen',
    scope: 'notes:manage',
  },
  {
    id: 'update-note',
    method: 'PATCH',
    path: '/notes/{id}',
    category: 'Notes',
    summary: 'Notiz aktualisieren',
    scope: 'notes:manage',
    params: [{ name: 'id', in: 'path', required: true, description: 'Notiz-ID', schema: { type: 'string' } }],
  },
  {
    id: 'delete-note',
    method: 'DELETE',
    path: '/notes/{id}',
    category: 'Notes',
    summary: 'Notiz löschen',
    scope: 'notes:manage',
    params: [{ name: 'id', in: 'path', required: true, description: 'Notiz-ID', schema: { type: 'string' } }],
  },

  // ============ Tasks ============
  {
    id: 'list-task-lists',
    method: 'GET',
    path: '/task-lists',
    category: 'Tasks',
    summary: 'Task-Listen auflisten',
    scope: 'academy:view',
  },
  {
    id: 'create-task-list',
    method: 'POST',
    path: '/task-lists',
    category: 'Tasks',
    summary: 'Task-Liste anlegen',
    scope: 'academy:manage',
  },
  {
    id: 'create-task',
    method: 'POST',
    path: '/task-lists/{id}/tasks',
    category: 'Tasks',
    summary: 'Task anlegen',
    scope: 'academy:manage',
    params: [{ name: 'id', in: 'path', required: true, description: 'Task-Listen-ID', schema: { type: 'string' } }],
  },
  {
    id: 'update-task',
    method: 'PATCH',
    path: '/tasks/{id}',
    category: 'Tasks',
    summary: 'Task aktualisieren',
    scope: 'academy:manage',
    params: [{ name: 'id', in: 'path', required: true, description: 'Task-ID', schema: { type: 'string' } }],
  },
  {
    id: 'delete-task',
    method: 'DELETE',
    path: '/tasks/{id}',
    category: 'Tasks',
    summary: 'Task löschen',
    scope: 'academy:manage',
    params: [{ name: 'id', in: 'path', required: true, description: 'Task-ID', schema: { type: 'string' } }],
  },

  // ============ SRU ============
  {
    id: 'list-sru-folders',
    method: 'GET',
    path: '/sru/folders',
    category: 'SRU',
    summary: 'SRU-Ordner auflisten',
    scope: 'sru:view',
  },
  {
    id: 'create-sru-folder',
    method: 'POST',
    path: '/sru/folders',
    category: 'SRU',
    summary: 'SRU-Ordner anlegen',
    scope: 'sru:manage',
  },
  {
    id: 'create-sru-document',
    method: 'POST',
    path: '/sru/documents',
    category: 'SRU',
    summary: 'SRU-Dokument anlegen',
    scope: 'sru:manage',
  },
  {
    id: 'update-sru-document',
    method: 'PATCH',
    path: '/sru/documents/{id}',
    category: 'SRU',
    summary: 'SRU-Dokument aktualisieren',
    scope: 'sru:manage',
    params: [{ name: 'id', in: 'path', required: true, description: 'Dokument-ID', schema: { type: 'string' } }],
  },
  {
    id: 'delete-sru-document',
    method: 'DELETE',
    path: '/sru/documents/{id}',
    category: 'SRU',
    summary: 'SRU-Dokument löschen',
    scope: 'sru:manage',
    params: [{ name: 'id', in: 'path', required: true, description: 'Dokument-ID', schema: { type: 'string' } }],
  },

  // ============ Admin / Misc ============
  {
    id: 'list-badge-blacklist',
    method: 'GET',
    path: '/badge-blacklist',
    category: 'Admin',
    summary: 'Dienstnummern-Blacklist',
    scope: 'ranks:manage',
  },
  {
    id: 'add-badge-blacklist',
    method: 'POST',
    path: '/badge-blacklist',
    category: 'Admin',
    summary: 'Dienstnummer blacklisten',
    scope: 'ranks:manage',
  },
  {
    id: 'audit-logs',
    method: 'GET',
    path: '/audit-logs',
    category: 'Admin',
    summary: 'Audit-Logs',
    description: 'Vollständiges Protokoll aller Mutationen. Für externe Systeme empfohlen.',
    scope: 'logs:view',
  },
  {
    id: 'stats',
    method: 'GET',
    path: '/stats',
    category: 'Admin',
    summary: 'Kennzahlen',
    description: 'Aggregierte Statistiken für das Dashboard.',
    scope: 'dashboard:view',
  },
  {
    id: 'exports',
    method: 'GET',
    path: '/exports',
    category: 'Admin',
    summary: 'Daten-Exporte',
    scope: 'exports:view',
  },

  // ============ User Groups & Users ============
  {
    id: 'list-user-groups',
    method: 'GET',
    path: '/user-groups',
    category: 'Users',
    summary: 'Benutzergruppen auflisten',
    scope: 'groups:manage',
  },
  {
    id: 'create-user-group',
    method: 'POST',
    path: '/user-groups',
    category: 'Users',
    summary: 'Benutzergruppe anlegen',
    scope: 'groups:manage',
  },
  {
    id: 'update-user-group',
    method: 'PATCH',
    path: '/user-groups/{id}',
    category: 'Users',
    summary: 'Benutzergruppe aktualisieren',
    scope: 'groups:manage',
    params: [{ name: 'id', in: 'path', required: true, description: 'Gruppen-ID', schema: { type: 'string' } }],
  },
  {
    id: 'delete-user-group',
    method: 'DELETE',
    path: '/user-groups/{id}',
    category: 'Users',
    summary: 'Benutzergruppe löschen',
    scope: 'groups:manage',
    params: [{ name: 'id', in: 'path', required: true, description: 'Gruppen-ID', schema: { type: 'string' } }],
  },
  {
    id: 'list-users',
    method: 'GET',
    path: '/users',
    category: 'Users',
    summary: 'Benutzer auflisten',
    scope: 'users:manage',
  },
  {
    id: 'lookup-user-by-discord',
    method: 'GET',
    path: '/users/by-discord/{discordId}',
    category: 'Users',
    summary: 'Benutzer per Discord-ID nachschlagen',
    description:
      'Liefert User-Infos + effektive Permissions für eine Discord-Snowflake. ' +
      'Nützlich, um vorab zu prüfen, welche Rechte ein User hat, bevor man ihn via ' +
      '`X-Discord-Id` Header an einen Request hängt.',
    params: [
      {
        name: 'discordId',
        in: 'path',
        required: true,
        description: 'Discord-Snowflake (17–22 Ziffern)',
        schema: { type: 'string', example: '123456789012345678' },
      },
    ],
    responseFields: [
      { name: 'id', type: 'string', required: true, description: 'User-ID' },
      { name: 'discordId', type: 'string', required: true, description: 'Discord-Snowflake' },
      { name: 'username', type: 'string', required: true, description: 'Username' },
      { name: 'displayName', type: 'string', required: true, description: 'Anzeigename' },
      { name: 'discordUsername', type: 'string', required: false, description: 'Aktueller Discord-Username' },
      { name: 'discordGlobalName', type: 'string', required: false, description: 'Discord Global-Name' },
      { name: 'avatarUrl', type: 'string', required: false, description: 'Discord-Avatar-URL' },
      { name: 'lastLoginAt', type: 'string | null', required: false, description: 'Letzter Login' },
      { name: 'groups', type: 'Array<{ id, name }>', required: true, description: 'Benutzergruppen' },
      { name: 'permissions', type: 'Permission[]', required: true, description: 'Effektive Permissions (expandiert implizite Rechte)' },
    ],
    notes: [
      'Auth: jeder authentifizierte Aufrufer (Cookie oder Bearer-Token) — keine zusätzliche Permission nötig.',
      'Liefert `404`, wenn kein User mit dieser Discord-ID existiert.',
    ],
  },

  // ============ API Tokens ============
  {
    id: 'list-api-tokens',
    method: 'GET',
    path: '/api-tokens',
    category: 'API Tokens',
    summary: 'Eigene API-Tokens auflisten',
    description: 'Liefert alle Tokens, die Sie erstellt haben.',
    scope: 'groups:manage',
  },
  {
    id: 'create-api-token',
    method: 'POST',
    path: '/api-tokens',
    category: 'API Tokens',
    summary: 'API-Token erstellen',
    description:
      'Erstellt einen neuen API-Token. Der Klartext-Token wird EINMALIG im Response zurückgegeben — sicher speichern!',
    scope: 'groups:manage',
    body: {
      description: 'Token-Konfiguration',
      fields: [
        { name: 'name', type: 'string', required: true, description: 'Anzeigename' },
        { name: 'permissionMode', type: 'string', required: false, description: '`auto` übernimmt die aktuellen Inhaber-Rechte dynamisch, `custom` verwendet die angegebenen Scopes', enumValues: ['auto', 'custom'] },
        { name: 'scopes', type: 'Permission[]', required: false, description: 'Berechtigungs-Whitelist für `permissionMode: custom`' },
        { name: 'expiresAt', type: 'string', required: false, description: 'Ablaufdatum (ISO-8601)' },
      ],
    },
    responseFields: [
      { name: 'plaintext', type: 'string', required: true, description: 'Klartext-Token — NUR DIESE EINE ANTWORT enthält ihn!' },
      { name: 'id', type: 'string', required: true, description: 'Token-ID' },
      { name: 'prefix', type: 'string', required: true, description: 'Erste Zeichen zur Identifikation' },
    ],
  },
  {
    id: 'revoke-api-token',
    method: 'DELETE',
    path: '/api-tokens/{id}',
    category: 'API Tokens',
    summary: 'Token widerrufen',
    description: 'Soft-Revoke: Token bleibt in der DB, ist aber ungültig. Mit `?hard=1` wird er endgültig gelöscht.',
    scope: 'groups:manage',
    params: [{ name: 'id', in: 'path', required: true, description: 'Token-ID', schema: { type: 'string' } }],
  },

  // ============ Change History ============
  {
    id: 'get-change-history',
    method: 'GET',
    path: '/change-history',
    category: 'Change History',
    summary: 'Undo-/Redo-Status abrufen',
    description: 'Liefert die nächste rückgängig machbare und die nächste wiederholbare Änderung des angemeldeten Benutzers.',
  },
  {
    id: 'undo-change',
    method: 'POST',
    path: '/change-history/undo',
    category: 'Change History',
    summary: 'Letzte Änderung rückgängig machen',
    description: 'Stellt den Datenbankzustand vor der letzten eigenen Änderung wieder her. Bei zwischenzeitlich veränderten Daten wird mit `409 Conflict` abgebrochen.',
    notes: ['Bereits versendete Discord-Nachrichten und andere externe Nebenwirkungen können nicht zurückgerufen werden.'],
  },
  {
    id: 'redo-change',
    method: 'POST',
    path: '/change-history/redo',
    category: 'Change History',
    summary: 'Änderung wiederholen',
    description: 'Wendet die zuletzt rückgängig gemachte eigene Änderung erneut an. Bei einem Konflikt wird nichts verändert.',
  },

  // ============ Public ============
  {
    id: 'public-agents',
    method: 'GET',
    path: '/public/agents',
    category: 'Public',
    summary: 'Public Agent-Liste',
    description: 'Öffentlich abrufbar (kein Auth nötig). Liefert nur aktive Agents für die Public-Ansicht.',
  },
  {
    id: 'health',
    method: 'GET',
    path: '/health',
    category: 'Public',
    summary: 'Health-Check',
    description: 'Liefert `{ status: "ok" }` — ideal für Monitoring & Uptime-Checks.',
  },
]

const METHOD_SUMMARY = { GET: 'abrufen', POST: 'anlegen oder ausführen', PUT: 'setzen', PATCH: 'ändern', DELETE: 'löschen' }

const routeKey = (method: string, path: string) => `${method} ${path.replace(/\{[^}]+\}/g, '{}')}`

/** Bereich einer Route, zugleich Wert für `?category=`. */
export const categoryOf = (path: string) => path.split('/')[1]

export interface ApiEndpoint extends ApiRoute {
  id: string
  category: string
  summary: string
  notes: string[]
  params: ParamSpec[]
}

/** Übernimmt gepflegte Feldbeschreibungen in das aus dem Code gelesene Schema. */
function describeFields(schema: JsonSchema | null | undefined, fields: FieldSpec[] = []): JsonSchema | null {
  if (!schema) return null
  if (schema.type === 'array' && schema.items) return { ...schema, items: describeFields(schema.items, fields) ?? {} }
  if (!schema.properties) return schema
  const byName = new Map(fields.map((f) => [f.name, f]))
  const properties = Object.fromEntries(Object.entries(schema.properties).map(([name, value]) => {
    const field = byName.get(name)
    if (!field) return [name, value]
    return [name, { ...(Object.keys(value).length ? value : fieldToSchema(field)), description: field.description }]
  }))
  // Ohne Zod kennt der Code keine Pflichtfelder, dann gelten die gepflegten.
  const required = schema.required ?? fields.filter((f) => f.required && properties[f.name]).map((f) => f.name)
  return { ...schema, properties, ...(required.length ? { required } : {}) }
}

/** Alle vorhandenen Routen, angereichert um die gepflegten Beschreibungen. */
export const ENDPOINTS: ApiEndpoint[] = (() => {
  const documented = new Map(DOCUMENTED.map((e) => [routeKey(e.method, e.path), e]))
  return API_ROUTES.map((route) => {
    const entry = documented.get(routeKey(route.method, route.path))
    const names = route.path.split('/').filter((part) => part && !part.startsWith('{'))
    const params = [...(entry?.params ?? [])]
    const addParam = (name: string, location: 'path' | 'query') => {
      if (params.some((p) => p.in === location && p.name === name)) return
      params.push({ name, in: location, required: location === 'path', description: '', schema: { type: 'string' } })
    }
    for (const [, name] of route.path.matchAll(/\{([^}]+)\}/g)) addParam(name, 'path')
    for (const name of route.query) addParam(name, 'query')
    const body = describeFields(route.body, entry?.body?.fields)
    return {
      ...route,
      id: `${route.method.toLowerCase()}-${route.path.replace(/[{}]/g, '').split('/').filter(Boolean).join('-')}`,
      category: categoryOf(route.path),
      summary: entry?.summary ?? `${names.join(' / ')} ${METHOD_SUMMARY[route.method]}`,
      description: entry?.description ?? route.description,
      notes: entry?.notes ?? [],
      params,
      ...(body ? { body } : {}),
      response: describeFields(route.response, entry?.responseFields),
    }
  })
})()

export const CATEGORIES = [...new Set(ENDPOINTS.map((e) => e.category))]

/**
 * Baut ein OpenAPI-3.1-konformes Spec-Objekt aus der Endpoint-Liste.
 */
export function buildOpenApiSpec(serverUrl: string, endpoints: ApiEndpoint[] = ENDPOINTS) {
  return {
    openapi: '3.1.0',
    info: {
      title: 'FIB API',
      version: API_VERSION,
      description:
        'Schnittstelle des FIB-Dashboards für andere Behörden und Programme. Jeder Endpunkt nennt unter `x-required-permissions` die Rechte, von denen eines genügt. Ist die Liste leer, genügt ein gültiger Token, oder die Route prüft den Zugriff selbst. Anmeldung per Bearer-Token. Mit \`?category=agents\` kommt nur ein Bereich.',
      contact: { name: 'FIB' },
    },
    servers: [{ url: `${serverUrl}/api`, description: 'FIB-Dashboard' }],
    tags: [...new Set(endpoints.map((e) => e.category))].map((name) => ({ name })),
    components: {
      securitySchemes: {
        BearerAuth: {
          type: 'http',
          scheme: 'bearer',
          bearerFormat: 'fib_<opaque>',
          description:
            'Bearer-Token mit Prefix `fib_`. Erstelle Tokens unter `/admin/api-tokens` im Dashboard.',
        },
        DiscordImpersonation: {
          type: 'apiKey',
          in: 'header',
          name: 'X-Discord-Id',
          description:
            'OPTIONAL: Discord-Snowflake des Users, als der gehandelt werden soll. ' +
            'Nur in Kombination mit BearerAuth wirksam. Die effektiven Rechte ergeben ' +
            'sich aus der Schnittmenge der Token-Scopes und der Rechte des impersonierten Users. ' +
            'Unbekannte Discord-IDs werden mit `401` abgelehnt.',
        },
      },
      schemas: {
        Error: {
          type: 'object',
          properties: { success: { type: 'boolean', enum: [false] }, error: { type: 'string' } },
          required: ['success', 'error'],
        },
      },
    },
    security: [{ BearerAuth: [] }],
    paths: buildOpenApiPaths(endpoints),
  }
}

function buildOpenApiPaths(endpoints: ApiEndpoint[]): Record<string, Record<string, unknown>> {
  const paths: Record<string, Record<string, unknown>> = {}
  for (const ep of endpoints) {
    const json = (schema: unknown) => ({ 'application/json': { schema } })
    const requestBody = ep.form
      ? { required: true, content: { 'multipart/form-data': { schema: { type: 'object', properties: Object.fromEntries(ep.form.map((name) => [name, {}])) } } } }
      : ep.body ? { required: Boolean(ep.body.required?.length), content: json(ep.body) } : undefined
    const errors: Record<string, string[]> = ep.auth === 'token' ? { '401': ['Nicht autorisiert'], '403': ['Keine Berechtigung'], ...ep.errors } : ep.errors
    const details = [ep.description, ...ep.notes.map((note) => `- ${note}`)].filter(Boolean).join('\n')

    paths[ep.path] ??= {}
    paths[ep.path][ep.method.toLowerCase()] = {
      tags: [ep.category],
      summary: ep.summary,
      ...(details ? { description: details } : {}),
      operationId: ep.id,
      'x-required-permissions': ep.permissions,
      ...(ep.auth === 'none' ? { security: [] } : {}),
      parameters: ep.params.map((p) => ({ name: p.name, in: p.in, required: p.in === 'path' || (p.required ?? false), ...(p.description ? { description: p.description } : {}), schema: p.schema })),
      ...(requestBody ? { requestBody } : {}),
      responses: {
        [ep.status]: ep.response
          ? { description: 'Erfolg', content: json({ type: 'object', required: ['success', 'data'], properties: { success: { type: 'boolean', enum: [true] }, data: ep.response } }) }
          : { description: 'Erfolg. Die Antwort ist eine Datei oder folgt keinem festen Schema.' },
        ...Object.fromEntries(Object.entries(errors).map(([code, messages]) => [code, { description: messages.join(' | '), content: json({ $ref: '#/components/schemas/Error' }) }])),
      },
    }
  }
  return paths
}

function fieldToSchema(f: FieldSpec): JsonSchema {
  if (f.enumValues) return { type: 'string', enum: f.enumValues, description: f.description }
  const nullable = f.type.endsWith(' | null')
  const name = f.type.replace(' | null', '')
  const isArray = name.endsWith('[]') || name.startsWith('Array<')
  const primitive = ['string', 'integer', 'number', 'boolean', 'object', 'array'].includes(name)
  // Eigene Typnamen wie `Rank` oder `AgentStatus` sind keine gültigen JSON-Schema-Typen.
  const type = isArray ? 'array' : primitive ? name : undefined
  return {
    ...(type ? { type: nullable ? [type, 'null'] : type } : {}),
    description: type === name ? f.description : `${f.description} (${f.type})`,
  }
}
