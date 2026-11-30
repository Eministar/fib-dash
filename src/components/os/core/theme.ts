'use client'

import { useSystemDark } from '../hooks'
import { usePrefs } from './os-context'

/** Aufgelöstes Farbschema – „Automatisch“ folgt dem Gerät. */
export function useResolvedTheme(): 'light' | 'dark' {
  const theme = usePrefs((prefs) => prefs.appearance.theme)
  const systemDark = useSystemDark()
  return theme === 'auto' ? (systemDark ? 'dark' : 'light') : theme
}
