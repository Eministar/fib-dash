/**
 * Strafmaße aus dem Wortlaut der Normen. Reine Funktionen – im Dashboard
 * (Ermittlungsakten) und in der Desktop-App (Strafrechner) genutzt.
 */

/** `where`: Absatz und Nummer, z. B. `Abs. 2 Nr. 1`; leer, wenn die Norm keine hat. */
export type Penalty = { where: string; he: number; money: number; text: string }

/** Höchstmaße (StGB AT Nr. 8 Abs. 4) und was die Exekutive ohne Staatsanwalt und Richter darf (§ 29 Abs. 1 PolG). */
export const MAX_PENALTY = { he: 90, money: 65_000 }
export const EXECUTIVE_PENALTY = { he: 50, money: 50_000 }

const THREAT = /Freiheitsstrafe|Geldstrafe|Geldbuße|Bußgeld|Strafen? (von|bis zu)|geahndet|bestraft/i
const amount = (sentence: string, unit: RegExp) => Number(unit.exec(sentence)?.[1].replace(/\./g, '') ?? 0)

/** Alle Strafandrohungen einer Norm, in der Reihenfolge des Textes. */
export function penaltiesOf(norm: { ref: string; text: string }): Penalty[] {
  // Allgemeiner Teil und Verfahrensrecht nennen Grenzen und Fristen, keine Strafe für eine Tat.
  if (/^(stgb:at|stpo:|polg:|uzwg:|uhaftvollzg:|geo:|bverfgo:|zpo:|gg:|gvg:)/.test(norm.ref)) return []
  const found: Penalty[] = []
  let paragraph = ''
  for (const line of norm.text.split('\n')) {
    const abs = /^\((\d+[a-z]?)\)/.exec(line)?.[1]
    if (abs) paragraph = `Abs. ${abs}`
    const item = /^• ([\dIVX]+|[a-z])[.)]/.exec(line)?.[1]
    const where = [paragraph, item && `Nr. ${item}`].filter(Boolean).join(' ')
    for (const sentence of line.split(/(?<=[.;])\s+(?=[A-ZÄÖÜ])/)) {
      const he = amount(sentence, /(\d+) (?:HE\b|Hafteinheiten)/)
      const money = amount(sentence, /([\d.]+) \$/)
      if ((he || money) && THREAT.test(sentence)) found.push({ where, he, money, text: sentence.replace(/^(\(\w+\)|• \w+[.)])\s*/, '') })
    }
  }
  return found
}

/** Härteste Strafe einer Norm; Freiheits- und Geldstrafe können in verschiedenen Absätzen stehen. */
export function highestPenalty(penalties: Penalty[]) {
  return { he: Math.max(0, ...penalties.map((p) => p.he)), money: Math.max(0, ...penalties.map((p) => p.money)) }
}

/** Jede Tat wird geahndet (StGB AT Nr. 10 Abs. 2), zusammen höchstens bis zum Höchstmaß. */
export function sumPenalties(list: { he: number; money: number }[]) {
  const he = Math.min(MAX_PENALTY.he, list.reduce((sum, p) => sum + p.he, 0))
  const money = Math.min(MAX_PENALTY.money, list.reduce((sum, p) => sum + p.money, 0))
  return { he, money, needsJudiciary: he > EXECUTIVE_PENALTY.he || money > EXECUTIVE_PENALTY.money }
}

export const penaltyText = ({ he, money }: { he: number; money: number }) =>
  [he && `${he} HE`, money && `${money.toLocaleString('de-DE')} $`].filter(Boolean).join(' + ') || 'keine feste Strafe'
