import crypto from 'node:crypto'
import { prisma } from '@/lib/prisma'
import type { BotConfig } from '../config'
import { opt, slash, sub, type SlashCommand } from '../commands'
import type { CachedMember } from '../discord/cache'
import { actionRow, Buttons, divider, textDisplay, type Button } from '../discord/components'
import type { Interaction } from '../discord/interaction'
import { ErrorCode, isDiscordError } from '../discord/rest'
import type { ApiChannel, ApiComponent, MessagePayload } from '../discord/types'
import { ChannelType } from '../discord/types'
import { BotModule, canManage, UserError } from '../module'
import { container, error, heading, success, systemContainer, title } from '../ui'
import { channelMention, roleMention, userMention } from '../util/text'

const BUTTON_PREFIX = 'poll:vote:'
const DURATION_PATTERN = /^(\d+)([mhd])$/
const MAX_OPTIONS = 10
const RESULT_BAR_WIDTH = 18
const HISTORY_LIMIT = 15

export type PollStatus = 'OPEN' | 'CLOSED' | 'CANCELLED'

export type PollRecord = {
  pollId: string
  guildId: string
  channelId: string
  messageId: string
  question: string
  creatorId: string
  allowedRoleIds: string
  anonymous: boolean
  multiChoice: boolean
  status: PollStatus
  createdAt: Date
  closesAt: Date
  closedAt: Date | null
}

export type PollOption = { pollId: string; optionIndex: number; label: string }
export type PollVote = { pollId: string; userId: string; optionIndex: number; createdAt: Date }

// ---------------------------------------------------------------- Speicher

function pollStatusFrom(value: string | null | undefined): PollStatus {
  const upper = (value ?? '').trim().toUpperCase()
  return upper === 'CLOSED' || upper === 'CANCELLED' ? upper : 'OPEN'
}

type PollRow = NonNullable<Awaited<ReturnType<typeof prisma.botPoll.findFirst>>>

function toPoll(row: PollRow): PollRecord {
  return {
    pollId: row.pollId,
    guildId: row.guildId,
    channelId: row.channelId,
    messageId: row.messageId ?? '',
    question: row.question ?? '',
    creatorId: row.creatorId,
    allowedRoleIds: row.allowedRoleIds ?? '',
    anonymous: row.anonymous,
    multiChoice: row.multiChoice,
    status: pollStatusFrom(row.status),
    createdAt: row.createdAt,
    closesAt: row.closesAt,
    closedAt: row.closedAt,
  }
}

async function insertPoll(poll: PollRecord, options: PollOption[]) {
  await prisma.$transaction([
    prisma.botPoll.create({
      data: {
        pollId: poll.pollId,
        guildId: poll.guildId,
        channelId: poll.channelId,
        messageId: poll.messageId || null,
        question: poll.question,
        creatorId: poll.creatorId,
        allowedRoleIds: poll.allowedRoleIds || null,
        anonymous: poll.anonymous,
        multiChoice: poll.multiChoice,
        status: poll.status,
        createdAt: poll.createdAt,
        closesAt: poll.closesAt,
        closedAt: poll.closedAt,
        updatedAt: new Date(),
      },
    }),
    prisma.botPollOption.createMany({ data: options.map((option) => ({ pollId: option.pollId, optionIndex: option.optionIndex, label: option.label })) }),
  ])
}

async function findPoll(guildId: string, pollId: string) {
  const row = await prisma.botPoll.findFirst({ where: { guildId, pollId } })
  return row ? toPoll(row) : null
}

async function listActivePolls(guildId: string) {
  const rows = await prisma.botPoll.findMany({ where: { guildId, status: 'OPEN' }, orderBy: { closesAt: 'asc' } })
  return rows.map(toPoll)
}

async function listEndedPolls(guildId: string, limit: number) {
  const rows = await prisma.botPoll.findMany({ where: { guildId, status: { not: 'OPEN' } }, orderBy: [{ closedAt: 'desc' }, { closesAt: 'desc' }], take: limit })
  return rows.map(toPoll)
}

async function listPollOptions(pollId: string): Promise<PollOption[]> {
  const rows = await prisma.botPollOption.findMany({ where: { pollId }, orderBy: { optionIndex: 'asc' } })
  return rows.map((row) => ({ pollId: row.pollId, optionIndex: row.optionIndex, label: row.label ?? '' }))
}

async function listPollVotes(pollId: string): Promise<PollVote[]> {
  const rows = await prisma.botPollVote.findMany({ where: { pollId }, orderBy: { createdAt: 'asc' } })
  return rows.map((row) => ({ pollId: row.pollId, userId: row.userId, optionIndex: row.optionIndex, createdAt: row.createdAt }))
}

/** Stimme umschalten. Liefert false, wenn bei Mehrfachauswahl eine Option entfernt wurde. */
async function togglePollVote(vote: PollVote, multiChoice: boolean) {
  return prisma.$transaction(async (tx) => {
    const same = { pollId: vote.pollId, userId: vote.userId, optionIndex: vote.optionIndex }
    if (multiChoice && await tx.botPollVote.findUnique({ where: { pollId_userId_optionIndex: same } })) {
      await tx.botPollVote.deleteMany({ where: same })
      return false
    }
    await tx.botPollVote.deleteMany({ where: multiChoice ? same : { pollId: vote.pollId, userId: vote.userId } })
    await tx.botPollVote.create({ data: { ...same, createdAt: vote.createdAt } })
    return true
  })
}

async function updatePoll(poll: PollRecord) {
  await prisma.botPoll.updateMany({
    where: { pollId: poll.pollId, guildId: poll.guildId },
    data: {
      channelId: poll.channelId,
      messageId: poll.messageId || null,
      question: poll.question,
      creatorId: poll.creatorId,
      allowedRoleIds: poll.allowedRoleIds || null,
      anonymous: poll.anonymous,
      multiChoice: poll.multiChoice,
      status: poll.status,
      createdAt: poll.createdAt,
      closesAt: poll.closesAt,
      closedAt: poll.closedAt,
      updatedAt: new Date(),
    },
  })
}

// ---------------------------------------------------------------- Hilfen

const epoch = (date: Date) => Math.floor(date.getTime() / 1000)

function cleanInline(value: string | null | undefined) {
  return (value ?? '').replaceAll('`', "'").replaceAll('\r\n', ' ').replaceAll('\r', ' ').replaceAll('\n', ' ')
}

function csvValue(value: string | null | undefined) {
  return '"' + (value ?? '').replaceAll('"', '""') + '"'
}

function bar(percent: number) {
  const filled = Math.max(0, Math.min(RESULT_BAR_WIDTH, Math.round(percent * RESULT_BAR_WIDTH / 100)))
  return '#'.repeat(filled) + '-'.repeat(RESULT_BAR_WIDTH - filled)
}

function parseOptions(rawOptions: string) {
  const options: string[] = []
  for (const option of rawOptions.split(';')) {
    const cleanOption = option.trim()
    if (cleanOption && !options.includes(cleanOption)) options.push(cleanOption)
  }
  if (options.length < 2) throw new UserError('Eine Abstimmung braucht mindestens zwei Optionen, getrennt mit Semikolon.')
  if (options.length > MAX_OPTIONS) throw new UserError('Eine Abstimmung darf maximal ' + MAX_OPTIONS + ' Optionen haben.')
  return options
}

function parseDuration(value: string) {
  const match = DURATION_PATTERN.exec(value.toLowerCase().trim())
  if (!match) throw new UserError('Die Dauer muss z. B. `30m`, `12h` oder `3d` sein.')
  const amount = Number(match[1])
  return match[2] === 'm' ? amount * 60_000 : match[2] === 'h' ? amount * 3_600_000 : amount * 86_400_000
}

function allowedRolesLine(poll: PollRecord) {
  if (!poll.allowedRoleIds.trim()) return '`alle Mitglieder`'
  const mentions = poll.allowedRoleIds.split(',').filter((id) => id.trim()).map(roleMention)
  return mentions.length ? mentions.join(', ') : '`alle Mitglieder`'
}

function buttonLabel(option: PollOption) {
  const label = option.optionIndex + 1 + '. ' + cleanInline(option.label)
  return label.length <= 80 ? label : label.substring(0, 77) + '...'
}

function buttonRows(poll: PollRecord, options: PollOption[]) {
  const rows: Button[][] = []
  let current: Button[] = []
  for (const option of options) {
    if (current.length === 5) {
      rows.push(current)
      current = []
    }
    current.push(Buttons.primary(BUTTON_PREFIX + poll.pollId + ':' + option.optionIndex, buttonLabel(option)))
  }
  if (current.length) rows.push(current)
  return rows
}

function resultBody(poll: PollRecord, options: PollOption[], votes: PollVote[]) {
  const votersByOption = new Map<number, Set<string>>()
  for (const option of options) votersByOption.set(option.optionIndex, new Set())
  const participants = new Set<string>()
  for (const vote of votes) {
    if (!votersByOption.has(vote.optionIndex)) votersByOption.set(vote.optionIndex, new Set())
    votersByOption.get(vote.optionIndex)!.add(vote.userId)
    participants.add(vote.userId)
  }
  const totalVotes = votes.length
  const denominator = poll.multiChoice ? Math.max(totalVotes, 1) : Math.max(participants.size, 1)
  let body = ''
  for (const option of options) {
    const voters = votersByOption.get(option.optionIndex) ?? new Set<string>()
    const percent = totalVotes === 0 ? 0 : Math.round(voters.size * 100 / denominator)
    if (body) body += '\n'
    body += '**' + (option.optionIndex + 1) + '.** ' + cleanInline(option.label)
      + ' • `' + voters.size + '` Stimme(n) • `' + percent + '%`'
      + '\n`' + bar(percent) + '`'
    if (!poll.anonymous && voters.size) body += '\n> ' + [...voters].map(userMention).join(', ')
  }
  body += '\n\n**Zusammenfassung**'
    + '\n- **Gesamtstimmen:** `' + totalVotes + '`'
    + '\n- **Teilnehmer:** `' + participants.size + '`'
    + '\n- **Auswertung:** `' + (poll.multiChoice ? 'Mehrfachauswahl, Prozent nach Stimmen' : 'Einzelauswahl, Prozent nach Teilnehmern') + '`'
  if (poll.status !== 'OPEN') body += '\n- **Status:** `' + (poll.status === 'CANCELLED' ? 'abgebrochen' : 'geschlossen') + '`'
  return body
}

function pollContainer(config: BotConfig, poll: PollRecord, options: PollOption[], votes: PollVote[]): ApiComponent {
  const components: ApiComponent[] = [
    textDisplay(`${heading(config, 'question', 'Abstimmung', poll.status === 'OPEN' ? 'Offen' : poll.status)}\n`
      + `### ${cleanInline(poll.question)}\n`
      + '\n'
      + '**Details**\n'
      + `- **Erstellt von:** ${userMention(poll.creatorId)}\n`
      + `- **Ende:** <t:${epoch(poll.closesAt)}:F> (<t:${epoch(poll.closesAt)}:R>)\n`
      + `- **Modus:** \`${poll.anonymous ? 'anonym' : 'öffentlich'}\` • \`${poll.multiChoice ? 'Mehrfachauswahl' : 'eine Stimme'}\`\n`
      + `- **Rollenlimit:** ${allowedRolesLine(poll)}\n`),
    divider(),
    textDisplay('**Aktueller Stand**'),
    textDisplay(resultBody(poll, options, votes)),
  ]
  if (poll.status === 'OPEN' && poll.closesAt.getTime() > Date.now()) {
    for (const row of buttonRows(poll, options)) components.push(actionRow(...row))
  }
  return container(components)
}

function pollMessage(config: BotConfig, poll: PollRecord, options: PollOption[], votes: PollVote[]): MessagePayload {
  return { components: [pollContainer(config, poll, options, votes)], componentsV2: true, allowed_mentions: { parse: [] } }
}

function pollCsv(poll: PollRecord, options: PollOption[], votes: PollVote[]) {
  const labels = new Map(options.map((option) => [option.optionIndex, option.label]))
  let csv = 'poll_id,question,status,anonymous,multi_choice,option_index,option_label,user_id,voted_at\n'
  if (votes.length === 0) {
    return csv + `${csvValue(poll.pollId)},${csvValue(poll.question)},${csvValue(poll.status)},${poll.anonymous},${poll.multiChoice},,,,\n`
  }
  for (const vote of votes) {
    csv += `${csvValue(poll.pollId)},${csvValue(poll.question)},${csvValue(poll.status)},${poll.anonymous},${poll.multiChoice},`
      + `${vote.optionIndex + 1},${csvValue(labels.get(vote.optionIndex) ?? '')},${poll.anonymous ? '' : csvValue(vote.userId)},${csvValue(vote.createdAt.toISOString())}\n`
  }
  return csv
}

// ---------------------------------------------------------------- Modul

export class PollModule extends BotModule {
  private schedulerStarted = false
  private timer: ReturnType<typeof setInterval> | null = null

  static commandData(): SlashCommand {
    const question = opt.string('frage', 'Frage der Abstimmung', true, { min_length: 3, max_length: 240 })
    const options = opt.string('optionen', 'Optionen mit Semikolon trennen, z. B. Ja;Nein;Enthaltung', true, { min_length: 3, max_length: 800 })
    const duration = opt.string('dauer', 'Laufzeit wie 30m, 12h oder 3d', true, { min_length: 2, max_length: 8 })
    const role = opt.role('rolle', 'Nur Mitglieder mit dieser Rolle dürfen abstimmen', false)
    const anonymous = opt.boolean('anonym', 'Stimmen im Ergebnis nicht personenbezogen anzeigen', false)
    const multiChoice = opt.boolean('mehrfachauswahl', 'Mehrere Optionen pro Person erlauben', false)
    const textChannels = { channel_types: [ChannelType.GUILD_TEXT, ChannelType.GUILD_ANNOUNCEMENT] }
    const channel = opt.channel('channel', 'Channel, in dem die Abstimmung gepostet wird', false, textChannels)
    const pollId = () => opt.string('id', 'Poll-ID', true)
    return slash('poll', '📊 Abstimmungen mit Rollenlogik verwalten', [
      sub('create', 'Abstimmung erstellen', [question, options, duration, role, anonymous, multiChoice, channel]),
      sub('close', 'Abstimmung schließen', [pollId()]),
      sub('cancel', 'Abstimmung abbrechen', [pollId()]),
      sub('edit', 'Abstimmung bearbeiten', [
        pollId(),
        opt.string('frage', 'Neue Frage der Abstimmung', false, { min_length: 3, max_length: 240 }),
        opt.string('dauer', 'Neue Laufzeit ab jetzt, z. B. 30m, 12h oder 3d', false, { min_length: 2, max_length: 8 }),
        opt.role('rolle', 'Neue Rolle, die abstimmen darf', false),
        opt.boolean('anonym', 'Stimmen im Ergebnis nicht personenbezogen anzeigen', false),
        opt.boolean('mehrfachauswahl', 'Mehrere Optionen pro Person erlauben', false),
        opt.channel('channel', 'Neuer Channel für die Abstimmungs-Nachricht', false, textChannels),
      ]),
      sub('result', 'Ergebnis anzeigen', [pollId()]),
      sub('export', 'Ergebnis als CSV exportieren', [pollId()]),
      sub('history', 'Geschlossene Abstimmungen anzeigen'),
      sub('list', 'Offene Abstimmungen anzeigen'),
    ])
  }

  async onReady() {
    if (this.schedulerStarted) return
    this.schedulerStarted = true
    await this.refreshActivePollMessages()
    const start = setTimeout(() => {
      void this.closeExpiredPolls()
      this.timer = setInterval(() => void this.closeExpiredPolls(), 60_000)
      this.timer.unref?.()
    }, 10_000)
    start.unref?.()
  }

  onShutdown() {
    if (this.timer) clearInterval(this.timer)
  }

  async onSlashCommand(interaction: Interaction) {
    if (interaction.name !== 'poll') return
    const config = this.config()
    if (!interaction.isFromGuild()) {
      await this.reply(interaction, error(config, 'Diese Commands funktionieren nur auf einem Server.'))
      return
    }
    try {
      switch (interaction.subcommandName) {
        case 'create': await this.createPoll(interaction); break
        case 'close': await this.closePoll(interaction, await this.loadPoll(interaction), 'CLOSED'); break
        case 'cancel': await this.closePoll(interaction, await this.loadPoll(interaction), 'CANCELLED'); break
        case 'edit': await this.editPoll(interaction, await this.loadPoll(interaction)); break
        case 'result': {
          const poll = await this.loadPoll(interaction)
          await this.reply(interaction, systemContainer(config, title(config, 'document', 'Poll-Ergebnis', poll.pollId), resultBody(poll, await listPollOptions(poll.pollId), await listPollVotes(poll.pollId))))
          break
        }
        case 'export': {
          const poll = await this.loadPoll(interaction)
          const csv = pollCsv(poll, await listPollOptions(poll.pollId), await listPollVotes(poll.pollId))
          await interaction.reply({ files: [{ name: `poll-${poll.pollId}.csv`, data: Buffer.from(csv, 'utf8'), contentType: 'text/csv' }] }, true)
          break
        }
        case 'history':
          this.requireManage(interaction, config)
          await this.history(interaction)
          break
        case 'list':
          this.requireManage(interaction, config)
          await this.list(interaction)
          break
      }
    } catch (exception) {
      if (exception instanceof UserError) {
        await this.reply(interaction, error(config, exception.message))
        return
      }
      this.log.error('Poll-Command konnte nicht verarbeitet werden.', exception)
      await this.reply(interaction, error(config, 'Unerwarteter Fehler beim Ausführen des Commands.'))
    }
  }

  async onButton(interaction: Interaction) {
    if (!interaction.customId.startsWith(BUTTON_PREFIX)) return
    const config = this.config()
    if (!interaction.isFromGuild()) {
      await this.reply(interaction, error(config, 'Diese Abstimmung funktioniert nur auf einem Server.'))
      return
    }
    try {
      const parts = interaction.customId.substring(BUTTON_PREFIX.length).split(':')
      if (parts.length !== 2) {
        await this.reply(interaction, error(config, 'Diese Abstimmungs-Auswahl ist ungültig.'))
        return
      }
      const optionIndex = Number.parseInt(parts[1], 10)
      let poll = await findPoll(interaction.guildId!, parts[0])
      if (!poll) throw new Error('Diese Abstimmung wurde nicht gefunden.')
      if (poll.status !== 'OPEN') {
        await this.reply(interaction, error(config, 'Diese Abstimmung ist bereits geschlossen.'))
        return
      }
      if (poll.closesAt.getTime() <= Date.now()) {
        poll = { ...poll, status: 'CLOSED', closedAt: new Date() }
        await updatePoll(poll)
        await this.updatePollMessage(interaction.guildId!, poll)
        await this.reply(interaction, error(config, 'Diese Abstimmung ist abgelaufen.'))
        return
      }
      if (!this.canVote(interaction.member, poll)) {
        await this.reply(interaction, error(config, 'Du darfst bei dieser Abstimmung nicht abstimmen.'))
        return
      }
      const options = await listPollOptions(poll.pollId)
      if (!options.some((option) => option.optionIndex === optionIndex)) {
        await this.reply(interaction, error(config, 'Diese Option existiert nicht.'))
        return
      }
      const added = await togglePollVote({ pollId: poll.pollId, userId: interaction.user.id, optionIndex, createdAt: new Date() }, poll.multiChoice)
      await this.updatePollMessage(interaction.guildId!, poll)
      const message = poll.multiChoice ? (added ? 'Option wurde hinzugefügt.' : 'Option wurde entfernt.') : 'Deine Stimme wurde gespeichert oder geändert.'
      await this.reply(interaction, success(config, message))
    } catch (exception) {
      this.log.error('Poll-Button konnte nicht verarbeitet werden.', exception)
      await this.reply(interaction, error(config, 'Unerwarteter Fehler beim Abstimmen.'))
    }
  }

  private requiredString(interaction: Interaction, name: string) {
    return interaction.getOption(name)?.getAsString().trim() ?? ''
  }

  private optionalMessageChannel(interaction: Interaction): ApiChannel {
    const option = interaction.getOption('channel')
    if (!option) {
      const channel = this.messageChannel(interaction.guildId, interaction.channelId)
      if (channel) return channel
      throw new UserError('Dieser Command muss in einem Text-Channel ausgeführt werden.')
    }
    const channel = this.messageChannel(interaction.guildId, option.getAsChannel().id)
    if (channel) return channel
    throw new UserError('Option ist kein Text-Channel.')
  }

  private async createPoll(interaction: Interaction) {
    const question = this.requiredString(interaction, 'frage')
    const labels = parseOptions(this.requiredString(interaction, 'optionen'))
    const duration = parseDuration(this.requiredString(interaction, 'dauer'))
    const channel = this.optionalMessageChannel(interaction)
    const role = interaction.getOption('rolle')?.getAsRole() ?? null
    const anonymous = interaction.getOption('anonym')?.getAsBoolean() ?? false
    const multiChoice = interaction.getOption('mehrfachauswahl')?.getAsBoolean() ?? false
    const pollId = crypto.randomUUID().replaceAll('-', '').substring(0, 8)
    const now = new Date()
    const poll: PollRecord = {
      pollId,
      guildId: interaction.guildId!,
      channelId: channel.id,
      messageId: '',
      question,
      creatorId: interaction.user.id,
      allowedRoleIds: role ? role.id : '',
      anonymous,
      multiChoice,
      status: 'OPEN',
      createdAt: now,
      closesAt: new Date(now.getTime() + duration),
      closedAt: null,
    }
    const options = labels.map((label, index) => ({ pollId, optionIndex: index, label }))
    await insertPoll(poll, options)
    this.client.sendMessage(channel.id, pollMessage(this.config(), poll, options, []))
      .then((message) => updatePoll({ ...poll, messageId: message.id }).catch((exception) => this.log.error('Poll-Message-ID konnte nicht gespeichert werden.', exception)))
      .catch((err) => this.log.warn('Poll konnte nicht gepostet werden.', err))
    await this.reply(interaction, success(this.config(), 'Abstimmung `' + pollId + '` wurde in ' + channelMention(channel.id) + ' erstellt.'))
  }

  private async closePoll(interaction: Interaction, poll: PollRecord, targetStatus: PollStatus) {
    if (poll.status !== 'OPEN') {
      await this.reply(interaction, error(this.config(), 'Diese Abstimmung ist bereits geschlossen.'))
      return
    }
    const updated: PollRecord = { ...poll, status: targetStatus, closedAt: new Date() }
    await updatePoll(updated)
    await this.updatePollMessage(interaction.guildId!, updated)
    await this.reply(interaction, success(this.config(), 'Abstimmung `' + poll.pollId + '` wurde ' + (targetStatus === 'CANCELLED' ? 'abgebrochen' : 'geschlossen') + '.'))
  }

  private async editPoll(interaction: Interaction, poll: PollRecord) {
    if (poll.status !== 'OPEN') {
      await this.reply(interaction, error(this.config(), 'Nur offene Abstimmungen können bearbeitet werden.'))
      return
    }
    const question = interaction.getOption('frage') ? this.requiredString(interaction, 'frage') : poll.question
    const closesAt = interaction.getOption('dauer') ? new Date(Date.now() + parseDuration(this.requiredString(interaction, 'dauer'))) : poll.closesAt
    const allowedRoleIds = interaction.getOption('rolle')?.getAsRole().id ?? poll.allowedRoleIds
    const anonymous = interaction.getOption('anonym')?.getAsBoolean() ?? poll.anonymous
    const multiChoice = interaction.getOption('mehrfachauswahl')?.getAsBoolean() ?? poll.multiChoice
    const targetChannel = interaction.getOption('channel') ? this.optionalMessageChannel(interaction) : null

    const updated: PollRecord = {
      ...poll,
      channelId: targetChannel ? targetChannel.id : poll.channelId,
      messageId: targetChannel ? '' : poll.messageId,
      question,
      allowedRoleIds,
      anonymous,
      multiChoice,
      closesAt,
    }
    await updatePoll(updated)
    if (!targetChannel) {
      await this.updatePollMessage(interaction.guildId!, updated)
    } else {
      void this.sendPollMessage(targetChannel.id, updated, 'Verschobener Poll konnte nicht gepostet werden.')
      void this.disableOldPollMessage(interaction.guildId!, poll)
    }
    await this.reply(interaction, success(this.config(), 'Abstimmung `' + poll.pollId + '` wurde aktualisiert.'))
  }

  private async list(interaction: Interaction) {
    const config = this.config()
    const polls = await listActivePolls(interaction.guildId!)
    if (polls.length === 0) {
      await this.reply(interaction, systemContainer(config, title(config, 'document', 'Polls', 'Offen'), '`keine offenen Abstimmungen`'))
      return
    }
    const body = [...polls].sort((a, b) => a.closesAt.getTime() - b.closesAt.getTime())
      .map((poll) => '- `' + poll.pollId + '` ' + cleanInline(poll.question) + ' • endet <t:' + epoch(poll.closesAt) + ':R>').join('\n')
    await this.reply(interaction, systemContainer(config, title(config, 'document', 'Polls', 'Offen'), body))
  }

  private async history(interaction: Interaction) {
    const config = this.config()
    const polls = await listEndedPolls(interaction.guildId!, HISTORY_LIMIT)
    if (polls.length === 0) {
      await this.reply(interaction, systemContainer(config, title(config, 'document', 'Polls', 'Verlauf'), '`keine beendeten Abstimmungen`'))
      return
    }
    const body = polls.map((poll) => {
      const end = poll.closedAt ?? poll.closesAt
      return '- `' + poll.pollId + '` ' + cleanInline(poll.question)
        + ' • `' + (poll.status === 'CANCELLED' ? 'abgebrochen' : 'geschlossen') + '`'
        + ' • <t:' + epoch(end) + ':R>'
    }).join('\n')
    await this.reply(interaction, systemContainer(config, title(config, 'document', 'Polls', 'Verlauf'), body))
  }

  private async updatePollMessage(guildId: string, poll: PollRecord) {
    if (!poll.messageId.trim()) return
    const channel = this.messageChannel(guildId, poll.channelId)
    if (!channel) return
    const [options, votes] = await Promise.all([listPollOptions(poll.pollId), listPollVotes(poll.pollId)])
    try {
      await this.client.editMessage(channel.id, poll.messageId, pollMessage(this.config(), poll, options, votes))
    } catch (err) {
      if (isDiscordError(err, ErrorCode.UNKNOWN_MESSAGE)) {
        void this.sendPollMessage(channel.id, poll, 'Ersatz-Poll-Nachricht konnte nicht gepostet werden.', true)
        return
      }
      this.log.warn('Poll-Nachricht konnte nicht aktualisiert werden.', err)
    }
  }

  private async sendPollMessage(channelId: string, poll: PollRecord, failureMessage: string, replacement = false) {
    const [options, votes] = await Promise.all([listPollOptions(poll.pollId), listPollVotes(poll.pollId)])
    try {
      const message = await this.client.sendMessage(channelId, pollMessage(this.config(), poll, options, votes))
      try {
        await updatePoll({ ...poll, messageId: message.id })
        if (replacement) this.log.info(`Fehlende Poll-Nachricht für Poll ${poll.pollId} wurde neu erstellt: ${message.id}`)
      } catch (exception) {
        this.log.error('Poll-Message-ID konnte nicht gespeichert werden.', exception)
      }
    } catch (err) {
      this.log.warn(failureMessage, err)
    }
  }

  private async disableOldPollMessage(guildId: string, poll: PollRecord) {
    if (!poll.messageId.trim()) return
    const channel = this.messageChannel(guildId, poll.channelId)
    if (!channel) return
    const config = this.config()
    await this.client.editMessage(channel.id, poll.messageId, {
      componentsV2: true,
      allowed_mentions: { parse: [] },
      components: [systemContainer(config, title(config, 'document', 'Abstimmung', 'Verschoben'),
        'Diese Abstimmung wurde verschoben. Nutze `/poll result id:' + poll.pollId + '` oder die neue Abstimmungs-Nachricht.')],
    }).catch((err) => this.log.warn('Alte Poll-Nachricht konnte nach dem Verschieben nicht deaktiviert werden.', err))
  }

  private async closeExpiredPolls() {
    const now = new Date()
    for (const guild of this.client.cache.guilds.values()) {
      try {
        for (const poll of await listActivePolls(guild.id)) {
          if (poll.closesAt.getTime() > now.getTime()) continue
          const closed: PollRecord = { ...poll, status: 'CLOSED', closedAt: now }
          await updatePoll(closed)
          await this.updatePollMessage(guild.id, closed)
        }
      } catch (exception) {
        this.log.error(`Abgelaufene Polls konnten für Guild ${guild.id} nicht geschlossen werden.`, exception)
      }
    }
  }

  private async refreshActivePollMessages() {
    const now = new Date()
    for (const guild of this.client.cache.guilds.values()) {
      try {
        for (const poll of await listActivePolls(guild.id)) {
          let current = poll
          if (poll.closesAt.getTime() <= now.getTime()) {
            current = { ...poll, status: 'CLOSED', closedAt: now }
            await updatePoll(current)
          }
          await this.updatePollMessage(guild.id, current)
        }
      } catch (exception) {
        this.log.error(`Aktive Polls konnten für Guild ${guild.id} beim Start nicht aktualisiert werden.`, exception)
      }
    }
  }

  private async loadPoll(interaction: Interaction) {
    const poll = await findPoll(interaction.guildId!, this.requiredString(interaction, 'id'))
    if (!poll) throw new UserError('Diese Abstimmung wurde nicht gefunden.')
    const member = interaction.member
    if (!canManage(this.client, member, this.config()) && !(member && member.user.id === poll.creatorId)) {
      throw new UserError('Dir fehlt die Berechtigung für diese Abstimmung.')
    }
    return poll
  }

  private requireManage(interaction: Interaction, config: BotConfig) {
    if (!canManage(this.client, interaction.member, config)) {
      throw new UserError(config.emojis.markdown('warning') + ' • Dir fehlt die Berechtigung für Polls.')
    }
  }

  private canVote(member: CachedMember | null, poll: PollRecord) {
    if (!member || !poll.allowedRoleIds.trim()) return !!member
    const allowed = new Set(poll.allowedRoleIds.split(','))
    return member.roles.some((roleId) => allowed.has(roleId))
  }
}
