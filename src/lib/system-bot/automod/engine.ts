import { DEFAULT_WHITELIST, INSULTS, normalizeWords, SLURS, WordFilter } from './word-filter'

/** AutoMod-Regeln, Einstellungen, Engine und Spam-Gedächtnis (Java: AutoModRule/Settings/Engine/SpamTracker). */

export type AutoModRule = 'SLUR' | 'INSULT' | 'CUSTOM_WORD' | 'MENTION_SPAM' | 'INVITE' | 'DUPLICATE' | 'SPAM'

export const RULES: Record<AutoModRule, { key: string; label: string; emojiKey: string }> = {
  SLUR: { key: 'slur', label: 'Verbotener Ausdruck', emojiKey: 'viral' },
  INSULT: { key: 'insult', label: 'Beleidigung', emojiKey: 'viral' },
  CUSTOM_WORD: { key: 'custom', label: 'Gesperrtes Wort', emojiKey: 'viral' },
  MENTION_SPAM: { key: 'mention', label: 'Massen-Ping', emojiKey: 'staff' },
  INVITE: { key: 'invite', label: 'Server-Werbung', emojiKey: 'designer' },
  DUPLICATE: { key: 'duplicate', label: 'Wiederholte Nachricht', emojiKey: 'editor' },
  SPAM: { key: 'spam', label: 'Nachrichten-Spam', emojiKey: 'editor' },
}

export type AutoModHit = { rule: AutoModRule; detail: string; timeoutMinutes: number }

export const hitHasTimeout = (hit: AutoModHit) => hit.timeoutMinutes > 0
export const hitReason = (hit: AutoModHit) => 'AutoMod • ' + RULES[hit.rule].label + ' • ' + hit.detail

export const MAX_TIMEOUT_MINUTES = 40_320
export const DEFAULT_SLUR_TIMEOUT_MINUTES = 20_160
export const MAX_CUSTOM_WORDS = 300

export type AutoModSettings = {
  guildId: string
  enabled: boolean
  logChannelId: string
  slurEnabled: boolean
  slurTimeoutMinutes: number
  insultEnabled: boolean
  insultTimeoutMinutes: number
  customWords: string[]
  customTimeoutMinutes: number
  whitelistWords: string[]
  spamEnabled: boolean
  spamMessageLimit: number
  spamWindowSeconds: number
  spamTimeoutMinutes: number
  duplicateEnabled: boolean
  duplicateLimit: number
  duplicateTimeoutMinutes: number
  mentionEnabled: boolean
  mentionLimit: number
  mentionTimeoutMinutes: number
  inviteEnabled: boolean
  inviteTimeoutMinutes: number
  exemptRoleIds: string[]
  exemptChannelIds: string[]
  violationCount: number
}

export function defaultAutoModSettings(guildId: string): AutoModSettings {
  return {
    guildId, enabled: false, logChannelId: '',
    slurEnabled: true, slurTimeoutMinutes: DEFAULT_SLUR_TIMEOUT_MINUTES,
    insultEnabled: true, insultTimeoutMinutes: 60,
    customWords: [], customTimeoutMinutes: 1_440, whitelistWords: [],
    spamEnabled: true, spamMessageLimit: 8, spamWindowSeconds: 10, spamTimeoutMinutes: 10,
    duplicateEnabled: true, duplicateLimit: 4, duplicateTimeoutMinutes: 15,
    mentionEnabled: true, mentionLimit: 6, mentionTimeoutMinutes: 30,
    inviteEnabled: true, inviteTimeoutMinutes: 0,
    exemptRoleIds: [], exemptChannelIds: [], violationCount: 0,
  }
}

export const clampTimeout = (minutes: number) => Math.max(0, Math.min(MAX_TIMEOUT_MINUTES, minutes))

export function ruleTimeout(settings: AutoModSettings, rule: AutoModRule) {
  const minutes = {
    SLUR: settings.slurTimeoutMinutes,
    INSULT: settings.insultTimeoutMinutes,
    CUSTOM_WORD: settings.customTimeoutMinutes,
    SPAM: settings.spamTimeoutMinutes,
    DUPLICATE: settings.duplicateTimeoutMinutes,
    MENTION_SPAM: settings.mentionTimeoutMinutes,
    INVITE: settings.inviteTimeoutMinutes,
  }[rule]
  return clampTimeout(minutes)
}

const INVITE_PATTERN = /(?:https?:\/\/)?(?:www\.)?(?:discord\s*\.\s*(?:gg|io|li|me)|discord(?:app)?\s*\.\s*com\s*\/\s*invite)\s*\/\s*[a-z0-9-]{2,}/i

export function containsInvite(content: string | null | undefined) {
  return !!content && INVITE_PATTERN.test(content)
}

export class AutoModEngine {
  private constructor(
    readonly settings: AutoModSettings,
    private readonly slurFilter: WordFilter,
    private readonly insultFilter: WordFilter,
    private readonly customFilter: WordFilter,
  ) {}

  static of(settings: AutoModSettings) {
    const whitelist = [...DEFAULT_WHITELIST, ...settings.whitelistWords]
    return new AutoModEngine(
      settings,
      settings.slurEnabled ? WordFilter.of(SLURS, whitelist) : WordFilter.empty(),
      settings.insultEnabled ? WordFilter.of(INSULTS, whitelist) : WordFilter.empty(),
      settings.customWords.length ? WordFilter.of(settings.customWords, whitelist) : WordFilter.empty(),
    )
  }

  private hit(rule: AutoModRule, detail: string): AutoModHit {
    return { rule, detail, timeoutMinutes: ruleTimeout(this.settings, rule) }
  }

  /** Inhalt einer Nachricht; der erste Treffer gewinnt, harte Ausdrücke zuerst. */
  inspectContent(content: string | null | undefined, mentionCount: number): AutoModHit | null {
    const text = content ?? ''
    const slur = this.slurFilter.firstMatch(text)
    if (slur) return this.hit('SLUR', 'Treffer: `' + slur + '`')
    const custom = this.customFilter.firstMatch(text)
    if (custom) return this.hit('CUSTOM_WORD', 'Treffer: `' + custom + '`')
    const insult = this.insultFilter.firstMatch(text)
    if (insult) return this.hit('INSULT', 'Treffer: `' + insult + '`')
    if (this.settings.mentionEnabled && mentionCount > this.settings.mentionLimit) {
      return this.hit('MENTION_SPAM', mentionCount + ' Erwähnungen (erlaubt: ' + this.settings.mentionLimit + ')')
    }
    if (this.settings.inviteEnabled && containsInvite(text)) return this.hit('INVITE', 'Discord-Einladung in der Nachricht')
    return null
  }

  /** Sendeverhalten: identische Nachrichten hintereinander und Nachrichtenflut. */
  inspectRate(messageCount: number, duplicateStreak: number): AutoModHit | null {
    if (this.settings.duplicateEnabled && duplicateStreak >= this.settings.duplicateLimit) {
      return this.hit('DUPLICATE', duplicateStreak + 'x die gleiche Nachricht')
    }
    if (this.settings.spamEnabled && messageCount >= this.settings.spamMessageLimit) {
      return this.hit('SPAM', messageCount + ' Nachrichten in ' + this.settings.spamWindowSeconds + ' Sekunden')
    }
    return null
  }
}

// ---------------------------------------------------------------------------
// SpamTracker
// ---------------------------------------------------------------------------

const MAX_ENTRIES_PER_KEY = 64
const PURGE_THRESHOLD = 2_000

type Entry = { at: number; normalizedContent: string }

export class SpamSnapshot {
  constructor(readonly entries: Entry[]) {}

  countWithin(now: number, windowMs: number) {
    const from = now - windowMs
    return this.entries.filter((entry) => entry.at >= from).length
  }

  duplicateStreak() {
    if (this.entries.length === 0) return 0
    const latest = this.entries[this.entries.length - 1].normalizedContent
    if (!latest.trim()) return 0
    let streak = 0
    for (let index = this.entries.length - 1; index >= 0; index--) {
      if (this.entries[index].normalizedContent !== latest) break
      streak++
    }
    return streak
  }
}

export class SpamTracker {
  private readonly history = new Map<string, Entry[]>()

  constructor(private readonly retentionMs: number) {}

  record(key: string, content: string, now = Date.now()) {
    if (this.history.size > PURGE_THRESHOLD) this.purgeStale(now)
    const entries = this.history.get(key) ?? []
    this.history.set(key, entries)
    entries.push({ at: now, normalizedContent: normalizeWords(content) })
    while (entries.length && entries[0].at < now - this.retentionMs) entries.shift()
    while (entries.length > MAX_ENTRIES_PER_KEY) entries.shift()
    return new SpamSnapshot([...entries])
  }

  clear(key: string) {
    this.history.delete(key)
  }

  purgeStale(now = Date.now()) {
    for (const [key, entries] of this.history) {
      while (entries.length && entries[0].at < now - this.retentionMs) entries.shift()
      if (entries.length === 0) this.history.delete(key)
    }
  }
}
