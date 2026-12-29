import 'server-only'

import type { Prisma } from '@/generated/prisma'
import { prisma } from '@/lib/prisma'
import { createAuditLog } from '@/lib/audit/audit'
import { nextSequenceNumber } from '@/lib/core/sequence-numbers'
import {
  EVIDENCE_NUMBER_PREFIX,
  PERSON_NUMBER_PREFIX,
  VEHICLE_NUMBER_PREFIX,
} from '@/lib/investigations/investigations'
import { FibCodeError, readFibCode, type FibPayload } from '@/lib/investigations/fib-code'
import { mdtCaseNumber } from '@/lib/mdt/mdt'
import { mdtCasePayload } from '@/lib/mdt/mdt-server'
import { ImportDraftError, draftOccurredAt, draftTexts, importSourceKey, type ImportDraft, type SyncedDraft } from '@/lib/investigations/fib-code-import'

/** Signatur-Schlüssel; muss mit `nerov_mdt_fibcode_secret` im FiveM-Server übereinstimmen. */
export function fibCodeSecret() {
  return process.env.FIB_CODE_SECRET
}

/** Dekodiert und prüft einen Code (Format, Signatur, Schema). Wirft `FibCodeError`. */
export function verifyFibCode(code: string): FibPayload {
  return readFibCode(code, fibCodeSecret())
}

/** Eingabe im Importdialog: Nummer einer MDT-Akte (über die API) oder signierter Einsatzcode. */
export async function readImportSource(input: string): Promise<FibPayload> {
  const caseId = mdtCaseNumber(input)
  return caseId ? mdtCasePayload(caseId) : verifyFibCode(input)
}

export function fibCodeErrorStatus(error: FibCodeError) {
  return error.reason === 'no_secret' ? 503 : 400
}

/** Gleiche MDT-Akte, egal ob sie per Einsatzcode oder über die API kam. */
export async function findImportedInvestigation(sourceKey: string) {
  return prisma.investigation.findFirst({
    where: { sourceKey: { endsWith: sourceKey.slice(sourceKey.lastIndexOf(':')) } },
    select: { id: true, caseNumber: true, title: true },
  })
}

export class DuplicateImportError extends Error {
  constructor(public readonly existing: { id: string; caseNumber: string; title: string }) {
    super(`Dieser Einsatz wurde bereits als ${existing.caseNumber} importiert.`)
  }
}

export const importEntryTitle = (caseId: number) => `Einsatz laut MDT-Akte #${caseId}`

/** Verknüpft Personen, Fahrzeuge und Asservate eines Entwurfs; schon Verknüpftes bleibt, wie es ist. */
export async function linkDraftRecords(tx: Prisma.TransactionClient, { investigationId, entryId, userId, draft }: {
  investigationId: string
  entryId: string | null
  /** `null` = automatischer Abgleich. */
  userId: string | null
  draft: Pick<ImportDraft, 'persons' | 'vehicles' | 'items' | 'location' | 'occurredDate' | 'occurredTime'>
}) {
  // Personen: bestehende Registereinträge (gleicher Name) werden weiterverwendet.
  if (draft.persons.length) {
    const personNumbers = (await tx.person.findMany({ select: { personNumber: true } })).map((row) => row.personNumber)
    const linked = new Set((await tx.investigationPerson.findMany({ where: { investigationId }, select: { personId: true, role: true } })).map((row) => `${row.personId}:${row.role}`))
    for (const person of draft.persons) {
      // Mit Kennung zählt nur sie; über den Namen nur Akten, die noch keiner MDT-Person gehören.
      let record = person.identifier
        ? await tx.person.findFirst({ where: { identifier: person.identifier }, select: { id: true } })
        : null
      if (!record) {
        record = await tx.person.findFirst({
          where: { firstName: person.firstName, lastName: person.lastName, ...(person.identifier ? { identifier: null } : {}) },
          select: { id: true },
        })
        if (record && person.identifier) await tx.person.update({ where: { id: record.id }, data: { identifier: person.identifier } })
      }
      if (!record) {
        const personNumber = nextSequenceNumber(PERSON_NUMBER_PREFIX, personNumbers)
        personNumbers.push(personNumber)
        record = await tx.person.create({
          data: { personNumber, firstName: person.firstName, lastName: person.lastName, identifier: person.identifier || null, createdById: userId },
          select: { id: true },
        })
      }
      const key = `${record.id}:${person.role}`
      if (linked.has(key)) continue
      linked.add(key)
      await tx.investigationPerson.create({
        data: { investigationId, personId: record.id, role: person.role, note: person.note || null },
      })
    }
  }

  if (draft.vehicles.length) {
    const vehicleNumbers = (await tx.vehicle.findMany({ select: { vehicleNumber: true } })).map((row) => row.vehicleNumber)
    const linked = new Set((await tx.investigationVehicle.findMany({ where: { investigationId }, select: { vehicleId: true } })).map((row) => row.vehicleId))
    for (const vehicle of draft.vehicles) {
      // Genau vergleichen: „0 1“ und „01“ sind im MDT verschiedene Fahrzeuge.
      let record = await tx.vehicle.findFirst({ where: { plate: vehicle.plate }, select: { id: true } })
      if (!record) {
        const vehicleNumber = nextSequenceNumber(VEHICLE_NUMBER_PREFIX, vehicleNumbers)
        vehicleNumbers.push(vehicleNumber)
        record = await tx.vehicle.create({
          data: { vehicleNumber, plate: vehicle.plate, model: vehicle.model || null, createdById: userId },
          select: { id: true },
        })
      }
      if (linked.has(record.id)) continue
      linked.add(record.id)
      await tx.investigationVehicle.create({
        data: {
          investigationId,
          vehicleId: record.id,
          note: vehicle.owner ? `Halter laut MDT: ${vehicle.owner}` : null,
        },
      })
    }
  }

  if (draft.items.length) {
    const evidenceNumbers = (await tx.evidence.findMany({ select: { itemNumber: true } })).map((row) => row.itemNumber)
    for (const item of draft.items) {
      const itemNumber = nextSequenceNumber(EVIDENCE_NUMBER_PREFIX, evidenceNumbers)
      evidenceNumbers.push(itemNumber)
      await tx.evidence.create({
        data: {
          investigationId,
          entryId: entryId,
          itemNumber,
          title: item.title,
          quantity: item.quantity,
          seizedAt: draftOccurredAt(draft),
          seizedLocation: draft.location || null,
          createdById: userId,
        },
      })
    }
  }
}

/**
 * Legt die Akte samt Personen, Fahrzeugen, Asservaten und Einsatzeintrag in
 * einer Transaktion an. Die Herkunft (`sourceKey`) ist eindeutig – ein zweiter
 * Import desselben Einsatzes scheitert mit `DuplicateImportError`.
 */
export async function createInvestigationFromImport(params: {
  userId: string
  payload: FibPayload
  draft: ImportDraft
} | {
  /** Automatischer Abgleich: Familien und Stand der MDT-Akte kommen mit, protokolliert wird gesammelt. */
  userId: null
  payload: FibPayload
  draft: SyncedDraft
}) {
  const { userId, payload, draft } = params
  const synced = params.userId === null ? params.draft : null
  const dossierIds = synced?.dossierIds ?? (draft.dossierId ? [draft.dossierId] : [])
  const sourceKey = importSourceKey(payload)

  const existing = await findImportedInvestigation(sourceKey)
  if (existing) throw new DuplicateImportError(existing)

  if (draft.dossierId && !(await prisma.dossier.findUnique({ where: { id: draft.dossierId }, select: { id: true } }))) {
    throw new ImportDraftError('Familienakte wurde nicht gefunden')
  }

  const { summary, report, occurredAt } = draftTexts(draft)
  const closed = draft.status === 'CLOSED' || draft.status === 'ARCHIVED'

  try {
    return await prisma.$transaction(async (tx) => {
      // Einsatzakten führen die Nummer des MDT, ERM-Nummern gehören den Ermittlungsakten.
      const caseNumber = `MDT-${String(payload.src.caseId).padStart(5, '0')}`
      const openedAt = new Date(payload.iat * 1000)

      const investigation = await tx.investigation.create({
        data: {
          caseNumber,
          title: draft.title,
          summary: summary || null,
          status: draft.status,
          priority: draft.priority,
          closedAt: closed ? new Date() : null,
          sourceKey,
          createdById: userId,
          dossiers: { connect: dossierIds.map((id) => ({ id })) },
          // Der Abgleich legt auch alte Akten an; sie sollen nicht wie neue ganz oben stehen.
          ...(synced ? { sourceDraft: synced, createdAt: openedAt, updatedAt: openedAt } : {}),
        },
        select: { id: true, caseNumber: true },
      })

      const entry = report && occurredAt
        ? await tx.investigationEntry.create({
            data: {
              investigationId: investigation.id,
              kind: 'OPERATION',
              title: importEntryTitle(payload.src.caseId),
              content: report,
              occurredAt,
              location: draft.location || null,
              createdById: userId,
            },
            select: { id: true },
          })
        : null

      await linkDraftRecords(tx, { investigationId: investigation.id, entryId: entry?.id ?? null, userId, draft })

      if (!synced) await createAuditLog(
        {
          action: 'INVESTIGATION_CREATED',
          userId,
          details: `Einsatzakte ${caseNumber}: "${draft.title}" (Import aus dem MDT, Akte #${payload.src.caseId})`,
        },
        tx,
      )

      return investigation
    }, { timeout: 30_000 })
  } catch (cause) {
    // Zwei gleichzeitige Importe: der zweite scheitert am Unique-Index.
    if (typeof cause === 'object' && cause !== null && (cause as { code?: string }).code === 'P2002') {
      const raced = await findImportedInvestigation(sourceKey)
      if (raced) throw new DuplicateImportError(raced)
    }
    throw cause
  }
}
