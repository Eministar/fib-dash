import { NextRequest } from 'next/server'

import { success } from '@/lib/api-response'
import { requirePermission } from '@/lib/auth'
import { routeError } from '@/lib/investigations/investigations-server'
import { searchVehicles, type VehicleDirectory } from '@/lib/mdt/mdt'
import { ensureMdtVehicle, mdtConfigured, mdtDataset, mdtErrorResponse } from '@/lib/mdt/mdt-server'
import { prisma } from '@/lib/prisma'

export const dynamic = 'force-dynamic'

/** Fahrzeuge aus dem MDT, durchsuchbar nach Kennzeichen, Modell und Halter. */
export async function GET(req: NextRequest) {
  try {
    await requirePermission('investigations:view')
    const { searchParams } = req.nextUrl
    const configured = mdtConfigured()
    let error: string | null = null
    const [vehicles, own] = await Promise.all([
      configured ? mdtDataset('vehicles').catch((cause: unknown) => {
        error = cause instanceof Error ? cause.message : 'Das MDT antwortet gerade nicht.'
        return []
      }) : [],
      prisma.vehicle.findMany({ select: { id: true, plate: true } }),
    ])
    const directory: VehicleDirectory = {
      configured,
      error,
      ...searchVehicles({ vehicles, own, search: searchParams.get('search') ?? '', wantedOnly: searchParams.get('flagged') === 'true', limit: 60 }),
    }
    return success(directory)
  } catch (cause: unknown) {
    return routeError(cause)
  }
}

/** Liefert die Fahrzeugakte zu einem MDT-Fahrzeug. Es stehen nur MDT-Angaben darin, deshalb reicht das Leserecht. */
export async function POST(req: NextRequest) {
  try {
    const user = await requirePermission('investigations:view')
    const body = await req.json().catch(() => null) as { plate?: unknown } | null
    return success(await ensureMdtVehicle(String(body?.plate ?? '').trim(), user.id))
  } catch (cause: unknown) {
    return mdtErrorResponse(cause) ?? routeError(cause)
  }
}
