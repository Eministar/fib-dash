import { NextRequest } from 'next/server'

import { error, forbidden, notFound, success } from '@/lib/api-response'
import { requirePermission } from '@/lib/auth'
import { createAuditLog } from '@/lib/audit/audit'
import { deleteClipFile } from '@/lib/media/clips'
import { queueDiscordInvestigationEvent } from '@/lib/discord/discord-integration'
import { queueForumTask, refreshInvestigationForumCard, removeForumPost } from '@/lib/investigations/investigation-forum'
import { notifyInvestigationTeam } from '@/lib/core/notifications-server'
import { caseCrossHits } from '@/lib/investigations/cross-hits-server'
import { isSyncedCase } from '@/lib/mdt/mdt-server'
import { prisma } from '@/lib/prisma'
import {
  INVESTIGATION_PRIORITY_LABELS,
  INVESTIGATION_STATUS_LABELS,
  canAccessInvestigation,
  investigationAccessInclude,
  investigationDetailInclude,
  isInvestigationPriority,
  isInvestigationStatus,
  serializeBigInts,
  validateIdList,
} from '@/lib/investigations/investigations'
import {
  agentDisplayName,
  cleanText,
  routeError,
  validateAgentIds,
} from '@/lib/investigations/investigations-server'
import type { Prisma } from '@/generated/prisma'
import { normalizeCharges } from '@/lib/laws/charges-server'

export const dynamic = 'force-dynamic'

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requirePermission('investigations:view')
    const { id } = await params

    const investigation = await prisma.investigation.findUnique({
      where: { id },
      include: investigationDetailInclude,
    })
    if (!investigation) return notFound('Ermittlungsakte')
    if (!canAccessInvestigation(user, investigation)) return forbidden()

    const crossHits = await caseCrossHits(
      user,
      investigation.id,
      investigation.persons.map((link) => link.personId),
      investigation.vehicles.map((link) => link.vehicleId),
    )

    return success(serializeBigInts({ ...investigation, crossHits }))
  } catch (cause: unknown) {
    return routeError(cause)
  }
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requirePermission('investigations:manage')
    const { id } = await params
    const body = await req.json()

    const existing = await prisma.investigation.findUnique({
      where: { id },
      include: investigationAccessInclude,
    })
    if (!existing) return notFound('Ermittlungsakte')
    if (!canAccessInvestigation(user, existing)) return forbidden()

    const data: Prisma.InvestigationUpdateInput = {}
    let addedAssigneeIds: string[] = []

    if (body.title !== undefined) {
      const title = cleanText(body.title)
      if (!title) return error('Titel der Akte ist erforderlich')
      if (title.length > 200) return error('Titel ist zu lang (max. 200 Zeichen)')
      data.title = title
    }

    if (body.summary !== undefined) {
      data.summary = cleanText(body.summary) || null
    }

    if (body.charges !== undefined) {
      if (!Array.isArray(body.charges)) return error('Straftatbestände müssen eine Liste sein')
      data.charges = await normalizeCharges(body.charges)
    }

    if (body.status !== undefined) {
      const status = cleanText(body.status)
      if (!isInvestigationStatus(status)) return error('Unbekannter Status')
      data.status = status
      // Abschlusszeitpunkt folgt dem Status, damit die Akte nicht doppelt
      // gepflegt werden muss.
      data.closedAt = status === 'CLOSED' || status === 'ARCHIVED' ? existing.closedAt ?? new Date() : null
    }

    if (body.priority !== undefined) {
      const priority = cleanText(body.priority)
      if (!isInvestigationPriority(priority)) return error('Unbekannte Priorität')
      data.priority = priority
    }

    if (body.corruptionCheckId !== undefined) {
      const corruptionCheckId = cleanText(body.corruptionCheckId) || null
      if (corruptionCheckId) {
        const check = await prisma.corruptionCheck.findUnique({ where: { id: corruptionCheckId }, select: { id: true } })
        if (!check) return notFound('Korruptionskontrolle')
        data.corruptionCheck = { connect: { id: corruptionCheckId } }
      } else {
        data.corruptionCheck = { disconnect: true }
      }
    }

    if (body.leadAgentId !== undefined) {
      const leadAgentId = cleanText(body.leadAgentId) || null
      if (leadAgentId) {
        const agent = await prisma.agent.findUnique({ where: { id: leadAgentId }, select: { id: true } })
        if (!agent) return notFound('Agent')
        data.leadAgent = { connect: { id: leadAgentId } }
      } else {
        data.leadAgent = { disconnect: true }
      }
    }

    if (body.assigneeIds !== undefined) {
      // Ersetzt die komplette Liste. Einzelne Ermittler laufen ueber
      // /api/investigations/[id]/assignees, damit gleichzeitige Zuweisungen
      // sich nicht gegenseitig ueberschreiben.
      const assigneeIds = await validateAgentIds(body.assigneeIds)
      const before = await prisma.investigationAssignee.findMany({
        where: { investigationId: id },
        select: { agentId: true },
      })
      const previous = new Set(before.map((row) => row.agentId))
      addedAssigneeIds = assigneeIds.filter((agentId) => !previous.has(agentId))
      data.assignees = {
        deleteMany: {},
        create: assigneeIds.map((agentId) => ({ agentId, addedById: user.id })),
      }
    }

    if (body.mapSpotIds !== undefined) {
      const mapSpotIds = validateIdList(body.mapSpotIds)
      if (mapSpotIds.length && (await prisma.mapSpot.count({ where: { id: { in: mapSpotIds } } })) !== mapSpotIds.length) {
        return notFound('Kartenpunkt')
      }
      // `set` genügt: Kartenpunkte sind nicht sichtbarkeitsbeschränkt, ein
      // Update kann also nichts trennen, was der Bearbeiter nicht sieht.
      data.mapSpots = { set: mapSpotIds.map((id) => ({ id })) }
    }

    let addedPhotoIds: string[] = []
    if (body.photoIds !== undefined) {
      const photoIds = validateIdList(body.photoIds)
      const before = new Set((await prisma.investigationPhoto.findMany({ where: { investigations: { some: { id } } }, select: { id: true } })).map((photo) => photo.id))
      addedPhotoIds = photoIds.filter((photoId) => !before.has(photoId))
      if (photoIds.length && (await prisma.investigationPhoto.count({ where: { id: { in: photoIds } } })) !== photoIds.length) {
        return notFound('Bild')
      }
      data.photos = { set: photoIds.map((id) => ({ id })) }
    }

    const investigation = await prisma.investigation.update({
      where: { id },
      data,
      include: investigationDetailInclude,
    })

    await createAuditLog({
      action: 'INVESTIGATION_UPDATED',
      userId: user.id,
      details: `Ermittlungsakte ${investigation.caseNumber}: "${investigation.title}" bearbeitet`,
    })

    const newLeadAgentId =
      investigation.leadAgent && investigation.leadAgent.id !== existing.leadAgentId ? investigation.leadAgent.id : null
    await notifyInvestigationTeam({ investigation, actorId: user.id, addedAssigneeIds, newLeadAgentId })

    if (body.status !== undefined && body.status !== existing.status) {
      const closing = investigation.status === 'CLOSED' || investigation.status === 'ARCHIVED'
      queueDiscordInvestigationEvent({
        type: closing ? 'closed' : 'status',
        investigationId: investigation.id,
        caseNumber: investigation.caseNumber,
        title: investigation.title,
        leadAgentName: agentDisplayName(investigation.leadAgent),
        actorName: user.displayName,
        rows: [
          { label: 'Vorher', value: INVESTIGATION_STATUS_LABELS[existing.status] },
          { label: 'Jetzt', value: INVESTIGATION_STATUS_LABELS[investigation.status] },
          { label: 'Priorität', value: INVESTIGATION_PRIORITY_LABELS[investigation.priority] },
        ],
      })
    } else if (addedPhotoIds.length) {
      queueDiscordInvestigationEvent({
        type: 'photos',
        investigationId: investigation.id,
        caseNumber: investigation.caseNumber,
        title: investigation.title,
        actorName: user.displayName,
        photoIds: addedPhotoIds,
        rows: [{ label: 'Anzahl', value: String(addedPhotoIds.length) }],
      })
    } else {
      // Titel, Fallführung, Priorität …: nur die Aktenkarte im Forum nachziehen.
      queueForumTask('Aktenkarte aktualisieren', () => refreshInvestigationForumCard(investigation.id))
    }

    return success(serializeBigInts(investigation))
  } catch (cause: unknown) {
    return routeError(cause)
  }
}

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requirePermission('investigations:delete')
    const { id } = await params

    const existing = await prisma.investigation.findUnique({
      where: { id },
      include: { ...investigationAccessInclude, clips: { select: { filename: true } }, dossiers: { select: { id: true } } },
    })
    if (!existing) return notFound('Ermittlungsakte')
    if (!canAccessInvestigation(user, existing)) return forbidden()
    if (existing.sourceKey && await isSyncedCase(existing.sourceKey)) {
      return error('Diese Einsatzakte steht im MDT und käme beim nächsten Abgleich zurück. Setze sie stattdessen auf „Archiviert“.', 409)
    }

    // Erst der Datensatz, dann die Dateien: bleibt ein Löschvorgang auf der
    // Platte hängen, ist die Akte trotzdem fort und es entstehen höchstens
    // verwaiste Dateien statt toter Datenbankverweise.
    const deletedClips = await prisma.$transaction(async tx => {
      const clips = await tx.bodycamClip.findMany({ where: { investigationId: id }, select: { id: true } })
      const deleted = []
      for (const clip of clips) deleted.push(await tx.bodycamClip.delete({ where: { id: clip.id } }))
      await tx.investigation.delete({ where: { id } })
      return deleted
    }, { isolationLevel: 'Serializable' })
    for (const clip of deletedClips) {
      for (const filename of new Set([clip.filename, clip.compressionSource, clip.compressionOutput])) {
        if (filename) await deleteClipFile(filename)
      }
    }

    await createAuditLog({
      action: 'INVESTIGATION_DELETED',
      userId: user.id,
      details: `Ermittlungsakte ${existing.caseNumber}: "${existing.title}" gelöscht (${existing.clips.length} Clips)`,
    })
    queueForumTask('Beitrag entfernen', () => removeForumPost(existing.discordThreadId, existing.dossiers.map((dossier) => dossier.id)))

    return success({ id })
  } catch (cause: unknown) {
    return routeError(cause)
  }
}
