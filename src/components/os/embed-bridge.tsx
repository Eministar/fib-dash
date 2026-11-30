'use client'

import { useEffect, useState } from 'react'
import { usePathname, useRouter } from 'next/navigation'

import { startPageAction } from '@/hooks/use-page-action'
import { useNewShortcut } from '@/hooks/use-new-shortcut'
import { OS_FRAME_KEY, getOsHost, type OsFrameApi } from '@/lib/os/embed'

/** Läuft diese Seite in einem FIB-OS-Fenster? `null`, solange es noch nicht feststeht (SSR/Hydration). */
export function useOsEmbedded(): boolean | null {
  const [embedded, setEmbedded] = useState<boolean | null>(null)
  useEffect(() => {
    setEmbedded(getOsHost() !== null)
  }, [])
  return embedded
}

function currentPath() {
  return `${window.location.pathname}${window.location.search}${window.location.hash}`
}

/**
 * Gegenstück zum Host in jeder eingebetteten Seite:
 * - meldet Pfad und Titel (Fenstertitel, Sitzungswiederherstellung),
 * - bietet dem Host weiche Navigation über den eigenen Router an,
 * - leitet Links in andere Apps an den Host weiter, statt das Fenster umzubiegen.
 */
export function EmbedBridge() {
  const router = useRouter()
  const pathname = usePathname()
  useNewShortcut()

  useEffect(() => {
    const api: OsFrameApi = {
      navigate: (path) => router.push(path),
      back: () => window.history.back(),
      forward: () => window.history.forward(),
      pageAction: (path, action) => startPageAction(path, action, router.push),
    }
    window[OS_FRAME_KEY] = api
    return () => {
      if (window[OS_FRAME_KEY] === api) delete window[OS_FRAME_KEY]
    }
  }, [router])

  // Pfad und Titel melden – auch bei Query-Änderungen, die der Router ohne Pfadwechsel macht.
  useEffect(() => {
    let last = ''
    const report = () => {
      const host = getOsHost()
      const key = `${currentPath()}\n${document.title}`
      if (!host || key === last) return
      last = key
      host.reportLocation(window, currentPath(), document.title)
    }
    report()
    const titleEl = document.querySelector('title')
    const observer = titleEl ? new MutationObserver(report) : null
    if (titleEl) observer?.observe(titleEl, { childList: true, characterData: true, subtree: true })
    const head = new MutationObserver(report)
    head.observe(document.head, { childList: true })
    const interval = window.setInterval(report, 1500)
    window.addEventListener('popstate', report)
    return () => {
      observer?.disconnect()
      head.disconnect()
      window.clearInterval(interval)
      window.removeEventListener('popstate', report)
    }
  }, [pathname])

  // Links in andere Apps: in deren Fenster öffnen. Strg/⌘/Mittelklick: neues Fenster.
  useEffect(() => {
    const handle = (event: MouseEvent, middle: boolean) => {
      if (event.defaultPrevented) return
      if (!middle && event.button !== 0) return
      if (event.shiftKey || event.altKey) return
      const anchor = (event.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null
      if (!anchor || anchor.hasAttribute('download')) return
      if (anchor.target && anchor.target !== '_self' && !middle) return
      const url = new URL(anchor.href, window.location.href)
      if (url.origin !== window.location.origin) return
      if (url.pathname.startsWith('/api/')) return
      const host = getOsHost()
      if (!host) return
      const newWindow = middle || event.ctrlKey || event.metaKey
      if (host.routeLink(window, { path: `${url.pathname}${url.search}${url.hash}`, newWindow })) {
        event.preventDefault()
        event.stopPropagation()
      }
    }
    const onClick = (event: MouseEvent) => handle(event, false)
    const onAux = (event: MouseEvent) => { if (event.button === 1) handle(event, true) }
    document.addEventListener('click', onClick, true)
    document.addEventListener('auxclick', onAux, true)
    return () => {
      document.removeEventListener('click', onClick, true)
      document.removeEventListener('auxclick', onAux, true)
    }
  }, [])

  return null
}
