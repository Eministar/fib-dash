import type { CSSProperties } from 'react'

import type { WallpaperId } from '@/lib/os/preferences'

export interface WallpaperDef {
  id: WallpaperId
  name: string
  /** Helle Hintergründe brauchen dunkle Schrift unter den Schreibtischsymbolen. */
  tone: 'dark' | 'light'
  /** Siegel als zurückhaltendes Wasserzeichen (Deckkraft). */
  seal?: number
  style: (customUrl: string) => CSSProperties
}

export const WALLPAPER_DEFS: WallpaperDef[] = [
  {
    id: 'bloom',
    name: 'Hafenpanorama',
    tone: 'dark',
    style: () => ({ backgroundColor: '#0a1422', backgroundImage: 'url(/os/wallpapers/harbor.webp)', backgroundPosition: 'center center' }),
  },
  {
    id: 'nightfall',
    name: 'Los Santos bei Nacht',
    tone: 'dark',
    style: () => ({ backgroundColor: '#0b0d1e', backgroundImage: 'url(/os/wallpapers/los-santos.svg)' }),
  },
  {
    id: 'bureau',
    name: 'Bureau',
    tone: 'dark',
    seal: 0.075,
    style: () => ({
      backgroundColor: '#080b10',
      backgroundImage: 'radial-gradient(90% 70% at 50% 42%, #18222f 0%, #0b1017 58%, #05070a 100%)',
    }),
  },
  {
    id: 'contour',
    name: 'Höhenlinien',
    tone: 'dark',
    style: () => ({ backgroundColor: '#080b10', backgroundImage: 'url(/os/wallpapers/contour.svg)' }),
  },
  {
    id: 'grid',
    name: 'Lagetisch',
    tone: 'dark',
    style: () => ({
      backgroundColor: '#0b0e12',
      backgroundImage: [
        'radial-gradient(80% 60% at 50% 40%, rgba(120, 150, 185, 0.10), transparent 70%)',
        'linear-gradient(rgba(150, 175, 205, 0.09) 1px, transparent 1px)',
        'linear-gradient(90deg, rgba(150, 175, 205, 0.09) 1px, transparent 1px)',
        'linear-gradient(rgba(150, 175, 205, 0.04) 1px, transparent 1px)',
        'linear-gradient(90deg, rgba(150, 175, 205, 0.04) 1px, transparent 1px)',
      ].join(', '),
      backgroundSize: 'cover, 120px 120px, 120px 120px, 24px 24px, 24px 24px',
      backgroundPosition: 'center, -1px -1px, -1px -1px, -1px -1px, -1px -1px',
    }),
  },
  {
    id: 'operation',
    name: 'Einsatz',
    tone: 'dark',
    style: () => ({
      backgroundColor: '#06080b',
      backgroundImage: 'linear-gradient(180deg, rgba(4, 6, 9, 0.55), rgba(4, 6, 9, 0.35) 40%, rgba(4, 6, 9, 0.7)), url(/home/banner.png)',
    }),
  },
  {
    id: 'dawn',
    name: 'Morgengrau',
    tone: 'light',
    seal: 0.11,
    style: () => ({
      backgroundColor: '#d9dde2',
      backgroundImage: 'radial-gradient(100% 80% at 50% 30%, #f1f2f4 0%, #d8dce1 60%, #c5cad1 100%)',
    }),
  },
  {
    id: 'graphite',
    name: 'Graphit',
    tone: 'dark',
    style: () => ({ backgroundColor: '#14161a' }),
  },
  {
    id: 'custom',
    name: 'Eigenes Bild',
    tone: 'dark',
    // Nur https-Adressen (geprüft in den Einstellungen); CSS-Sonderzeichen sind dort ausgeschlossen.
    style: (url) => (url ? { backgroundColor: '#0a0d12', backgroundImage: `url("${url}")` } : { backgroundColor: '#14161a' }),
  },
]

export function wallpaperDef(id: WallpaperId) {
  return WALLPAPER_DEFS.find((wallpaper) => wallpaper.id === id) ?? WALLPAPER_DEFS[0]
}
