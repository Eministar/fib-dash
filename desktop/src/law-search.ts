export type Norm = { ref: string; label: string; title: string; text: string }

const fold = (value: string) => value.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ß/g, 'ss').replace(/§\s*/g, '§')

/** Alle Wörter müssen vorkommen; Treffer in Fundstelle und Überschrift stehen vor Treffern im Text. */
export function searchNorms<T extends Norm>(norms: T[], query: string): T[] {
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
  return [...head, ...body]
}
