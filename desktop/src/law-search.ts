export type Norm = { ref: string; label: string; title: string; text: string }

const fold = (value: string) => value.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ß/g, 'ss').replace(/§\s*/g, '§')

/** Alle Wörter müssen vorkommen; Treffer in Fundstelle und Überschrift getrennt von Treffern nur im Text. */
export function searchNorms<T extends Norm>(norms: T[], query: string): { head: T[]; body: T[] } {
  const terms = fold(query).split(/\s+/).filter(Boolean)
  const head: T[] = []
  const body: T[] = []
  for (const norm of norms) {
    const title = fold(`${norm.label} ${norm.title}`)
    // „§9“ soll nicht auch „§ 90“ finden.
    const has = (text: string) => terms.every((term) => term.startsWith('§') ? text.split(/\s+/).includes(term) : text.includes(term))
    if (has(title)) head.push(norm)
    else if (has(`${title} ${fold(norm.text)}`)) body.push(norm)
  }
  return { head, body }
}

export type LawLine = { mark: string; item: boolean; text: string }

/** Zerlegt den Normtext in Absätze „(1)“ und Aufzählungspunkte „1.“, „a)“, „III)“, „(a)“ mit ihrem Zeichen. */
export function lawLines(text: string): LawLine[] {
  return text.split('\n').filter((line) => line.trim()).map((line) => {
    const paragraph = /^(\(\d+[a-z]?\))\s*(.*)$/.exec(line)
    if (paragraph) return { mark: paragraph[1], item: false, text: paragraph[2] }
    const item = /^•\s*(\d+[a-z]?\.|\([a-z]{1,2}\)|(?:[a-z]{1,2}|[IVXLC]+)\)|–)?\s*(.*)$/.exec(line)
    if (item) return { mark: item[1] ?? '•', item: true, text: item[2] }
    return { mark: '', item: false, text: line }
  })
}
