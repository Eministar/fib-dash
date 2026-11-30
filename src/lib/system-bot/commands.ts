import { OptionType } from './discord/types'

/**
 * Slash-Command-Definitionen als Discord-JSON (Java: JDA CommandData + CommandEmojis).
 */

export type CommandOption = {
  type: number
  name: string
  description: string
  required?: boolean
  autocomplete?: boolean
  choices?: { name: string; value: string | number }[]
  options?: CommandOption[]
  min_value?: number
  max_value?: number
  min_length?: number
  max_length?: number
  channel_types?: number[]
}

export type SlashCommand = {
  name: string
  description: string
  type?: 1
  options?: CommandOption[]
  default_member_permissions?: string | null
  contexts?: number[]
}

type OptionExtra = Partial<Pick<CommandOption, 'autocomplete' | 'choices' | 'min_value' | 'max_value' | 'min_length' | 'max_length' | 'channel_types'>>

export function slash(name: string, description: string, options: CommandOption[] = [], extra: Partial<SlashCommand> = {}): SlashCommand {
  return { name, description, type: 1, options, contexts: [0], ...extra }
}

export function sub(name: string, description: string, options: CommandOption[] = []): CommandOption {
  return { type: OptionType.SUB_COMMAND, name, description, options }
}

export function group(name: string, description: string, subcommands: CommandOption[]): CommandOption {
  return { type: OptionType.SUB_COMMAND_GROUP, name, description, options: subcommands }
}

export function option(type: number, name: string, description: string, required = false, extra: OptionExtra = {}): CommandOption {
  const result: CommandOption = { type, name, description, required }
  Object.assign(result, extra)
  return result
}

export const opt = {
  string: (name: string, description: string, required = false, extra: OptionExtra = {}) => option(OptionType.STRING, name, description, required, extra),
  integer: (name: string, description: string, required = false, extra: OptionExtra = {}) => option(OptionType.INTEGER, name, description, required, extra),
  number: (name: string, description: string, required = false, extra: OptionExtra = {}) => option(OptionType.NUMBER, name, description, required, extra),
  boolean: (name: string, description: string, required = false) => option(OptionType.BOOLEAN, name, description, required),
  user: (name: string, description: string, required = false) => option(OptionType.USER, name, description, required),
  channel: (name: string, description: string, required = false, extra: OptionExtra = {}) => option(OptionType.CHANNEL, name, description, required, extra),
  role: (name: string, description: string, required = false) => option(OptionType.ROLE, name, description, required),
  mentionable: (name: string, description: string, required = false) => option(OptionType.MENTIONABLE, name, description, required),
  attachment: (name: string, description: string, required = false) => option(OptionType.ATTACHMENT, name, description, required),
}

export function choices(...pairs: [string, string | number][]) {
  return pairs.map(([name, value]) => ({ name, value }))
}

// ---------------------------------------------------------------------------
// CommandEmojis – garantiert ein Emoji vor jeder Beschreibung.
// ---------------------------------------------------------------------------

const MAX_DESCRIPTION_LENGTH = 100
const FALLBACK = '🔹'

const KEYWORDS: [string, string][] = [
  ['bypass', '🛡️'], ['whitelist', '✅'], ['perm', '🛡️'], ['role', '🛡️'], ['user', '👤'], ['member', '👥'],
  ['snippet', '📝'], ['template', '📝'], ['transcript', '📄'], ['backup', '💾'], ['logs', '📜'], ['thread', '🧵'],
  ['category', '📂'], ['wort', '🔤'], ['woerter', '🔤'],
  ['unban', '♻️'], ['ban', '🔨'], ['kick', '👢'], ['untimeout', '✅'], ['timeout', '⏳'], ['slowmode', '🐌'],
  ['clear', '🧽'], ['spam', '🚨'], ['duplikat', '🔁'], ['mention', '📣'], ['invite', '🔗'],
  ['setup', '⚙️'], ['configure', '⚙️'], ['config', '⚙️'], ['panel', '📨'], ['send', '📨'], ['import', '📥'],
  ['load', '📥'], ['export', '📤'], ['rename', '✏️'], ['nick', '✏️'], ['edit', '✏️'], ['create', '➕'],
  ['save', '➕'], ['add', '➕'], ['remove', '➖'], ['delete', '🗑️'], ['cancel', '🚫'], ['disable', '⛔'],
  ['enable', '🟢'], ['reopen', '🔓'], ['close', '🔒'], ['start', '▶️'], ['end', '🏁'], ['reroll', '🎲'],
  ['refresh', '🔄'], ['reload', '🔄'], ['claim', '✋'],
  ['history', '🕘'], ['entries', '👥'], ['result', '📊'], ['list', '📋'], ['status', '📁'], ['show', '📁'],
  ['info', 'ℹ️'], ['test', '🧪'], ['diff', '🔍'], ['suche', '🔎'], ['search', '🔎'],
]

export function emojiFor(name: string) {
  const lowered = (name ?? '').toLowerCase()
  return KEYWORDS.find(([keyword]) => lowered.includes(keyword))?.[1] ?? FALLBACK
}

function startsWithSymbol(text: string) {
  if (!text) return false
  const codePoint = text.codePointAt(0) ?? 0
  return codePoint >= 0x2000 && !/[\p{L}\p{N}]/u.test(String.fromCodePoint(codePoint))
}

export function withEmoji(name: string, description: string) {
  const text = (description ?? '').trim()
  if (startsWithSymbol(text)) return text
  const decorated = emojiFor(name) + ' ' + text
  return decorated.length <= MAX_DESCRIPTION_LENGTH ? decorated : decorated.substring(0, MAX_DESCRIPTION_LENGTH - 1).trim() + '…'
}

function decorateOption(option: CommandOption) {
  if (option.type === OptionType.SUB_COMMAND || option.type === OptionType.SUB_COMMAND_GROUP) {
    option.description = withEmoji(option.name, option.description)
    for (const child of option.options ?? []) decorateOption(child)
  }
}

export function decorate(commands: SlashCommand[]) {
  for (const command of commands) {
    command.description = withEmoji(command.name, command.description)
    for (const child of command.options ?? []) decorateOption(child)
  }
  return commands
}
