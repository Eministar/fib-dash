import { createHash } from 'node:crypto'
import { jsonValue } from './change-history-tracking'
import { isJoinTable, loadSchemaGraph, readLinks, type LinkPair, type SchemaGraph } from './schema-graph'
import { Prisma } from '@/generated/prisma/client'
import { prisma } from '../prisma'

type JsonObject = Record<string, unknown>

interface DynamicDelegate {
  findMany: (args?: unknown) => Promise<unknown[]>
  findUnique: (args: unknown) => Promise<unknown | null>
  create: (args: unknown) => Promise<unknown>
  update: (args: unknown) => Promise<unknown>
  updateMany: (args: unknown) => Promise<unknown>
  delete: (args: unknown) => Promise<unknown>
}

interface DynamicClient {
  $queryRawUnsafe: (query: string, ...values: unknown[]) => Promise<unknown>
  $executeRawUnsafe: (query: string, ...values: unknown[]) => Promise<number>
  [key: string]: unknown
}

interface RecordState {
  exists: boolean
  value?: JsonObject
}

export interface HistoryActionSummary {
  id: string
  label: string
  createdAt: Date
  hasExternalSideEffects: boolean
}

export interface ChangeHistoryStatus {
  undo: HistoryActionSummary | null
  redo: HistoryActionSummary | null
}

export class ChangeHistoryConflictError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ChangeHistoryConflictError'
  }
}

const modelMetadata = new Map(Prisma.dmmf.datamodel.models.map((model) => [model.name, model]))

function delegateName(model: string): string {
  return model.slice(0, 1).toLowerCase() + model.slice(1)
}

function delegate(client: DynamicClient, model: string): DynamicDelegate {
  const value = client[delegateName(model)] as DynamicDelegate | undefined
  if (!value) throw new Error(`Prisma-Model nicht verfügbar: ${model}`)
  return value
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

function stableStringify(value: unknown): string {
  return JSON.stringify(stableValue(value))
}

function sameValue(a: unknown, b: unknown): boolean {
  return stableStringify(a) === stableStringify(b)
}

function primaryKeyFields(graph: SchemaGraph, model: string): string[] {
  return graph.primaryKeys.get(model) ?? ['id']
}

function recordKey(graph: SchemaGraph, model: string, row: JsonObject): JsonObject {
  return Object.fromEntries(primaryKeyFields(graph, model).map((field) => [field, row[field]]))
}

function keyHash(key: JsonObject): string {
  return createHash('sha256').update(stableStringify(key)).digest('hex')
}

function uniqueWhere(graph: SchemaGraph, model: string, key: JsonObject): JsonObject {
  const fields = primaryKeyFields(graph, model)
  if (fields.length === 1) return { [fields[0]]: key[fields[0]] }
  return { [fields.join('_')]: key }
}

function state(row: JsonObject | undefined): RecordState {
  return row ? { exists: true, value: row } : { exists: false }
}

function readState(value: unknown): RecordState {
  const parsed = value as RecordState
  return parsed?.exists ? { exists: true, value: parsed.value as JsonObject } : { exists: false }
}

function deserializeRow(model: string, row: JsonObject): JsonObject {
  const metadata = modelMetadata.get(model)
  const result: JsonObject = {}
  for (const field of metadata?.fields ?? []) {
    if (field.kind === 'object' || !Object.prototype.hasOwnProperty.call(row, field.name)) continue
    const value = row[field.name]
    if (value === null && field.type === 'Json') {
      result[field.name] = Prisma.DbNull
    } else if (typeof value === 'string' && field.type === 'DateTime') {
      result[field.name] = new Date(value)
    } else if (field.type === 'BigInt' && value && typeof value === 'object' && '$bigint' in value) {
      result[field.name] = BigInt(String((value as JsonObject).$bigint))
    } else if (field.type === 'Bytes' && value && typeof value === 'object' && '$bytes' in value) {
      result[field.name] = Buffer.from(String((value as JsonObject).$bytes), 'base64')
    } else {
      result[field.name] = value
    }
  }
  return result
}

/** Felder, die sich zwischen zwei Ständen unterscheiden. `updatedAt` ändert sich bei jedem Speichern. */
function changedFields(a: JsonObject, b: JsonObject): string[] {
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((field) => field !== 'updatedAt' && !sameValue(a[field], b[field]))
}

function pick(row: JsonObject, fields: string[]): JsonObject {
  return Object.fromEntries(fields.map((field) => [field, row[field]]))
}

const pairKey = ([a, b]: LinkPair) => `${a}\n${b}`

function missingPairs(from: LinkPair[], other: LinkPair[]): LinkPair[] {
  const known = new Set(other.map(pairKey))
  return from.filter((pair) => !known.has(pairKey(pair)))
}

async function currentRecord(graph: SchemaGraph, client: DynamicClient, model: string, key: JsonObject): Promise<JsonObject | undefined> {
  const row = await delegate(client, model).findUnique({ where: uniqueWhere(graph, model, key) })
  return row ? jsonValue(row) as JsonObject : undefined
}

export async function commitChangeSet(changeSetId: string, userId: string, api = false): Promise<{ recorded: boolean }> {
  const changeSet = await prisma.changeSet.findFirst({
    where: { id: changeSetId, userId, status: 'PENDING', apiTokenId: api ? { not: null } : null },
    include: { snapshots: true, targets: true },
  })
  if (!changeSet) return { recorded: false }

  const client = prisma as unknown as DynamicClient
  const graph = await loadSchemaGraph(client)
  const entries: Array<{
    changeSetId: string
    model: string
    keyHash: string
    recordKey: Prisma.InputJsonValue
    before: Prisma.InputJsonValue
    after: Prisma.InputJsonValue
    sortOrder: number
  }> = []
  let sortOrder = 0
  const targetedHashes = new Map<string, Set<string>>()

  for (const target of changeSet.targets) {
    const key = target.recordKey as unknown as JsonObject
    const before = readState(target.before)
    if (isJoinTable(target.model)) {
      const beforePairs = (before.value?.pairs ?? []) as LinkPair[]
      const afterPairs = await readLinks(client, target.model)
      const removed = missingPairs(beforePairs, afterPairs)
      const added = missingPairs(afterPairs, beforePairs)
      if (removed.length + added.length === 0) continue
      entries.push({
        changeSetId,
        model: target.model,
        keyHash: target.keyHash,
        recordKey: key as Prisma.InputJsonValue,
        before: { exists: true, value: { pairs: removed } },
        after: { exists: true, value: { pairs: added } },
        sortOrder: sortOrder++,
      })
      continue
    }
    const afterRow = await currentRecord(graph, client, target.model, key)
    const after = state(afterRow)
    if (sameValue(before, after)) continue
    if (!targetedHashes.has(target.model)) targetedHashes.set(target.model, new Set())
    targetedHashes.get(target.model)!.add(target.keyHash)
    entries.push({
      changeSetId,
      model: target.model,
      keyHash: target.keyHash,
      recordKey: key as Prisma.InputJsonValue,
      before: before as unknown as Prisma.InputJsonValue,
      after: after as unknown as Prisma.InputJsonValue,
      sortOrder: sortOrder++,
    })
  }

  for (const snapshot of changeSet.snapshots) {
    const beforeRows = (snapshot.before as unknown as JsonObject[]) ?? []
    const afterRows = jsonValue(await delegate(client, snapshot.model).findMany()) as JsonObject[]
    const beforeMap = new Map(beforeRows.map((row) => {
      const key = recordKey(graph, snapshot.model, row)
      return [keyHash(key), { key, row }] as const
    }))
    const afterMap = new Map(afterRows.map((row) => {
      const key = recordKey(graph, snapshot.model, row)
      return [keyHash(key), { key, row }] as const
    }))

    for (const hash of new Set([...beforeMap.keys(), ...afterMap.keys()])) {
      if (targetedHashes.get(snapshot.model)?.has(hash)) continue
      const before = beforeMap.get(hash)
      const after = afterMap.get(hash)
      if (sameValue(before?.row, after?.row)) continue
      entries.push({
        changeSetId,
        model: snapshot.model,
        keyHash: hash,
        recordKey: (before?.key ?? after!.key) as Prisma.InputJsonValue,
        before: state(before?.row) as unknown as Prisma.InputJsonValue,
        after: state(after?.row) as unknown as Prisma.InputJsonValue,
        sortOrder: sortOrder++,
      })
    }
  }

  if (entries.length === 0) {
    await prisma.changeSet.delete({ where: { id: changeSetId } })
    return { recorded: false }
  }

  await prisma.$transaction(async (tx) => {
    if (!api) await tx.changeSet.deleteMany({ where: { userId, status: 'UNDONE', apiTokenId: null } })
    await tx.changeSetEntry.createMany({ data: entries })
    await tx.changeSetSnapshot.deleteMany({ where: { changeSetId } })
    await tx.changeSetTarget.deleteMany({ where: { changeSetId } })
    await tx.changeSet.update({
      where: { id: changeSetId },
      data: { status: 'APPLIED', committedAt: new Date() },
    })
  })

  // Änderungen über die API bleiben dauerhaft gespeichert.
  if (api) return { recorded: true }

  const stale = await prisma.changeSet.findMany({
    where: { userId, apiTokenId: null, status: { in: ['APPLIED', 'UNDONE'] } },
    orderBy: { createdAt: 'desc' },
    skip: 50,
    select: { id: true },
  })
  if (stale.length > 0) {
    await prisma.changeSet.deleteMany({ where: { id: { in: stale.map((item) => item.id) } } })
  }

  return { recorded: true }
}

export async function discardChangeSet(changeSetId: string, userId: string): Promise<void> {
  await prisma.changeSet.deleteMany({ where: { id: changeSetId, userId, status: 'PENDING', apiTokenId: null } })
}

export async function getChangeHistoryStatus(userId: string): Promise<ChangeHistoryStatus> {
  await prisma.changeSet.deleteMany({
    where: { userId, apiTokenId: null, status: 'PENDING', createdAt: { lt: new Date(Date.now() - 60 * 60 * 1_000) } },
  })

  const [undo, redo] = await Promise.all([
    prisma.changeSet.findFirst({
      where: { userId, apiTokenId: null, status: 'APPLIED' },
      orderBy: { createdAt: 'desc' },
      select: { id: true, label: true, createdAt: true, hasExternalSideEffects: true },
    }),
    prisma.changeSet.findFirst({
      where: { userId, apiTokenId: null, status: 'UNDONE' },
      orderBy: { createdAt: 'asc' },
      select: { id: true, label: true, createdAt: true, hasExternalSideEffects: true },
    }),
  ])
  return { undo, redo }
}

/** Ohne `changeSetId` die letzte eigene Dashboard-Änderung, sonst genau diese. */
export async function applyChangeHistory(
  userId: string,
  direction: 'undo' | 'redo',
  changeSetId?: string,
): Promise<{ action: HistoryActionSummary; affectedModels: string[] }> {
  const expectedStatus = direction === 'undo' ? 'APPLIED' : 'UNDONE'
  const targetStatus = direction === 'undo' ? 'UNDONE' : 'APPLIED'
  const orderBy = direction === 'undo' ? { createdAt: 'desc' as const } : { createdAt: 'asc' as const }
  const changeSet = await prisma.changeSet.findFirst({
    where: changeSetId ? { id: changeSetId, status: expectedStatus } : { userId, apiTokenId: null, status: expectedStatus },
    orderBy,
    include: { entries: { orderBy: { sortOrder: 'asc' } } },
  })
  if (!changeSet) throw new ChangeHistoryConflictError(direction === 'undo' ? 'Nichts zum Rückgängigmachen' : 'Nichts zum Wiederholen')

  const graph = await loadSchemaGraph(prisma as unknown as DynamicClient)
  const verb = direction === 'undo' ? 'rückgängig gemacht' : 'wiederholt'
  const conflict = (reason: string) => new ChangeHistoryConflictError(`„${changeSet.label}“ kann nicht ${verb} werden, weil ${reason}.`)
  const affectedModels = [...new Set(changeSet.entries.map((entry) => entry.model))]
  const linkEntries = changeSet.entries.filter((entry) => isJoinTable(entry.model))
  const rowEntries = changeSet.entries.filter((entry) => !isJoinTable(entry.model))

  await prisma.$transaction(async (tx) => {
    const client = tx as unknown as DynamicClient
    const deletes: RowOperation[] = []
    const creates: RowOperation[] = []
    const updates: RowOperation[] = []

    for (const entry of rowEntries) {
      const before = readState(entry.before)
      const after = readState(entry.after)
      const [expected, target] = direction === 'undo' ? [after, before] : [before, after]
      const key = entry.recordKey as unknown as JsonObject
      const current = await currentRecord(graph, client, entry.model, key)
      if (Boolean(current) !== expected.exists) throw conflict(`${entry.model} inzwischen ${current ? 'neu angelegt' : 'gelöscht'} wurde`)

      if (!target.exists) {
        if (changedFields(current!, expected.value!).length > 0) throw conflict(`${entry.model} inzwischen geändert wurde`)
        deletes.push({ model: entry.model, key, row: current! })
      } else if (!current) {
        creates.push({ model: entry.model, key, row: target.value! })
      } else {
        // Nur die Felder dieser Änderung zählen; spätere Änderungen an anderen Feldern bleiben stehen.
        const fields = changedFields(expected.value!, target.value!)
        if (!sameValue(pick(current, fields), pick(expected.value!, fields))) throw conflict(`${entry.model} inzwischen geändert wurde`)
        // Ohne spätere Änderung kehrt auch der alte Zeitstempel zurück.
        if (fields.length > 0 && 'updatedAt' in current && sameValue(current.updatedAt, expected.value!.updatedAt)) fields.push('updatedAt')
        if (fields.length > 0) updates.push({ model: entry.model, key, row: pick(target.value!, fields) })
      }
    }

    // Ohne Prüfung und Kaskaden ist die Reihenfolge egal und nichts wird still mitgelöscht.
    // assertReferences stellt danach sicher, dass jeder Verweis stimmt.
    await client.$executeRawUnsafe('SET SESSION foreign_key_checks = 0')
    try {
      for (const entry of linkEntries) {
        const obsolete = (readState(direction === 'undo' ? entry.after : entry.before).value?.pairs ?? []) as LinkPair[]
        for (const [a, b] of obsolete) await client.$executeRawUnsafe(`DELETE FROM \`${entry.model}\` WHERE A = ? AND B = ?`, a, b)
      }
      // Löschen zuerst, damit eindeutige Werte wieder frei sind.
      for (const { model, key } of deletes) await delegate(client, model).delete({ where: uniqueWhere(graph, model, key) })
      for (const { model, row } of creates) await delegate(client, model).create({ data: deserializeRow(model, row) })
      for (const { model, key, row } of updates) await delegate(client, model).update({ where: uniqueWhere(graph, model, key), data: deserializeRow(model, row) })
      for (const entry of linkEntries) {
        const restored = (readState(direction === 'undo' ? entry.before : entry.after).value?.pairs ?? []) as LinkPair[]
        for (const [a, b] of restored) await client.$executeRawUnsafe(`INSERT IGNORE INTO \`${entry.model}\` (A, B) VALUES (?, ?)`, a, b)
      }
      await assertReferences(graph, client, deletes, [...creates, ...updates], conflict)
    } finally {
      await client.$executeRawUnsafe('SET SESSION foreign_key_checks = 1')
    }

    await tx.changeSet.update({
      where: { id: changeSet.id, status: expectedStatus },
      data: {
        status: targetStatus,
        undoneAt: direction === 'undo' ? new Date() : null,
      },
    })
    await tx.auditLog.create({
      data: {
        action: direction === 'undo' ? 'CHANGE_UNDONE' : 'CHANGE_REDONE',
        userId,
        details: changeSet.apiTokenName ? `${changeSet.label} · API-Token ${changeSet.apiTokenName} · ${changeSet.method} ${changeSet.path}` : changeSet.label,
      },
    })
  }, { timeout: 30_000 })

  return {
    action: {
      id: changeSet.id,
      label: changeSet.label,
      createdAt: changeSet.createdAt,
      hasExternalSideEffects: changeSet.hasExternalSideEffects,
    },
    affectedModels,
  }
}

type RowOperation = { model: string; key: JsonObject; row: JsonObject }

/** Holt die ausgesetzte Fremdschlüsselprüfung für alle berührten Zeilen nach. */
async function assertReferences(
  graph: SchemaGraph,
  client: DynamicClient,
  deleted: RowOperation[],
  written: RowOperation[],
  conflict: (reason: string) => Error,
): Promise<void> {
  for (const { model, row } of deleted) {
    for (const foreign of graph.childrenOf.get(model) ?? []) {
      const where = { [foreign.column]: row[foreign.parentColumn] }
      if (foreign.rule === 'SET NULL') {
        await delegate(client, foreign.child).updateMany({ where, data: { [foreign.column]: null } })
      } else if ((await delegate(client, foreign.child).findMany({ where, take: 1 })).length > 0) {
        throw conflict(`${model} inzwischen weitere Einträge hat (${foreign.child})`)
      }
    }
  }
  for (const { model, row } of written) {
    for (const foreign of graph.parentsOf.get(model) ?? []) {
      const value = row[foreign.column]
      if (value === null || value === undefined) continue
      if ((await delegate(client, foreign.parent).findMany({ where: { [foreign.parentColumn]: value }, take: 1 })).length === 0) {
        throw conflict(`der zugehörige Eintrag in ${foreign.parent} nicht mehr existiert`)
      }
    }
  }
  const joinTables = new Set([...deleted, ...written].flatMap(({ model }) => [...(graph.joinTablesOf.get(model) ?? [])]))
  for (const table of joinTables) {
    for (const foreign of graph.joinTables.get(table) ?? []) {
      await client.$executeRawUnsafe(`DELETE link FROM \`${table}\` link LEFT JOIN \`${foreign.parent}\` target ON target.\`${foreign.parentColumn}\` = link.\`${foreign.column}\` WHERE target.\`${foreign.parentColumn}\` IS NULL`)
    }
  }
}

export interface ApiChange extends HistoryActionSummary {
  token: string | null
  actor: string | null
  method: string
  path: string
  status: string
  undoneAt: Date | null
  changes: { model: string; created: number; updated: number; deleted: number }[]
}

/** Änderungen über API-Tokens, neueste zuerst. Ohne `tokenId` die aller Tokens. */
export async function listApiChanges(options: { tokenId?: string; before?: Date; take?: number } = {}): Promise<ApiChange[]> {
  const rows = await prisma.changeSet.findMany({
    where: { apiTokenId: options.tokenId ?? { not: null }, ...(options.before ? { createdAt: { lt: options.before } } : {}) },
    orderBy: { createdAt: 'desc' },
    take: options.take ?? 50,
    include: { user: { select: { displayName: true } }, entries: { select: { model: true, before: true, after: true } } },
  })
  return rows.map((row) => {
    const counts = new Map<string, ApiChange['changes'][number]>()
    for (const entry of row.entries) {
      const count = counts.get(entry.model) ?? { model: entry.model, created: 0, updated: 0, deleted: 0 }
      const kind = !readState(entry.before).exists ? 'created' : !readState(entry.after).exists ? 'deleted' : 'updated'
      count[kind] += 1
      counts.set(entry.model, count)
    }
    return {
      id: row.id,
      label: row.label,
      createdAt: row.createdAt,
      hasExternalSideEffects: row.hasExternalSideEffects,
      token: row.apiTokenName,
      actor: row.user?.displayName ?? null,
      method: row.method,
      path: row.path,
      status: row.status,
      undoneAt: row.undoneAt,
      changes: [...counts.values()],
    }
  })
}

/** Nimmt eine API-Änderung zurück oder wiederholt sie. `tokenId` beschränkt auf Änderungen dieses Tokens. */
export async function applyApiChange(userId: string, direction: 'undo' | 'redo', changeSetId: string, tokenId?: string) {
  const find = () => prisma.changeSet.findFirst({
    where: { id: changeSetId, apiTokenId: tokenId ?? { not: null } },
    select: { status: true, userId: true, createdAt: true },
  })
  let changeSet = await find()
  // Die Änderung wird direkt nach der Antwort abgeschlossen; ein sofortiges Undo wartet kurz darauf.
  for (let attempt = 0; changeSet?.status === 'PENDING' && attempt < 20; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 150))
    changeSet = await find()
  }
  // Nach einem Absturz vor dem Abschluss ist der alte Stand trotzdem gesichert.
  if (changeSet?.status === 'PENDING' && changeSet.userId) await commitChangeSet(changeSetId, changeSet.userId, true)
  if (!changeSet) return null
  return applyChangeHistory(userId, direction, changeSetId)
}
