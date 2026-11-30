import { NextRequest } from 'next/server'

import { requireAuth } from '@/lib/auth'
import { error, success, unauthorized } from '@/lib/api-response'
import { prisma } from '@/lib/prisma'
import { PREFERENCES_MAX_BYTES, sanitizePreferences } from '@/lib/os/preferences'

export const dynamic = 'force-dynamic'

/**
 * Persönliche FIB-OS-Einstellungen, geräteübergreifend.
 *
 * Fehlt die Tabelle noch (Schema nicht ausgerollt), antwortet der Endpunkt
 * mit `stored: false` statt mit einem 500er – der Client arbeitet dann nur
 * mit seinem lokalen Stand weiter.
 */
function isMissingTable(cause: unknown) {
  const code = (cause as { code?: unknown } | null)?.code
  return code === 'P2021' || code === 'P2022'
}

function authFailure(cause: unknown) {
  const message = cause instanceof Error ? cause.message : ''
  if (message === 'Unauthorized') return unauthorized()
  if (message === 'Forbidden') return error('Keine Berechtigung', 403)
  return null
}

export async function GET() {
  let userId: string
  try {
    userId = (await requireAuth()).id
  } catch (cause) {
    return authFailure(cause) ?? error('Serverfehler', 500)
  }

  try {
    const row = await prisma.osPreference.findUnique({ where: { userId } })
    return success({
      stored: true,
      preferences: row ? sanitizePreferences(row.data) : null,
      updatedAt: row?.updatedAt.toISOString() ?? null,
    })
  } catch (cause) {
    if (isMissingTable(cause)) return success({ stored: false, preferences: null, updatedAt: null })
    throw cause
  }
}

export async function PUT(req: NextRequest) {
  let userId: string
  try {
    userId = (await requireAuth()).id
  } catch (cause) {
    return authFailure(cause) ?? error('Serverfehler', 500)
  }

  const raw = await req.text()
  if (raw.length > PREFERENCES_MAX_BYTES) return error('Einstellungen sind zu groß', 413)
  let body: unknown
  try {
    body = JSON.parse(raw)
  } catch {
    return error('Ungültige Einstellungen')
  }
  const preferences = sanitizePreferences((body as { preferences?: unknown } | null)?.preferences)

  try {
    const row = await prisma.osPreference.upsert({
      where: { userId },
      create: { userId, data: preferences },
      update: { data: preferences },
    })
    return success({ stored: true, preferences, updatedAt: row.updatedAt.toISOString() })
  } catch (cause) {
    if (isMissingTable(cause)) return success({ stored: false, preferences, updatedAt: null })
    throw cause
  }
}
