export const AGENCY_ACCESS_AUTHORITIES = {
  NWPD: { label: 'Nerowood Police Department', requiresRankAndServiceNumber: true },
  NWMD: { label: 'Nerowood Medical Department', requiresRankAndServiceNumber: true },
  PARL: { label: 'Parlament of Nerowood', requiresRankAndServiceNumber: false },
  ANALYST: { label: 'Analysten', requiresRankAndServiceNumber: false },
} as const

export type AgencyAccessAuthority = keyof typeof AGENCY_ACCESS_AUTHORITIES
export type AgencyAccessRoleMap = Record<AgencyAccessAuthority, string>

export const EMPTY_AGENCY_ACCESS_ROLE_MAP: AgencyAccessRoleMap = {
  NWPD: '',
  NWMD: '',
  PARL: '',
  ANALYST: '',
}

export function isAgencyAccessAuthority(value: string): value is AgencyAccessAuthority {
  return Object.prototype.hasOwnProperty.call(AGENCY_ACCESS_AUTHORITIES, value)
}

export function cleanAgencyAccessRoleMap(value: unknown): AgencyAccessRoleMap {
  const source = value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {}
  const roleId = (authority: AgencyAccessAuthority) => {
    const value = source[authority]
    return typeof value === 'string' && /^\d{17,22}$/.test(value.trim()) ? value.trim() : ''
  }

  return {
    NWPD: roleId('NWPD'),
    NWMD: roleId('NWMD'),
    PARL: roleId('PARL'),
    ANALYST: roleId('ANALYST'),
  }
}

export function agencyAccessNickname(profile: {
  authority: AgencyAccessAuthority
  firstName: string
  lastName: string
  serviceNumber: string
}) {
  const badge = profile.authority === 'PARL' ? 'PARL' : `${profile.authority}-${profile.serviceNumber}`
  const nickname = profile.authority === 'ANALYST'
    ? `NV | ${profile.firstName} ${profile.lastName}`.replace(/\s+/g, ' ').trim()
    : `[${badge}] ${profile.firstName} ${profile.lastName}`.replace(/\s+/g, ' ').trim()
  return [...nickname].length <= 32 ? nickname : null
}
