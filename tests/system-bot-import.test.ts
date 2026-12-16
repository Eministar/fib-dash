import assert from 'node:assert/strict'
import test from 'node:test'
import type mariadb from 'mariadb'
import { Prisma } from '../src/generated/prisma/client'
import { importSystemBot } from '../scripts/import-system-bot'

// Exercise the complete import orchestration without opening any DB connection.
// The connector double models transactional visibility and rejects unknown SQL.
function databaseDouble(failTable = '', occupiedTable = '') {
  const models = Prisma.dmmf.datamodel.models.filter((model) => model.dbName?.startsWith('bot_') && model.dbName !== 'bot_config')
  const written = new Map<string, unknown[][]>()
  const committed = new Map<string, unknown[][]>()
  const events: string[] = []
  const sample = { guild_id: '1234567890123456789', enabled: 1, channel_id: '9876543210987654321', updated_at: '2026-09-01T10:00:00.123Z' }
  const makeConnection = (source: boolean) => ({
    async query(sql: string, values: unknown[] = []) {
      events.push((source ? 'source:' : 'target:') + sql)
      if (/^(SET |START TRANSACTION)/.test(sql)) return []
      if (sql.includes('GET_LOCK')) return [{ acquired: 1 }]
      if (sql.startsWith('SELECT ENGINE')) return [{ ENGINE: 'InnoDB' }]
      if (sql.includes("TABLE_NAME = 'waitlist_settings'")) return [{ exists: 1 }]
      if (sql === 'SELECT guild_id, staff_role_id FROM waitlist_settings') return [{ guild_id: sample.guild_id, staff_role_id: '555555555555555555' }]
      const table = sql.match(/(?:FROM|COLUMNS FROM) `([^`]+)`/)?.[1]
      if (sql.startsWith('SHOW COLUMNS')) {
        const model = models.find((model) => model.dbName === 'bot_' + table)!
        return model.fields.map((field, index) => ({ Field: field.dbName ?? field.name, Key: index === 0 ? 'PRI' : '' }))
      }
      if (sql.startsWith('SELECT COUNT')) return [{ n: BigInt(table === occupiedTable ? 1 : (written.get(table ?? 'bot_config') ?? []).length) }]
      if (source && sql.startsWith('SELECT ')) return table === 'welcome_settings' && values[0] === 0 ? [sample] : []
      throw new Error('Unexpected SQL in test: ' + sql)
    },
    async batch(sql: string, rows: unknown[][]) {
      const table = sql.match(/INSERT INTO `?([a-z_]+)/)?.[1]
      assert.ok(table)
      if (table === failTable) throw new Error('simulated insert failure')
      written.set(table, [...(written.get(table) ?? []), ...rows])
      return []
    },
    async beginTransaction() { events.push('begin') },
    async commit() { for (const [table, rows] of written) committed.set(table, rows); events.push('commit') },
    async rollback() { if (!source) written.clear(); events.push(source ? 'sourceRollback' : 'targetRollback') },
    async end() { events.push(source ? 'sourceEnd' : 'targetEnd') },
  })
  let connections = 0
  const connect = (async () => makeConnection(connections++ === 0)) as unknown as typeof mariadb.createConnection
  return { connect, committed, events }
}
const environment = { DATABASE_URL: 'mysql://test:test@localhost/target', SYSTEM_BOT_SOURCE_DATABASE_URL: 'mysql://test:test@localhost/source', SYSTEM_BOT_TOKEN: 'offline' }

test('import dry-run validates every table, writes nothing and closes both connections', async (t) => {
  t.mock.method(console, 'log', () => {})
  const db = databaseDouble()
  await importSystemBot([], environment, db.connect)
  assert.equal(db.committed.size, 0)
  assert.ok(!db.events.includes('commit'))
  const botTableCount = Prisma.dmmf.datamodel.models.filter((model) => model.dbName?.startsWith('bot_') && model.dbName !== 'bot_config').length
  assert.equal(db.events.filter((event) => event.startsWith('source:SHOW COLUMNS')).length, botTableCount)
  assert.ok(db.events.includes('source:SET TRANSACTION READ ONLY'))
  assert.ok(db.events.includes('sourceEnd'))
  assert.ok(db.events.includes('targetEnd'))
})

test('apply commits converted values and preserves the former waitlist staff gate', async (t) => {
  t.mock.method(console, 'log', () => {})
  const db = databaseDouble()
  await importSystemBot(['--apply'], environment, db.connect)
  const row = db.committed.get('bot_welcome_settings')![0]
  assert.equal(row[0], '1234567890123456789')
  assert.equal(row[1], 1)
  assert.equal(row[2], '9876543210987654321')
  assert.ok(row[3] instanceof Date)
  assert.deepEqual(db.committed.get('bot_config'), [['ticket.staff-role-id.1234567890123456789', '555555555555555555']])
  assert.equal(db.events.filter((event) => event === 'commit').length, 1)
})

test('a late import failure rolls back earlier inserts instead of leaving partial data', async (t) => {
  t.mock.method(console, 'log', () => {})
  const db = databaseDouble('bot_config')
  await assert.rejects(importSystemBot(['--apply'], environment, db.connect), /simulated insert failure/)
  assert.equal(db.committed.size, 0)
  assert.ok(db.events.includes('targetRollback'))
  assert.ok(!db.events.includes('commit'))
  assert.ok(db.events.includes('sourceEnd'))
  assert.ok(db.events.includes('targetEnd'))
})

test('existing target records are never overwritten', async (t) => {
  t.mock.method(console, 'log', () => {})
  const db = databaseDouble('', 'bot_welcome_settings')
  await assert.rejects(importSystemBot(['--apply'], environment, db.connect), /ist nicht leer/)
  assert.equal(db.committed.size, 0)
  assert.ok(!db.events.includes('commit'))
})
