import { prisma } from '@/lib/prisma'
import type { BotConfig } from '../config'
import { opt, slash, sub, type SlashCommand } from '../commands'
import { actionRow, Buttons, disabled, divider, label, modal, selectOption, stringSelect, textDisplay, textInput, TextInputStyle, type Button } from '../discord/components'
import type { Interaction } from '../discord/interaction'
import type { ApiComponent } from '../discord/types'
import { BotModule, canManage, UserError } from '../module'
import { container, error, heading, success, systemContainer, title } from '../ui'

// ---------------------------------------------------------------- Daten

export type LawBook = { guildId: string; bookKey: string; name: string; beschreibung: string; farbe: number; position: number }
export type LawParagraph = { guildId: string; bookKey: string; nummer: string; name: string; text: string; haftMonate: number; geldstrafe: number; punkte: number; position: number }

function formatGeld(value: number) {
  const digits = String(value)
  let builder = ''
  for (let index = 0; index < digits.length; index++) {
    if (index > 0 && (digits.length - index) % 3 === 0) builder += '.'
    builder += digits[index]
  }
  return builder
}

/** Kompakte Strafangabe, z. B. `30 Mon • 5.000$ • 3 Punkte`. */
export function strafeKurz(paragraph: LawParagraph) {
  const parts: string[] = []
  if (paragraph.haftMonate > 0) parts.push(paragraph.haftMonate + ' Mon')
  if (paragraph.geldstrafe > 0) parts.push(formatGeld(paragraph.geldstrafe) + '$')
  if (paragraph.punkte > 0) parts.push(paragraph.punkte + (paragraph.punkte === 1 ? ' Punkt' : ' Punkte'))
  return parts.length ? parts.join(' • ') : 'keine Strafe'
}

async function findLawBook(guildId: string, bookKey: string): Promise<LawBook | null> {
  return prisma.botLawBook.findUnique({ where: { guildId_bookKey: { guildId, bookKey } } })
}

async function listLawBooks(guildId: string): Promise<LawBook[]> {
  const rows = await prisma.botLawBook.findMany({ where: { guildId } })
  return rows.sort((a, b) => a.position - b.position || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
}

async function saveLawBook(book: LawBook, paragraphs: LawParagraph[]) {
  await prisma.$transaction([
    prisma.botLawParagraph.deleteMany({ where: { guildId: book.guildId, bookKey: book.bookKey } }),
    prisma.botLawBook.deleteMany({ where: { guildId: book.guildId, bookKey: book.bookKey } }),
    prisma.botLawBook.create({ data: book }),
    prisma.botLawParagraph.createMany({ data: paragraphs }),
  ])
}

async function deleteLawBook(guildId: string, bookKey: string) {
  const [, books] = await prisma.$transaction([
    prisma.botLawParagraph.deleteMany({ where: { guildId, bookKey } }),
    prisma.botLawBook.deleteMany({ where: { guildId, bookKey } }),
  ])
  return books.count > 0
}

async function listParagraphs(guildId: string, bookKey?: string): Promise<LawParagraph[]> {
  if (bookKey) return prisma.botLawParagraph.findMany({ where: { guildId, bookKey }, orderBy: { position: 'asc' } })
  return prisma.botLawParagraph.findMany({ where: { guildId }, orderBy: [{ bookKey: 'asc' }, { position: 'asc' }] })
}

async function findParagraph(guildId: string, bookKey: string, nummer: string): Promise<LawParagraph | null> {
  return prisma.botLawParagraph.findUnique({ where: { guildId_bookKey_nummer: { guildId, bookKey, nummer } } })
}

// ---------------------------------------------------------------- Suche (Java: LawBookSearch)

export const MAX_ENTRIES_PER_PAGE = 25
export const MAX_CHARS_PER_PAGE = 3000
export const MAX_RESULTS = 25
const MAX_LINE_NAME_LENGTH = 60

export function normalizeLaw(value: string | null | undefined) {
  return (value ?? '').replaceAll('ß', 'ss').replaceAll('ẞ', 'ss').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
}

function score(paragraph: LawParagraph, normalizedQuery: string) {
  if (!normalizedQuery.trim()) return 0
  if (normalizeLaw(paragraph.name).includes(normalizedQuery)) return 3
  if (normalizeLaw(paragraph.nummer).includes(normalizedQuery)) return 2
  if (normalizeLaw(paragraph.text).includes(normalizedQuery)) return 1
  return 0
}

export function searchParagraphs(candidates: LawParagraph[], query: string | null | undefined) {
  const normalizedQuery = normalizeLaw((query ?? '').trim())
  if (!normalizedQuery.trim()) return []
  return candidates
    .map((paragraph) => ({ paragraph, score: score(paragraph, normalizedQuery) }))
    .filter((scored) => scored.score > 0)
    .sort((a, b) => b.score - a.score || a.paragraph.position - b.paragraph.position)
    .slice(0, MAX_RESULTS)
    .map((scored) => scored.paragraph)
}

function truncateSafe(value: string | null | undefined, maxLength: number) {
  const safe = (value ?? '').replaceAll('`', "'").replaceAll('\n', ' ')
  return safe.length <= maxLength ? safe : safe.substring(0, maxLength - 1) + '…'
}

export function paragraphLine(paragraph: LawParagraph) {
  return '`' + paragraph.nummer + '` **' + truncateSafe(paragraph.name, MAX_LINE_NAME_LENGTH) + '** • `' + strafeKurz(paragraph) + '`'
}

export function paginate(paragraphs: LawParagraph[]): LawParagraph[][] {
  if (paragraphs.length === 0) return [[]]
  const pages: LawParagraph[][] = []
  let page: LawParagraph[] = []
  let chars = 0
  for (const paragraph of paragraphs) {
    const lineLength = paragraphLine(paragraph).length + 1
    if (page.length >= MAX_ENTRIES_PER_PAGE || (page.length && chars + lineLength > MAX_CHARS_PER_PAGE)) {
      pages.push(page)
      page = []
      chars = 0
    }
    page.push(paragraph)
    chars += lineLength
  }
  pages.push(page)
  return pages
}

// ---------------------------------------------------------------- JSON (Java: LawBookJson)

export const MAX_UPLOAD_BYTES = 1_048_576
export const DEFAULT_COLOR = 0x8b5cf6
const MAX_CUSTOM_ID_LENGTH = 100
const LONGEST_CUSTOM_ID_PREFIX = 'lawbook:para:'

export function lawSlug(raw: string | null | undefined) {
  const normalized = normalizeLaw(raw).replace(/[^a-z0-9-]/g, '-').replace(/-+/g, '-').replace(/^-+|-+$/g, '')
  if (!normalized.trim()) throw new UserError('Das Feld `key` ergibt keinen gültigen Namen.')
  return normalized.length > 64 ? normalized.substring(0, 64).replace(/-+$/, '') : normalized
}

type JsonObject = Record<string, unknown>

function optionalString(object: JsonObject, field: string) {
  const value = object[field]
  if (value === undefined || value === null) return ''
  if (typeof value === 'object') throw new UserError('Die Datei enthält kein gültiges JSON.')
  return String(value).trim()
}

function requiredString(object: JsonObject, field: string) {
  const value = optionalString(object, field)
  if (!value) throw new UserError('Das Pflichtfeld `' + field + '` fehlt oder ist leer.')
  return value
}

function nonNegativeInt(object: JsonObject, field: string, nummer: string) {
  const value = object[field]
  if (value === undefined || value === null) return 0
  if (typeof value !== 'number' || !Number.isInteger(value) || Math.abs(value) > 2_147_483_647) {
    throw new UserError('`' + field + '` bei `' + nummer + '` ist keine ganze Zahl.')
  }
  if (value < 0) throw new UserError('`' + field + '` bei `' + nummer + '` darf nicht negativ sein.')
  return value
}

function parseColor(value: string) {
  if (!value) return DEFAULT_COLOR
  if (!/^#?[0-9a-fA-F]{6}$/.test(value)) throw new UserError('Das Feld `farbe` ist kein Hex-Wert wie `#8B5CF6`.')
  return Number.parseInt(value.replace('#', ''), 16) & 0xffffff
}

export function parseLawBook(json: string, guildId: string) {
  let root: unknown
  try {
    if (!json || !json.trim()) throw new Error('leer')
    root = JSON.parse(json)
  } catch {
    throw new UserError('Die Datei enthält kein gültiges JSON.')
  }
  if (!root || typeof root !== 'object' || Array.isArray(root)) throw new UserError('Die JSON-Datei muss ein Objekt enthalten.')
  const object = root as JsonObject
  const bookKey = lawSlug(requiredString(object, 'key'))
  const book: LawBook = {
    guildId,
    bookKey,
    name: requiredString(object, 'name'),
    beschreibung: optionalString(object, 'beschreibung'),
    farbe: parseColor(optionalString(object, 'farbe')),
    position: 0,
  }
  const array = object.paragraphen
  if (!Array.isArray(array) || array.length === 0) throw new UserError('Das Feld `paragraphen` fehlt oder ist leer.')
  const seen = new Set<string>()
  const paragraphs = array.map((item, index): LawParagraph => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) throw new UserError(`Eintrag ${index + 1} in \`paragraphen\` ist kein Objekt.`)
    const entry = item as JsonObject
    const nummer = requiredString(entry, 'nummer')
    if (seen.has(nummer)) throw new UserError('Die Nummer `' + nummer + '` kommt mehrfach vor.')
    seen.add(nummer)
    if (LONGEST_CUSTOM_ID_PREFIX.length + bookKey.length + 1 + nummer.length > MAX_CUSTOM_ID_LENGTH) {
      throw new UserError('Die Nummer `' + nummer + '` ist zusammen mit dem Buch-Key zu lang für einen Discord-Button.')
    }
    return {
      guildId,
      bookKey,
      nummer,
      name: requiredString(entry, 'name'),
      text: optionalString(entry, 'text'),
      haftMonate: nonNegativeInt(entry, 'haftMonate', nummer),
      geldstrafe: nonNegativeInt(entry, 'geldstrafe', nummer),
      punkte: nonNegativeInt(entry, 'punkte', nummer),
      position: index,
    }
  })
  return { book, paragraphs }
}

export function serializeLawBook(book: LawBook, paragraphs: LawParagraph[]) {
  return JSON.stringify({
    key: book.bookKey,
    name: book.name,
    beschreibung: book.beschreibung,
    farbe: '#' + book.farbe.toString(16).toUpperCase().padStart(6, '0'),
    paragraphen: paragraphs.map((paragraph) => ({
      nummer: paragraph.nummer,
      name: paragraph.name,
      text: paragraph.text,
      haftMonate: paragraph.haftMonate,
      geldstrafe: paragraph.geldstrafe,
      punkte: paragraph.punkte,
    })),
  }, null, 2)
}

// ---------------------------------------------------------------- Panels (Java: LawBookPanelFactory)

export const BUTTON_SEARCH = 'lawbook:search'
export const BUTTON_OVERVIEW = 'lawbook:overview'
export const MODAL_SEARCH = 'lawbook:searchmodal'
export const INPUT_QUERY = 'query'
export const BUTTON_BOOK_PREFIX = 'lawbook:book:'
export const SELECT_BOOK_MENU = 'lawbook:bookmenu'
export const SELECT_BOOK_PREFIX = 'lawbook:select:'
export const SELECT_SEARCH = 'lawbook:searchselect'
const MAX_DETAIL_TEXT_LENGTH = 1500
const MAX_BUTTONS = 25
const MAX_OPTIONS = 25

function truncate(value: string | null | undefined, maxLength: number) {
  const safe = value ?? ''
  return safe.length <= maxLength ? safe : safe.substring(0, maxLength - 1) + '…'
}

/** Container mit Akzentfarbe (JDA: Container#withAccentColor). */
function colored(children: ApiComponent[], color: number) {
  return container(children, 'DEFAULT', color)
}

export function lawPanel(config: BotConfig) {
  return colored([
    textDisplay(`${heading(config, 'shield', 'Strafbuch', null)}\n\nDurchsuche alle Gesetzbücher nach Nummer, Name oder Wortlaut,\noder blättere durch die vollständige Übersicht.\n`),
    divider(),
    actionRow(Buttons.primary(BUTTON_SEARCH, 'Suche', config.emojis.emoji('question')), Buttons.secondary(BUTTON_OVERVIEW, 'Übersicht', config.emojis.emoji('document'))),
  ], DEFAULT_COLOR)
}

function overview(config: BotConfig, books: LawBook[]) {
  if (books.length === 0) return systemContainer(config, title(config, 'shield', 'Strafbuch', 'Übersicht'), '`keine Gesetzbücher hinterlegt`')
  const children: ApiComponent[] = [textDisplay(heading(config, 'shield', 'Gesetzbücher', books.length + ' Bücher')), divider()]
  if (books.length > MAX_BUTTONS) {
    children.push(textDisplay(books.length > MAX_OPTIONS
      ? `-# Nur die ersten ${MAX_OPTIONS} Bücher sind hier wählbar. Nutze \`/gesetz suche\` für die übrigen ${books.length - MAX_OPTIONS}.`
      : '-# Zu viele Bücher für Buttons — wähle eines aus der Liste.'))
    children.push(actionRow(stringSelect(SELECT_BOOK_MENU, books.slice(0, MAX_OPTIONS).map((book) => selectOption(truncate(book.name, 100), book.bookKey)), { placeholder: 'Gesetzbuch auswählen' })))
    return colored(children, DEFAULT_COLOR)
  }
  const buttons = books.map((book) => Buttons.secondary(BUTTON_BOOK_PREFIX + book.bookKey + ':0', truncate(book.name, 80)))
  for (let index = 0; index < buttons.length; index += 5) children.push(actionRow(...buttons.slice(index, index + 5)))
  return colored(children, DEFAULT_COLOR)
}

function paragraphMenu(customId: string, page: LawParagraph[]) {
  return stringSelect(customId, page.map((paragraph) => selectOption(truncate(paragraph.nummer + ' ' + paragraph.name, 100), paragraph.nummer, truncate(strafeKurz(paragraph), 100))), { placeholder: 'Paragraph auswählen für Details' })
}

function bookPage(config: BotConfig, book: LawBook, all: LawParagraph[], pageIndex: number) {
  const pages = paginate(all)
  const safeIndex = Math.max(0, Math.min(pageIndex, pages.length - 1))
  const page = pages[safeIndex]
  let body = heading(config, 'shield', book.name, all.length + ' Paragraphen')
  if (book.beschreibung.trim()) body += '\n-# ' + truncate(book.beschreibung, 200)
  if (pages.length > 1) body += '\n-# Seite ' + (safeIndex + 1) + ' von ' + pages.length
  const children: ApiComponent[] = [textDisplay(body), divider()]
  if (page.length === 0) {
    children.push(textDisplay('`dieses Gesetzbuch hat keine Paragraphen`'), actionRow(Buttons.secondary(BUTTON_OVERVIEW, 'Zur Übersicht')))
    return colored(children, book.farbe)
  }
  children.push(textDisplay(page.map(paragraphLine).join('\n').trim()))
  children.push(actionRow(paragraphMenu(SELECT_BOOK_PREFIX + book.bookKey + ':' + safeIndex, page)))
  const navigation: Button[] = []
  if (pages.length > 1) {
    navigation.push(disabled(Buttons.secondary(BUTTON_BOOK_PREFIX + book.bookKey + ':' + (safeIndex - 1), 'Zurück'), safeIndex === 0))
    navigation.push(disabled(Buttons.secondary(BUTTON_BOOK_PREFIX + book.bookKey + ':' + (safeIndex + 1), 'Weiter'), safeIndex === pages.length - 1))
  }
  navigation.push(Buttons.primary(BUTTON_OVERVIEW, 'Zur Übersicht'))
  children.push(actionRow(...navigation))
  return colored(children, book.farbe)
}

function paragraphDetail(config: BotConfig, book: LawBook, paragraph: LawParagraph) {
  const text = paragraph.text.trim() ? truncate(paragraph.text, MAX_DETAIL_TEXT_LENGTH) : '`kein Gesetzestext hinterlegt`'
  return colored([
    textDisplay(`${heading(config, 'shield', paragraph.nummer + ' ' + paragraph.name, null)}\n\n${text}\n\n`
      + `**Haft:** \`${paragraph.haftMonate > 0 ? paragraph.haftMonate + ' Monate' : 'keine'}\`\n`
      + `**Geldstrafe:** \`${paragraph.geldstrafe > 0 ? paragraph.geldstrafe + '$' : 'keine'}\`\n`
      + `**Punkte:** \`${paragraph.punkte > 0 ? paragraph.punkte : 'keine'}\`\n`
      + `-# aus ${book.name}\n`),
    divider(),
    actionRow(Buttons.secondary(BUTTON_BOOK_PREFIX + book.bookKey + ':0', 'Zum Gesetzbuch'), Buttons.primary(BUTTON_OVERVIEW, 'Zur Übersicht')),
  ], book.farbe)
}

function searchResults(config: BotConfig, query: string, hits: LawParagraph[], booksByKey: Map<string, LawBook>) {
  if (hits.length === 0) return systemContainer(config, title(config, 'question', 'Suche', truncate(query, 40)), '`keine Treffer`')
  const bookName = (paragraph: LawParagraph) => booksByKey.get(paragraph.bookKey)?.name ?? paragraph.bookKey
  const lines = hits.map((paragraph) => paragraphLine(paragraph) + ' -# ' + bookName(paragraph)).join('\n')
  const options = hits.map((paragraph) => selectOption(
    truncate(paragraph.nummer + ' ' + paragraph.name, 100),
    paragraph.bookKey + '|' + paragraph.nummer,
    truncate(bookName(paragraph) + ' • ' + strafeKurz(paragraph), 100),
  ))
  return colored([
    textDisplay(`${heading(config, 'question', 'Suche', truncate(query, 40))}\n-# ${hits.length} Treffer`),
    divider(),
    textDisplay(lines.trim()),
    actionRow(stringSelect(SELECT_SEARCH, options, { placeholder: 'Paragraph auswählen für Details' })),
  ], DEFAULT_COLOR)
}

// ---------------------------------------------------------------- Modul

export class LawBookModule extends BotModule {
  static commandData(): SlashCommand[] {
    const buch = opt.string('buch', 'Key des Gesetzbuchs, z. B. stgb', true, { min_length: 1, max_length: 64 })
    return [
      slash('strafbuch', '⚖️ Gesetzbücher verwalten', [
        sub('import', 'Gesetzbuch aus JSON importieren', [opt.attachment('datei', 'JSON-Datei des Gesetzbuchs', true)]),
        sub('export', 'Gesetzbuch als JSON exportieren', [buch]),
        sub('delete', 'Gesetzbuch löschen', [buch]),
        sub('list', 'Gespeicherte Gesetzbücher anzeigen'),
        sub('panel', 'Strafbuch-Panel in diesem Kanal posten'),
      ]),
      slash('gesetz', '⚖️ Paragraphen durchsuchen', [
        sub('suche', 'Paragraph suchen', [opt.string('begriff', 'Nummer, Name oder Wortlaut', true, { min_length: 1, max_length: 200, autocomplete: true })]),
      ]),
    ]
  }

  async onSlashCommand(interaction: Interaction) {
    const name = interaction.name
    if (name !== 'strafbuch' && name !== 'gesetz') return
    const config = this.config()
    if (!interaction.isFromGuild()) {
      await this.reply(interaction, error(config, 'Dieser Command funktioniert nur auf einem Server.'))
      return
    }
    try {
      if (name === 'gesetz') {
        await this.searchCommand(interaction)
        return
      }
      if (!canManage(this.client, interaction.member, config)) {
        await this.reply(interaction, error(config, config.emojis.markdown('warning') + ' • Dir fehlt die Berechtigung für Gesetzbücher.'))
        return
      }
      switch (interaction.subcommandName) {
        case 'import': await this.importBook(interaction); break
        case 'export': await this.exportBook(interaction); break
        case 'delete': await this.deleteBook(interaction); break
        case 'list': await this.listBooks(interaction); break
        case 'panel':
          this.client.sendMessage(interaction.channelId, { components: [lawPanel(config)], componentsV2: true }).catch((err) => this.log.warn('Panel konnte nicht gepostet werden.', err))
          await this.reply(interaction, success(config, 'Panel wurde gepostet.'))
          break
      }
    } catch (exception) {
      if (exception instanceof UserError) {
        await this.reply(interaction, error(config, exception.message))
        return
      }
      this.log.error('Strafbuch-Command konnte nicht verarbeitet werden.', exception)
      await this.reply(interaction, error(config, 'Unerwarteter Fehler beim Ausführen des Commands.'))
    }
  }

  async onButton(interaction: Interaction) {
    const id = interaction.customId
    if (!id.startsWith('lawbook:') || !interaction.isFromGuild()) return
    const config = this.config()
    try {
      if (id === BUTTON_SEARCH) {
        await interaction.replyModal(modal(MODAL_SEARCH, 'Strafbuch durchsuchen', [
          label('Suchbegriff', textInput(INPUT_QUERY, TextInputStyle.SHORT, { placeholder: 'Nummer, Name oder Wortlaut', required: true, min: 1, max: 200 })),
        ]))
        return
      }
      if (id === BUTTON_OVERVIEW) {
        await this.reply(interaction, overview(config, await listLawBooks(interaction.guildId!)))
        return
      }
      if (id.startsWith(BUTTON_BOOK_PREFIX)) {
        const rest = id.substring(BUTTON_BOOK_PREFIX.length)
        const separator = rest.lastIndexOf(':')
        await this.showBookPage(interaction, rest.substring(0, separator), Number.parseInt(rest.substring(separator + 1), 10))
      }
    } catch (exception) {
      this.log.error('Strafbuch-Button konnte nicht verarbeitet werden.', exception)
      await this.reply(interaction, error(config, 'Unerwarteter Fehler bei dieser Aktion.'))
    }
  }

  async onStringSelect(interaction: Interaction) {
    const id = interaction.customId
    if (!id.startsWith('lawbook:') || !interaction.isFromGuild()) return
    const config = this.config()
    try {
      const value = interaction.values[0]
      if (id === SELECT_SEARCH) {
        const separator = value.indexOf('|')
        await this.showParagraph(interaction, value.substring(0, separator), value.substring(separator + 1))
        return
      }
      if (id === SELECT_BOOK_MENU) {
        await this.showBookPage(interaction, value, 0)
        return
      }
      if (id.startsWith(SELECT_BOOK_PREFIX)) {
        const rest = id.substring(SELECT_BOOK_PREFIX.length)
        await this.showParagraph(interaction, rest.substring(0, rest.lastIndexOf(':')), value)
      }
    } catch (exception) {
      this.log.error('Strafbuch-Auswahl konnte nicht verarbeitet werden.', exception)
      await this.reply(interaction, error(config, 'Unerwarteter Fehler bei dieser Auswahl.'))
    }
  }

  async onModal(interaction: Interaction) {
    if (interaction.customId !== MODAL_SEARCH || !interaction.isFromGuild()) return
    const config = this.config()
    try {
      const query = interaction.getValue(INPUT_QUERY)?.getAsString() ?? ''
      await this.reply(interaction, await this.searchContainer(config, interaction.guildId!, query))
    } catch (exception) {
      this.log.error('Strafbuch-Suche konnte nicht verarbeitet werden.', exception)
      await this.reply(interaction, error(config, 'Unerwarteter Fehler bei der Suche.'))
    }
  }

  async onAutocomplete(interaction: Interaction) {
    if (interaction.name !== 'gesetz' || !interaction.isFromGuild()) return
    try {
      const booksByKey = await this.booksByKey(interaction.guildId!)
      const hits = searchParagraphs(await listParagraphs(interaction.guildId!), interaction.getFocusedOption().value)
      const result = hits
        .filter((paragraph) => (paragraph.bookKey + '|' + paragraph.nummer).length <= 100)
        .slice(0, 25)
        .map((paragraph) => ({
          name: truncate(`${paragraph.nummer} · ${paragraph.name} (${booksByKey.get(paragraph.bookKey)?.name ?? paragraph.bookKey})`, 100),
          value: paragraph.bookKey + '|' + paragraph.nummer,
        }))
      await interaction.replyChoices(result)
    } catch (exception) {
      this.log.warn('Autocomplete für /gesetz fehlgeschlagen.', exception)
      await interaction.replyChoices([]).catch(() => undefined)
    }
  }

  private async searchCommand(interaction: Interaction) {
    const config = this.config()
    const raw = interaction.getOption('begriff')!.getAsString()
    const guildId = interaction.guildId!
    // Autocomplete-Vorschlag: "<bookKey>|<nummer>".
    const separator = raw.indexOf('|')
    if (separator > 0) {
      const book = await findLawBook(guildId, raw.substring(0, separator))
      const paragraph = await findParagraph(guildId, raw.substring(0, separator), raw.substring(separator + 1))
      if (book && paragraph) {
        await this.reply(interaction, paragraphDetail(config, book, paragraph))
        return
      }
    }
    await this.reply(interaction, await this.searchContainer(config, guildId, raw))
  }

  private async searchContainer(config: BotConfig, guildId: string, query: string) {
    return searchResults(config, query, searchParagraphs(await listParagraphs(guildId), query), await this.booksByKey(guildId))
  }

  private async showBookPage(interaction: Interaction, bookKey: string, page: number) {
    const config = this.config()
    const book = await findLawBook(interaction.guildId!, bookKey)
    if (!book) {
      await this.reply(interaction, error(config, 'Dieses Gesetzbuch existiert nicht mehr.'))
      return
    }
    await this.reply(interaction, bookPage(config, book, await listParagraphs(interaction.guildId!, bookKey), page))
  }

  private async showParagraph(interaction: Interaction, bookKey: string, nummer: string) {
    const config = this.config()
    const book = await findLawBook(interaction.guildId!, bookKey)
    const paragraph = await findParagraph(interaction.guildId!, bookKey, nummer)
    if (!book || !paragraph) {
      await this.reply(interaction, error(config, 'Dieser Paragraph existiert nicht mehr.'))
      return
    }
    await this.reply(interaction, paragraphDetail(config, book, paragraph))
  }

  private async importBook(interaction: Interaction) {
    const attachment = interaction.getOption('datei')!.getAsAttachment()
    if (attachment.size > MAX_UPLOAD_BYTES) throw new UserError('Die Datei ist größer als 1 MB.')
    const config = this.config()
    const guildId = interaction.guildId!
    await interaction.deferReply(true)
    const followUp = (component: ApiComponent) => interaction.getHook().sendMessage({ components: [component], componentsV2: true }, true).catch(() => undefined)
    let data: Buffer
    try {
      data = await this.client.rest.download(attachment.proxy_url || attachment.url)
    } catch (err) {
      this.log.error('Gesetzbuch-Datei konnte nicht geladen werden.', err)
      await followUp(error(config, 'Die Datei konnte nicht geladen werden.'))
      return
    }
    try {
      const parsed = parseLawBook(data.toString('utf8'), guildId)
      await saveLawBook(parsed.book, parsed.paragraphs)
      await followUp(success(config, `Gesetzbuch \`${parsed.book.name}\` importiert — ${parsed.paragraphs.length} Paragraphen.`))
    } catch (exception) {
      if (exception instanceof UserError) {
        await followUp(error(config, exception.message))
        return
      }
      this.log.error('Gesetzbuch-Import fehlgeschlagen.', exception)
      await followUp(error(config, 'Der Import ist fehlgeschlagen.'))
    }
  }

  private async exportBook(interaction: Interaction) {
    const guildId = interaction.guildId!
    const bookKey = lawSlug(interaction.getOption('buch')?.getAsString().trim())
    const book = await findLawBook(guildId, bookKey)
    if (!book) throw new UserError('Dieses Gesetzbuch wurde nicht gefunden.')
    const json = serializeLawBook(book, await listParagraphs(guildId, bookKey))
    await interaction.reply({ files: [{ name: bookKey + '.json', data: Buffer.from(json, 'utf8'), contentType: 'application/json' }] }, true)
  }

  private async deleteBook(interaction: Interaction) {
    const config = this.config()
    const bookKey = lawSlug(interaction.getOption('buch')?.getAsString().trim())
    const deleted = await deleteLawBook(interaction.guildId!, bookKey)
    await this.reply(interaction, deleted
      ? success(config, 'Gesetzbuch `' + bookKey + '` wurde gelöscht.')
      : error(config, 'Dieses Gesetzbuch wurde nicht gefunden.'))
  }

  private async listBooks(interaction: Interaction) {
    const config = this.config()
    const books = await listLawBooks(interaction.guildId!)
    if (books.length === 0) {
      await this.reply(interaction, systemContainer(config, title(config, 'shield', 'Strafbuch', 'Liste'), '`keine Gesetzbücher hinterlegt`'))
      return
    }
    let body = ''
    for (const book of books) {
      const count = await prisma.botLawParagraph.count({ where: { guildId: book.guildId, bookKey: book.bookKey } })
      body += '- `' + book.bookKey + '` ' + book.name + ' • `' + count + ' Paragraphen`\n'
    }
    await this.reply(interaction, systemContainer(config, title(config, 'shield', 'Strafbuch', 'Liste'), body.trim()))
  }

  private async booksByKey(guildId: string) {
    return new Map((await listLawBooks(guildId)).map((book) => [book.bookKey, book]))
  }
}
