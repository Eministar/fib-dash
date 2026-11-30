import 'dotenv/config'
import { readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import mariadb from 'mariadb'
import { Prisma } from '../src/generated/prisma/client'
import { convertValue, parseProperties } from './system-bot-import-utils.mjs'

// The default is validation only. --apply imports into EMPTY bot_* tables.
// The old database is read in a consistent, read-only transaction.
const secrets = new Set(['bot.token', 'storage.mysql.password', 'storage.mysql.user', 'storage.mysql.url', 'storage.type', 'storage.sqlite.path'])
const quote = (name: string) => '`' + name.replaceAll('`', '``') + '`'

function connectionOptions(raw: string) {
  const url = new URL(raw)
  if (!['mysql:', 'mariadb:'].includes(url.protocol)) throw new Error('Eine MySQL/MariaDB-URL wird benötigt.')
  return { host: url.hostname, port: Number(url.port || 3306), user: decodeURIComponent(url.username), password: decodeURIComponent(url.password), database: decodeURIComponent(url.pathname.slice(1)), timezone: 'Z', bigIntAsNumber: false, dateStrings: true, multipleStatements: false }
}

export async function importSystemBot(args: string[], environment: Record<string, string | undefined> = process.env, connect = mariadb.createConnection) {
  const apply = args.includes('--apply')
  const configIndex = args.indexOf('--config')
  const sourceUrl = environment.SYSTEM_BOT_SOURCE_DATABASE_URL
  const targetUrl = environment.DATABASE_URL
  if (args.includes('--help')) {
    console.log('npm run bot:setup-db\nnpm run bot:import -- --config /path/config.properties [--apply]\nEnv: DATABASE_URL, SYSTEM_BOT_SOURCE_DATABASE_URL, SYSTEM_BOT_TOKEN\nOhne --apply werden nur Daten geprüft. Vor dem Import beide Bot-Prozesse stoppen.')
    return
  }
  for (let index = 0; index < args.length; index++) {
    if (args[index] === '--config') {
      if (!args[++index] || args[index].startsWith('--')) throw new Error('--config benötigt einen Dateipfad.')
    } else if (!['--apply', '--prepare-schema'].includes(args[index])) throw new Error('Unbekannte Option: ' + args[index])
  }
  if (args.includes('--prepare-schema')) {
    if (!targetUrl) throw new Error('DATABASE_URL setzen.')
    const target = await connect(connectionOptions(targetUrl))
    try {
      const sql = await readFile(new URL('./system-bot-schema.sql', import.meta.url), 'utf8')
      for (const statement of sql.replace(/^--.*$/gm, '').split(';').map((s) => s.trim()).filter(Boolean)) {
        if (!/^CREATE TABLE `bot_[a-z_]+` \(/.test(statement)) throw new Error('Unerwartete Schema-Anweisung. Abbruch.')
        await target.query(statement.replace('CREATE TABLE ', 'CREATE TABLE IF NOT EXISTS '))
      }
      console.log('Bot-Tabellen angelegt. Bestehende Tabellen und Daten unverändert.')
    } finally { await target.end() }
    return
  }
  if (!sourceUrl || !targetUrl) throw new Error('SYSTEM_BOT_SOURCE_DATABASE_URL und DATABASE_URL setzen.')
  const properties = configIndex < 0 ? {} : parseProperties(await readFile(args[configIndex + 1], 'utf8'))
  const source = await connect(connectionOptions(sourceUrl))
  let target: mariadb.Connection | undefined
  try {
    target = await connect(connectionOptions(targetUrl))
    await source.query('SET TRANSACTION READ ONLY')
    await source.query('START TRANSACTION WITH CONSISTENT SNAPSHOT')
    await target.query("SET SESSION sql_mode = 'STRICT_ALL_TABLES,NO_ZERO_DATE,NO_ZERO_IN_DATE,ERROR_FOR_DIVISION_BY_ZERO,NO_ENGINE_SUBSTITUTION'")
    await target.beginTransaction()
    // One importer at a time, including validation runs.
    const lock = await target.query("SELECT GET_LOCK(CONCAT(DATABASE(), ':system-bot-import'), 0) AS acquired")
    if (Number(lock[0].acquired) !== 1) throw new Error('Ein Bot-Import läuft bereits.')
    if (environment.SYSTEM_BOT_TOKEN) {
      const runtimeLock = 'fib-system-bot:' + createHash('sha256').update(environment.SYSTEM_BOT_TOKEN.trim()).digest('hex').slice(0, 40)
      const running = await target.query('SELECT GET_LOCK(?, 0) AS acquired', [runtimeLock])
      if (Number(running[0].acquired) !== 1) throw new Error('Der System-Bot läuft noch. Vor dem Import anhalten.')
    }
    const models = Prisma.dmmf.datamodel.models.filter((model) => model.dbName?.startsWith('bot_') && model.dbName !== 'bot_config')
    for (const model of models) {
      const table = model.dbName!
      const oldTable = table.slice(4)
      const counts = await target.query(`SELECT COUNT(*) AS n FROM ${quote(table)}`)
      if (BigInt(counts[0].n) !== BigInt(0)) throw new Error(`${table} ist nicht leer. Import abgebrochen; bestehende Daten werden nicht überschrieben.`)
      const engines = await target.query('SELECT ENGINE FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?', [table])
      if (engines[0]?.ENGINE !== 'InnoDB') throw new Error(`${table}: InnoDB für atomaren Import erforderlich.`)
      const sourceColumns = await source.query(`SHOW COLUMNS FROM ${quote(oldTable)}`)
      const columnNames = new Set(sourceColumns.map((column: { Field: string }) => column.Field))
      const fields = model.fields.filter((field) => field.kind === 'scalar')
      for (const field of fields) if (!columnNames.has(field.dbName ?? field.name)) throw new Error(`${oldTable}.${field.dbName ?? field.name} fehlt. Zuerst die letzte Java-Bot-Datenbankmigration ausführen.`)
      const columns = fields.map((field) => quote(field.dbName ?? field.name)).join(', ')
      const primary = sourceColumns.filter((column: { Key: string }) => column.Key === 'PRI').map((column: { Field: string }) => column.Field as string)
      if (!primary.length) throw new Error(`${oldTable}: Kein Primärschlüssel gefunden; stabiler Import nicht möglich.`)
      const order = primary.map(quote).join(', ')
      let count = 0
      for (;;) {
        const rows = await source.query(`SELECT ${columns} FROM ${quote(oldTable)} ORDER BY ${order} LIMIT 250 OFFSET ?`, [count])
        if (!rows.length) break
        const values = rows.map((row: Record<string, unknown>, rowIndex: number) => fields.map((field) => convertValue(row[field.dbName ?? field.name], field, `${oldTable}, Zeile ${count + rowIndex + 1}, ${field.dbName ?? field.name}`)))
        if (apply) await target.batch(`INSERT INTO ${quote(table)} (${columns}) VALUES (${fields.map(() => '?').join(', ')})`, values)
        count += rows.length
      }
      if (apply) {
        const written = await target.query(`SELECT COUNT(*) AS n FROM ${quote(table)}`)
        if (BigInt(written[0].n) !== BigInt(count)) throw new Error(`${table}: Anzahl stimmt nicht überein.`)
      }
      console.log(`${oldTable} → ${table}: ${count} Datensätze ${apply ? 'übertragen (noch nicht committed)' : 'geprüft'}`)
    }
    // The waitlist itself is intentionally omitted. Preserve its staff-role gate
    // for unit applications, which used that setting in the original bot.
    const waitlistTable = await source.query("SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'waitlist_settings'")
    if (waitlistTable.length) {
      const staffRoles = await source.query('SELECT guild_id, staff_role_id FROM waitlist_settings')
      for (const row of staffRoles) if (row.staff_role_id) properties['ticket.staff-role-id.' + row.guild_id] = String(row.staff_role_id)
    }
    if (Object.keys(properties).length) {
      const existing = await target.query('SELECT COUNT(*) AS n FROM bot_config')
      if (BigInt(existing[0].n) !== BigInt(0)) throw new Error('bot_config ist nicht leer.')
      const engine = await target.query("SELECT ENGINE FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'bot_config'")
      if (engine[0]?.ENGINE !== 'InnoDB') throw new Error('bot_config: InnoDB für atomaren Import erforderlich.')
      const entries = Object.entries(properties).filter(([key]) => !secrets.has(key))
      if (apply && entries.length) await target.batch('INSERT INTO bot_config (`key`, `value`, `updatedAt`) VALUES (?, ?, UTC_TIMESTAMP(3))', entries)
      console.log(`${entries.length} Konfigurationsschlüssel ${apply ? 'übertragen' : 'geprüft'}; Token und alte DB-Zugangsdaten ausgelassen.`)
    }
    if (apply) await target.commit()
    else await target.rollback()
    console.log(apply ? 'Import vollständig committed. Quell-Datenbank unverändert.' : 'Prüflauf abgeschlossen. Keine Daten geschrieben. Mit --apply importieren.')
  } finally {
    await Promise.allSettled([
      (async () => { if (target) { await target.rollback().catch(() => {}); await target.end() } })(),
      (async () => { await source.rollback().catch(() => {}); await source.end() })(),
    ])
  }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) void importSystemBot(process.argv.slice(2)).catch((error: unknown) => {
  // Driver errors can contain SQL and record values; expose only our own validation errors.
  console.error(error instanceof Error && !('sql' in error) && !('errno' in error) ? error.message : 'Datenbankfehler. Import wurde zurückgerollt. Verbindung und Schema prüfen.')
  process.exitCode = 1
})
