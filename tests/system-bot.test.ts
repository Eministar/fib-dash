import './fixtures/system-bot-env'
import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { convertValue, parseProperties } from '../scripts/system-bot-import-utils.mjs'
import { composeTicketName, ticketNameParts, claimName } from '../src/lib/system-bot/tickets/names'
import { parentCategoryName, statusFromChannelName, STATUS_IN_PROGRESS, STATUS_REJECTED, STATUS_WAITING, TICKET_CATEGORIES, ticketControlRows, updateClaimButtons, upgradeTicketControls } from '../src/lib/system-bot/tickets/ticket-support'
import { walkComponents, container, actionRow, Buttons, textDisplay } from '../src/lib/system-bot/discord/components'
import { parseDeadline } from '../src/lib/system-bot/util/deadline-parser'
import { DiscordClient } from '../src/lib/system-bot/discord/client'
import { Interaction } from '../src/lib/system-bot/discord/interaction'
import { AGENCY_ACCESS_AUTHORITIES, agencyAccessNickname, cleanAgencyAccessRoleMap, isAgencyAccessAuthority } from '../src/lib/agency-access'
import { formatDiscordCategoryName } from '../src/lib/discord/channel-names'
import { AgencyAccessModule } from '../src/lib/system-bot/modules/agency-access'

// Offline only: constructing Prisma is lazy, all DB-dependent methods below are mocked.
import { buildConfig, ConfigService } from '../src/lib/system-bot/config'
import { MODULES, systemCommands } from '../src/lib/system-bot/registry'
import { TicketModule } from '../src/lib/system-bot/modules/ticket'
import { prisma } from '../src/lib/prisma'

test('Java properties escapes, continuation, unicode and separators survive import', () => {
  const properties = parseProperties('# comment\nbot.guild-id = 123\ntext=Gr\\u00fc\\u00dfe\\nZeile\ncontinued=first\\\n  second\nescaped\\:key: hello\\ world\nempty=\n')
  assert.equal(properties['bot.guild-id'], '123')
  assert.equal(properties.text, 'Grüße\nZeile')
  assert.equal(properties.continued, 'firstsecond')
  assert.equal(properties['escaped:key'], 'hello world')
  assert.equal(properties.empty, '')
})

test('import preserves snowflakes and bigint IDs without floating point conversion', () => {
  assert.equal(convertValue('1234567890123456789', { type: 'String', isRequired: true }, 'test'), '1234567890123456789')
  assert.equal(convertValue('9223372036854775806', { type: 'BigInt', isRequired: true }, 'test'), BigInt('9223372036854775806'))
  const timestamp = convertValue('2026-09-01T12:34:56.123456789Z', { type: 'DateTime', isRequired: true }, 'test')
  assert.ok(timestamp instanceof Date)
  assert.equal(timestamp.toISOString(), '2026-09-01T12:34:56.123Z')
  assert.equal(convertValue('0', { type: 'Boolean', isRequired: true }, 'test'), 0)
  assert.equal(convertValue(null, { type: 'DateTime', isRequired: false }, 'test'), null)
  assert.throws(() => convertValue('not-a-date', { type: 'DateTime', isRequired: true }, 'test'), /Zeitstempel/)
  assert.throws(() => convertValue(null, { type: 'String', isRequired: true }, 'test'), /Pflichtwert/)
  assert.throws(() => convertValue('yes', { type: 'Boolean', isRequired: true }, 'test'), /Boolean/)
})

test('all original commands except waitlist have a registered module', () => {
  const implemented = MODULES.flatMap((Module) => Module.commandData())
  const original = systemCommands()
  assert.deepEqual(implemented.map((c) => c.name).sort(), original.map((c) => c.name).sort())
  for (const command of original) {
    const actual = implemented.find((item) => item.name === command.name)!
    const paths = (options: typeof command.options): string[] => (options ?? []).flatMap((o) => o.type === 1 || o.type === 2 ? [o.name, ...paths(o.options).map((p) => o.name + '/' + p)] : [])
    assert.deepEqual(paths(actual.options).sort(), paths(command.options).sort(), command.name)
  }
  assert.ok(!original.some((command) => command.name === 'warteliste'))
  assert.ok(original.every((command) => command.contexts?.every((context) => typeof context === 'number')))
})

test('generated installation SQL only creates the bot tables', () => {
  const sql = readFileSync(new URL('../scripts/system-bot-schema.sql', import.meta.url), 'utf8')
  const statements = sql.replace(/^--.*$/gm, '').split(';').map((s) => s.trim()).filter(Boolean)
  assert.equal(statements.length, 31)
  assert.ok(statements.every((statement) => /^CREATE TABLE `bot_[a-z_]+` \(/.test(statement)))
  assert.ok(!sql.includes('waitlist'))
})

test('ticket channel names preserve legacy status, claims and the 95-character limit', () => {
  assert.deepEqual(ticketNameParts('closed-🔵-fib-bewerbung-max-agent'), { closed: true, status: STATUS_IN_PROGRESS, body: 'fib-bewerbung-max-agent' })
  assert.deepEqual(ticketNameParts('ㅏ🔵ㅓclosed-fib-bewerbung-max-agent'), { closed: true, status: STATUS_IN_PROGRESS, body: 'fib-bewerbung-max-agent' })
  assert.equal(composeTicketName(false, STATUS_IN_PROGRESS, 'termin-max-agent'), 'ㅏ🔵ㅓtermin-max-agent')
  assert.equal(composeTicketName(false, STATUS_WAITING, 'Müller Test'), 'ㅏ⚪ㅓmuller-test')
  assert.equal(composeTicketName(true, STATUS_REJECTED, 'termin-max-agent'), 'ㅏ🔴ㅓclosed-termin-max-agent')
  assert.equal(statusFromChannelName('ㅏ🔵ㅓclosed-termin-max-agent'), STATUS_IN_PROGRESS)
  assert.ok(composeTicketName(true, STATUS_WAITING, 'a'.repeat(200)).length <= 95)
  assert.equal(ticketNameParts(composeTicketName(true, STATUS_REJECTED, 'termin-max-agent')).closed, true)
  assert.equal(
    parentCategoryName(TICKET_CATEGORIES[0]),
    '⎯'.repeat(3) + ' TICKETS - ALLGEMEINE BEWERBUNG ' + '⎯'.repeat(3),
  )
  assert.equal(formatDiscordCategoryName('Events'), '⎯'.repeat(8) + ' EVENTS ' + '⎯'.repeat(8))
  assert.equal(claimName('[FIB-123] Dr. Max Mustermann'), 'max')
  assert.equal(claimName('FIB-123 Max Mustermann'), 'max')
  assert.equal(claimName('FIB-01 | Max Mustermann'), 'max')
  assert.equal(claimName('[X] FIB-01 | Dr. Max Mustermann'), 'max')
})

test('agency access nicknames use authority-specific formats and fit Discord limits', () => {
  assert.equal(agencyAccessNickname({
    authority: 'NWPD',
    firstName: 'Max',
    lastName: 'Mustermann',
    serviceNumber: '123',
  }), '[NWPD-123] Max Mustermann')
  assert.equal(agencyAccessNickname({
    authority: 'PARL',
    firstName: 'Max',
    lastName: 'Mustermann',
    serviceNumber: '',
  }), '[PARL] Max Mustermann')
  assert.equal(agencyAccessNickname({
    authority: 'NWMD',
    firstName: 'A'.repeat(24),
    lastName: 'B'.repeat(24),
    serviceNumber: '12345',
  }), null)
  assert.equal(agencyAccessNickname({
    authority: 'ANALYST',
    firstName: 'Team Name',
    lastName: '',
    serviceNumber: '',
  }), 'NV | Team Name')
})

test('agency access accepts and preserves the analysts authority role', () => {
  assert.equal(isAgencyAccessAuthority('ANALYST'), true)
  assert.equal(AGENCY_ACCESS_AUTHORITIES.ANALYST.requiresRankAndServiceNumber, false)
  assert.deepEqual(cleanAgencyAccessRoleMap({ ANALYST: '123456789012345678' }), {
    NWPD: '',
    NWMD: '',
    PARL: '',
    ANALYST: '123456789012345678',
  })
})

test('analyst agency access asks only for a team name', () => {
  const client = new DiscordClient(() => 'offline')
  const agencyAccessModule = new AgencyAccessModule({ client, configService: new ConfigService() })
  const helpers = agencyAccessModule as unknown as {
    formModal(authority: 'ANALYST', kind: 'new'): { components: { label?: string; component?: { custom_id?: string } }[] }
    profileFromModal(interaction: Interaction, authority: 'ANALYST'): { authority: 'ANALYST'; firstName: string; lastName: string; rankName: string; serviceNumber: string }
  }
  const form = helpers.formModal('ANALYST', 'new')
  assert.deepEqual(form.components.map((field) => field.label), ['Teamname'])
  assert.equal(form.components[0]?.component?.custom_id, 'team_name')

  const interaction = new Interaction(client, {
    version: 1,
    id: '1',
    application_id: '2',
    token: 'offline',
    type: 5,
    guild_id: '3',
    channel_id: '4',
    channel: { id: '4', type: 0 },
    member: { user: { id: '5', username: 'analyst' }, roles: [], permissions: '0' },
    data: { components: [{ type: 18, label: 'Teamname', component: { type: 4, custom_id: 'team_name', value: '  Team   Name  ' } }] },
  })
  const profile = helpers.profileFromModal(interaction, 'ANALYST')
  assert.deepEqual(profile, {
    authority: 'ANALYST',
    firstName: 'Team Name',
    lastName: '',
    rankName: '',
    serviceNumber: '',
  })
  assert.equal(agencyAccessNickname(profile), 'NV | Team Name')
})

test('claim/unclaim preserves old custom IDs and does not mutate the original components', () => {
  const original = ticketControlRows(buildConfig({}))
  const claimed = updateClaimButtons(original, true)
  const ids = (components: typeof original) => { const result: string[] = []; walkComponents(components, (c) => { if (c.custom_id) result.push(String(c.custom_id)) }); return result }
  assert.ok(ids(original).includes('ticket:claim'))
  assert.ok(ids(claimed).includes('ticket:unclaim'))
  assert.ok(ids(claimed).includes('ticket:status:angenommen'))
  assert.ok(ids(updateClaimButtons(claimed, false)).includes('ticket:claim'))
})

test('German deadlines retain Europe/Berlin timezone behavior', () => {
  const now = new Date('2026-01-01T00:00:00Z')
  assert.equal(parseDeadline('1d12h', now).toISOString(), '2026-01-02T12:00:00.000Z')
  assert.equal(parseDeadline('24.09.2026 20:00', now).toISOString(), '2026-09-24T18:00:00.000Z')
  assert.throws(() => parseDeadline('31.02.2026', now))
})

test('old ticket panels gain missing controls in place and keep the saved claim', () => {
  const old = [container([textDisplay('Original description'), actionRow(Buttons.secondary('ticket:rename', 'Umbenennen'), Buttons.secondary('ticket:transcript', 'Transkript'), Buttons.danger('ticket:close', 'Schließen'))])]
  const upgraded = upgradeTicketControls(buildConfig({}), old, true)
  const ids: string[] = []
  walkComponents(upgraded, (c) => { if (c.custom_id) ids.push(String(c.custom_id)) })
  assert.ok(ids.includes('ticket:unclaim'))
  assert.ok(ids.includes('ticket:status:angenommen'))
  assert.equal(ids.filter((id) => id === 'ticket:close').length, 1)
  assert.ok(JSON.stringify(upgraded).includes('Original description'))
  assert.deepEqual(upgradeTicketControls(buildConfig({}), upgraded, true), upgraded)
  assert.ok(!JSON.stringify(old).includes('ticket:claim'))
})

test('an unrelated member cannot operate existing ticket buttons', async (t) => {
  const client = new DiscordClient(() => 'offline')
  const calls: { path: string; body: unknown }[] = []
  t.mock.method(client.rest, 'post', async (path: string, options: { body?: unknown }) => { calls.push({ path, body: options.body }); return {} })
  const tickets = prisma.botTicketChannel as unknown as { findUnique: (...args: unknown[]) => Promise<unknown> }
  const categories = prisma.botTicketCategorySettings as unknown as { findUnique: (...args: unknown[]) => Promise<unknown> }
  const originalTicket = tickets.findUnique, originalCategory = categories.findUnique
  tickets.findUnique = async () => ({ guildId: '1', channelId: '2', ownerId: '3', categoryKey: 'bewerbungen', subject: 'Test', status: 'OPEN', createdAt: new Date(), closedAt: null, firstResponseAt: null, closedById: null, closeReason: null })
  categories.findUnique = async () => null
  t.after(() => { tickets.findUnique = originalTicket; categories.findUnique = originalCategory })
  const configService = new ConfigService()
  const ticketModule = new TicketModule({ client, configService })
  const interaction = new Interaction(client, { version: 1, id: '10', application_id: '20', token: 'offline', type: 3, guild_id: '1', channel_id: '2', channel: { id: '2', type: 0 }, data: { custom_id: 'ticket:claim', component_type: 2 }, member: { user: { id: '99', username: 'stranger' }, roles: [], permissions: '0' } })
  await ticketModule.onButton(interaction)
  assert.equal(calls.length, 2)
  assert.ok(JSON.stringify(calls[1].body).includes('Dir fehlt die Berechtigung'))
  assert.ok(!calls.some((call) => call.path.includes('/channels/')))
})

test('modal field reader accepts legacy action rows and current labels', () => {
  const client = new DiscordClient(() => 'offline')
  const i = new Interaction(client, { version: 1, id: '1', application_id: '2', token: 'offline', type: 5, data: { components: [{ type: 1, components: [{ type: 4, custom_id: 'subject', value: 'Old panel' }] }, { type: 18, component: { type: 4, custom_id: 'description', value: 'New panel' } }] } })
  assert.equal(i.getValue('subject')?.getAsString(), 'Old panel')
  assert.equal(i.getValue('description')?.getAsString(), 'New panel')
})
