import { prisma } from '@/lib/prisma'
import type { BotConfig } from '../config'
import { opt, slash, sub, type SlashCommand } from '../commands'
import { actionRow, Buttons, divider, textDisplay } from '../discord/components'
import { messageJumpUrl } from '../discord/entities'
import type { Interaction } from '../discord/interaction'
import type { ApiMessage, MessagePayload } from '../discord/types'
import { BotModule, canManage, UserError } from '../module'
import { findTicketByChannel } from '../storage/tickets'
import { container, error, heading, success, systemContainer, title } from '../ui'

const BUTTON_SEND_PREFIX = 'faq:send:'
const BUTTON_IGNORE = 'faq:ignore'
const SUGGESTION_COOLDOWN_MS = 10 * 60_000
const MAX_ANSWER_LENGTH = 1800

export type FaqEntry = {
  guildId: string
  faqKey: string
  title: string
  keywords: string
  answer: string
  enabled: boolean
  createdById: string
}

type Match = { entry: FaqEntry; score: number }

// ---------------------------------------------------------------- Speicher

function toEntry(row: { guildId: string; faqKey: string; title: string; keywords: string; answer: string; enabled: boolean; createdById: string | null }): FaqEntry {
  return { guildId: row.guildId, faqKey: row.faqKey, title: row.title ?? '', keywords: row.keywords ?? '', answer: row.answer ?? '', enabled: row.enabled, createdById: row.createdById ?? '' }
}

export async function findFaqEntry(guildId: string, faqKey: string) {
  const row = await prisma.botFaqEntry.findUnique({ where: { guildId_faqKey: { guildId, faqKey } } })
  return row ? toEntry(row) : null
}

export async function listFaqEntries(guildId: string) {
  const rows = await prisma.botFaqEntry.findMany({ where: { guildId }, orderBy: { title: 'asc' } })
  return rows.map(toEntry)
}

export async function saveFaqEntry(entry: FaqEntry) {
  const data = { title: entry.title, keywords: entry.keywords, answer: entry.answer, enabled: entry.enabled, createdById: entry.createdById || null, updatedAt: new Date() }
  await prisma.botFaqEntry.upsert({
    where: { guildId_faqKey: { guildId: entry.guildId, faqKey: entry.faqKey } },
    create: { guildId: entry.guildId, faqKey: entry.faqKey, ...data },
    update: data,
  })
}

export async function deleteFaqEntry(guildId: string, faqKey: string) {
  const result = await prisma.botFaqEntry.deleteMany({ where: { guildId, faqKey } })
  return result.count > 0
}

// ---------------------------------------------------------------- Hilfen

/** Java: Normalizer NFD + \p{M} entfernen + lower-case. */
export function normalizeText(value: string | null | undefined) {
  return (value ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
}

function keywords(value: string) {
  return value.split(',').map((keyword) => keyword.trim()).filter(Boolean)
}

function normalizeKeywords(value: string) {
  return keywords(value).join(', ')
}

export function faqKey(rawName: string) {
  const normalized = normalizeText(rawName)
    .replace(/[^a-z0-9-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '')
  if (!normalized.trim()) throw new UserError('Der FAQ-Name ist ungültig.')
  return normalized.length > 64 ? normalized.substring(0, 64).replace(/-+$/, '') : normalized
}

function quote(value: string | null | undefined) {
  if (!value || !value.trim()) return '> `keine Angabe`'
  return '> ' + value.trim().replaceAll('\n', '\n> ')
}

function cleanInline(value: string | null | undefined) {
  return (value ?? '').replaceAll('`', "'").replaceAll('\r\n', ' ').replaceAll('\r', ' ').replaceAll('\n', ' ')
}

function score(entry: FaqEntry, normalizedContent: string) {
  let total = 0
  for (const keyword of keywords(entry.keywords)) {
    if (normalizedContent.includes(normalizeText(keyword))) total++
  }
  return total
}

function bestMatch(entries: FaqEntry[], rawContent: string): Match | null {
  const content = normalizeText(rawContent)
  let best: Match | null = null
  for (const entry of entries) {
    const match = { entry, score: score(entry, content) }
    if (match.score > 0 && (!best || match.score > best.score)) best = match
  }
  return best
}

// ---------------------------------------------------------------- Modul

export class FaqModule extends BotModule {
  private readonly suggestionCooldowns = new Map<string, number>()

  static commandData(): SlashCommand {
    const key = opt.string('name', 'FAQ-Name, z. B. bewerbung', true, { min_length: 2, max_length: 64 })
    const titleOption = opt.string('title', 'Titel der FAQ', true, { min_length: 2, max_length: 120 })
    const keywordsOption = opt.string('keywords', 'Keywords mit Komma trennen', true, { min_length: 2, max_length: 600 })
    const answer = opt.string('answer', 'Antworttext', true, { min_length: 2, max_length: MAX_ANSWER_LENGTH })
    const enabled = opt.boolean('enabled', 'FAQ aktivieren oder deaktivieren', true)
    const text = opt.string('text', 'Text, gegen den die FAQ-Regeln getestet werden', true, { min_length: 2, max_length: 1000 })
    return slash('faq', '❓ FAQ-Antwortvorschläge verwalten', [
      sub('save', 'FAQ erstellen oder überschreiben', [key, titleOption, keywordsOption, answer]),
      sub('delete', 'FAQ löschen', [key]),
      sub('set-enabled', 'FAQ aktivieren oder deaktivieren', [key, enabled]),
      sub('list', 'Gespeicherte FAQs anzeigen'),
      sub('test', 'FAQ-Erkennung testen', [text]),
    ])
  }

  async onSlashCommand(interaction: Interaction) {
    if (interaction.name !== 'faq') return
    const config = this.config()
    if (!interaction.isFromGuild()) {
      await this.reply(interaction, error(config, 'Diese Commands funktionieren nur auf einem Server.'))
      return
    }
    if (!canManage(this.client, interaction.member, config)) {
      await this.reply(interaction, error(config, config.emojis.markdown('warning') + ' • Dir fehlt die Berechtigung für FAQ-Regeln.'))
      return
    }
    try {
      switch (interaction.subcommandName) {
        case 'save': await this.save(interaction); break
        case 'delete': await this.delete(interaction); break
        case 'set-enabled': await this.setEnabled(interaction); break
        case 'list': await this.list(interaction); break
        case 'test': await this.test(interaction); break
      }
    } catch (exception) {
      this.log.error('FAQ-Command konnte nicht verarbeitet werden.', exception)
      await this.reply(interaction, error(config, 'Unerwarteter Fehler beim Ausführen des Commands.'))
    }
  }

  async onMessageReceived(message: ApiMessage) {
    if (!message.guild_id || message.author.bot || message.webhook_id) return
    const rawContent = message.content
    if (!rawContent || !rawContent.trim()) return
    try {
      const ticket = await findTicketByChannel(message.channel_id)
      if (!ticket || ticket.status !== 'OPEN') return
      const entries = (await listFaqEntries(message.guild_id)).filter((entry) => entry.enabled)
      const match = bestMatch(entries, rawContent)
      if (!match || this.onCooldown(message.guild_id, message.channel_id, match.entry.faqKey)) return
      this.rememberCooldown(message.guild_id, message.channel_id, match.entry.faqKey)
      await this.client.sendMessage(message.channel_id, this.createSuggestionMessage(this.config(), match.entry, match.score, message))
    } catch (exception) {
      this.log.error('FAQ-Autoreply konnte nicht verarbeitet werden.', exception)
    }
  }

  async onButton(interaction: Interaction) {
    const id = interaction.customId
    if (!id.startsWith(BUTTON_SEND_PREFIX) && id !== BUTTON_IGNORE) return
    const message = interaction.message
    if (id === BUTTON_IGNORE) {
      if (message) this.client.deleteMessage(message.channel_id, message.id).catch((err) => this.log.warn('FAQ-Vorschlag konnte nicht entfernt werden.', err))
      await interaction.reply('FAQ-Vorschlag ignoriert.', true)
      return
    }
    if (!interaction.isFromGuild()) {
      await this.reply(interaction, error(this.config(), 'Diese FAQ-Aktion funktioniert nur auf einem Server.'))
      return
    }
    try {
      const key = id.substring(BUTTON_SEND_PREFIX.length)
      const entry = await findFaqEntry(interaction.guildId!, key)
      if (!entry) throw new UserError('Diese FAQ wurde nicht gefunden.')
      this.client.sendMessage(interaction.channelId, entry.answer)
        .then(() => {
          if (message) return this.client.deleteMessage(message.channel_id, message.id).catch((err) => this.log.warn('FAQ-Vorschlag konnte nicht entfernt werden.', err))
        })
        .catch((err) => this.log.warn('FAQ-Antwort konnte nicht gesendet werden.', err))
      await interaction.reply('FAQ-Antwort gesendet.', true)
    } catch (exception) {
      this.log.error('FAQ-Button konnte nicht verarbeitet werden.', exception)
      await this.reply(interaction, error(this.config(), 'Unerwarteter Fehler beim Senden der FAQ.'))
    }
  }

  private requiredString(interaction: Interaction, name: string) {
    return interaction.getOption(name)?.getAsString().trim() ?? ''
  }

  private async save(interaction: Interaction) {
    const entry: FaqEntry = {
      guildId: interaction.guildId!,
      faqKey: faqKey(this.requiredString(interaction, 'name')),
      title: this.requiredString(interaction, 'title'),
      keywords: normalizeKeywords(this.requiredString(interaction, 'keywords')),
      answer: this.requiredString(interaction, 'answer'),
      enabled: true,
      createdById: interaction.user.id,
    }
    await saveFaqEntry(entry)
    await this.reply(interaction, success(this.config(), 'FAQ `' + entry.faqKey + '` wurde gespeichert.'))
  }

  private async delete(interaction: Interaction) {
    const key = faqKey(this.requiredString(interaction, 'name'))
    const deleted = await deleteFaqEntry(interaction.guildId!, key)
    await this.reply(interaction, deleted
      ? success(this.config(), 'FAQ `' + key + '` wurde gelöscht.')
      : error(this.config(), 'Diese FAQ wurde nicht gefunden.'))
  }

  private async setEnabled(interaction: Interaction) {
    const key = faqKey(this.requiredString(interaction, 'name'))
    const entry = await findFaqEntry(interaction.guildId!, key)
    if (!entry) throw new UserError('Diese FAQ wurde nicht gefunden.')
    const enabled = interaction.getOption('enabled')!.getAsBoolean()
    await saveFaqEntry({ ...entry, enabled })
    await this.reply(interaction, success(this.config(), 'FAQ `' + key + '` ist jetzt `' + (enabled ? 'aktiv' : 'inaktiv') + '`.'))
  }

  private async list(interaction: Interaction) {
    const config = this.config()
    const entries = await listFaqEntries(interaction.guildId!)
    if (entries.length === 0) {
      await this.reply(interaction, systemContainer(config, title(config, 'question', 'FAQ', 'Liste'), '`keine FAQs gespeichert`'))
      return
    }
    const body = entries.map((entry) => '- `' + entry.faqKey + '` ' + cleanInline(entry.title)
      + ' • `' + (entry.enabled ? 'aktiv' : 'inaktiv') + '`'
      + ' • Keywords: `' + cleanInline(entry.keywords) + '`').join('\n')
    await this.reply(interaction, systemContainer(config, title(config, 'question', 'FAQ', 'Liste'), body))
  }

  private async test(interaction: Interaction) {
    const config = this.config()
    const entries = (await listFaqEntries(interaction.guildId!)).filter((entry) => entry.enabled)
    const match = bestMatch(entries, this.requiredString(interaction, 'text'))
    if (!match) {
      await this.reply(interaction, error(config, 'Kein FAQ-Treffer gefunden.'))
      return
    }
    await this.reply(interaction, systemContainer(config, title(config, 'question', 'FAQ-Test', match.entry.faqKey),
      `**Treffer:** \`${cleanInline(match.entry.title)}\`\n**Score:** \`${match.score}\`\n**Antwort:**\n${quote(match.entry.answer)}\n`))
  }

  private createSuggestionMessage(config: BotConfig, entry: FaqEntry, matchScore: number, sourceMessage: ApiMessage): MessagePayload {
    return {
      componentsV2: true,
      components: [container([
        textDisplay(`${heading(config, 'question', 'FAQ-Vorschlag', entry.faqKey)}\n`
          + `**Treffer:** \`${cleanInline(entry.title)}\`\n`
          + `**Score:** \`${matchScore}\`\n`
          + `**Auslöser:** ${messageJumpUrl(sourceMessage.guild_id, sourceMessage.channel_id, sourceMessage.id)}\n`
          + '\n'
          + '**Vorschlag**\n'
          + `${quote(entry.answer)}\n`),
        divider(),
        actionRow(
          Buttons.success(BUTTON_SEND_PREFIX + entry.faqKey, 'Senden', config.emojis.emoji('success')),
          Buttons.secondary(BUTTON_IGNORE, 'Ignorieren', config.emojis.emoji('closed')),
        ),
      ])],
    }
  }

  private onCooldown(guildId: string, channelId: string, key: string) {
    const last = this.suggestionCooldowns.get(`${guildId}:${channelId}:${key}`)
    return last !== undefined && last + SUGGESTION_COOLDOWN_MS > Date.now()
  }

  private rememberCooldown(guildId: string, channelId: string, key: string) {
    const cooldownKey = `${guildId}:${channelId}:${key}`
    this.suggestionCooldowns.set(cooldownKey, Date.now())
    if (this.suggestionCooldowns.size > 500) {
      const firstKey = this.suggestionCooldowns.keys().next().value
      if (firstKey !== undefined) this.suggestionCooldowns.delete(firstKey)
    }
  }
}
