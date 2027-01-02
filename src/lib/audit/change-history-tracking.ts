import { Prisma } from '@/generated/prisma/client'
import { createHash } from 'node:crypto'
import { resolveChangeTracking } from './change-history-context'
import { cascadeModels, isJoinTable, loadSchemaGraph, readLinks, type SchemaGraph } from './schema-graph'

type JsonObject = Record<string, unknown>

interface SnapshotDelegate {
  findMany: (args?: unknown) => Promise<unknown[]>
  findUnique: (args: unknown) => Promise<unknown | null>
}

interface SnapshotStoreDelegate {
  upsert: (args: unknown) => Promise<unknown>
}

export interface SnapshotClient {
  changeSetSnapshot: SnapshotStoreDelegate
  changeSetTarget: SnapshotStoreDelegate
  $queryRawUnsafe: (query: string, ...values: unknown[]) => Promise<unknown>
  [key: string]: unknown
}

export interface MutationCapture {
  changeSetId: string
  model: string
  operation: string
  graph: SchemaGraph
}

const MUTATION_OPERATIONS = new Set([
  'create',
  'createMany',
  'createManyAndReturn',
  'update',
  'updateMany',
  'updateManyAndReturn',
  'upsert',
  'delete',
  'deleteMany',
])

const EXCLUDED_MODELS = new Set([
  'LeadershipGroup',
  'LeadershipGroupMember',
  'LeadershipGroupAgent',
  'LeadershipGroupEvent',
  // Vertraulich: Kritik aus dem PD-Discord, nur für FIB-01 (keine Snapshots mit Inhalt/Absender).
  'KummerkastenEntry',
  // Enthalten Webhook-Adressen (Geheimnisse).
  'KillClipTarget',
  'KillClip',
  // Likes gehören nicht in die Änderungshistorie.
  'KillClipVote',
  // Alltägliche Zusagen und private Angaben ebenso wenig.
  'GamePlan',
  'AgentBirthday',
])

/** Das Protokoll selbst wird nie historisiert. */
const HISTORY_MODELS = new Set(['AuditLog', 'ApiTokenUsage', 'ChangeSet', 'ChangeSetSnapshot', 'ChangeSetTarget', 'ChangeSetEntry'])

/** System-Bot-Tabellen (Bot*) laufen ohne Änderungshistorie: hohe Schreibfrequenz, keine Dashboard-Daten. */
function isExcludedModel(model: string, api = false) {
  if (/^Bot[A-Z]/.test(model) || HISTORY_MODELS.has(model)) return true
  return !api && EXCLUDED_MODELS.has(model)
}

const relationFields = new Map(
  Prisma.dmmf.datamodel.models.map((model) => [
    model.name,
    model.fields
      .filter((field) => field.kind === 'object')
      .map((field) => ({ name: field.name, type: field.type, joinTable: `_${field.relationName}` })),
  ]),
)

function delegateName(model: string): string {
  return model.slice(0, 1).toLowerCase() + model.slice(1)
}

/** JSON-Abbild einer Zeile; BigInt und Bytes bleiben wiederherstellbar. */
export function jsonValue(value: unknown): unknown {
  if (value === undefined) return null
  return JSON.parse(JSON.stringify(value, (_key, current) => {
    if (typeof current === 'bigint') return { $bigint: current.toString() }
    if (current instanceof Uint8Array) return { $bytes: Buffer.from(current).toString('base64') }
    // Buffer hat ein eigenes toJSON und kommt hier schon umgewandelt an.
    if (current?.type === 'Buffer' && Array.isArray(current.data)) return { $bytes: Buffer.from(current.data).toString('base64') }
    return current
  }))
}

function stableValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stableValue)
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as JsonObject)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([key, child]) => [key, stableValue(child)]),
    )
  }
  return value
}

function recordKey(graph: SchemaGraph, model: string, row: JsonObject): JsonObject | null {
  const fields = graph.primaryKeys.get(model) ?? ['id']
  if (fields.some((field) => row[field] === undefined)) return null
  return Object.fromEntries(fields.map((field) => [field, row[field]]))
}

function hashKey(key: JsonObject): string {
  return createHash('sha256').update(JSON.stringify(stableValue(key))).digest('hex')
}

function recordState(row?: JsonObject): JsonObject {
  return row ? { exists: true, value: jsonValue(row) } : { exists: false }
}

interface NestedWrite {
  models: Set<string>
  /** Beziehungen, die als n:m-Tabelle gespeichert sein können. */
  joinTables: Set<string>
  /** Verschachteltes Löschen kann weitere Tabellen mitreißen. */
  deletes: boolean
}

function collectNestedWrites(model: string, value: unknown, target: NestedWrite, depth = 0): void {
  if (depth > 12 || value === null || typeof value !== 'object' || value instanceof Date) return
  if (Array.isArray(value)) {
    for (const item of value) collectNestedWrites(model, item, target, depth + 1)
    return
  }

  const object = value as JsonObject
  if ('delete' in object || 'deleteMany' in object) target.deletes = true
  const relations = new Map((relationFields.get(model) ?? []).map((relation) => [relation.name, relation]))
  for (const [name, child] of Object.entries(object)) {
    const relation = relations.get(name)
    if (relation) {
      target.models.add(relation.type)
      target.joinTables.add(relation.joinTable)
    }
    // Prisma verschachtelt Daten unter Schlüsseln wie create/update/upsert/data.
    // Innerhalb dieser Hüllen gilt weiterhin dasselbe Model, bis ein Relationsfeld auftaucht.
    collectNestedWrites(relation?.type ?? model, child, target, depth + 1)
  }
}

async function snapshotModel(client: SnapshotClient, changeSetId: string, model: string): Promise<void> {
  const delegate = client[delegateName(model)] as SnapshotDelegate | undefined
  if (!delegate?.findMany) return

  const rows = await delegate.findMany()
  await keepFirst(client.changeSetSnapshot.upsert({
    where: { changeSetId_model: { changeSetId, model } },
    create: { changeSetId, model, before: jsonValue(rows) },
    // Der erste Stand ist maßgeblich. Parallele Mutationen desselben Requests
    // dürfen den Vorher-Zustand nicht überschreiben.
    update: {},
  }))
}

/** Parallele Mutationen desselben Requests sichern denselben Datensatz; der erste Stand gewinnt. */
async function keepFirst(write: Promise<unknown>): Promise<void> {
  await write.catch((cause) => {
    if ((cause as { code?: string }).code !== 'P2002') throw cause
  })
}

async function stageTarget(
  graph: SchemaGraph,
  client: SnapshotClient,
  changeSetId: string,
  model: string,
  row: JsonObject,
  existedBefore: boolean,
): Promise<void> {
  const key = recordKey(graph, model, row)
  if (!key) return
  await keepFirst(client.changeSetTarget.upsert({
    where: { changeSetId_model_keyHash: { changeSetId, model, keyHash: hashKey(key) } },
    create: {
      changeSetId,
      model,
      keyHash: hashKey(key),
      recordKey: jsonValue(key),
      before: recordState(existedBefore ? row : undefined),
    },
    // Falls derselbe Datensatz im Request mehrfach geändert wird, bleibt der
    // allererste Vorher-Stand erhalten.
    update: {},
  }))
}

async function stageJoinTable(client: SnapshotClient, changeSetId: string, table: string): Promise<void> {
  const key = { table }
  await keepFirst(client.changeSetTarget.upsert({
    where: { changeSetId_model_keyHash: { changeSetId, model: table, keyHash: hashKey(key) } },
    create: {
      changeSetId,
      model: table,
      keyHash: hashKey(key),
      recordKey: key,
      before: { exists: true, value: { pairs: await readLinks(client, table) } },
    },
    update: {},
  }))
}

/** Sichert genau die Zeilen, die die Datenbank beim Löschen von `rows` mitlöscht oder auf NULL setzt. */
async function stageDependents(
  graph: SchemaGraph,
  client: SnapshotClient,
  changeSetId: string,
  model: string,
  rows: JsonObject[],
  api: boolean,
  seen: Set<string> = new Set(),
): Promise<void> {
  if (rows.length === 0) return
  for (const table of graph.joinTablesOf.get(model) ?? []) await stageJoinTable(client, changeSetId, table)
  for (const foreign of graph.childrenOf.get(model) ?? []) {
    if (isExcludedModel(foreign.child, api)) continue
    const delegate = client[delegateName(foreign.child)] as SnapshotDelegate
    const found = await delegate.findMany({ where: { [foreign.column]: { in: rows.map((row) => row[foreign.parentColumn]) } } }) as JsonObject[]
    const children = found.filter((row) => {
      const id = `${foreign.child}:${foreign.rule}:${JSON.stringify(recordKey(graph, foreign.child, row))}`
      return !seen.has(id) && seen.add(id)
    })
    for (const child of children) await stageTarget(graph, client, changeSetId, foreign.child, child, true)
    if (foreign.rule === 'CASCADE') await stageDependents(graph, client, changeSetId, foreign.child, children, api, seen)
  }
}

async function rowsBeforeMutation(
  client: SnapshotClient,
  model: string,
  operation: string,
  args: { where?: unknown } | undefined,
): Promise<JsonObject[]> {
  const modelDelegate = client[delegateName(model)] as SnapshotDelegate | undefined
  if (!modelDelegate) return []
  if (['update', 'delete', 'upsert'].includes(operation)) {
    const row = await modelDelegate.findUnique({ where: args?.where })
    return row ? [row as JsonObject] : []
  }
  if (operation === 'updateMany' || operation === 'updateManyAndReturn' || operation === 'deleteMany') {
    return await modelDelegate.findMany({ where: args?.where }) as JsonObject[]
  }
  return []
}

export async function prepareMutationCapture(params: {
  client: SnapshotClient
  model: string
  operation: string
  args: unknown
}): Promise<MutationCapture | null> {
  if (!MUTATION_OPERATIONS.has(params.operation)) return null
  const context = await resolveChangeTracking()
  const api = context?.api ?? false
  if (!context || isExcludedModel(params.model, api)) return null

  const { client, model, operation } = params
  const { changeSetId } = context
  const graph = await loadSchemaGraph(client)
  const args = params.args as { data?: unknown; create?: unknown; update?: unknown; where?: unknown; select?: JsonObject } | undefined
  const beforeRows = await rowsBeforeMutation(client, model, operation, args)
  for (const row of beforeRows) await stageTarget(graph, client, changeSetId, model, row, true)
  if (operation === 'delete' || operation === 'deleteMany') {
    await stageDependents(graph, client, changeSetId, model, beforeRows, api)
  }

  const snapshots = new Set<string>()
  // Explizit gesetzte IDs können schon vor dem Create erfasst werden. Automatisch
  // erzeugte IDs liefert das Ergebnis, außer es enthält sie nicht.
  if (operation.startsWith('create')) {
    const rows = (Array.isArray(args?.data) ? args.data : [args?.data ?? {}]) as JsonObject[]
    const withoutKey = rows.filter((row) => !recordKey(graph, model, row))
    for (const row of rows) await stageTarget(graph, client, changeSetId, model, row, false)
    if (withoutKey.length > 0 && operation === 'createMany') snapshots.add(model)
  }
  const keyFields = graph.primaryKeys.get(model) ?? ['id']
  if (args?.select && /^(create|upsert)/.test(operation) && keyFields.some((field) => !args.select![field])) snapshots.add(model)

  const nested: NestedWrite = { models: new Set(), joinTables: new Set(), deletes: false }
  for (const data of [args?.data, args?.create, args?.update]) collectNestedWrites(model, data, nested)
  const knownJoinTables = new Map([...graph.joinTables.keys()].map((table) => [table.toLowerCase(), table]))
  for (const table of nested.joinTables) {
    const known = knownJoinTables.get(table.toLowerCase())
    if (known) await stageJoinTable(client, changeSetId, known)
  }
  for (const name of nested.models) {
    snapshots.add(name)
    if (!nested.deletes) continue
    cascadeModels(graph, name).forEach((dependent) => snapshots.add(dependent))
    for (const table of graph.joinTablesOf.get(name) ?? []) await stageJoinTable(client, changeSetId, table)
  }

  for (const name of snapshots) {
    if (!isExcludedModel(name, api) && !isJoinTable(name)) await snapshotModel(client, changeSetId, name)
  }
  return { changeSetId, model, operation, graph }
}

export async function completeMutationCapture(
  client: SnapshotClient,
  capture: MutationCapture | null,
  result: unknown,
): Promise<void> {
  if (!capture || result === null || result === undefined) return
  const candidates = Array.isArray(result) ? result : [result]
  for (const candidate of candidates) {
    if (candidate && typeof candidate === 'object') {
      await stageTarget(capture.graph, client, capture.changeSetId, capture.model, candidate as JsonObject, false)
    }
  }
}

export function describeTrackedChange(method: string, path: string): string {
  const normalized = path.split('?')[0]
  const mappings: Array<[RegExp, string]> = [
    [/\/rank-change-entries\/.+\/comments/, 'Kommentar zur Rangänderung geändert'],
    [/\/rank-change-entries\/.+\/proposals/, 'Vorschlag zur Rangänderung geändert'],
    [/\/rank-change-entries/, 'Rangänderung bearbeitet'],
    [/\/rank-change-lists\/.+\/vote$/, 'Abstimmung geändert'],
    [/\/rank-change-lists/, 'Up-/D-Rank-Liste geändert'],
    [/\/agents/, 'Agent-Daten geändert'],
    [/\/ranks/, 'Ränge geändert'],
    [/\/trainings/, 'Ausbildungen geändert'],
    [/\/sanctions/, 'Sanktion geändert'],
    [/\/calendar-events/, 'Kalender geändert'],
    [/\/tasks|\/task-lists/, 'Aufgabe geändert'],
    [/\/probations/, 'Probezeit geändert'],
    [/\/reports/, 'Bericht geändert'],
    [/\/contracts|\/contract-templates/, 'Vertrag geändert'],
    [/\/transfer-requests/, 'Versetzung geändert'],
    [/\/applications/, 'Bewerbung geändert'],
    [/\/form-tests/, 'Formular/Test geändert'],
    [/\/ordnungen/, 'Ordnung geändert'],
    [/\/unit-groups|\/units/, 'Unit geändert'],
    [/\/users|\/user-groups/, 'Benutzerverwaltung geändert'],
    [/\/settings|\/discord\/config/, 'Einstellungen geändert'],
  ]
  const match = mappings.find(([pattern]) => pattern.test(normalized))
  if (match) return match[1]
  return method === 'DELETE' ? 'Eintrag gelöscht' : method === 'POST' ? 'Eintrag erstellt' : 'Änderung gespeichert'
}

export function pathHasExternalSideEffects(path: string): boolean {
  return [
    /\/discord(?:\/|$)/,
    /\/discord-message(?:\/|$)/,
    /\/sync(?:-|\/|$)/,
    /\/send(?:\/|$)/,
    /\/sign(?:\/|$)/,
    /\/execute(?:\/|$)/,
    /\/promotions(?:\/|$)/,
    /\/terminations(?:\/|$)/,
    /\/agents(?:\/|$)/,
    /\/unit-groups(?:\/|$)/,
    /\/users(?:\/|$)/,
    /\/absences(?:\/|$)/,
    /\/calendar-events(?:\/|$)/,
    /\/uploads(?:\/|$)/,
    /\/status-automation(?:\/|$)/,
    /\/runtime-events(?:\/|$)/,
  ].some((pattern) => pattern.test(path))
}
