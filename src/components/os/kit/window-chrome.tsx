'use client'

import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { useMemo } from 'react'

export interface PageChrome {
  /** Aktuelle Adresse mit Suchparametern; die Werkzeuge steuern damit ihre Ansicht. */
  path: string
  /** Seite wechseln und Titel setzen. `replace`: ohne eigenen Eintrag im Verlauf. */
  navigate: (path: string, title?: string, options?: { replace?: boolean }) => void
}

export function useWindowChrome(): PageChrome {
  const router = useRouter()
  const pathname = usePathname()
  const search = useSearchParams().toString()
  const path = search ? `${pathname}?${search}` : pathname
  return useMemo(() => ({
    path,
    navigate: (target, title, options) => {
      if (title) document.title = `${title} · FIB`
      if (target !== path) router[options?.replace ? 'replace' : 'push'](target)
    },
  }), [path, router])
}
