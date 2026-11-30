'use client'

import { useEffect } from 'react'

import { SETTINGS_APP_ID } from '@/lib/os/registry'
import { isSystemModifierHeld, matchShortcut, shortcutAllowedWhileTyping, type ShortcutId } from '@/lib/os/shortcuts'

import { useOs, usePrefs } from './core/os-context'

function isEditable(target: EventTarget | null) {
  const el = target as HTMLElement | null
  if (!el || typeof el.tagName !== 'string') return false
  return el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable
}

/**
 * Systemkürzel und automatische Sperre. Die Tasten kommen sowohl aus dem OS
 * selbst als auch aus den Frames (siehe FrameHost) – beide landen hier.
 */
export function SystemController() {
  const { wm, mac, lock } = useOs()
  const shortcutsEnabled = usePrefs((prefs) => prefs.keyboard.shortcuts)
  const autoLockMinutes = usePrefs((prefs) => prefs.security.autoLockMinutes)

  useEffect(() => {
    const focused = () => wm.state.focusedId
    const run = (id: ShortcutId): boolean => {
      const state = wm.state
      if (state.locked) return false
      const current = focused()
      switch (id) {
        case 'search': wm.toggleOverlay('spotlight'); return true
        case 'launchpad': wm.toggleOverlay('launchpad'); return true
        case 'missionControl': wm.toggleOverlay('mission'); return true
        case 'showDesktop': wm.toggleShowDesktop(); return true
        case 'notifications': wm.togglePanel('notifications'); return true
        case 'settings': wm.openApp(SETTINGS_APP_ID); return true
        case 'lock': void lock('manual'); return true
        case 'nextWindow': wm.switcherStep(1); return true
        case 'previousWindow': wm.switcherStep(-1); return true
        case 'newWindow': {
          const window = current ? state.windows[current] : null
          if (!window) return false
          wm.openApp(window.appId, { newWindow: true })
          return true
        }
        case 'closeWindow': if (!current) return false; void wm.close(current); return true
        case 'minimizeWindow': if (!current) return false; wm.minimize(current); return true
        case 'toggleMaximize': if (!current) return false; wm.toggleMaximize(current); return true
        case 'toggleFullscreen': if (!current) return false; wm.toggleFullscreen(current); return true
        case 'snapLeft': if (!current) return false; wm.snap(current, 'left'); return true
        case 'snapRight': if (!current) return false; wm.snap(current, 'right'); return true
        default: {
          const workspace = /^workspace(\d)$/.exec(id)
          if (workspace) { wm.switchWorkspace(Number(workspace[1]) - 1); return true }
          const move = /^moveToWorkspace(\d)$/.exec(id)
          if (move && current) { wm.moveToWorkspace(current, Number(move[1]) - 1); wm.switchWorkspace(Number(move[1]) - 1); wm.focus(current); return true }
          return false
        }
      }
    }

    const handler = (event: KeyboardEvent): boolean => {
      if (!shortcutsEnabled && !(event.code === 'KeyK' && (event.ctrlKey || event.metaKey))) return false
      if (event.repeat && !['KeyJ'].includes(event.code)) return false
      const id = matchShortcut(event, mac)
      if (!id) return false
      if (isEditable(event.target) && !shortcutAllowedWhileTyping(id, mac)) return false
      return run(id)
    }
    const keyUp = (event: KeyboardEvent) => {
      // Fensterwechsler: Loslassen der Systemtaste wählt das markierte Fenster.
      if (wm.state.switcher && !isSystemModifierHeld(event, mac)) wm.commitSwitcher()
    }

    wm.setKeyHandlers(handler, keyUp)
    const onKeyDown = (event: KeyboardEvent) => {
      wm.onActivity?.()
      if (event.key === 'Escape') {
        if (wm.state.switcher) { wm.cancelSwitcher(); event.preventDefault(); return }
        if (wm.state.overlay) { wm.setOverlay(null); event.preventDefault(); return }
        if (wm.state.panel) { wm.setPanel(null); event.preventDefault(); return }
      }
      if (handler(event)) {
        event.preventDefault()
        event.stopPropagation()
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('keyup', keyUp, true)
    // Verliert das Fenster den Fokus, gilt der Wechsler als abgebrochen.
    const onBlur = () => { if (wm.state.switcher) wm.commitSwitcher() }
    window.addEventListener('blur', onBlur)
    return () => {
      if (wm.keyHandler === handler) wm.setKeyHandlers(null, null)
      window.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('keyup', keyUp, true)
      window.removeEventListener('blur', onBlur)
    }
  }, [lock, mac, shortcutsEnabled, wm])

  /* Automatische Sperre nach Inaktivität (Zeiger und Tastatur, auch in Frames). */
  useEffect(() => {
    if (!autoLockMinutes) {
      wm.setActivityHandler(null)
      return
    }
    let last = Date.now()
    const touch = () => { last = Date.now() }
    wm.setActivityHandler(touch)
    window.addEventListener('pointerdown', touch, true)
    window.addEventListener('pointermove', touch, { passive: true })
    window.addEventListener('wheel', touch, { passive: true })
    const timer = window.setInterval(() => {
      if (!wm.state.locked && Date.now() - last > autoLockMinutes * 60_000) void lock('idle')
    }, 15_000)
    return () => {
      wm.setActivityHandler(null)
      window.removeEventListener('pointerdown', touch, true)
      window.removeEventListener('pointermove', touch)
      window.removeEventListener('wheel', touch)
      window.clearInterval(timer)
    }
  }, [autoLockMinutes, lock, wm])

  return null
}
