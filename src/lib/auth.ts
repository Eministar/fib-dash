import jwt from 'jsonwebtoken'
import bcrypt from 'bcryptjs'
import { cookies, headers } from 'next/headers'
import { prisma } from './prisma'
import { automaticPermissionsForRoleNames, hasAnyPermission, resolveEffectivePermissions, intersectPermissions, normalizePermissions, PERMISSIONS, type Permission } from './permissions'
import { storedDiscordAvatarUrl } from './core/discord-auth'
import { isDiscordUserAdmin } from './discord/discord-integration'
import { createHash } from 'node:crypto'
import { resolveUserDisplayName } from './agents/user-display-name'
import { agentUnitKeys } from './agents/agent-units'
import { after } from 'next/server'
import { activateChangeTracking, CHANGE_SET_HEADER, finishApiChange, isApiChangeRegistered, registerApiChange } from './audit/change-history-context'
import { describeTrackedChange, pathHasExternalSideEffects } from './audit/change-history-tracking'

/**
 * Wird bei jedem Aufruf gelesen: Das Setup schreibt JWT_SECRET erst zur
 * Laufzeit in process.env. Fehlt es, wird aus den Discord-Secrets abgeleitet
 * statt auf einen öffentlich bekannten Wert zurückzufallen – sonst könnte
 * jeder gültige Sitzungen fälschen.
 */
export function jwtSecret(): string {
  const configured = process.env.JWT_SECRET?.trim()
  if (configured) return configured
  const material = [
    process.env.DISCORD_CLIENT_SECRET,
    process.env.FIB_DISCORD_CLIENT_SECRET,
    process.env.DISCORD_BOT_TOKEN,
    process.env.FIB_DISCORD_BOT_TOKEN,
  ].map((value) => value?.trim()).filter(Boolean).join('|')
  if (material) return createHash('sha256').update(`fib-dash:jwt:${material}`).digest('hex')
  if (process.env.NODE_ENV === 'production') throw new Error('JWT_SECRET ist nicht gesetzt.')
  return 'fib-dash-dev-only-secret'
}

export const REMEMBER_SESSION_SECONDS = 60 * 60 * 24 * 30

export interface JWTPayload {
  userId: string
  username: string
  /**
   * Portal-Sitzung (Bewerber-/Vertrags-Login ohne Dashboard-Rolle). Solche
   * Konten dürfen nur ihre eigene Bewerbung, Tests und Verträge sehen.
   */
  portal?: boolean
}

export interface CurrentUser {
  id: string
  username: string
  displayName: string
  discordId: string | null
  avatarUrl: string | null
  groups: { id: string; name: string }[]
  permissions: Permission[]
}

export type AuthKind = 'cookie' | 'api'

export interface CurrentAuth {
  kind: AuthKind
  user: CurrentUser
  /** Siehe {@link JWTPayload.portal}. */
  portal?: boolean
  /** Nur gesetzt, wenn kind === 'api'. */
  api?: {
    tokenId: string
    tokenName: string
    tokenPrefix: string
    tokenOwnerDisplayName: string
    scopes: Permission[]
  }
  /**
   * Gesetzt, wenn ein API-Token-Request den `X-Discord-Id` Header trägt
   * (Impersonation). Die effektiven Rechte sind in diesem Fall die
   * Schnittmenge aus Token-Scopes und den Rechten des impersonierten Users.
   */
  impersonation?: {
    discordId: string
    userId: string
    displayName: string
  }
}

export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, 12)
}

export async function verifyPassword(password: string, hash: string): Promise<boolean> {
  return bcrypt.compare(password, hash)
}

export function signToken(payload: JWTPayload, options?: { remember?: boolean }): string {
  return jwt.sign(payload, jwtSecret(), {
    algorithm: 'HS256',
    expiresIn: options?.remember ? REMEMBER_SESSION_SECONDS : '7d',
  })
}

export function verifyToken(token: string): JWTPayload | null {
  try {
    return jwt.verify(token, jwtSecret(), { algorithms: ['HS256'] }) as JWTPayload
  } catch {
    return null
  }
}

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex')
}

function extractBearer(authorization: string | null | undefined): string | null {
  if (!authorization) return null
  const match = /^Bearer\s+(\S+)$/i.exec(authorization.trim())
  return match ? match[1] : null
}

/**
 * Sichert alles, was ein API-Token in diesem Request ändert. Die Änderungs-ID
 * vergibt ausschließlich der Proxy (src/proxy.ts), Aufrufer können sie nicht abschalten.
 */
async function trackApiChange(auth: CurrentAuth, headerStore: { get(name: string): string | null }): Promise<CurrentAuth> {
  const changeSetId = headerStore.get(CHANGE_SET_HEADER)
  if (!changeSetId || !auth.api || isApiChangeRegistered(changeSetId)) return auth

  const method = headerStore.get('x-change-method') ?? 'POST'
  const path = (headerStore.get('x-change-path') ?? '/api').slice(0, 2_000)
  const userId = auth.user.id
  registerApiChange({ changeSetId, userId, api: true })
  try {
    await prisma.changeSet.create({
      data: {
        id: changeSetId,
        userId,
        apiTokenId: auth.api.tokenId,
        apiTokenName: auth.api.tokenName,
        method,
        path,
        label: describeTrackedChange(method, path),
        hasExternalSideEffects: pathHasExternalSideEffects(path),
      },
    })
    after(async () => {
      finishApiChange(changeSetId)
      const { commitChangeSet } = await import('./audit/change-history')
      // Scheitert der Abschluss, bleibt der gesicherte Stand als PENDING erhalten.
      await commitChangeSet(changeSetId, userId, true).catch((cause) => console.error('[API] Änderung nicht abgeschlossen:', changeSetId, cause))
    })
  } catch (cause) {
    finishApiChange(changeSetId)
    throw cause
  }
  return auth
}

async function attachRequestedChangeTracking(
  auth: CurrentAuth,
  headerStore: { get(name: string): string | null },
): Promise<CurrentAuth> {
  const changeSetId = headerStore.get('x-change-set-id')?.trim() ?? ''
  if (!/^[a-zA-Z0-9_-]{16,64}$/.test(changeSetId)) return auth

  const method = (headerStore.get('x-change-method') || 'PATCH').toUpperCase().slice(0, 10)
  const path = (headerStore.get('x-change-path') || '/api').slice(0, 2_000)
  const existing = await prisma.changeSet.findUnique({
    where: { id: changeSetId },
    select: { userId: true, status: true },
  })

  if (existing && (existing.userId !== auth.user.id || existing.status !== 'PENDING')) return auth
  if (!existing) {
    await prisma.changeSet.create({
      data: {
        id: changeSetId,
        userId: auth.user.id,
        method,
        path,
        label: describeTrackedChange(method, path),
        hasExternalSideEffects: pathHasExternalSideEffects(path),
      },
    })
  }

  activateChangeTracking({ changeSetId, userId: auth.user.id })
  return auth
}

/**
 * Authentifiziert aus Cookie ODER `Authorization: Bearer fib_…`.
 * Liefert `null`, wenn nichts Authentifiziertes gefunden wurde.
 */
export async function getCurrentUser(): Promise<CurrentUser | null> {
  const auth = await getCurrentAuth()
  return auth?.user ?? null
}

/** Confidential modules authenticate without creating general change-history entries. */
export async function getConfidentialUser(): Promise<CurrentUser | null> {
  const auth = await getCurrentAuth(false)
  if (auth?.portal) return null
  return auth?.user ?? null
}

/**
 * Wie {@link getCurrentUser}, liefert aber zusätzlich den Auth-Kontext
 * (Cookie vs. API-Token) — nützlich für Usage-Tracking und Rate-Limiting.
 */
export async function getCurrentAuth(trackChanges = true): Promise<CurrentAuth | null> {
  const cookieStore = await cookies()
  const headerStore = await headers()

  const bearer = extractBearer(headerStore.get('authorization'))
  if (bearer && bearer.startsWith('fib_')) {
    const tokenHash = sha256(bearer)
    const row = await prisma.apiToken.findUnique({
      where: { tokenHash },
      include: { user: true },
    })
    if (row && !row.revokedAt && (!row.expiresAt || row.expiresAt.getTime() > Date.now()) && row.user) {
      const tokenScopes = effectiveTokenScopes(row.scopes, await loadUserPermissions(row.userId))

      // Optional: X-Discord-Id-Header = "handle als dieser User"
      // → effektive Rechte = intersect(token-scopes, user-permissions)
      const impersonateDiscordId = headerStore.get('x-discord-id')?.trim()
      let effectiveScopes = tokenScopes
      let effectiveUser: CurrentUser | null = null
      let impersonation: CurrentAuth['impersonation'] | undefined

      if (impersonateDiscordId) {
        if (!/^\d{17,22}$/.test(impersonateDiscordId)) return null
        const impersonated = await loadUserByDiscordId(impersonateDiscordId)
        if (!impersonated) return null
        effectiveScopes = intersectPermissions(tokenScopes, impersonated.permissions)
        effectiveUser = {
          ...impersonated,
          groups: [{ id: 'api-token', name: 'API-Token' }],
          permissions: effectiveScopes,
        }
        impersonation = {
          discordId: impersonateDiscordId,
          userId: impersonated.id,
          displayName: impersonated.displayName,
        }
      } else {
        effectiveUser = buildApiUser(row.user, tokenScopes)
      }

      if (!effectiveUser) return null

      // Raw-SQL, damit die Zählung nicht im Änderungsverlauf landet. Ein Fehler darf den Request nicht stoppen.
      void prisma.$executeRaw`UPDATE ApiToken SET usageCount = usageCount + 1, lastUsedAt = ${new Date()} WHERE id = ${row.id}`
        .catch((e: unknown) => console.error('[API] Tokennutzung nicht gespeichert:', e))

      const resolvedAuth: CurrentAuth = {
        kind: 'api',
        user: effectiveUser,
        api: {
          tokenId: row.id,
          tokenName: row.name,
          tokenPrefix: row.prefix,
          tokenOwnerDisplayName: row.user.displayName,
          scopes: effectiveScopes,
        },
        impersonation,
      }
      // Auch vertrauliche Module: Über die API muss jede Änderung zurücknehmbar sein.
      return trackApiChange(resolvedAuth, headerStore)
    }
    return null
  }

  const cookieToken = cookieStore.get('auth-token')?.value
  if (cookieToken) {
    const payload = verifyToken(cookieToken)
    if (payload) {
      const user = await loadUserForAuth(payload.userId)
      if (user) {
        const auth: CurrentAuth = { kind: 'cookie', user, ...(payload.portal ? { portal: true } : {}) }
        return trackChanges ? attachRequestedChangeTracking(auth, headerStore) : auth
      }
    }
  }

  return null
}

/**
 * Lädt einen User per Discord-Snowflake inkl. effektiver Permissions + Gruppen.
 * Liefert `null`, wenn kein User mit dieser Discord-ID existiert.
 */
/**
 * Ermittelt die zusätzlichen Rechte, die ein Login-User über Units erhält.
 * Vereinigung aus (a) direkten Zuweisungen und (b) Agent-basiert
 * (discordId → Agent, nicht gekündigt → dessen Unit-Keys). Es zählen nur
 * `active` Units. Rückgabe: Liste roher `permissions`-Arrays (werden vom
 * Aufrufer zusammen mit den Gruppenrechten normalisiert).
 */
async function loadUserUnitPermissions(params: { userId: string; discordId: string | null }): Promise<unknown[]> {
  const { userId, discordId } = params
  const unitPermsLists: unknown[] = []
  const seenUnitIds = new Set<string>()
  const seenGroupIds = new Set<string>()

  const addUnitAccess = (unit: {
    id: string
    key: string
    name: string
    permissions: unknown
    isLeadership?: boolean
    group?: {
      id: string
      key: string
      name: string
      permissions: unknown
      active: boolean
    } | null
  }) => {
    if (seenUnitIds.has(unit.id)) return
    if (unit.group) {
      if (!unit.group.active) return
      if (!seenGroupIds.has(unit.group.id)) {
        seenGroupIds.add(unit.group.id)
        unitPermsLists.push(unit.group.permissions)
        unitPermsLists.push(automaticPermissionsForRoleNames([unit.group.key, unit.group.name]))
      }
      if (unit.isLeadership) unitPermsLists.push(['unit-leadership:manage'])
    } else {
      unitPermsLists.push(unit.permissions)
      unitPermsLists.push(automaticPermissionsForRoleNames([unit.key, unit.name]))
    }
    seenUnitIds.add(unit.id)
  }

  // Direkte Zuweisungen und die Personalakte unabhängig voneinander laden.
  const [directAssignments, agent] = await Promise.all([prisma.userUnitAssignment.findMany({
    where: { userId, unit: { active: true } },
    select: {
      unit: {
        select: {
          id: true,
          key: true,
          name: true,
          permissions: true,
          isLeadership: true,
          group: { select: { id: true, key: true, name: true, permissions: true, active: true } },
        },
      },
    },
  }), discordId
    ? prisma.agent.findFirst({
        where: { discordId, status: { not: 'TERMINATED' } },
        select: { unit: true, units: true },
      })
    : Promise.resolve(null)])
  for (const assignment of directAssignments) {
    addUnitAccess(assignment.unit)
  }

  if (discordId) {
    const keys = agent ? agentUnitKeys(agent) : []
    if (keys.length > 0) {
      const units = await prisma.unit.findMany({
        where: { key: { in: keys }, active: true },
        select: {
          id: true,
          key: true,
          name: true,
          permissions: true,
          isLeadership: true,
          group: { select: { id: true, key: true, name: true, permissions: true, active: true } },
        },
      })
      for (const unit of units) {
        addUnitAccess(unit)
      }
    }
  }

  return unitPermsLists
}

async function loadUserByDiscordId(discordId: string): Promise<CurrentUser | null> {
  const user = await prisma.user.findFirst({
    where: { discordId },
    select: {
      id: true,
      username: true,
      displayName: true,
      discordId: true,
      discordAvatar: true,
      discordDiscriminator: true,
      permissions: true,
      discordRolePermissions: true,
      group: { select: { id: true, name: true, permissions: true } },
      groupMemberships: {
        select: { group: { select: { id: true, name: true, permissions: true } } },
      },
    },
  })
  if (!user) return null

  const groupsById = new Map(user.groupMemberships.map((m) => [m.group.id, m.group]))
  if (user.group && !groupsById.has(user.group.id)) groupsById.set(user.group.id, user.group)
  const groups = Array.from(groupsById.values())
  const unitPerms = await loadUserUnitPermissions({ userId: user.id, discordId: user.discordId })
  const permissions = resolveEffectivePermissions(
    user.permissions,
    [
      user.discordRolePermissions,
      ...groups.map((g) => g.permissions),
      automaticPermissionsForRoleNames(groups.map((g) => g.name)),
      ...unitPerms,
    ],
  )
  const displayName = await resolveUserDisplayName(user)

  return {
    id: user.id,
    username: user.username,
    displayName,
    discordId: user.discordId,
    avatarUrl: storedDiscordAvatarUrl(user),
    groups: groups.map((g) => ({ id: g.id, name: g.name })),
    permissions,
  }
}

/** Lädt den effektiven Dashboard-User für signierte Discord-Interactions. */
export async function getUserByDiscordId(discordId: string) {
  return loadUserByDiscordId(discordId)
}

/**
 * Jeder API-Aufruf prüft den Nutzer; eine Seite feuert mehrere davon parallel.
 * Für kurze Zeit wird das Ergebnis geteilt – gleichzeitige Aufrufe warten auf
 * dieselbe Abfrage. Geänderte Rechte greifen spätestens nach {@link AUTH_CACHE_TTL_MS}.
 */
const AUTH_CACHE_TTL_MS = 10_000
const AUTH_CACHE_MAX = 1_000
const authUserCache = new Map<string, { expiresAt: number; user: Promise<CurrentUser | null> }>()

/** Nach Rechteänderungen aufrufen, damit sie sofort greifen. Ohne ID: alle. */
export function invalidateAuthCache(userId?: string) {
  if (userId) authUserCache.delete(userId)
  else authUserCache.clear()
}

function loadUserForAuth(userId: string): Promise<CurrentUser | null> {
  const cached = authUserCache.get(userId)
  if (cached && Date.now() < cached.expiresAt) return cached.user
  if (authUserCache.size >= AUTH_CACHE_MAX) {
    for (const [key, entry] of authUserCache) if (Date.now() >= entry.expiresAt) authUserCache.delete(key)
    if (authUserCache.size >= AUTH_CACHE_MAX) authUserCache.clear()
  }
  const user = loadUserForAuthUncached(userId)
  authUserCache.set(userId, { expiresAt: Date.now() + AUTH_CACHE_TTL_MS, user })
  user.catch(() => { if (authUserCache.get(userId)?.user === user) authUserCache.delete(userId) })
  return user
}

async function loadUserForAuthUncached(userId: string): Promise<CurrentUser | null> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      username: true,
      displayName: true,
      discordId: true,
      discordAvatar: true,
      discordDiscriminator: true,
      permissions: true,
      discordRolePermissions: true,
      group: { select: { id: true, name: true, permissions: true } },
      groupMemberships: {
        select: { group: { select: { id: true, name: true, permissions: true } } },
      },
    },
  })
  if (!user) return null

  const groupsById = new Map(user.groupMemberships.map((m) => [m.group.id, m.group]))
  if (user.group && !groupsById.has(user.group.id)) groupsById.set(user.group.id, user.group)
  const groups = Array.from(groupsById.values())

  // Unabhängig voneinander – parallel statt nacheinander.
  const [unitPerms, discordAdmin, displayName] = await Promise.all([
    loadUserUnitPermissions({ userId: user.id, discordId: user.discordId }),
    user.discordId ? isDiscordUserAdmin(user.discordId) : Promise.resolve(false),
    resolveUserDisplayName(user),
  ])
  let effectivePermissions = resolveEffectivePermissions(
    user.permissions,
    [
      user.discordRolePermissions,
      ...groups.map((g) => g.permissions),
      automaticPermissionsForRoleNames(groups.map((g) => g.name)),
      ...unitPerms,
    ],
  )
  const groupList = groups.map((g) => ({ id: g.id, name: g.name }))

  if (groups.some((g) => ['admin', 'administration'].includes(g.name.toLowerCase()))) {
    effectivePermissions = [...PERMISSIONS]
  }

  if (discordAdmin) {
    effectivePermissions = [...PERMISSIONS]
    if (!groupList.some((g) => g.name.toLowerCase() === 'admin')) {
      groupList.unshift({ id: 'discord-admin', name: 'Admin' })
    }
  }

  return {
    id: user.id,
    username: user.username,
    displayName,
    discordId: user.discordId,
    avatarUrl: storedDiscordAvatarUrl(user),
    groups: groupList,
    permissions: effectivePermissions,
  }
}

async function loadUserPermissions(userId: string): Promise<Permission[]> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      discordId: true,
      permissions: true,
      discordRolePermissions: true,
      group: { select: { name: true, permissions: true } },
      groupMemberships: { select: { group: { select: { name: true, permissions: true } } } },
    },
  })
  if (!user) return []
  const unitPerms = await loadUserUnitPermissions({ userId, discordId: user.discordId })
  const groups = user.groupMemberships.map((membership) => membership.group)
  if (user.group && !groups.some((group) => group.name === user.group?.name)) groups.push(user.group)
  return resolveEffectivePermissions(
    user.permissions,
    [
      user.discordRolePermissions,
      ...groups.map((group) => group.permissions),
      automaticPermissionsForRoleNames(groups.map((group) => group.name)),
      ...unitPerms,
    ],
  )
}

function effectiveTokenScopes(raw: unknown, userPermissions: Permission[]): Permission[] {
  const explicit = normalizePermissions(raw)
  if (explicit.length === 0) return userPermissions
  const userSet = new Set(userPermissions)
  return explicit.filter((s) => userSet.has(s))
}

function buildApiUser(
  user: { id: string; username: string; displayName: string; discordId: string | null; discordAvatar: string | null; discordDiscriminator: string | null },
  scopes: Permission[],
): CurrentUser {
  let avatarUrl: string | null = null
  if (user.discordId) {
    if (user.discordAvatar) {
      const ext = user.discordAvatar.startsWith('a_') ? 'gif' : 'png'
      avatarUrl = `https://cdn.discordapp.com/avatars/${user.discordId}/${user.discordAvatar}.${ext}?size=96`
    } else {
      const parsed = Number.parseInt(user.discordDiscriminator || '', 10)
      const idx = Number.isFinite(parsed) && parsed > 0
        ? parsed % 5
        : user.discordId.split('').reduce((s, c) => s + c.charCodeAt(0), 0) % 6
      avatarUrl = `https://cdn.discordapp.com/embed/avatars/${idx}.png`
    }
  }
  return {
    id: user.id,
    username: user.username,
    displayName: user.displayName,
    discordId: user.discordId,
    avatarUrl,
    groups: [{ id: 'api-token', name: 'API-Token' }],
    permissions: scopes,
  }
}

/**
 * Für Bewerber-, Test- und Benachrichtigungs-Routen: akzeptiert auch
 * Portal-Sitzungen. Alles andere nutzt {@link requireAuth}.
 */
export async function requirePortalAuth() {
  const auth = await getCurrentAuth()
  if (!auth) throw new Error('Unauthorized')
  return auth.user
}

export async function requireAuth(allowedRoles?: string[], allowedPermissions?: Permission[]) {
  const auth = await getCurrentAuth()
  if (!auth) throw new Error('Unauthorized')
  // Portal-Konten (jedes Discord-Mitglied kann sich per Vertragslink anmelden)
  // dürfen nicht in Dashboard-Routen, die nur „eingeloggt“ voraussetzen.
  if (auth.portal) throw new Error('Forbidden')
  const user = auth.user

  const hasRoles = Array.isArray(allowedRoles) && allowedRoles.length > 0
  const hasPermissions = Array.isArray(allowedPermissions) && allowedPermissions.length > 0

  if (!hasRoles && !hasPermissions) return user

  if (hasRoles) {
    const allowedLower = allowedRoles!.map((r) => String(r).toLowerCase())
    if (user.groups.some((group) => allowedLower.includes(group.name.toLowerCase()))) return user
  }

  if (hasPermissions && hasAnyPermission(user, allowedPermissions!)) return user

  throw new Error('Forbidden')
}

export async function requirePermission(permissions: Permission | Permission[]) {
  const auth = await getCurrentAuth()
  if (!auth) throw new Error('Unauthorized')
  const list = Array.isArray(permissions) ? permissions : [permissions]
  if (!hasAnyPermission(auth.user, list)) throw new Error('Forbidden')
  return auth.user
}

/**
 * Wie {@link requirePermission}, liefert aber zusätzlich den Auth-Kontext
 * (nützlich für Token-Usage-Tracking nach dem Request).
 */
export async function requireAuthContext(permissions: Permission | Permission[]) {
  const auth = await getCurrentAuth()
  if (!auth) throw new Error('Unauthorized')
  const list = Array.isArray(permissions) ? permissions : [permissions]
  if (!hasAnyPermission(auth.user, list)) throw new Error('Forbidden')
  return auth
}
