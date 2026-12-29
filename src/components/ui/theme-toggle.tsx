'use client'

import { Moon, Sun } from 'lucide-react'
import { useEffect } from 'react'
import { THEME_KEY } from '@/lib/theme'

function apply(dark: boolean) {
  if (dark) document.documentElement.dataset.theme = 'dark'
  else delete document.documentElement.dataset.theme
}

/** Schaltet zwischen hell und dunkel um. Welche Beschriftung sichtbar ist, entscheidet theme.css. */
export function ThemeToggle() {
  // Baut Next die Seite erst im Browser auf (etwa nach einem Serverfehler), lief das Startskript aus layout.tsx nicht.
  useEffect(() => {
    try { apply(localStorage.getItem(THEME_KEY) === 'dark') } catch { /* bleibt hell */ }
  }, [])
  const toggle = () => {
    const dark = document.documentElement.dataset.theme !== 'dark'
    apply(dark)
    try { localStorage.setItem(THEME_KEY, dark ? 'dark' : 'light') } catch { /* gilt dann nur bis zum Neuladen */ }
  }
  return (
    <button type="button" className="theme-toggle" onClick={toggle}>
      <span data-for="light"><Moon size={13} aria-hidden />Dunkel</span>
      <span data-for="dark"><Sun size={13} aria-hidden />Hell</span>
    </button>
  )
}
