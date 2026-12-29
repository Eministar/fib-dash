import 'server-only'

import { isDeepStrictEqual } from 'node:util'

import { createAuditLog } from '@/lib/audit/audit'
import { buildImportDraft, draftChanges, draftTexts, type SyncedDraft } from '@/lib/investigations/fib-code-import'
import { createInvestigationFromImport, importEntryTitle, linkDraftRecords } from '@/lib/investigations/fib-code-import-server'
import { prisma } from '@/lib/prisma'
import { isFibCase, matchFamilies, payloadFromMdtCase, type MdtCaseFull } from './mdt'
import { ensureMdtVehicle, mdtConfigured, mdtDataset, profileNames } from './mdt-server'

const INTERVAL_MS = 5 * 60_000

/** Überträgt Änderungen aus dem MDT in eine vorhandene Einsatzakte. */
async function updateCase(id: string, caseId: number, before: SyncedDraft, after: SyncedDraft) {
  await prisma.$transaction(async (tx) => {
    const local = await tx.investigation.findUniqueOrThrow({ where: { id }, select: { caseNumber: true, title: true, status: true, summary: true } })
    const changes = draftChanges(before, after, local)
    await tx.investigation.update({
      where: { id },
      data: {
        title: changes.title,
        summary: changes.summary || null,
        ...(changes.status && changes.status !== local.status
          ? { status: changes.status, closedAt: changes.status === 'CLOSED' || changes.status === 'ARCHIVED' ? new Date() : null } : {}),
        dossiers: { connect: changes.dossierIds.map((dossierId) => ({ id: dossierId })) },
        sourceDraft: after,
      },
    })

    const [old, now] = [draftTexts(before), draftTexts(after)]
    const title = importEntryTitle(caseId)
    if (old.report && now.report && old.report !== now.report) {
      await tx.investigationEntry.updateMany({ where: { investigationId: id, title, content: old.report }, data: { content: now.report } })
    } else if (!old.report && now.report && now.occurredAt) {
      await tx.investigationEntry.create({
        data: { investigationId: id, kind: 'OPERATION', title, content: now.report, occurredAt: now.occurredAt, location: after.location || null },
      })
    }
    for (const note of changes.notes) {
      await tx.investigationPerson.updateMany({
        where: { investigationId: id, role: note.role, person: { identifier: note.identifier }, note: note.before || null },
        data: { note: note.after || null },
      })
    }
    for (const item of after.items) {
      const previous = before.items.find((row) => row.title === item.title)
      if (!previous || previous.quantity === item.quantity) continue
      await tx.evidence.updateMany({ where: { investigationId: id, title: item.title, quantity: previous.quantity }, data: { quantity: item.quantity } })
    }
    const entry = await tx.investigationEntry.findFirst({ where: { investigationId: id, title }, select: { id: true } })
    await linkDraftRecords(tx, { investigationId: id, entryId: entry?.id ?? null, userId: null, draft: { ...after, persons: changes.persons, vehicles: changes.vehicles, items: changes.items } })
    await createAuditLog({ action: 'INVESTIGATION_UPDATED', userId: null, details: `Einsatzakte ${local.caseNumber}: Stand aus dem MDT übernommen` }, tx)
  }, { timeout: 30_000 })
}

/** Legt jede FIB-Akte des MDT als Einsatzakte an und hält vorhandene aktuell. */
export async function syncMdtCases() {
  const [cases, profiles, dossiers, local] = await Promise.all([
    mdtDataset('cases'),
    mdtDataset('profiles'),
    prisma.dossier.findMany({ select: { id: true, title: true } }),
    prisma.investigation.findMany({ where: { sourceKey: { not: null } }, select: { id: true, sourceKey: true, sourceDraft: true, updatedAt: true } }),
  ])
  const names = profileNames(profiles)
  const known = new Map(local.map((row) => [row.sourceKey!.slice(row.sourceKey!.lastIndexOf(':') + 1), row]))
  const result = { created: 0, updated: 0, failed: 0 }

  const syncCase = async (source: MdtCaseFull) => {
    const payload = payloadFromMdtCase(source, names)
    const draft: SyncedDraft = { ...buildImportDraft(payload), dossierIds: matchFamilies(source.affiliation, dossiers).map(({ id }) => id).sort() }
    const existing = known.get(String(source.id))
    // Fahrzeugakten zuerst über das MDT anlegen, damit sie ihren Halter gleich mitbringen; sonst entstehen sie beim Verknüpfen nur mit Kennzeichen.
    const ensureVehicles = () => Promise.all(draft.vehicles.map(({ plate }) => ensureMdtVehicle(plate, null).catch(() => null)))
    if (!existing) {
      await ensureVehicles()
      await createInvestigationFromImport({ userId: null, payload, draft })
      result.created += 1
    } else if (!existing.sourceDraft) {
      // Von Hand übernommen: ab jetzt mitführen, den heutigen Stand aber nicht anfassen.
      await prisma.investigation.update({ where: { id: existing.id }, data: { sourceDraft: draft, updatedAt: existing.updatedAt }, select: { id: true } })
    } else if (!isDeepStrictEqual(existing.sourceDraft, draft)) {
      await ensureVehicles()
      await updateCase(existing.id, source.id, existing.sourceDraft as unknown as SyncedDraft, draft)
      result.updated += 1
    }
  }

  for (const source of cases) {
    if (!isFibCase(source)) continue
    try {
      await syncCase(source)
    } catch (cause) {
      result.failed += 1
      console.error(`[MDT] Akte #${source.id} konnte nicht abgeglichen werden:`, cause)
    }
  }
  if (result.created) await createAuditLog({ action: 'INVESTIGATION_CREATED', userId: null, details: `${result.created} Einsatzakten aus dem MDT übernommen` })
  return result
}

let started = false
let running = false

export function ensureMdtCaseSync() {
  if (started || !mdtConfigured()) return
  started = true
  const tick = async () => {
    if (running) return
    running = true
    try {
      const { created, updated, failed } = await syncMdtCases()
      if (created || updated || failed) console.log(`[MDT] Einsatzakten: ${created} neu, ${updated} aktualisiert, ${failed} fehlgeschlagen`)
    } catch (cause) {
      console.error('[MDT] Abgleich der Einsatzakten fehlgeschlagen:', cause)
    } finally {
      running = false
    }
  }
  void tick()
  setInterval(() => void tick(), INTERVAL_MS).unref?.()
}
