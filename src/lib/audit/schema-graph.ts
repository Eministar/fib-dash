import { Prisma } from '@/generated/prisma/client'

/** Fremdschlüssel, wie ihn die Datenbank tatsächlich durchsetzt. */
export interface ForeignKey {
  child: string
  column: string
  parent: string
  parentColumn: string
  rule: 'CASCADE' | 'SET NULL' | 'RESTRICT' | 'NO ACTION'
  nullable: boolean
}

export interface SchemaGraph {
  primaryKeys: Map<string, string[]>
  childrenOf: Map<string, ForeignKey[]>
  parentsOf: Map<string, ForeignKey[]>
  /** Implizite n:m-Tabellen (`_DossierPersons`): Modell → Tabellen. */
  joinTablesOf: Map<string, Set<string>>
  joinTables: Map<string, ForeignKey[]>
}

interface RawClient {
  $queryRawUnsafe: (query: string, ...values: unknown[]) => Promise<unknown>
}

// Alle historisierten Modelle heißen wie ihre Tabelle; nur die ausgenommenen Bot-Modelle nutzen @@map.
const MODELS = new Set(Prisma.dmmf.datamodel.models.filter((model) => !model.dbName).map((model) => model.name))

let cached: Promise<SchemaGraph> | null = null

export function loadSchemaGraph(client: RawClient): Promise<SchemaGraph> {
  cached ??= readSchemaGraph(client).catch((cause) => {
    cached = null
    throw cause
  })
  return cached
}

async function readSchemaGraph(client: RawClient): Promise<SchemaGraph> {
  const keys = await client.$queryRawUnsafe(`
    SELECT TABLE_NAME AS t, COLUMN_NAME AS c FROM information_schema.KEY_COLUMN_USAGE
    WHERE TABLE_SCHEMA = DATABASE() AND CONSTRAINT_NAME = 'PRIMARY' ORDER BY TABLE_NAME, ORDINAL_POSITION`) as { t: string; c: string }[]
  const foreign = await client.$queryRawUnsafe(`
    SELECT k.TABLE_NAME AS child, k.COLUMN_NAME AS col, k.REFERENCED_TABLE_NAME AS parent,
           k.REFERENCED_COLUMN_NAME AS parentCol, r.DELETE_RULE AS rule, c.IS_NULLABLE AS nullable
    FROM information_schema.KEY_COLUMN_USAGE k
    JOIN information_schema.REFERENTIAL_CONSTRAINTS r
      ON r.CONSTRAINT_SCHEMA = k.TABLE_SCHEMA AND r.CONSTRAINT_NAME = k.CONSTRAINT_NAME AND r.TABLE_NAME = k.TABLE_NAME
    JOIN information_schema.COLUMNS c
      ON c.TABLE_SCHEMA = k.TABLE_SCHEMA AND c.TABLE_NAME = k.TABLE_NAME AND c.COLUMN_NAME = k.COLUMN_NAME
    WHERE k.TABLE_SCHEMA = DATABASE() AND k.REFERENCED_TABLE_NAME IS NOT NULL`) as Record<string, string>[]

  // Unter Windows liefert MariaDB Tabellennamen kleingeschrieben.
  const modelNames = new Map([...MODELS].map((name) => [name.toLowerCase(), name]))
  const nameOf = (table: string) => modelNames.get(table.toLowerCase()) ?? table

  const graph: SchemaGraph = { primaryKeys: new Map(), childrenOf: new Map(), parentsOf: new Map(), joinTablesOf: new Map(), joinTables: new Map() }
  for (const { t, c } of keys) {
    const name = nameOf(t)
    graph.primaryKeys.set(name, [...(graph.primaryKeys.get(name) ?? []), c])
  }
  for (const row of foreign) {
    const key: ForeignKey = {
      child: nameOf(row.child),
      column: row.col,
      parent: nameOf(row.parent),
      parentColumn: row.parentCol,
      rule: row.rule as ForeignKey['rule'],
      nullable: row.nullable === 'YES',
    }
    if (isJoinTable(key.child)) {
      if (!graph.joinTablesOf.has(key.parent)) graph.joinTablesOf.set(key.parent, new Set())
      graph.joinTablesOf.get(key.parent)!.add(key.child)
      graph.joinTables.set(key.child, [...(graph.joinTables.get(key.child) ?? []), key])
      continue
    }
    if (!MODELS.has(key.child)) continue
    graph.childrenOf.set(key.parent, [...(graph.childrenOf.get(key.parent) ?? []), key])
    graph.parentsOf.set(key.child, [...(graph.parentsOf.get(key.child) ?? []), key])
  }
  return graph
}

export function isJoinTable(name: string): boolean {
  return name.startsWith('_')
}

/** Alle Modelle, deren Zeilen beim Löschen von `model` mitgelöscht oder geändert werden. */
export function cascadeModels(graph: SchemaGraph, model: string, found = new Set<string>()): Set<string> {
  for (const key of graph.childrenOf.get(model) ?? []) {
    if (found.has(key.child)) continue
    found.add(key.child)
    if (key.rule === 'CASCADE') cascadeModels(graph, key.child, found)
  }
  return found
}

export type LinkPair = [string, string]

export async function readLinks(client: RawClient, table: string): Promise<LinkPair[]> {
  const rows = await client.$queryRawUnsafe(`SELECT A, B FROM \`${table}\` ORDER BY A, B`) as { A: string; B: string }[]
  return rows.map(({ A, B }) => [A, B])
}
