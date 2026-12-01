'use client'

import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { createContext, useCallback, useContext, useMemo, type ComponentProps, type ReactNode } from 'react'

import { appPaths, isSafeInternalPath, resolveAppForPath } from '@/lib/os/registry'

import { useOs } from '../core/os-context'
import { useWindowChrome } from './window-chrome'

const NavigationContext = createContext<{
  path: string
  getPath: () => string
  navigate: (target: string) => void
  canNavigate: (target: string) => boolean
  openNew: (target: string) => void
} | null>(null)

export function AppNavigation({ children }: { children: ReactNode }) {
  const { windowId, path } = useWindowChrome()
  const { wm, apps } = useOs()
  const canNavigate = (target: string) => isSafeInternalPath(target)
    && Boolean(resolveAppForPath(target, apps) || target.startsWith('/form-tests/manage/'))
  const getPath = useCallback(() => wm.state.windows[windowId]?.path ?? '/dashboard', [wm, windowId])
  const navigate = useCallback((href: string) => {
    const target = href.startsWith('?') ? `${getPath().split(/[?#]/)[0]}${href}` : href
    if (!isSafeInternalPath(target)) return
    const app = apps.find((item) => item.id === wm.state.windows[windowId]?.appId)
    const candidate = target.split(/[?#]/)[0]
    if (app && appPaths(app).some((prefix) => candidate === prefix || candidate.startsWith(`${prefix}/`))) wm.navigate(windowId, target)
    else wm.openPath(target)
  }, [apps, getPath, windowId, wm])

  return (
    <NavigationContext.Provider value={{ path: path ?? '/dashboard', getPath, canNavigate, navigate, openNew: (target) => { wm.openPath(target, { newWindow: true }) } }}>
      {children}
    </NavigationContext.Provider>
  )
}

export function useAppNavigation() {
  return useContext(NavigationContext)
}

export function useAppRouter() {
  const router = useRouter()
  const navigation = useAppNavigation()
  const navigate = navigation?.navigate
  return useMemo(() => navigate ? { ...router, push: navigate, replace: navigate } : router, [navigate, router])
}

export function useAppSearchParams() {
  const search = useSearchParams()
  const path = useAppNavigation()?.path
  return useMemo(() => path ? new URL(path, 'https://fib.invalid').searchParams : search, [path, search])
}

export default function AppLink(props: ComponentProps<typeof Link>) {
  const navigation = useAppNavigation()
  const { href, onClick, target, download } = props
  return (
    <Link
      {...props}
      prefetch={navigation ? false : props.prefetch}
      onClick={(event) => {
        onClick?.(event)
        if (!navigation || event.defaultPrevented || target === '_blank' || download
          || event.button !== 0 || event.shiftKey || event.altKey
          || typeof href !== 'string' || !navigation.canNavigate(href)) return
        event.preventDefault()
        if (event.ctrlKey || event.metaKey) navigation.openNew(href)
        else navigation.navigate(href)
      }}
    />
  )
}
