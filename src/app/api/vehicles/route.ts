import { NextRequest } from 'next/server'

import { error, notFound, success } from '@/lib/api-response'
import { requirePermission } from '@/lib/auth'
import { createAuditLog } from '@/lib/audit/audit'
import { prisma } from '@/lib/prisma'
import { investigationVisibilityWhere } from '@/lib/investigations/investigations'
import { cleanText, nextVehicleNumber, routeError } from '@/lib/investigations/investigations-server'
import { mdtErrorResponse, resolvePerson } from '@/lib/mdt/mdt-server'
import type { Prisma } from '@/generated/prisma'
import { tokenizedWhere } from '@/lib/core/search-match'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  try {
    const user = await requirePermission('investigations:view')
    const { searchParams } = req.nextUrl

    const search = searchParams.get('search')?.trim()
    const flaggedOnly = searchParams.get('flagged') === 'true'

    const where: Prisma.VehicleWhereInput = {}
    if (flaggedOnly) where.OR = [{ stolen: true }, { wanted: true }]
    const searchWhere = tokenizedWhere<Prisma.VehicleWhereInput>(search, (token) => [
      { plate: { contains: token } },
      { model: { contains: token } },
      { vehicleNumber: { contains: token } },
      { ownerPerson: { firstName: { contains: token } } },
      { ownerPerson: { lastName: { contains: token } } },
      { ownerPerson: { alias: { contains: token } } },
    ])
    if (searchWhere) where.AND = searchWhere.AND

    const vehicles = await prisma.vehicle.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }],
      include: {
        ownerPerson: true,
        // Nur sichtbare Akten zaehlen.
        _count: {
          select: { investigations: { where: { investigation: investigationVisibilityWhere(user) } } },
        },
      },
    })

    return success(vehicles)
  } catch (cause: unknown) {
    return routeError(cause)
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await requirePermission('investigations:manage')
    const body = await req.json()

    const plate = cleanText(body.plate).toUpperCase().slice(0, 32) || null
    const model = cleanText(body.model).slice(0, 120) || null
    if (!plate && !model) return error('Kennzeichen oder Modell ist erforderlich')

    const owner = await resolvePerson({ personId: body.ownerPersonId, identifier: body.ownerIdentifier }, user.id)
    if (!owner && cleanText(body.ownerPersonId)) return notFound('Halter')

    const photoId = cleanText(body.photoId) || null
    if (photoId && !(await prisma.investigationPhoto.findUnique({ where: { id: photoId }, select: { id: true } }))) {
      return notFound('Bild')
    }

    const vehicleNumber = await nextVehicleNumber()

    const vehicle = await prisma.vehicle.create({
      data: {
        vehicleNumber,
        plate,
        model,
        color: cleanText(body.color).slice(0, 60) || null,
        notes: cleanText(body.notes) || null,
        stolen: body.stolen === true,
        wanted: body.wanted === true,
        ownerPersonId: owner?.id ?? null,
        photoId,
        createdById: user.id,
      },
      include: { ownerPerson: true },
    })

    await createAuditLog({
      action: 'VEHICLE_CREATED',
      userId: user.id,
      details: `Fahrzeug ${vehicleNumber}: ${plate ?? model} erfasst`,
    })

    return success(vehicle, 201)
  } catch (cause: unknown) {
    return mdtErrorResponse(cause) ?? routeError(cause)
  }
}
