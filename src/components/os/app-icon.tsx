'use client'

import Image from 'next/image'
import { memo } from 'react'

import type { OsAppDefinition, OsIconKey } from '@/lib/os/registry'
import { sanitizeUnitIcon } from '@/lib/units/unit-modules'

function artwork(key: OsIconKey) {
  if (key.startsWith('unit:')) return `unit-${sanitizeUnitIcon(key.slice(5))}`
  return key === 'statistics' ? 'overview' : key
}

export const AppIcon = memo(function AppIcon({ app, size = 48, className }: {
  app: Pick<OsAppDefinition, 'icon' | 'tint' | 'color' | 'name'> & { id?: string }
  size?: number
  className?: string
}) {
  return (
    <span className={`os-app-icon ${className ?? ''}`} style={{ width: size, height: size }} aria-hidden>
      <Image src={`/os/icons/${artwork(app.icon)}.webp`} alt="" width={size} height={size} draggable={false} unoptimized />
    </span>
  )
})
