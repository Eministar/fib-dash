import type { BotConfig } from '../config'
import { dashboardStatusConfigured } from '../config'
import { opt, slash, sub, type SlashCommand } from '../commands'
import { divider, Spacing, textDisplay } from '../discord/components'
import { channelMentionOf } from '../discord/entities'
import type { Interaction } from '../discord/interaction'
import { isConnectivityError } from '../discord/rest'
import type { ApiChannel, ApiComponent, MessagePayload } from '../discord/types'
import { ChannelType } from '../discord/types'
import { BotModule, UserError } from '../module'
import { container, error, success, systemContainer, title } from '../ui'
import { channelMention, isBlankId } from '../util/text'

const COMMAND = 'status'
const ENABLED_KEY = 'dashboard.status.enabled'
const HEALTH_URL_KEY = 'dashboard.status.health-url'
const CHANNEL_ID_KEY = 'dashboard.status.channel-id'
const MESSAGE_ID_KEY = 'dashboard.status.message-id'
const INTERVAL_SECONDS_KEY = 'dashboard.status.interval-seconds'
const REQUEST_TIMEOUT_MS = 8_000

type Json = Record<string, unknown>

type HealthResult = {
  reachable: boolean
  httpStatus: number
  durationMs: number
  body: string
  json: Json | null
  error: string | null
  checkedAt: Date
}

type CheckSummary = { ok: number; degraded: number; unconfigured: number; down: number; criticalDown: number }

const STATUS_LEVEL = {
  OK: { emoji: '✅', label: 'ONLINE', mainStatus: 'erreichbar' },
  DEGRADED: { emoji: '⚠️', label: 'WARNUNG', mainStatus: 'erreichbar mit Warnung' },
  DOWN: { emoji: '❌', label: 'OFFLINE', mainStatus: 'nicht erreichbar' },
} as const

function httpLine(result: HealthResult) {
  if (!result.reachable) return 'keine Antwort'
  return !result.body || !result.body.trim() ? String(result.httpStatus) : `${result.httpStatus} JSON`
}

function stringValue(object: Json, key: string, fallback: string) {
  const value = object[key]
  return value === undefined || value === null ? fallback : String(value)
}

function longValue(object: Json, key: string, fallback: number) {
  const value = object[key]
  if (value === undefined || value === null) return fallback
  const parsed = Number(value)
  return Number.isFinite(parsed) ? Math.trunc(parsed) : fallback
}

function booleanValue(object: Json, key: string, fallback: boolean) {
  const value = object[key]
  if (value === undefined || value === null) return fallback
  if (typeof value === 'boolean') return value
  if (typeof value === 'string') return value.toLowerCase() === 'true'
  return fallback
}

function truncate(value: string | null | undefined, maxLength: number) {
  if (!value || value.length <= maxLength) return value ?? ''
  return value.substring(0, Math.max(0, maxLength - 3)) + '...'
}

function cleanInline(value: string | null | undefined, maxLength: number) {
  return truncate((value ?? '').replaceAll('`', "'"), maxLength)
}

function blankLabel(value: string | null | undefined) {
  return !value || !value.trim() ? 'nicht gesetzt' : value
}

function healthCode(result: HealthResult) {
  const fallback = result.reachable ? 'HTTP_' + result.httpStatus : 'DOWN'
  return result.json ? stringValue(result.json, 'code', fallback) : fallback
}

function codeEmoji(code: string) {
  switch (code) {
    case 'OK': return '✅'
    case 'DEGRADED': return '⚠️'
    case 'UNCONFIGURED': return '🟡'
    case 'DOWN': return '❌'
    default: return '❔'
  }
}

function httpEmoji(result: HealthResult) {
  if (!result.reachable) return '❌'
  if (result.httpStatus >= 200 && result.httpStatus < 300) return '✅'
  if (result.httpStatus >= 500) return '❌'
  return '⚠️'
}

function durationEmoji(durationMs: number) {
  if (durationMs < 500) return '⚡'
  if (durationMs < 1500) return '✅'
  if (durationMs < 5000) return '⚠️'
  return '❌'
}

export function normalizeHealthUrl(value: string) {
  let trimmed = value.trim()
  if (!trimmed.startsWith('http://') && !trimmed.startsWith('https://')) trimmed = 'https://' + trimmed
  if (!trimmed.includes('/api/health')) trimmed = trimmed.replace(/\/+$/, '') + '/api/health'
  new URL(trimmed)
  return trimmed
}

function checksArray(result: HealthResult): unknown[] | null {
  const checks = result.json?.checks
  return Array.isArray(checks) ? checks : null
}

function statusLevel(result: HealthResult) {
  if (!result.reachable) return STATUS_LEVEL.DOWN
  if (result.httpStatus === 200 && healthCode(result) === 'OK') return STATUS_LEVEL.OK
  if (result.httpStatus === 503) return STATUS_LEVEL.DOWN
  return STATUS_LEVEL.DEGRADED
}

function checksBody(result: HealthResult) {
  const checks = checksArray(result)
  if (!checks) return ''
  let body = ''
  for (const element of checks) {
    if (!element || typeof element !== 'object' || Array.isArray(element)) continue
    const check = element as Json
    const name = stringValue(check, 'name', 'check')
    const code = stringValue(check, 'code', 'UNKNOWN')
    const durationMs = longValue(check, 'durationMs', -1)
    const critical = booleanValue(check, 'critical', false)
    const message = cleanInline(stringValue(check, 'message', ''), 120)
    const duration = durationMs < 0 ? '`n/a`' : `\`${durationMs} ms\``
    let line = `${codeEmoji(code)} \`${cleanInline(name, 50)}\` » \`${code}\` » ${duration}`
    if (critical) line += ' » 🛡️ `kritisch`'
    if (message.trim()) line += '\n» `' + message + '`'
    if (body.length + line.length + 1 > 1000) {
      body += '\n`weitere Checks gekürzt`'
      break
    }
    if (body) body += '\n'
    body += line
  }
  return body
}

function checkSummary(result: HealthResult): CheckSummary {
  const checks = checksArray(result)
  if (!checks) {
    return result.reachable
      ? { ok: 0, degraded: result.httpStatus >= 500 ? 0 : 1, unconfigured: 0, down: result.httpStatus >= 500 ? 1 : 0, criticalDown: 0 }
      : { ok: 0, degraded: 0, unconfigured: 0, down: 1, criticalDown: 1 }
  }
  const summary: CheckSummary = { ok: 0, degraded: 0, unconfigured: 0, down: 0, criticalDown: 0 }
  for (const element of checks) {
    if (!element || typeof element !== 'object' || Array.isArray(element)) continue
    const check = element as Json
    switch (stringValue(check, 'code', 'UNKNOWN')) {
      case 'OK': summary.ok++; break
      case 'DEGRADED': summary.degraded++; break
      case 'UNCONFIGURED': summary.unconfigured++; break
      case 'DOWN':
        summary.down++
        if (booleanValue(check, 'critical', false)) summary.criticalDown++
        break
      default: summary.degraded++
    }
  }
  return summary
}

async function checkHealth(healthUrl: string): Promise<HealthResult> {
  const startedAt = Date.now()
  try {
    const response = await fetch(healthUrl, { redirect: 'follow', signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) })
    const body = await response.text()
    let json: Json | null = null
    try {
      const parsed = body.trim() ? JSON.parse(body) : null
      json = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Json : null
    } catch {
      json = null
    }
    return { reachable: true, httpStatus: response.status, durationMs: Date.now() - startedAt, body, json, error: null, checkedAt: new Date() }
  } catch (exception) {
    const name = exception instanceof Error ? exception.name : 'Error'
    return { reachable: false, httpStatus: 0, durationMs: Date.now() - startedAt, body: '', json: null, error: name, checkedAt: new Date() }
  }
}

function createStatusContainer(config: BotConfig, result: HealthResult): ApiComponent {
  const level = statusLevel(result)
  const summary = checkSummary(result)
  const code = healthCode(result)
  const seconds = Math.floor(result.checkedAt.getTime() / 1000)
  const components: ApiComponent[] = [
    textDisplay(`## ${level.emoji} Dashboard Status\n`
      + `${level.emoji} \`Main Status\` » ${level.emoji} \`${level.mainStatus}\`\n`
      + `${codeEmoji(code)} \`Gesamtzustand\` » \`${level.label}\`\n`),
    divider(Spacing.LARGE),
    textDisplay('**Übersicht**\n'
      + `${codeEmoji(code)} \`Health-Code\` » \`${code}\`\n`
      + `${httpEmoji(result)} \`HTTP\` » \`${httpLine(result)}\`\n`
      + `${durationEmoji(result.durationMs)} \`Antwortzeit\` » \`${result.durationMs} ms\`\n`
      + `🕒 \`Letzter Check\` » <t:${seconds}:R>\n`),
    divider(),
    textDisplay('**Check-Summary**\n'
      + `✅ \`OK\` » \`${summary.ok}\`\n`
      + `⚠️ \`Warnung\` » \`${summary.degraded}\`\n`
      + `🟡 \`Unkonfiguriert\` » \`${summary.unconfigured}\`\n`
      + `❌ \`Down\` » \`${summary.down}\`\n`
      + `🛡️ \`Kritisch down\` » \`${summary.criticalDown}\`\n`),
  ]
  const checks = checksBody(result)
  if (checks.trim()) {
    components.push(divider(), textDisplay('**Einzelne Checks**\n' + checks))
  }
  if (!result.reachable && result.error) {
    components.push(divider(), textDisplay('**Fehler**\n❌ `Error` » `' + cleanInline(result.error, 250) + '`'))
  }
  components.push(divider(Spacing.LARGE), textDisplay('**Monitoring**\n'
    + `📡 \`Endpoint\` » \`${truncate(config.dashboardStatus.healthUrl, 180)}\`\n`
    + `🔁 \`Intervall\` » \`${Math.max(30, config.dashboardStatus.intervalSeconds)} Sekunden\`\n`
    + `🕒 \`Aktualisiert\` » <t:${seconds}:F>\n`))
  return container(components)
}

function createStatusMessage(config: BotConfig, result: HealthResult): MessagePayload {
  return { components: [createStatusContainer(config, result)], componentsV2: true }
}

export class StatusModule extends BotModule {
  private timer: ReturnType<typeof setInterval> | null = null
  private lastAutomaticRefresh = 0

  static commandData(): SlashCommand {
    const channel = opt.channel('channel', 'Channel für die öffentliche Statusnachricht', true, { channel_types: [ChannelType.GUILD_TEXT, ChannelType.GUILD_ANNOUNCEMENT] })
    const url = opt.string('url', 'Health-URL vom Dashboard, z. B. https://domain.tld/api/health', true, { min_length: 12, max_length: 300 })
    const enabled = opt.boolean('enabled', 'Statusnachricht aktivieren oder deaktivieren', false)
    const interval = opt.integer('intervall', 'Update-Intervall in Sekunden, mindestens 30', false, { min_value: 30, max_value: 3600 })
    return slash(COMMAND, '📡 Dashboard-Status anzeigen', [
      sub('setup', 'Dashboard-Statusnachricht einrichten oder aktualisieren', [channel, url, enabled, interval]),
      sub('refresh', 'Dashboard-Status sofort neu prüfen'),
      sub('show', 'Dashboard-Status-Konfiguration anzeigen'),
      sub('disable', 'Automatische Dashboard-Statusupdates deaktivieren'),
    ])
  }

  onReady() {
    if (this.timer) return
    const start = setTimeout(() => {
      void this.refreshConfiguredStatus()
      this.timer = setInterval(() => void this.refreshConfiguredStatus(), 30_000)
      this.timer.unref?.()
    }, 5_000)
    start.unref?.()
  }

  onShutdown() {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }

  async onSlashCommand(interaction: Interaction) {
    if (interaction.name !== COMMAND) return
    if (!(await this.ensureManager(interaction))) return
    const config = this.config()
    try {
      switch (interaction.subcommandName) {
        case 'setup': await this.setup(interaction); break
        case 'refresh': await this.refresh(interaction); break
        case 'show': await this.show(interaction); break
        case 'disable': {
          const updated = await this.configService.setProperties({ [ENABLED_KEY]: 'false' })
          await this.reply(interaction, success(updated, updated.emojis.markdown('verified') + ' • Automatische Dashboard-Statusupdates wurden deaktiviert.'))
          break
        }
      }
    } catch (exception) {
      this.log.error('Status-Command konnte nicht verarbeitet werden.', exception)
      await this.reply(interaction, error(config, 'Unerwarteter Fehler beim Ausführen des Commands.'))
    }
  }

  private statusChannel(channelId: string): ApiChannel | null {
    const channel = this.client.cache.channel(channelId)
    return channel?.guild_id ? this.messageChannel(channel.guild_id, channelId) : null
  }

  private async setup(interaction: Interaction) {
    const channel = this.messageChannel(interaction.guildId, interaction.getOption('channel')?.getAsChannel().id)
    if (!channel) throw new UserError('Option ist kein Text-Channel.')
    const healthUrl = normalizeHealthUrl(interaction.getOption('url')?.getAsString().trim() ?? '')
    const interval = Math.max(30, interaction.getOption('intervall')?.getAsInt() ?? 60)
    const enabledOption = interaction.getOption('enabled')
    const enabled = !enabledOption || enabledOption.getAsBoolean()

    await interaction.deferReply(true)
    const hook = interaction.getHook()
    try {
      let config = await this.configService.setProperties({
        [ENABLED_KEY]: String(enabled),
        [HEALTH_URL_KEY]: healthUrl,
        [CHANNEL_ID_KEY]: channel.id,
        [MESSAGE_ID_KEY]: '',
        [INTERVAL_SECONDS_KEY]: String(interval),
      })
      const message = await this.client.sendMessage(channel.id, createStatusMessage(config, await checkHealth(config.dashboardStatus.healthUrl)))
      config = await this.configService.setProperties({ [MESSAGE_ID_KEY]: message.id })
      await hook.sendMessage({ componentsV2: true, components: [success(config,
        `${config.emojis.markdown('verified')} • Dashboard-Status wurde eingerichtet.\n`
        + `${config.emojis.markdown('folder')} \`Channel:\` ${channelMentionOf(channel)}\n`
        + `${config.emojis.markdown('settings')} \`Update:\` \`${interval} Sekunden\`\n`
        + `${config.emojis.markdown('up')} \`Health:\` \`${healthUrl}\`\n`)] }, true)
    } catch (exception) {
      this.log.error('Dashboard-Status konnte nicht eingerichtet werden.', exception)
      await hook.sendMessage({ componentsV2: true, components: [error(this.config(), 'Dashboard-Status konnte nicht eingerichtet werden. Prüfe URL, Bot-Rechte und Logs.')] }, true)
    }
  }

  private async refresh(interaction: Interaction) {
    const config = this.config()
    const status = config.dashboardStatus
    if (!dashboardStatusConfigured(status)) {
      await this.reply(interaction, error(config, 'Dashboard-Status ist noch nicht konfiguriert. Nutze `/status setup`.'))
      return
    }
    const channel = this.statusChannel(status.channelId)
    if (!channel) {
      await this.reply(interaction, error(config, 'Der konfigurierte Status-Channel wurde nicht gefunden.'))
      return
    }
    await interaction.deferReply(true)
    const hook = interaction.getHook()
    try {
      await this.refreshStatusMessage(channel, config)
      await hook.sendMessage({ componentsV2: true, components: [success(this.config(), config.emojis.markdown('verified') + ' • Dashboard-Status wurde aktualisiert.')] }, true)
    } catch (exception) {
      this.log.error('Dashboard-Status konnte nicht aktualisiert werden.', exception)
      await hook.sendMessage({ componentsV2: true, components: [error(this.config(), 'Dashboard-Status konnte nicht aktualisiert werden.')] }, true)
    }
  }

  private async show(interaction: Interaction) {
    const config = this.config()
    const status = config.dashboardStatus
    await this.reply(interaction, systemContainer(config, title(config, 'up', 'Dashboard-Status', 'Konfiguration'),
      `${config.emojis.markdown('settings')} \`Status:\` \`${status.enabled ? 'aktiv' : 'inaktiv'}\`\n`
      + `${config.emojis.markdown('up')} \`Health-URL:\` \`${blankLabel(status.healthUrl)}\`\n`
      + `${config.emojis.markdown('folder')} \`Channel:\` ${channelMention(status.channelId)}\n`
      + `${config.emojis.markdown('document')} \`Nachricht:\` \`${blankLabel(status.messageId)}\`\n`
      + `${config.emojis.markdown('calendar')} \`Intervall:\` \`${status.intervalSeconds} Sekunden\`\n`))
  }

  private async refreshConfiguredStatus() {
    const config = this.config()
    const status = config.dashboardStatus
    const channel = this.statusChannel(status.channelId)
    if (!status.enabled || !dashboardStatusConfigured(status) || !channel) return
    if ((Date.now() - this.lastAutomaticRefresh) / 1000 < Math.max(30, status.intervalSeconds)) return
    this.lastAutomaticRefresh = Date.now()
    try {
      await this.refreshStatusMessage(channel, config)
    } catch (exception) {
      if (isConnectivityError(exception)) this.log.warn('Dashboard-Status konnte nicht automatisch aktualisiert werden — Discord nicht erreichbar.')
      else this.log.warn('Dashboard-Status konnte nicht automatisch aktualisiert werden.', exception)
    }
  }

  private async refreshStatusMessage(channel: ApiChannel, config: BotConfig) {
    const status = config.dashboardStatus
    const message = createStatusMessage(config, await checkHealth(status.healthUrl))
    if (isBlankId(status.messageId)) {
      const sent = await this.client.sendMessage(channel.id, message)
      await this.configService.setProperties({ [MESSAGE_ID_KEY]: sent.id })
      return
    }
    try {
      await this.client.editMessage(channel.id, status.messageId, message)
    } catch (exception) {
      if (isConnectivityError(exception)) throw exception
      this.log.warn('Statusnachricht konnte nicht bearbeitet werden, sende neue Nachricht.', exception)
      const sent = await this.client.sendMessage(channel.id, message)
      await this.configService.setProperties({ [MESSAGE_ID_KEY]: sent.id })
    }
  }
}
