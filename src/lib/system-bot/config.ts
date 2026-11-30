import { prisma } from '@/lib/prisma'

/**
 * Konfiguration des System-Bots (ehemals config.properties des Java-Bots).
 *
 * Die Schlüssel sind dieselben wie in der alten Datei und liegen in der Tabelle
 * `bot_config`. Fehlende Schlüssel fallen auf die Standardwerte unten zurück.
 * Der Token kommt ausschließlich aus der Umgebung (SYSTEM_BOT_TOKEN).
 */

export type StorageType = 'MYSQL'

export type BotConfig = {
  token: string
  guildId: string
  activity: string
  permissions: { adminRoleIds: string[]; ownerUserIds: string[]; allowManageServer: boolean }
  design: { guildName: string; systemName: string; accentColor: string }
  welcome: { enabled: boolean; channelId: string; mentionUser: boolean }
  backup: { enabled: boolean; directory: string; intervalMinutes: number; keepCount: number }
  presence: { rotationEnabled: boolean; rotationIntervalSeconds: number; fibMemberRoleIds: string[] }
  emojis: EmojiSet
  upload: UploadConfig
  dashboardStatus: DashboardStatusConfig
}

export type UploadConfig = {
  enabled: boolean
  url: string
  key: string
  baseUrl: string
  category: string
}

export type DashboardStatusConfig = {
  enabled: boolean
  healthUrl: string
  channelId: string
  messageId: string
  intervalSeconds: number
}

export function uploadUsable(config: UploadConfig) {
  return config.enabled && !!config.url.trim() && !!config.key.trim()
}

export function dashboardStatusConfigured(config: DashboardStatusConfig) {
  return !!config.healthUrl.trim() && !!config.channelId.trim()
}

/** Standardwerte wie in config.example.properties des Java-Bots. */
export const DEFAULT_PROPERTIES: Record<string, string> = {
  'bot.guild-id': '',
  'bot.activity': 'FIB of Nerowood',
  'permissions.admin-role-ids': '',
  'permissions.owner-user-ids': '',
  'permissions.allow-manage-server': 'true',
  'design.guild-name': 'FIB of Nerowood',
  'design.system-name': 'FIB | System',
  'design.accent-color': '#C9A44C',
  'welcome.enabled': 'true',
  'welcome.channel-id': '',
  'welcome.mention-user': 'true',
  'backup.enabled': 'true',
  'backup.directory': 'data/backups',
  'backup.interval-minutes': '360',
  'backup.keep-count': '20',
  'presence.rotation.enabled': 'true',
  'presence.rotation.interval-seconds': '30',
  'presence.fib-member-role-ids': '',
  'upload.enabled': 'false',
  'upload.url': 'https://nerovfib.de/api/files',
  'upload.key': '',
  'upload.base-url': '',
  'upload.category': 'Ticket-Transkript',
  'dashboard.status.enabled': 'false',
  'dashboard.status.health-url': '',
  'dashboard.status.channel-id': '',
  'dashboard.status.message-id': '',
  'dashboard.status.interval-seconds': '60',
}

/** Schlüssel, die nie in der Datenbank landen (Geheimnisse bleiben in der Umgebung). */
export const SECRET_PROPERTY_KEYS = new Set(['bot.token', 'storage.mysql.password', 'storage.mysql.user', 'storage.mysql.url', 'storage.type', 'storage.sqlite.path'])

// ---------------------------------------------------------------------------
// Emojis – ausschließlich Unicode, wie im Java-Bot (EmojiSet).
// ---------------------------------------------------------------------------

const EMOJIS: Record<string, string> = {
  fib: '🕵️', logo: '🕵️', logo2: '🕵️', staff: '🕵️', agent: '🎖️',
  shield: '🛡️', user: '👤', users: '👥', owner: '👑', partner: '🤝', booster: '🚀', creator: '🌟',
  designer: '🎨', developer: '🛠️', editor: '✏️',
  ticket: '🎫', folder: '📁', document: '📄', calendar: '📅', settings: '⚙️',
  verified: '✅', success: '✅', warning: '⚠️', viral: '🚨', error: '⛔', delete: '🗑️', closed: '🔒',
  open: '🔓', transfer: '🔄', question: '❓',
  down: '🔻', up: '🔺',
}
const UNKNOWN_EMOJI = '❔'

export class EmojiSet {
  /** Emoji für Fließtext in Backticks (`✅`), unbekannte Keys liefern ''. */
  markdown(key: string) {
    const unicode = EMOJIS[key]
    return unicode ? '`' + unicode + '`' : ''
  }

  /** Emoji-Objekt für Buttons, Auswahlmenüs und Reaktionen. */
  emoji(key: string) {
    return { name: EMOJIS[key] ?? UNKNOWN_EMOJI }
  }

  unicode(key: string) {
    return EMOJIS[key] ?? UNKNOWN_EMOJI
  }
}

const EMOJI_SET = new EmojiSet()

// ---------------------------------------------------------------------------
// Laden
// ---------------------------------------------------------------------------

function ids(value: string | undefined) {
  if (!value?.trim()) return []
  return value.split(',').map((id) => id.trim()).filter((id) => id && id !== '0')
}

function bool(value: string | undefined, fallback: boolean) {
  return value === undefined || !value.trim() ? fallback : value.trim().toLowerCase() === 'true'
}

function integer(value: string | undefined, fallback: number, minimum: number) {
  if (value === undefined || !value.trim()) return fallback
  const parsed = Number.parseInt(value.trim(), 10)
  if (!Number.isFinite(parsed) || String(parsed) !== value.trim().replace(/^\+/, '')) return fallback
  return Math.max(minimum, parsed)
}

export function systemBotToken() {
  return process.env.SYSTEM_BOT_TOKEN?.trim() || ''
}

export function buildConfig(properties: Record<string, string>): BotConfig {
  const prop = (key: string) => (properties[key] ?? DEFAULT_PROPERTIES[key] ?? '').trim()
  return {
    token: systemBotToken(),
    guildId: process.env.SYSTEM_BOT_GUILD_ID?.trim() || prop('bot.guild-id'),
    activity: prop('bot.activity'),
    permissions: {
      adminRoleIds: ids(prop('permissions.admin-role-ids')),
      ownerUserIds: ids(prop('permissions.owner-user-ids')),
      allowManageServer: bool(properties['permissions.allow-manage-server'], true),
    },
    design: {
      guildName: prop('design.guild-name'),
      systemName: prop('design.system-name'),
      accentColor: prop('design.accent-color'),
    },
    welcome: {
      enabled: bool(properties['welcome.enabled'], true),
      channelId: prop('welcome.channel-id'),
      mentionUser: bool(properties['welcome.mention-user'], true),
    },
    backup: {
      enabled: bool(properties['backup.enabled'], true),
      directory: prop('backup.directory'),
      intervalMinutes: integer(properties['backup.interval-minutes'], 360, 15),
      keepCount: integer(properties['backup.keep-count'], 20, 1),
    },
    presence: {
      rotationEnabled: bool(properties['presence.rotation.enabled'], true),
      rotationIntervalSeconds: integer(properties['presence.rotation.interval-seconds'], 30, 10),
      fibMemberRoleIds: ids(prop('presence.fib-member-role-ids')),
    },
    emojis: EMOJI_SET,
    upload: {
      enabled: bool(properties['upload.enabled'], false),
      url: prop('upload.url'),
      key: process.env.UPLOAD_API_KEY?.trim() || prop('upload.key'),
      baseUrl: prop('upload.base-url'),
      category: prop('upload.category'),
    },
    dashboardStatus: {
      enabled: bool(properties['dashboard.status.enabled'], false),
      healthUrl: prop('dashboard.status.health-url'),
      channelId: prop('dashboard.status.channel-id'),
      messageId: prop('dashboard.status.message-id'),
      intervalSeconds: integer(properties['dashboard.status.interval-seconds'], 60, 30),
    },
  }
}

async function loadProperties() {
  const rows = await prisma.botConfigEntry.findMany()
  const properties: Record<string, string> = {}
  for (const row of rows) properties[row.key] = row.value
  return properties
}

/** Entspricht dem ConfigService des Java-Bots: synchroner Zugriff auf den zuletzt geladenen Stand. */
export class ConfigService {
  private config: BotConfig = buildConfig({})

  current() {
    return this.config
  }

  async reload() {
    this.config = buildConfig(await loadProperties())
    return this.config
  }

  async property(key: string) {
    const row = await prisma.botConfigEntry.findUnique({ where: { key } })
    return (row?.value ?? DEFAULT_PROPERTIES[key] ?? '').trim()
  }

  async setProperties(updates: Record<string, string>) {
    const entries = Object.entries(updates)
    if (entries.length === 0) return this.current()
    await prisma.$transaction(entries.map(([key, value]) => prisma.botConfigEntry.upsert({
      where: { key },
      create: { key, value },
      update: { value },
    })))
    return this.reload()
  }
}
