/**
 * Fenstergeometrie von FIB OS. Reine Funktionen ohne DOM, damit Platzierung,
 * Einrasten und Begrenzung ohne Browser testbar bleiben.
 */

export interface Point { x: number; y: number }
export interface Size { width: number; height: number }
export interface Bounds extends Point, Size {}

export type SnapZone = 'left' | 'right' | 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right' | 'maximize'
export type ResizeEdge = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw'

/** Höhe der Titelleiste. Sie muss immer greifbar bleiben. */
export const TITLEBAR_HEIGHT = 38
/** So viel der Titelleiste bleibt seitlich mindestens sichtbar. */
export const MIN_VISIBLE_WIDTH = 120
/** Versatz beim Kaskadieren neuer Fenster. */
export const CASCADE_STEP = 28

export interface SizeLimits {
  minWidth: number
  minHeight: number
  maxWidth?: number
  maxHeight?: number
}

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), Math.max(min, max))

/** Größe innerhalb der App-Grenzen und des Arbeitsbereichs. */
export function clampSize(size: Size, limits: SizeLimits, area: Size): Size {
  const maxWidth = Math.min(limits.maxWidth ?? Infinity, area.width)
  const maxHeight = Math.min(limits.maxHeight ?? Infinity, area.height)
  return {
    width: Math.round(clamp(size.width, Math.min(limits.minWidth, area.width), maxWidth)),
    height: Math.round(clamp(size.height, Math.min(limits.minHeight, area.height), maxHeight)),
  }
}

/**
 * Hält ein Fenster bedienbar: nie über der Menüleiste, die Titelleiste nie
 * unter dem Arbeitsbereich und seitlich immer ein greifbares Stück sichtbar.
 */
export function clampBounds(bounds: Bounds, area: Bounds, limits: SizeLimits): Bounds {
  const size = clampSize(bounds, limits, area)
  const minX = area.x - size.width + MIN_VISIBLE_WIDTH
  const maxX = area.x + area.width - MIN_VISIBLE_WIDTH
  const minY = area.y
  const maxY = area.y + area.height - TITLEBAR_HEIGHT
  return {
    x: Math.round(clamp(bounds.x, minX, maxX)),
    y: Math.round(clamp(bounds.y, minY, maxY)),
    ...size,
  }
}

/** Vollständig im Arbeitsbereich – für neu geöffnete und wiederhergestellte Fenster. */
export function fitBounds(bounds: Bounds, area: Bounds, limits: SizeLimits): Bounds {
  const size = clampSize(bounds, limits, area)
  return {
    x: Math.round(clamp(bounds.x, area.x, area.x + area.width - size.width)),
    y: Math.round(clamp(bounds.y, area.y, area.y + area.height - size.height)),
    ...size,
  }
}

/**
 * Platziert ein neues Fenster: leicht über der Mitte, und – falls dort schon
 * eines liegt – kaskadiert, damit kein Fenster ein anderes exakt verdeckt.
 */
export function placeNewWindow(size: Size, area: Bounds, existing: readonly Point[], limits: SizeLimits): Bounds {
  const fitted = clampSize(size, limits, area)
  const startX = area.x + Math.round((area.width - fitted.width) / 2)
  const startY = area.y + Math.max(0, Math.round((area.height - fitted.height) * 0.38))
  const occupied = (x: number, y: number) =>
    existing.some((point) => Math.abs(point.x - x) < CASCADE_STEP / 2 && Math.abs(point.y - y) < CASCADE_STEP / 2)

  let x = startX
  let y = startY
  for (let attempt = 0; attempt < 24 && occupied(x, y); attempt += 1) {
    x += CASCADE_STEP
    y += CASCADE_STEP
    // Am Rand wieder oben links in der Kaskade anfangen.
    if (x + fitted.width > area.x + area.width || y + fitted.height > area.y + area.height) {
      x = area.x + CASCADE_STEP * ((attempt % 4) + 1)
      y = area.y + CASCADE_STEP * ((attempt % 3) + 1)
    }
  }
  return fitBounds({ x, y, ...fitted }, area, limits)
}

/** Welche Einrastzone liegt unter dem Zeiger? `null`, wenn keine. */
export function snapZoneAt(point: Point, area: Bounds, threshold = 8, corner = 56): SnapZone | null {
  const atLeft = point.x <= area.x + threshold
  const atRight = point.x >= area.x + area.width - threshold
  const atTop = point.y <= area.y + threshold
  const nearTop = point.y <= area.y + corner
  const nearBottom = point.y >= area.y + area.height - corner

  if (atLeft) return nearTop ? 'top-left' : nearBottom ? 'bottom-left' : 'left'
  if (atRight) return nearTop ? 'top-right' : nearBottom ? 'bottom-right' : 'right'
  if (atTop) {
    if (point.x <= area.x + corner) return 'top-left'
    if (point.x >= area.x + area.width - corner) return 'top-right'
    return 'maximize'
  }
  return null
}

/** Zielrechteck einer Einrastzone. */
export function snapBounds(zone: SnapZone, area: Bounds, gap = 0): Bounds {
  const halfW = Math.floor((area.width - gap * 3) / 2)
  const halfH = Math.floor((area.height - gap * 3) / 2)
  const left = area.x + gap
  const right = area.x + gap * 2 + halfW
  const top = area.y + gap
  const bottom = area.y + gap * 2 + halfH
  const fullH = area.height - gap * 2
  switch (zone) {
    case 'maximize': return { x: area.x + gap, y: top, width: area.width - gap * 2, height: fullH }
    case 'left': return { x: left, y: top, width: halfW, height: fullH }
    case 'right': return { x: right, y: top, width: area.x + area.width - gap - right, height: fullH }
    case 'top-left': return { x: left, y: top, width: halfW, height: halfH }
    case 'top-right': return { x: right, y: top, width: area.x + area.width - gap - right, height: halfH }
    case 'bottom-left': return { x: left, y: bottom, width: halfW, height: area.y + area.height - gap - bottom }
    case 'bottom-right': return { x: right, y: bottom, width: area.x + area.width - gap - right, height: area.y + area.height - gap - bottom }
  }
}

/** Gegenstück für Split-Screen: die andere Hälfte. */
export function oppositeZone(zone: SnapZone): SnapZone | null {
  switch (zone) {
    case 'left': return 'right'
    case 'right': return 'left'
    case 'top-left': return 'top-right'
    case 'top-right': return 'top-left'
    case 'bottom-left': return 'bottom-right'
    case 'bottom-right': return 'bottom-left'
    default: return null
  }
}

/**
 * Größenänderung an einer Kante: die gegenüberliegende Kante bleibt stehen,
 * Mindest-/Maximalgrößen und Arbeitsbereich werden eingehalten.
 */
export function resizeBounds(start: Bounds, edge: ResizeEdge, dx: number, dy: number, limits: SizeLimits, area: Bounds): Bounds {
  const maxWidth = Math.min(limits.maxWidth ?? Infinity, area.width)
  const maxHeight = Math.min(limits.maxHeight ?? Infinity, area.height)
  let { x, y, width, height } = start

  if (edge.includes('e')) {
    width = clamp(start.width + dx, limits.minWidth, Math.min(maxWidth, area.x + area.width - start.x))
  }
  if (edge.includes('s')) {
    height = clamp(start.height + dy, limits.minHeight, Math.min(maxHeight, area.y + area.height - start.y))
  }
  if (edge.includes('w')) {
    const right = start.x + start.width
    width = clamp(start.width - dx, limits.minWidth, Math.min(maxWidth, right - area.x))
    x = right - width
  }
  if (edge.includes('n')) {
    const bottom = start.y + start.height
    height = clamp(start.height - dy, limits.minHeight, Math.min(maxHeight, bottom - area.y))
    y = bottom - height
  }
  return { x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(height) }
}

/**
 * Zieht man ein maximiertes oder eingerastetes Fenster ab, bekommt es seine
 * alte Größe zurück – und der Zeiger bleibt an derselben relativen Stelle
 * der Titelleiste, statt das Fenster wegspringen zu lassen.
 */
export function restoreUnderPointer(pointer: Point, current: Bounds, restore: Size, area: Bounds): Bounds {
  const ratio = current.width > 0 ? (pointer.x - current.x) / current.width : 0.5
  const x = Math.round(pointer.x - restore.width * clamp(ratio, 0, 1))
  const y = Math.max(area.y, pointer.y - Math.min(pointer.y - current.y, TITLEBAR_HEIGHT - 8))
  return { x, y, width: restore.width, height: restore.height }
}

export interface MissionSlot { x: number; y: number; scale: number }

/**
 * Raster für die Fensterübersicht: jedes Fenster bekommt eine Zelle und wird
 * darin maßstabsgetreu verkleinert. Die Reihenfolge folgt der Lage auf dem
 * Bildschirm, damit man Fenster dort wiederfindet, wo man sie erwartet.
 */
export function missionControlLayout(windows: readonly { id: string; bounds: Bounds }[], area: Bounds, gap = 28): Map<string, MissionSlot> {
  const result = new Map<string, MissionSlot>()
  const count = windows.length
  if (count === 0) return result

  const aspect = area.width / Math.max(area.height, 1)
  const cols = Math.max(1, Math.min(count, Math.round(Math.sqrt(count * aspect))))
  const rows = Math.ceil(count / cols)
  const cellW = (area.width - gap * (cols + 1)) / cols
  const cellH = (area.height - gap * (rows + 1)) / rows

  const ordered = [...windows].sort((a, b) => {
    const rowA = Math.floor((a.bounds.y + a.bounds.height / 2) / Math.max(area.height / rows, 1))
    const rowB = Math.floor((b.bounds.y + b.bounds.height / 2) / Math.max(area.height / rows, 1))
    return rowA - rowB || a.bounds.x - b.bounds.x || a.id.localeCompare(b.id)
  })

  ordered.forEach((window, index) => {
    const row = Math.floor(index / cols)
    const col = index % cols
    // Letzte, unvollständige Reihe mittig setzen.
    const inRow = row === rows - 1 ? count - row * cols : cols
    const rowOffset = ((cols - inRow) * (cellW + gap)) / 2
    const scale = Math.min(1, cellW / window.bounds.width, (cellH - 22) / window.bounds.height)
    const width = window.bounds.width * scale
    const height = window.bounds.height * scale
    result.set(window.id, {
      x: Math.round(area.x + gap + rowOffset + col * (cellW + gap) + (cellW - width) / 2),
      y: Math.round(area.y + gap + row * (cellH + gap) + (cellH - 22 - height) / 2),
      scale,
    })
  })
  return result
}

/** Freie Rasterzelle, die einer Wunschzelle am nächsten liegt (Schreibtischsymbole). */
export function nearestFreeCell(
  wanted: { col: number; row: number },
  occupied: ReadonlySet<string>,
  grid: { cols: number; rows: number },
): { col: number; row: number } {
  const col = clamp(Math.round(wanted.col), 0, grid.cols - 1)
  const row = clamp(Math.round(wanted.row), 0, grid.rows - 1)
  if (!occupied.has(`${col}:${row}`)) return { col, row }
  for (let radius = 1; radius < Math.max(grid.cols, grid.rows); radius += 1) {
    let best: { col: number; row: number; distance: number } | null = null
    for (let c = col - radius; c <= col + radius; c += 1) {
      for (let r = row - radius; r <= row + radius; r += 1) {
        if (c < 0 || r < 0 || c >= grid.cols || r >= grid.rows) continue
        if (Math.max(Math.abs(c - col), Math.abs(r - row)) !== radius) continue
        if (occupied.has(`${c}:${r}`)) continue
        const distance = (c - col) ** 2 + (r - row) ** 2
        if (!best || distance < best.distance) best = { col: c, row: r, distance }
      }
    }
    if (best) return { col: best.col, row: best.row }
  }
  return { col, row }
}
