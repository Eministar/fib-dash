/**
 * Daten aus dem MDT von Nero-V (Mirror api.rubendev.de). Reine Logik ohne
 * Netzwerk und Datenbank: Typen, Abgleich mit dem Personenregister, Übernahme
 * einer MDT-Akte. Der Abruf liegt in `mdt-server.ts`.
 */
import type { FibPayload } from '@/lib/investigations/fib-code'

export type MdtRef = { identifier: string | null; name: string | null; censored?: boolean }
export type MdtTotals = { offenses: number; fine: number; jail_time: number }
export type MdtOffense = { id: number; name: string; paragraph: string | null; fine: number; jail_time: number }

export type MdtProfile = {
  identifier: string
  name: string | null
  firstname: string | null
  lastname: string | null
  dateofbirth: string | null
  sex: string | null
  height: number | null
  job: { name: string; label: string | null; grade_label: string | null; department: string | null; off_duty: boolean } | null
  badge_number: string | null
  online: boolean
  active_warrants: number | null
}

export type MdtVehicle = {
  plate: string
  model: string | null
  model_label: string | null
  type: string | null
  stored: boolean | null
  owner: MdtRef | null
  wanted: { active: boolean; status: string; reason: string | null } | null
}

export type MdtWarrant = {
  id: number
  person: MdtRef | null
  type: string
  status: string
  active: boolean
  priority: string
  description: string | null
  created_by: MdtRef | null
  created_at: string
}

export type MdtCase = {
  id: number
  title: string | null
  department: string
  status: string | null
  finalized: boolean
  is_test: boolean
  incident: { date: string | null; time: string | null; postal_code: string | null }
  affiliation: string | null
  created_by: MdtRef | null
  created_at: string
  updated_at: string | null
  criminals: (MdtRef & { totals: MdtTotals; offenses?: MdtOffense[] })[]
  civilians: MdtRef[]
  officers: MdtRef[]
  trainers: MdtRef[]
  totals: MdtTotals
}

export type MdtCaseFull = MdtCase & {
  vehicles: { plate: string; model: string | null; model_label: string | null; owner: MdtRef | null }[]
  items: { id: number; item: string; label: string | null; amount: number; returned: boolean }[]
  evidence: { id: number; url: string; description: string | null; street: string | null; taken_at: string | null; added_by: MdtRef | null }[]
  linked_cases: { id: number; title: string | null }[]
  warrants: { id: number; type: string; status: string; priority: string; person: MdtRef | null }[]
}

/** `null` in einer Liste heißt: Der Schlüssel darf den Bereich nicht lesen oder das MDT war nicht erreichbar. */
export type MdtProfileFull = MdtProfile & {
  security_level?: number
  units?: string[]
  vehicles: MdtVehicle[] | null
  warrants: MdtWarrant[] | null
  cases: { as_criminal: MdtCase[]; as_officer: MdtCase[]; as_trainer: MdtCase[] } | null
  offenses: (MdtOffense & { times: number; last_at: string | null })[] | null
  totals: MdtTotals | null
  licenses: { type: string; label: string | null; blocked: boolean | null }[] | null
  license_actions: { id: number; license: string; license_label: string | null; action: string; reason: string; active: boolean; created_at: string | null; expires_at: string | null }[] | null
  notes: { id: number; note: string; author: MdtRef | null; created_at: string }[] | null
  confiscations: { id: number; label: string; amount: number; outcome: string; serial: string | null; officer: MdtRef | null; created_at: string }[] | null
}

/** Antwort der Personenakte. */
export type MdtPersonFile = {
  configured: boolean
  profile: MdtProfileFull | null
  /** Nur Kurzdaten aus dem Bestand, weil das MDT gerade nicht antwortet. */
  partial: boolean
  /** Das MDT ist nicht erreichbar, die Antwort ist eine ältere Kopie. */
  stale: boolean
  /** Zugeordnet über die Kennung oder nur über den eindeutigen Namen. */
  matchedBy: 'identifier' | 'name' | null
  personId: string | null
  error?: string
}

/** Zeile im Personenregister: MDT-Person, FIB-Personenakte oder beides. */
export type DirectoryPerson = {
  key: string
  personId: string | null
  personNumber: string | null
  identifier: string | null
  inMdt: boolean
  firstName: string
  lastName: string
  alias: string | null
  dateOfBirth: string | null
  occupation: string | null
  organization: string | null
  online: boolean
  activeWarrants: number
  wanted: boolean
  dangerous: boolean
  photoId: string | null
  photoUrl: string | null
  photoCrop: { x: number; y: number; zoom: number } | null
  investigations: number
}

export type PersonDirectory = { configured: boolean; error: string | null; total: number; items: DirectoryPerson[] }

export type LocalPerson = {
  id: string
  personNumber: string
  identifier: string | null
  firstName: string
  lastName: string
  alias: string | null
  dateOfBirth: string | null
  occupation: string | null
  organization: string | null
  wanted: boolean
  dangerous: boolean
  photoId: string | null
  photoUrl: string | null
  photoCrop: { x: number; y: number; zoom: number } | null
  investigations: number
}

export function isMdtIdentifier(value: unknown): value is string {
  return typeof value === 'string' && /^(?=.*\w)[\w:.-]{3,100}$/.test(value)
}

/** Vergleichsform: Kleinschreibung, ohne Akzente, einfache Leerzeichen. */
export function normalizeName(value: string | null | undefined) {
  return (value ?? '').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim()
}

const compactPlate = (plate: string) => plate.replace(/\s+/g, '').toLowerCase()

/** Zeile für eine MDT-Akte in unseren Listen. */
export type MdtCaseRow = Pick<MdtCase, 'id' | 'title' | 'status' | 'finalized' | 'created_at'> & { families: string[] }
export type CaseDirectory = { configured: boolean; error: string | null; items: MdtCaseRow[] }

// Freitext der Beamten: Zivilisten, leere Angaben und Behörden sind keine Familie.
const NO_FAMILY = /^(zivi(l(ist(en|in)?|person(en)?)?)?|privat|arbeitslos|unbekannt|unbk|keine?|nichts|nix|none|na|nein|lspd|lssd|sapd|bcso|pd|md|lsmd|fib|fjd)$/
const familyKey = (name: string) => normalizeName(name).replace(/[^\p{L}\p{N}]+/gu, ' ').replace(/\b(familie|family|fam|inoffi|inoffiziell|offiziell)\b/g, '').replace(/ /g, '')

/** „Veto / inoffi MG13“ → [„Veto“, „inoffi MG13“]; „Zivi“, „/“ und leer → []. */
export function affiliationFamilies(affiliation: string | null | undefined) {
  return (affiliation ?? '').split(/[/,;&+|]| und /i).map((part) => part.trim()).filter((part) => familyKey(part) && !NO_FAMILY.test(familyKey(part)))
}

/** Familienakten zur Zugehörigkeit einer MDT-Akte. Schreibweise, Akzente und Zusätze wie „Familie“ zählen nicht. */
export function matchFamilies<T extends { title: string }>(affiliation: string | null | undefined, dossiers: T[]) {
  const keys = new Set(affiliationFamilies(affiliation).map(familyKey))
  return dossiers.filter((dossier) => keys.has(familyKey(dossier.title)))
}

/** MDT-Fahrzeug, mit der eigenen Fahrzeugakte, falls es eine zu diesem Kennzeichen gibt. */
export type DirectoryVehicle = MdtVehicle & { vehicleId: string | null }
export type VehicleDirectory = { configured: boolean; error: string | null; total: number; items: DirectoryVehicle[] }

export function searchVehicles(input: { vehicles: MdtVehicle[]; own: { id: string; plate: string | null }[]; search: string; wantedOnly: boolean; limit: number }) {
  const tokens = normalizeName(input.search).split(' ').filter(Boolean)
  const plateQuery = compactPlate(input.search)
  // Nicht ohne Leerzeichen vergleichen: „0 1“ und „01“ sind im MDT verschiedene Fahrzeuge.
  const plateKey = (plate: string) => plate.trim().toLowerCase()
  const own = new Map(input.own.flatMap(({ id, plate }) => plate ? [[plateKey(plate), id] as const] : []))
  const hits = input.vehicles.filter((vehicle) => {
    if (input.wantedOnly && !vehicle.wanted?.active) return false
    const text = normalizeName([vehicle.plate, vehicle.model_label, vehicle.model, vehicle.owner?.name].filter(Boolean).join(' '))
    return compactPlate(vehicle.plate).includes(plateQuery) || tokens.every((token) => text.includes(token))
  })
  return { total: hits.length, items: hits.slice(0, input.limit).map((vehicle): DirectoryVehicle => ({ ...vehicle, vehicleId: own.get(plateKey(vehicle.plate)) ?? null })) }
}

/** „Karl Heinz Krimi“ → Vorname „Karl Heinz“, Nachname „Krimi“. */
export function splitName(name: string) {
  const parts = name.trim().split(/\s+/)
  const last = parts.length > 1 ? parts.pop()! : ''
  return { first: parts.join(' '), last }
}

export function profileName(profile: Pick<MdtProfile, 'firstname' | 'lastname' | 'name'>) {
  if (profile.firstname && profile.lastname) return { first: profile.firstname, last: profile.lastname }
  return profile.name ? splitName(profile.name) : null
}

function groupBy<T>(rows: T[], key: (row: T) => string | null | undefined) {
  const map = new Map<string, T[]>()
  for (const row of rows) {
    const value = key(row)
    if (value) map.set(value, [...(map.get(value) ?? []), row])
  }
  return map
}

/** Einmal je Datensatz rechnen: Der Bestand (rund 25.000 Personen) bleibt zwischen den Anfragen derselbe. */
function memo<K extends object, V>(compute: (key: K) => V) {
  const cache = new WeakMap<K, V>()
  return (key: K) => {
    if (!cache.has(key)) cache.set(key, compute(key))
    return cache.get(key)!
  }
}

const profilesByName = memo((profiles: MdtProfile[]) => groupBy(profiles, (profile) => {
  const name = profileName(profile)
  return name && normalizeName(`${name.first} ${name.last}`)
}))
const profileByIdentifier = memo((profiles: MdtProfile[]) => new Map(profiles.map((profile) => [profile.identifier, profile])))
const profileText = memo((profile: MdtProfile) => normalizeName([profile.firstname, profile.lastname, profile.name, profile.job?.label ?? profile.job?.name].filter(Boolean).join(' ')))
const vehiclesByOwner = memo((vehicles: MdtVehicle[]) => groupBy(vehicles, (vehicle) => vehicle.owner?.identifier))
const byName = new Intl.Collator('de').compare
const sortedProfiles = memo((profiles: MdtProfile[]) => [...profiles].sort((a, b) => byName(a.lastname ?? '', b.lastname ?? '') || byName(a.firstname ?? '', b.firstname ?? '')))

/**
 * Ordnet Personenakten den MDT-Personen zu: zuerst über die Kennung, sonst über
 * den Namen. Letzteres nur, wenn der Name auf beiden Seiten genau einmal
 * vorkommt und kein abweichendes Geburtsdatum dagegen spricht.
 */
export function matchPersons(profiles: MdtProfile[], persons: Pick<LocalPerson, 'id' | 'identifier' | 'firstName' | 'lastName' | 'dateOfBirth'>[]) {
  const known = profileByIdentifier(profiles)
  const matches = new Map<string, { identifier: string; by: 'identifier' | 'name' }>()
  const taken = new Set<string>()
  for (const person of persons) {
    if (person.identifier && known.has(person.identifier)) {
      matches.set(person.id, { identifier: person.identifier, by: 'identifier' })
      taken.add(person.identifier)
    }
  }
  const open = persons.filter((person) => !person.identifier)
  for (const [name, rows] of groupBy(open, (person) => normalizeName(`${person.firstName} ${person.lastName}`))) {
    const candidates = profilesByName(profiles).get(name) ?? []
    if (rows.length !== 1 || candidates.length !== 1 || taken.has(candidates[0].identifier)) continue
    const birth = candidates[0].dateofbirth?.slice(0, 10)
    const own = rows[0].dateOfBirth?.slice(0, 10)
    if (birth && own && birth !== own) continue
    matches.set(rows[0].id, { identifier: candidates[0].identifier, by: 'name' })
  }
  return matches
}

/** Gemeinsames Register: jede MDT-Person einmal, ergänzt um die eigenen Personenakten. */
export function buildDirectory(input: {
  profiles: MdtProfile[]
  warrants: MdtWarrant[]
  vehicles: MdtVehicle[]
  persons: LocalPerson[]
  search?: string
  wantedOnly?: boolean
  limit?: number
}): { total: number; items: DirectoryPerson[] } {
  const matches = matchPersons(input.profiles, input.persons)
  const personByIdentifier = new Map<string, LocalPerson>()
  for (const person of input.persons) {
    const match = matches.get(person.id)
    if (match && !personByIdentifier.has(match.identifier)) personByIdentifier.set(match.identifier, person)
  }
  const merged = new Set([...personByIdentifier.values()].map((person) => person.id))
  const activeWarrants = groupBy(input.warrants.filter((warrant) => warrant.active), (warrant) => warrant.person?.identifier)
  const plates = vehiclesByOwner(input.vehicles)

  const tokens = normalizeName(input.search).split(' ').filter(Boolean)
  const plateQuery = compactPlate(input.search ?? '')
  const rows: DirectoryPerson[] = []

  const plateMatches = (vehicle: MdtVehicle) => {
    const plate = compactPlate(vehicle.plate)
    return plate === plateQuery || (plateQuery.length >= 3 && plate.includes(plateQuery))
  }
  /** Suchwörter im Text, ein Kennzeichen oder der Anfang der Kennung. Kennungen sind lange Hex-Werte: Kurze Eingaben träfen sonst fast jede. */
  const found = (text: string, identifier: string | null) => !tokens.length || tokens.every((token) => text.includes(token))
    || (plateQuery.length >= 6 && Boolean(identifier?.toLowerCase().startsWith(plateQuery)))
    || Boolean(identifier && plates.get(identifier)?.some(plateMatches))
  const personText = (person: LocalPerson) => normalizeName([person.firstName, person.lastName, person.alias, person.personNumber, person.occupation, person.organization].filter(Boolean).join(' '))

  for (const profile of sortedProfiles(input.profiles)) {
    const person = personByIdentifier.get(profile.identifier)
    const warrants = activeWarrants.get(profile.identifier)?.length ?? 0
    if (input.wantedOnly && !person?.wanted && !warrants) continue
    if (!found(profileText(profile) + (person ? ` ${personText(person)}` : ''), profile.identifier)) continue
    const name = profileName(profile)
    rows.push({
      key: profile.identifier,
      personId: person?.id ?? null,
      personNumber: person?.personNumber ?? null,
      identifier: profile.identifier,
      inMdt: true,
      firstName: name?.first ?? person?.firstName ?? 'Zensiert',
      lastName: name?.last ?? person?.lastName ?? '',
      alias: person?.alias ?? null,
      dateOfBirth: profile.dateofbirth ?? person?.dateOfBirth ?? null,
      occupation: person?.occupation ?? profile.job?.label ?? profile.job?.name ?? null,
      organization: person?.organization ?? null,
      online: profile.online,
      activeWarrants: warrants,
      wanted: person?.wanted ?? false,
      dangerous: person?.dangerous ?? false,
      photoId: person?.photoId ?? null,
      photoUrl: person?.photoUrl ?? null,
      photoCrop: person?.photoCrop ?? null,
      investigations: person?.investigations ?? 0,
    })
  }
  for (const person of input.persons) {
    if (merged.has(person.id) || (input.wantedOnly && !person.wanted) || !found(personText(person), person.identifier)) continue
    const { id, ...fields } = person
    rows.push({ ...fields, key: id, personId: id, inMdt: false, online: false, activeWarrants: 0 })
  }

  // Personen mit eigener FIB-Akte zuerst, danach alphabetisch (die MDT-Personen sind es schon).
  const own = rows.filter((row) => row.personId).sort((a, b) => byName(a.lastName, b.lastName) || byName(a.firstName, b.firstName))
  const items = [...own, ...rows.filter((row) => !row.personId)]
  return { total: items.length, items: items.slice(0, input.limit ?? 60) }
}

/** Kurzdaten aus dem Bestand, wenn die ausführliche Person nicht abrufbar ist. */
export function partialProfile(profile: MdtProfile, warrants: MdtWarrant[], vehicles: MdtVehicle[]): MdtProfileFull {
  return {
    ...profile,
    warrants: warrants.filter((warrant) => warrant.person?.identifier === profile.identifier),
    vehicles: vehicles.filter((vehicle) => vehicle.owner?.identifier === profile.identifier),
    cases: null, offenses: null, totals: null, licenses: null, license_actions: null, notes: null, confiscations: null,
  }
}

/** Server-Teil des `sourceKey`, wenn die Akte über die API statt per Einsatzcode kommt. */
export const MDT_SOURCE = 'nerov'

/** Eine kurze Zahl ist die Nummer einer MDT-Akte; Einsatzcodes sind immer deutlich länger. */
export function mdtCaseNumber(input: string) {
  const match = /^\s*#?\s*(\d{1,9})\s*$/.exec(input)
  const id = match ? Number(match[1]) : 0
  return id > 0 ? id : null
}

/** MDT-Akte in dieselbe Form bringen wie einen Einsatzcode, damit der Import derselbe bleibt. */
export function payloadFromMdtCase(source: MdtCaseFull, names: Map<string, { first: string; last: string }>): FibPayload {
  const nameOf = (ref: MdtRef) => (ref.identifier ? names.get(ref.identifier) : undefined) ?? (ref.name ? splitName(ref.name) : null)
  const persons = (refs: MdtRef[], role: 'criminal' | 'civilian') => refs.flatMap((ref) => {
    const name = nameOf(ref)
    if (!name) return []
    const offenses = 'offenses' in ref ? (ref as MdtCase['criminals'][number]).offenses ?? [] : []
    return [{
      ...name, role, identifier: ref.identifier ?? undefined,
      offenses: offenses.map((offense) => ({
        name: offense.name, paragraph: (offense.paragraph ?? '').replace(/^§\s*/, ''), fine: offense.fine, jail: offense.jail_time,
      })),
    }]
  })
  const evidence = source.evidence.map((item) => {
    const details = [item.street, item.added_by?.name && `gesichert von ${item.added_by.name}`].filter(Boolean).join(', ')
    return `- [${(item.description || `Beweis ${item.id}`).replace(/[[\]\r\n]/g, ' ')}](${encodeURI(decodeSafe(item.url))})${details ? ` (${details})` : ''}`
  })
  return {
    v: 1,
    id: '0'.repeat(32),
    iat: Math.floor(Date.parse(source.created_at) / 1000) || 0,
    src: { server: MDT_SOURCE, caseId: source.id },
    issuer: { name: source.created_by?.name ?? '', badge: '' },
    case: {
      title: `${source.is_test ? '[Testakte] ' : ''}${source.title ?? `MDT-Akte #${source.id}`}`.slice(0, 200),
      authority: source.department,
      status: source.status ?? '',
      date: source.incident.date?.slice(0, 10) ?? '',
      time: source.incident.time?.slice(0, 5) ?? '',
      plz: source.incident.postal_code ?? '',
      affiliation: source.affiliation ?? '',
      report: evidence.length ? `## Beweise aus dem MDT\n${evidence.join('\n')}` : '',
    },
    persons: [...persons(source.criminals, 'criminal'), ...persons(source.civilians, 'civilian')],
    officers: source.officers.flatMap((ref) => nameOf(ref) ?? []),
    vehicles: source.vehicles.map((vehicle) => ({
      plate: vehicle.plate, model: vehicle.model_label ?? vehicle.model ?? '', owner: vehicle.owner?.name ?? '',
    })),
    items: source.items.map((item) => ({ name: item.label ?? item.item, amount: item.amount })),
  }
}

function decodeSafe(url: string) {
  try { return decodeURI(url) } catch { return url }
}
