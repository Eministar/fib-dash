import type { BotConfig } from '../config'
import { opt, slash, sub, type SlashCommand } from '../commands'
import { actionRow, divider, selectOption, Spacing, stringSelect, textDisplay } from '../discord/components'
import { channelMentionOf } from '../discord/entities'
import type { Interaction } from '../discord/interaction'
import type { ApiComponent } from '../discord/types'
import { ChannelType } from '../discord/types'
import { BotModule, canManage } from '../module'
import { findApplicationSettings } from '../storage/applications'
import { findTicketSettings } from '../storage/tickets'
import { container, error, success } from '../ui'

/** Info-Panel mit FAQ-Dropdown: Was ist das FIB, wie bewerbe ich mich, wo sehe ich den Stand. */

export const SELECT_PANEL = 'info:select'
export const SELECT_ANSWER = 'info:answer'

type InfoLinks = { applicationChannelId: string; ticketChannelId: string }
const NO_LINKS: InfoLinks = { applicationChannelId: '', ticketChannelId: '' }

function mention(channelId: string, fallback: string) {
  return !channelId || !channelId.trim() ? fallback : `in <#${channelId}>`
}

const applicationChannel = (links: InfoLinks) => mention(links.applicationChannelId, 'im Bewerbungsstatus-Channel')
const ticketChannel = (links: InfoLinks) => mention(links.ticketChannelId, 'im Ticket-Channel')

type InfoTopic = { key: string; emoji: string; question: string; hint: string; answer: (links: InfoLinks) => string }

/** Die Reihenfolge hier ist die Reihenfolge im Menü. */
export const INFO_TOPICS: InfoTopic[] = [
  {
    key: 'fib', emoji: '🕵️', question: 'Was ist das FIB?', hint: 'Aufgaben und Selbstverständnis der Behörde',
    answer: () => `Das **Federal Investigation Bureau (FIB)** ist die Bundesermittlungsbehörde auf Nerowood.

Wir übernehmen die Fälle, die über den normalen Streifendienst hinausgehen:
> **Organisierte Kriminalität** – Gruppierungen, Kartelle und deren Strukturen
> **Schwere Straftaten** – verdeckte Ermittlungen und langfristige Akten
> **Behördenübergreifende Fälle** – Zusammenarbeit mit Polizei, Justiz und weiteren Stellen
> **Spezialeinsätze** – über unsere Units, wenn es brenzlig wird

Professionalität, Diskretion und Teamarbeit stehen bei uns an erster Stelle.`,
  },
  {
    key: 'apply', emoji: '📝', question: 'Wie bewerbe ich mich?', hint: 'Schritt für Schritt zur Bewerbung',
    answer: (links) => `**1. Status prüfen**
Schau ${applicationChannel(links)} nach, ob Bewerbungen gerade offen sind.

**2. Ticket öffnen**
Öffne ${ticketChannel(links)} ein Ticket in der Kategorie **FIB-Bewerbung** – oder **Unit-Bewerbung**, wenn du in eine bestimmte Unit willst.

**3. Bewerbung einreichen**
Schreib deine Bewerbung direkt ins Ticket. Ein Ausbilder oder die Leitung meldet sich dort bei dir.

-# Tipp: Eine ausführliche, ehrliche Bewerbung wird schneller bearbeitet als drei Zeilen.`,
  },
  {
    key: 'status', emoji: '📊', question: 'Wo sehe ich den Stand der Bewerbungen?', hint: 'Offene und geschlossene Bewerbungsphasen',
    answer: (links) => `Den aktuellen Stand findest du ${applicationChannel(links)}. Das Panel aktualisiert sich automatisch.

> 🟢 **offen** – du kannst dich ganz normal bewerben
> 🟠 **nur schriftlich** – Bewerbungen nur schriftlich per Ticket
> 🔴 **geschlossen** – aktuell werden keine Bewerbungen angenommen

Der Status gilt jeweils für das FIB allgemein und für jede Unit einzeln.`,
  },
  {
    key: 'mine', emoji: '📨', question: 'Wie ist der Stand meiner Bewerbung?', hint: 'Rückmeldung zur eigenen Bewerbung',
    answer: (links) => `Alles zu deiner Bewerbung läuft **über dein Ticket**. Dort bekommst du Rückfragen, Termine und die Entscheidung.

> Bitte hab etwas Geduld – Bewerbungen werden der Reihe nach bearbeitet.
> Nach ein paar Tagen ohne Rückmeldung darfst du gerne freundlich im Ticket nachfragen.
> Bitte **keine Privatnachrichten** an Mitglieder der Leitung.

Kein Ticket mehr offen? Öffne ${ticketChannel(links)} ein neues in der Kategorie **Allgemeine Bewerbung**.`,
  },
  {
    key: 'units', emoji: '🛡️', question: 'Welche Units gibt es?', hint: 'Spezialeinheiten und Abteilungen',
    answer: (links) => `Neben dem regulären Dienst gibt es im FIB verschiedene **Units** mit eigenen Aufgaben.

Welche Units es gibt und ob sie gerade Leute suchen, steht ${applicationChannel(links)}.
Für eine Unit bewirbst du dich über ein Ticket in der Kategorie **Unit-Bewerbung**.

-# In der Regel solltest du vorher schon etwas Erfahrung im FIB gesammelt haben.`,
  },
  {
    key: 'contact', emoji: '🎫', question: 'Ich habe ein anderes Anliegen', hint: 'Beschwerden, Termine, Leitung und mehr',
    answer: (links) => `Für alles andere gibt es unser Ticketsystem ${ticketChannel(links)}.

> 📅 **Termine** – Gespräche, Prüfungen oder Trainings
> 🚨 **Beschwerde / Meldung** – Probleme mit Spielern oder Mitgliedern
> 🤝 **Behördenangelegenheiten** – Kooperationen, Akten und Freigaben
> 👑 **Leitungsebene** – Anliegen für Ausbilder oder Leitung

Wähle die passende Kategorie, dann landet dein Anliegen direkt bei der richtigen Stelle.`,
  },
]

function questionList() {
  let builder = '### Häufige Fragen\n'
  for (const topic of INFO_TOPICS) builder += '`' + topic.emoji + '` ' + topic.question + '\n'
  return builder.trim()
}

function menu(customId: string, selected: InfoTopic | null) {
  return stringSelect(customId, INFO_TOPICS.map((topic) => selectOption(topic.question, topic.key, topic.hint, { name: topic.emoji }, topic === selected)), { placeholder: 'Frage auswählen …' })
}

export function infoPanel(config: BotConfig): ApiComponent {
  return container([
    textDisplay(`## ${config.emojis.markdown('fib')} Willkommen beim FIB\n`
      + 'Schön, dass du da bist! Hier findest du Antworten auf die Fragen, die uns am häufigsten gestellt werden – '
      + 'von *Was macht das FIB eigentlich?* bis *Wie ist der Stand meiner Bewerbung?*\n'),
    divider(Spacing.LARGE),
    textDisplay(questionList()),
    divider(Spacing.LARGE),
    textDisplay('-# Wähle unten eine Frage aus. Die Antwort siehst nur du.'),
    actionRow(menu(SELECT_PANEL, null)),
  ])
}

export function infoAnswer(config: BotConfig, topic: InfoTopic, links: InfoLinks): ApiComponent {
  return container([
    textDisplay('### `' + topic.emoji + '` ' + topic.question),
    divider(),
    textDisplay(topic.answer(links).trim()),
    divider(Spacing.LARGE),
    textDisplay(`-# ${config.emojis.markdown('question')} Noch eine Frage? Wähle einfach die nächste aus.`),
    actionRow(menu(SELECT_ANSWER, topic)),
  ])
}

export class InfoModule extends BotModule {
  static commandData(): SlashCommand {
    const channel = opt.channel('channel', 'Optionaler Ziel-Channel', false, { channel_types: [ChannelType.GUILD_TEXT, ChannelType.GUILD_ANNOUNCEMENT] })
    return slash('info', '📖 Infos und häufige Fragen zum FIB', [
      sub('panel', '📨 Info-Panel mit FAQ-Dropdown posten', [channel]),
      sub('faq', '❓ Häufige Fragen privat anzeigen'),
    ])
  }

  async onSlashCommand(interaction: Interaction) {
    if (interaction.name !== 'info') return
    const config = this.config()
    if (!interaction.isFromGuild()) {
      await this.reply(interaction, error(config, 'Dieser Command funktioniert nur auf einem Server.'))
      return
    }
    try {
      if (interaction.subcommandName === 'panel') await this.postPanel(interaction)
      else if (interaction.subcommandName === 'faq') await this.reply(interaction, infoPanel(config))
    } catch (exception) {
      this.log.error('Info-Command konnte nicht verarbeitet werden.', exception)
      await this.reply(interaction, error(config, 'Unerwarteter Fehler beim Ausführen des Commands.'))
    }
  }

  async onStringSelect(interaction: Interaction) {
    const id = interaction.customId
    const fromPanel = id === SELECT_PANEL
    if ((!fromPanel && id !== SELECT_ANSWER) || !interaction.isFromGuild()) return
    const config = this.config()
    const topic = INFO_TOPICS.find((item) => item.key === interaction.values[0])
    if (!topic) {
      await this.reply(interaction, error(config, 'Diese Frage gibt es nicht mehr. Bitte wähle eine andere aus.'))
      return
    }
    const answer = infoAnswer(config, topic, await this.links(interaction.guildId!))
    if (fromPanel) {
      await this.reply(interaction, answer)
      return
    }
    // Unter einer privaten Antwort wird die Nachricht ausgetauscht statt eine neue zu stapeln.
    await interaction.editMessage({ components: [answer], componentsV2: true })
  }

  private async postPanel(interaction: Interaction) {
    const config = this.config()
    if (!canManage(this.client, interaction.member, config)) {
      await this.reply(interaction, error(config, config.emojis.markdown('warning') + ' • Dir fehlt die Berechtigung für das Info-Panel.'))
      return
    }
    const option = interaction.getOption('channel')
    const target = option ? option.getAsChannel() : interaction.channel ?? { id: interaction.channelId, type: 0 }
    try {
      await this.client.sendMessage(target.id, { components: [infoPanel(config)], componentsV2: true })
      await this.reply(interaction, success(config, 'Info-Panel wurde in ' + channelMentionOf(target) + ' gepostet.'))
    } catch (err) {
      this.log.warn(`Info-Panel konnte nicht in ${target.id} gepostet werden.`, err)
      await this.reply(interaction, error(config, 'Das Panel konnte nicht gepostet werden. Fehlen mir Rechte in ' + channelMentionOf(target) + '?'))
    }
  }

  /** Holt die Channels der anderen Panels. Fehlt etwas, bleibt die Antwort trotzdem lesbar. */
  private async links(guildId: string): Promise<InfoLinks> {
    try {
      const [application, ticket] = await Promise.all([findApplicationSettings(guildId), findTicketSettings(guildId)])
      return {
        applicationChannelId: application?.panelChannelId ?? '',
        ticketChannelId: ticket?.panelChannelId ?? '',
      }
    } catch (exception) {
      this.log.warn('Channel-Links für das Info-Panel konnten nicht geladen werden.', exception)
      return NO_LINKS
    }
  }
}
