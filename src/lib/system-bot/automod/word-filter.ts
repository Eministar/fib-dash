/**
 * Wortfilter mit Umgehungsschutz (Java: WordFilter). Nachrichten werden auf eine
 * Vergleichsform reduziert, damit N1GG3R, kyrillische Zwillingsbuchstaben oder gedehnte
 * Schreibweisen genauso erkannt werden. Gesucht wird normalisiert (wortgrenzen-respektierend),
 * in Serien auseinandergerissener Kurz-Tokens und über genau eine geklebte Wortgrenze.
 */

export const MIN_TERM_LENGTH = 3
export const IN_WORD_MIN_LENGTH = 4
export const GLUE_MIN_LENGTH = 6
const SCATTER_MAX_TOKEN_LENGTH = 2
const SCATTER_MIN_RUN = 3

const DIGRAPHS: [string, string][] = [
  ['ß', 'ss'], ['()', 'o'], ['[]', 'o'], ['|_|', 'u'], ['\\/', 'v'], ['|<', 'k'], ['|>', 'p'], ['/-\\', 'a'],
]

const SYMBOL_LOOKALIKES: Record<string, string> = {
  '0': 'o', '1': 'i', '2': 'z', '3': 'e', '4': 'a', '5': 's', '6': 'g', '7': 't', '8': 'b', '9': 'g',
  '@': 'a', '$': 's', '!': 'i', '|': 'i', '¡': 'i', '£': 'e', '€': 'e', '+': 't', '¥': 'y',
}

const LETTER_LOOKALIKES: Record<string, string> = {
  'µ': 'u',
  // Kyrillisch
  'а': 'a', 'в': 'b', 'с': 'c', 'е': 'e', 'н': 'h', 'і': 'i', 'ј': 'j', 'к': 'k', 'м': 'm', 'о': 'o',
  'р': 'p', 'ѕ': 's', 'т': 't', 'у': 'y', 'х': 'x', 'г': 'r',
  // Griechisch
  'α': 'a', 'β': 'b', 'γ': 'y', 'ε': 'e', 'ζ': 'z', 'η': 'n', 'ι': 'i', 'κ': 'k', 'ν': 'v', 'ο': 'o',
  'ρ': 'p', 'σ': 'o', 'μ': 'u', 'τ': 't', 'υ': 'u', 'χ': 'x',
}

const isLetter = (char: string) => /\p{L}/u.test(char)

function toLetter(char: string): string {
  if (char >= 'a' && char <= 'z') return char
  return (isLetter(char) ? LETTER_LOOKALIKES[char] : SYMBOL_LOOKALIKES[char]) ?? ''
}

function letterFollows(text: string, from: number) {
  for (let index = from; index < text.length; index++) {
    const char = text[index]
    if (isLetter(char)) return toLetter(char) !== ''
    if (toLetter(char) === '') return false
  }
  return false
}

/** Reduziert Text auf a-z, übersetzt Ersatzschreibweisen und trennt Wörter durch ein Leerzeichen. */
export function normalizeWords(text: string | null | undefined): string {
  if (!text || !text.trim()) return ''
  let lowered = text.toLowerCase()
  for (const [from, to] of DIGRAPHS) lowered = lowered.replaceAll(from, to)
  const stripped = lowered.normalize('NFKD').replace(/\p{M}+/gu, '')
  let builder = ''
  let pendingSpace = false
  for (let index = 0; index < stripped.length; index++) {
    const raw = stripped[index]
    const letter = toLetter(raw)
    if (!letter || (!isLetter(raw) && !letterFollows(stripped, index + 1))) {
      pendingSpace = builder.length > 0
      continue
    }
    if (pendingSpace) {
      builder += ' '
      pendingSpace = false
    }
    builder += letter
  }
  return builder
}

export function condense(text: string) {
  return normalizeWords(text).replaceAll(' ', '')
}

function letters(normalized: string) {
  let regex = ''
  for (const char of normalized) regex += char === ' ' ? '\\s*' : char + '+'
  return regex
}

type Term = { original: string; pattern: RegExp; searchGlued: boolean }

function buildTerm(raw: string | null | undefined): Term | null {
  if (!raw || !raw.trim()) return null
  const normalized = normalizeWords(raw)
  const lettersOnly = normalized.replaceAll(' ', '')
  if (lettersOnly.length < MIN_TERM_LENGTH) return null
  const multiWord = normalized.includes(' ')
  const wholeWordOnly = !multiWord && lettersOnly.length < IN_WORD_MIN_LENGTH
  let regex = ''
  if (wholeWordOnly) regex += '(?<![a-z])'
  regex += letters(normalized)
  if (wholeWordOnly || multiWord) regex += '(?![a-z])'
  return { original: raw.trim(), pattern: new RegExp(regex), searchGlued: !multiWord && lettersOnly.length >= GLUE_MIN_LENGTH }
}

const termMatches = (term: Term, haystack: string) => haystack.length > 0 && term.pattern.test(haystack)

function tokens(normalized: string) {
  return normalized.split(' ').filter(Boolean)
}

function joinScatterRuns(list: string[]) {
  const result: string[] = []
  let run = ''
  let runLength = 0
  const flush = () => {
    if (runLength >= SCATTER_MIN_RUN) result.push(run)
    run = ''
    runLength = 0
  }
  for (const token of list) {
    if (token.length <= SCATTER_MAX_TOKEN_LENGTH) {
      run += token
      runLength++
      continue
    }
    flush()
  }
  flush()
  return result.join(' ')
}

function joinNeighbours(list: string[]) {
  if (list.length < 2) return ''
  const result: string[] = []
  for (let index = 0; index + 1 < list.length; index++) result.push(list[index] + list[index + 1])
  return result.join(' ')
}

export class WordFilter {
  private constructor(private readonly terms: Term[], private readonly whitelist: RegExp[]) {}

  static of(rawTerms: Iterable<string>, rawWhitelist: Iterable<string>) {
    const whitelist: RegExp[] = []
    for (const word of rawWhitelist) {
      const normalized = normalizeWords(word)
      if (normalized.replaceAll(' ', '').length >= MIN_TERM_LENGTH) whitelist.push(new RegExp(letters(normalized), 'g'))
    }
    const terms: Term[] = []
    for (const word of rawTerms) {
      const term = buildTerm(word)
      if (term) terms.push(term)
    }
    return new WordFilter(terms, whitelist)
  }

  static empty() {
    return new WordFilter([], [])
  }

  get size() {
    return this.terms.length
  }

  /** Erster passender Begriff in Originalschreibweise oder null. */
  firstMatch(text: string): string | null {
    if (this.terms.length === 0) return null
    let normalized = normalizeWords(text)
    for (const pattern of this.whitelist) normalized = normalized.replace(pattern, ' ')
    if (!normalized.trim()) return null
    const list = tokens(normalized)
    const scattered = joinScatterRuns(list)
    const glued = joinNeighbours(list)
    for (const term of this.terms) {
      if (termMatches(term, normalized) || termMatches(term, scattered)) return term.original
      if (term.searchGlued && termMatches(term, glued)) return term.original
    }
    return null
  }

  matches(text: string) {
    return this.firstMatch(text) !== null
  }
}

// ---------------------------------------------------------------------------
// Mitgelieferte Wortlisten (Java: AutoModWords)
// ---------------------------------------------------------------------------

export const SLURS = [
  'nigg', 'niga', 'nignog', 'neger', 'negger', 'negro', 'kanak', 'schlitzauge', 'reisfresser', 'kameltreiber',
  'zigeuner', 'kaffer', 'kaffir', 'chink', 'gook', 'wetback', 'judensau', 'judenschwein', 'untermensch',
  'rassenschande', 'sieg heil', 'heil hitler', 'schwuchtel', 'faggot', 'fagg', 'homofotze', 'transenschwein',
  'spast', 'spacko', 'mongo', 'retard', 'krüppel',
]

export const INSULTS = [
  'hurensohn', 'hurentochter', 'wichser', 'fotze', 'missgeburt', 'arschloch', 'arschficker', 'schwanzlutscher',
  'hurenkind', 'drecksbastard', 'spermaeimer', 'bastard', 'vollidiot', 'vollspast', 'kys', 'kill yourself',
  'bring dich um', 'häng dich auf',
]

/** Harmlose Wörter, die einen Stamm der Listen enthalten (z. B. Mongolei → mongo). */
export const DEFAULT_WHITELIST = [
  'mongol', 'mongodb', 'mongoose', 'spastik', 'spastisch', 'fagott', 'negroni', 'montenegro', 'nigeria',
  'kaffee', 'retardier', 'retardtablette', 'retardkapsel', 'retardform', 'verkruppel',
]
