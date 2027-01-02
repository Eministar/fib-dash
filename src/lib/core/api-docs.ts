import { PERMISSION_LABELS } from '../permissions'
import { API_VERSION, CATEGORIES, ENDPOINTS, type ApiEndpoint, type JsonSchema } from './openapi-spec'

/** Endpunkte eines Bereichs, alle ohne Angabe, `null` bei unbekanntem Bereich. */
export function endpointsFor(category: string | null): ApiEndpoint[] | null {
  if (!category) return ENDPOINTS
  const endpoints = ENDPOINTS.filter((e) => e.category === category)
  return endpoints.length > 0 ? endpoints : null
}

/** Schreibt ein Schema als TypeScript-Typ: kürzer als JSON Schema und für Menschen wie KI direkt nutzbar. */
export function schemaToType(schema: JsonSchema, indent = ''): string {
  if (schema.anyOf) return schema.anyOf.map((s) => schemaToType(s, indent)).join(' | ')
  const types = Array.isArray(schema.type) ? schema.type : schema.type ? [schema.type] : []
  if (schema.enum) return schema.enum.map((value) => JSON.stringify(value)).join(' | ')
  if (types.length === 0) return 'unknown'
  return types.map((type) => {
    if (type === 'array') {
      const item = schema.items ? schemaToType(schema.items, indent) : 'unknown'
      return item.includes(' | ') && !item.startsWith('{') ? `(${item})[]` : `${item}[]`
    }
    if (type === 'object') {
      const entries = Object.entries(schema.properties ?? {})
      if (entries.length === 0) {
        return `Record<string, ${schema.additionalProperties ? schemaToType(schema.additionalProperties, indent) : 'unknown'}>`
      }
      const lines = entries.map(([name, value]) => {
        const key = /^[\w$]+$/.test(name) ? name : JSON.stringify(name)
        const note = [value.format === 'date-time' ? 'ISO 8601' : value.format, value.description].filter(Boolean).join(', ')
        return `${indent}  ${key}${schema.required?.includes(name) ? '' : '?'}: ${schemaToType(value, `${indent}  `)}${note ? ` // ${note.replace(/\s+/g, ' ')}` : ''}`
      })
      return `{\n${lines.join('\n')}\n${indent}}`
    }
    return type === 'integer' ? 'number' : type
  }).join(' | ')
}

function accessNote(ep: ApiEndpoint): string {
  if (ep.auth === 'none') return 'Kein API-Token nötig (öffentlich, per Link oder mit eigenem Schlüssel geschützt)'
  if (ep.permissions.length === 0) return 'Gültiger Token; weitere Prüfung in der Route'
  return `Recht: ${ep.permissions.map((p) => `\`${p}\``).join(' oder ')}`
}

function endpointMarkdown(ep: ApiEndpoint, base: string): string {
  const url = `${base}/api${ep.path}`
  const code = (title: string, language: string, text: string) => `**${title}**\n\n\`\`\`${language}\n${text}\n\`\`\``
  const curl = [
    `curl -X ${ep.method} "${url}"`,
    ...(ep.auth === 'token' ? ['  -H "Authorization: Bearer $FIB_API_TOKEN"'] : []),
    ...(ep.form ? ep.form.map((name) => `  -F "${name}=..."`) : []),
    ...(ep.body ? ['  -H "Content-Type: application/json"', "  -d '{ ... }'"] : []),
  ].join(' \\\n')
  const required = ep.body?.required
  return [
    `### \`${ep.method} /api${ep.path}\``,
    `**${ep.summary}** · ${accessNote(ep)}`,
    ep.description,
    ep.notes.map((note) => `- ${note}`).join('\n'),
    ep.params.length > 0 && ep.params.map((p) => {
      const info = [p.in === 'path' ? 'Pfad' : p.in === 'query' ? 'Query' : 'Header', p.description, p.schema.enum?.join(', ')].filter(Boolean)
      return `- \`${p.name}\` (${info.join('; ')})`
    }).join('\n'),
    ep.body && code('Body', 'ts', schemaToType(ep.body)),
    ep.body?.properties && !required && 'Welche Felder Pflicht sind, zeigen die Meldungen unter `400`.',
    ep.form && `**Formularfelder** (multipart/form-data): ${ep.form.map((name) => `\`${name}\``).join(', ')}`,
    ep.response ? code(`Antwort ${ep.status}, Inhalt von \`data\``, 'ts', schemaToType(ep.response)) : `**Antwort ${ep.status}:** Datei oder kein festes Schema`,
    Object.keys(ep.errors).length > 0 && `**Fehler:**\n${Object.entries(ep.errors).map(([status, messages]) => `- \`${status}\`: ${messages.join(' | ')}`).join('\n')}`,
    code('Aufruf', 'bash', curl),
  ].filter(Boolean).join('\n\n')
}

/** Einstieg für Menschen und KI: Ablauf, Regeln und Inhaltsverzeichnis aller Endpunkte. */
export function buildGuide(base: string): string {
  const api = `${base}/api`
  return `# FIB API ${API_VERSION}

> HTTP-API des FIB-Dashboards. Andere Behörden wie das NWPD lesen und ändern darüber FIB-Daten. Diese Seite ist der Einstieg für Entwickler und KI-Assistenten und wird aus dem aktuellen Code erzeugt.

## So baust du die API ein

1. Lege den Token als Umgebungsvariable \`FIB_API_TOKEN\` auf dem **Server** ab. Er darf nie in Browser-Code, Logs oder ein Repository. Hast du keinen, frage die zuständige Person; das FIB erstellt ihn.
2. Rufe \`GET ${api}/v1\` mit dem Token auf. Die Antwort unter \`data.access\` nennt seine Rechte und die passenden Endpunkte. Ist dort \`permissions\` leer, prüft der Endpunkt selbst und kann noch \`403\` liefern.
3. Suche unten den passenden Bereich und öffne dessen Details. Dort stehen Felder, Antworttypen, Fehler und ein Aufruf.
4. Baue einen Server-Client wie im Beispiel und rufe zuerst nur \`GET\`-Endpunkte auf. Schreibende Aufrufe ändern echte FIB-Daten und können Discord-Nachrichten auslösen.

## Regeln

- Basisadresse: \`${api}\`
- Anmeldung: Header \`Authorization: Bearer <Token>\`
- Erfolg: \`{ "success": true, "data": ... }\`. Die Antworttypen in dieser Doku beschreiben \`data\`.
- Fehler: \`{ "success": false, "error": "Meldung" }\`. Die Meldung ist deutsch und für Menschen gedacht.
- Status: \`400\` ungültige Angaben, \`401\` Token fehlt oder ist ungültig, \`403\` Recht fehlt, \`404\` nicht gefunden, \`409\` Konflikt, \`500\` Serverfehler
- Zeiten sind ISO-8601-Strings in UTC, Ids sind Strings.
- Bei \`PATCH\` nur die Felder senden, die sich ändern sollen.
- Optional: \`X-Discord-Id: <Discord-ID>\` handelt im Namen einer Person. Es gelten nur Rechte, die Token und Person beide haben. Ist die Person im FIB-Dashboard unbekannt, kommt \`401\`.

## Änderungen zurücknehmen

Vor jeder Änderung über die API speichert das FIB den alten Stand dauerhaft. Die Antwort einer schreibenden Anfrage enthält den Header \`X-Change-Id\`.

- \`POST ${api}/change-history/{id}/undo\` nimmt genau diese Änderung zurück, auch Löschungen samt allem, was mitgelöscht wurde.
- \`POST ${api}/change-history/{id}/redo\` stellt sie wieder her.
- \`GET ${api}/change-history/api-changes\` listet die Änderungen.
- \`409\` heißt: Dieselben Daten wurden danach noch einmal geändert. Nimm zuerst die neuere Änderung zurück.
- Verschickte Discord-Nachrichten lassen sich nicht zurückholen.

## Beispiel (TypeScript)

\`\`\`ts
export async function fib<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const res = await fetch(\`${api}\${path}\`, {
    method: init.method ?? 'GET',
    headers: {
      Authorization: \`Bearer \${process.env.FIB_API_TOKEN}\`,
      ...(init.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
    signal: AbortSignal.timeout(15_000),
  })
  const json = await res.json().catch(() => null)
  if (!res.ok || !json?.success) throw new Error(\`FIB API \${res.status}: \${json?.error ?? res.statusText}\`)
  return json.data as T
}

const agents = await fib<{ id: string; firstName: string; lastName: string }[]>('/agents')
\`\`\`

## Maschinenlesbar

- [OpenAPI 3.1 (JSON)](${api}/v1/openapi.json), auch als [YAML](${api}/v1/openapi.yaml). Mit \`?category=agents\` kommt nur ein Bereich, das spart Kontext.
- TypeScript-Typen: \`npx openapi-typescript ${api}/v1/openapi.json -o fib-api.d.ts\`

## Bereiche und Endpunkte

${CATEGORIES.map((category) => {
    const endpoints = ENDPOINTS.filter((e) => e.category === category)
    return `### ${category}\n\n[Details mit Feldern und Antworten](${api}/v1/openapi.md?category=${category})\n\n${endpoints.map((e) => `- \`${e.method} ${e.path}\`: ${e.summary}`).join('\n')}`
  }).join('\n\n')}

## Rechte

${Object.entries(PERMISSION_LABELS).map(([permission, label]) => `- \`${permission}\`: ${label}`).join('\n')}
`
}

export function buildCategoryDocs(base: string, category: string, endpoints: ApiEndpoint[]): string {
  return [
    `# FIB API: ${category}`,
    `Anmeldung, Regeln und alle weiteren Bereiche: ${base}/llms.txt`,
    ...endpoints.map((ep) => endpointMarkdown(ep, base)),
  ].join('\n\n') + '\n'
}
