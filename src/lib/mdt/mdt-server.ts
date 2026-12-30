import 'server-only'

import { Prisma } from '@/generated/prisma'
import { error, notFound } from '@/lib/api-response'
import { createAuditLog } from '@/lib/audit/audit'
import { isRecordChangedError, isUniqueConstraintError } from '@/lib/core/prisma-errors'
import { nextSequenceNumber } from '@/lib/core/sequence-numbers'
import { investigationVisibilityWhere, PERSON_NUMBER_PREFIX, VEHICLE_NUMBER_PREFIX } from '@/lib/investigations/investigations'
import { cleanText } from '@/lib/investigations/investigations-server'
import { prisma } from '@/lib/prisma'
import {
  buildDirectory,
  isFibCase,
  isMdtIdentifier,
  matchFamilies,
  matchPersons,
  partialProfile,
  payloadFromMdtCase,
  profileName,
  type LocalPerson,
  type MdtCaseFull,
  type MdtPersonFile,
  type MdtProfile,
  type MdtProfileFull,
  type MdtVehicle,
  type MdtWarrant,
  type PersonDirectory,
} from './mdt'

const TIMEOUT_MS = 15_000
/** Öfter als einmal pro Minute bringt beim Mirror nichts Neues. */
const DATASET_TTL_MS = 60_000

type Datasets = { profiles: MdtProfile[]; warrants: MdtWarrant[]; vehicles: MdtVehicle[]; cases: MdtCaseFull[] }
type CacheEntry = { data: unknown; etag: string | null; checkedAt: number }

const cache = new Map<string, CacheEntry>()
const loading = new Map<string, Promise<unknown>>()

/** 424 statt 5xx: Ein Ausfall des MDT ist kein Fehler des Dashboards und soll keine Discord-Meldung auslösen. */
export class MdtError extends Error {
  constructor(message: string, public readonly status = 424) {
    super(message)
  }
}

const apiKey = () => process.env.MDT_API_KEY?.trim() ?? ''
export const mdtConfigured = () => Boolean(apiKey())

async function request(path: string, etag?: string | null) {
  if (!mdtConfigured()) throw new MdtError('Das MDT ist nicht verbunden (MDT_API_KEY fehlt).')
  const base = (process.env.MDT_API_URL?.trim() || 'https://api.rubendev.de').replace(/\/+$/, '')
  let response: Response
  try {
    response = await fetch(base + path, {
      headers: { Authorization: `Bearer ${apiKey()}`, accept: 'application/json', ...(etag ? { 'If-None-Match': etag } : {}) },
      cache: 'no-store',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
  } catch {
    throw new MdtError('Das MDT antwortet gerade nicht.')
  }
  if (response.ok || response.status === 304) return response
  if (response.status === 404) throw new MdtError('Im MDT nicht gefunden.', 404)
  if (response.status === 401 || response.status === 403) throw new MdtError('Das MDT lehnt den Schlüssel ab. MDT_API_KEY prüfen.')
  throw new MdtError(`Das MDT meldet einen Fehler (${response.status}).`)
}

/** Kompletter Datensatz aus dem Mirror; bei Ausfall gilt die letzte Kopie weiter. */
export async function mdtDataset<K extends keyof Datasets>(name: K): Promise<Datasets[K]> {
  const cached = cache.get(name)
  if (cached && Date.now() - cached.checkedAt < DATASET_TTL_MS) return cached.data as Datasets[K]
  const running = loading.get(name)
  if (running) return running as Promise<Datasets[K]>

  const load = (async () => {
    try {
      const response = await request(`/mirror/${name}`, cached?.etag)
      const data = response.status === 304 && cached ? cached.data : (await response.json() as { data: unknown }).data
      cache.set(name, { data, etag: response.headers.get('etag') ?? cached?.etag ?? null, checkedAt: Date.now() })
      return data
    } catch (cause) {
      if (!cached) throw cause
      cached.checkedAt = Date.now()
      return cached.data
    } finally {
      loading.delete(name)
    }
  })()
  loading.set(name, load)
  return load as Promise<Datasets[K]>
}

/** Alle Personen aus dem MDT zusammen mit den eigenen Personenakten, dazu die Bestände, aus denen das Verzeichnis entstand. */
export async function personDirectory(user: Parameters<typeof investigationVisibilityWhere>[0], options: { search: string; wantedOnly?: boolean; limit: number }) {
  const persons = await prisma.person.findMany({
    select: {
      id: true, personNumber: true, identifier: true, firstName: true, lastName: true, alias: true, dateOfBirth: true,
      occupation: true, organization: true, wanted: true, dangerous: true, photoId: true, photoUrl: true, photoCrop: true,
      // Nur Akten mitzählen, die der Benutzer auch sehen darf.
      _count: { select: { investigations: { where: { investigation: investigationVisibilityWhere(user) } } } },
    },
  })

  // Fällt das MDT aus, bleiben die eigenen Akten erreichbar.
  const configured = mdtConfigured()
  let error: string | null = null
  const [profiles, warrants, vehicles] = configured
    ? await Promise.all([mdtDataset('profiles'), mdtDataset('warrants'), mdtDataset('vehicles')]).catch((cause: unknown) => {
      error = cause instanceof Error ? cause.message : 'Das MDT antwortet gerade nicht.'
      return [[], [], []]
    })
    : [[], [], []]

  const directory: PersonDirectory = {
    configured,
    error,
    ...buildDirectory({
      profiles, warrants, vehicles,
      persons: persons.map(({ _count, ...person }): LocalPerson => ({
        ...person,
        dateOfBirth: person.dateOfBirth?.toISOString() ?? null,
        photoCrop: person.photoCrop as LocalPerson['photoCrop'],
        investigations: _count.investigations,
      })),
      search: options.search,
      wantedOnly: options.wantedOnly,
      limit: options.limit,
    }),
  }
  return { directory, warrants, vehicles }
}

/** Ausführliche Person; antwortet Nero-V nicht, bleiben die Kurzdaten aus dem Bestand. */
export async function mdtPerson(identifier: string): Promise<Pick<MdtPersonFile, 'profile' | 'partial' | 'stale'>> {
  if (!isMdtIdentifier(identifier)) throw new MdtError('Ungültige Kennung.', 400)
  try {
    const response = await request(`/v1/profiles/${encodeURIComponent(identifier)}`)
    const { data } = await response.json() as { data: MdtProfileFull }
    return { profile: data, partial: false, stale: response.headers.get('x-mirror') === 'STALE' }
  } catch (cause) {
    if (cause instanceof MdtError && cause.status === 404) throw cause
    const profile = (await mdtDataset('profiles')).find((row) => row.identifier === identifier)
    if (!profile) throw cause
    const [warrants, vehicles] = await Promise.all([mdtDataset('warrants'), mdtDataset('vehicles')])
    return { profile: partialProfile(profile, warrants, vehicles), partial: true, stale: false }
  }
}

export async function mdtCase(id: number): Promise<MdtCaseFull> {
  const response = await request(`/v1/cases/${id}`)
  return (await response.json() as { data: MdtCaseFull }).data
}

export function profileNames(profiles: MdtProfile[]) {
  return new Map(profiles.flatMap((profile) => {
    const name = profileName(profile)
    return name ? [[profile.identifier, name] as const] : []
  }))
}

/** Wird diese Akte vom automatischen Abgleich geführt? Ohne MDT-Antwort lieber ja: Gelöschtes käme sonst wieder. */
export async function isSyncedCase(sourceKey: string) {
  if (!mdtConfigured()) return false
  const caseId = sourceKey.slice(sourceKey.lastIndexOf(':') + 1)
  return mdtDataset('cases').then((cases) => cases.some((item) => String(item.id) === caseId && isFibCase(item)), () => true)
}

/** MDT-Akte als Importdaten; Vor- und Nachnamen kommen aus dem Personenbestand. */
export async function mdtCasePayload(id: number) {
  const [source, profiles] = await Promise.all([mdtCase(id), mdtDataset('profiles').catch(() => [])])
  return payloadFromMdtCase(source, profileNames(profiles))
}

const matchSelect = { id: true, identifier: true, firstName: true, lastName: true, dateOfBirth: true } as const
const matchRow = <T extends { dateOfBirth: Date | null }>(row: T) => ({ ...row, dateOfBirth: row.dateOfBirth?.toISOString() ?? null })

/** Zu welcher MDT-Person gehört diese Personenakte? */
export async function matchLocalPerson(personId: string) {
  const [profiles, persons] = await Promise.all([mdtDataset('profiles'), prisma.person.findMany({ select: matchSelect })])
  return matchPersons(profiles, persons.map(matchRow)).get(personId) ?? null
}

/**
 * Personenakte zu einer MDT-Person: vorhandene verwenden, sonst anlegen. Erst
 * hier entsteht ein eigener Datensatz – das MDT wird nicht auf Vorrat kopiert.
 */
export async function ensureMdtPerson(identifier: string, userId: string | null) {
  if (!isMdtIdentifier(identifier)) throw new MdtError('Ungültige Kennung.', 400)
  const existing = await prisma.person.findFirst({ where: { identifier } })
  if (existing) return existing

  const profiles = await mdtDataset('profiles')
  const profile = profiles.find((row) => row.identifier === identifier) ?? (await mdtPerson(identifier)).profile
  const name = profile && profileName(profile)
  if (!profile || !name) throw new MdtError('Der Name dieser Person ist im MDT zensiert.', 422)

  for (let attempt = 0; ; attempt += 1) {
    try {
      return await prisma.$transaction(async (tx) => {
        const persons = await tx.person.findMany({ select: { ...matchSelect, personNumber: true } })
        const matches = matchPersons(profiles, persons.map(matchRow))
        const match = persons.find((person) => matches.get(person.id)?.identifier === identifier)
        if (match) return tx.person.update({ where: { id: match.id }, data: { identifier } })

        const personNumber = nextSequenceNumber(PERSON_NUMBER_PREFIX, persons.map((person) => person.personNumber))
        const birth = profile.dateofbirth ? new Date(`${profile.dateofbirth.slice(0, 10)}T00:00:00.000Z`) : null
        const person = await tx.person.create({
          data: {
            personNumber,
            identifier,
            firstName: name.first.slice(0, 100),
            lastName: name.last.slice(0, 100),
            dateOfBirth: birth && !Number.isNaN(birth.getTime()) ? birth : null,
            createdById: userId,
          },
        })
        await createAuditLog({
          action: 'PERSON_CREATED',
          userId,
          details: `Personenakte ${personNumber}: ${name.first} ${name.last} aus dem MDT angelegt`,
        }, tx)
        return person
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable })
    } catch (cause) {
      // Zwei gleichzeitige Anlagen: einmal wiederholen, dann findet der Abgleich die Person.
      if (attempt > 0 || !(isUniqueConstraintError(cause) || isRecordChangedError(cause))) throw cause
    }
  }
}

/** Fahrzeugakte zu einem MDT-Fahrzeug: vorhandene öffnen, sonst mit allen MDT-Angaben samt Halter anlegen. */
export async function ensureMdtVehicle(plate: string, userId: string | null) {
  const select = { id: true } as const
  const existing = await prisma.vehicle.findFirst({ where: { plate }, select })
  if (existing) return existing
  const vehicle = (await mdtDataset('vehicles')).find((row) => row.plate.trim() === plate)
  if (!vehicle) throw new MdtError('Dieses Fahrzeug gibt es im MDT nicht.', 404)

  // Für manche Halter hat das MDT kein Profil – dann bleibt nur der Name.
  const owner = vehicle.owner?.identifier ? await ensureMdtPerson(vehicle.owner.identifier, userId).catch((cause: unknown) => {
    if (cause instanceof MdtError && [400, 404, 422].includes(cause.status)) return null
    throw cause
  }) : null
  const notes = [
    vehicle.wanted?.active && vehicle.wanted.reason,
    !owner && vehicle.owner?.name && `Halter laut MDT: ${vehicle.owner.name}`,
  ].filter(Boolean).join('\n\n')

  for (let attempt = 0; ; attempt += 1) {
    try {
      return await prisma.$transaction(async (tx) => {
        const raced = await tx.vehicle.findFirst({ where: { plate }, select })
        if (raced) return raced
        const numbers = await tx.vehicle.findMany({ select: { vehicleNumber: true } })
        const vehicleNumber = nextSequenceNumber(VEHICLE_NUMBER_PREFIX, numbers.map((row) => row.vehicleNumber))
        const created = await tx.vehicle.create({
          data: {
            vehicleNumber, plate, model: (vehicle.model_label ?? vehicle.model)?.slice(0, 120) || null, notes: notes || null,
            wanted: vehicle.wanted?.active ?? false, ownerPersonId: owner?.id ?? null, createdById: userId,
          },
          select,
        })
        await createAuditLog({ action: 'VEHICLE_CREATED', userId, details: `Fahrzeugakte ${vehicleNumber}: ${plate} aus dem MDT angelegt` }, tx)
        return created
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable })
    } catch (cause) {
      if (attempt > 1 || !(isUniqueConstraintError(cause) || isRecordChangedError(cause))) throw cause
    }
  }
}

/** Person aus einer Anfrage: entweder eine vorhandene Personenakte oder eine MDT-Kennung. */
export async function resolvePerson(body: { personId?: unknown; identifier?: unknown }, userId: string) {
  const personId = cleanText(body.personId)
  if (personId) return prisma.person.findUnique({ where: { id: personId } })
  const identifier = cleanText(body.identifier)
  return identifier ? ensureMdtPerson(identifier, userId) : null
}

/** Familienakten, auf die die Zugehörigkeit einer MDT-Akte passt. */
export async function familiesFor(affiliation: string | null) {
  return affiliation ? matchFamilies(affiliation, await prisma.dossier.findMany({ select: { id: true, title: true } })) : []
}

/** Fehler des MDT als Antwort; alles andere `null`. */
export function mdtErrorResponse(cause: unknown) {
  if (!(cause instanceof MdtError)) return null
  return cause.status === 404 ? notFound('Eintrag im MDT') : error(cause.message, cause.status)
}
