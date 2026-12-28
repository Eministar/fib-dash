/**
 * Bringt bereits gesendete Bot-Nachrichten auf den aktuellen Discord-Style.
 * Reine Textlogik ohne Netzwerk, damit sie testbar bleibt; das Durchgehen der
 * Channels steckt in `discord-restyle-server.ts`.
 *
 * Die Umwandlung ist idempotent: Eine Meldung mit Banner wird nicht noch einmal
 * verändert. Ändert sich der Style erneut, `DISCORD_STYLE_VERSION` erhöhen und
 * die Regeln hier ergänzen – beim nächsten Start werden dann alle gesendeten
 * Nachrichten nachgezogen.
 */
import { designBanner, designEmoji, type DesignId } from './discord-design'

/** v3: Banner und Emoji aus dem Design-Paket statt Unicode-Emojis vor Titeln und Zeilen. */
export const DISCORD_STYLE_VERSION = 3

const EMOJI = String.raw`(?:\p{Extended_Pictographic}|\p{Regional_Indicator}{2})️?(?:‍\p{Extended_Pictographic}️?)*`
// `` `👤` › Text `` irgendwo in der Zeile, auch mehrfach (Agent-Zeile, Listen).
const ICON_ARROW = new RegExp(`\`${EMOJI}\` › `, 'gu')
// Emoji am Zeilenanfang, nach Überschrift, Zitat, Kleintext oder Aufzählung.
const LEADING_ICON = new RegExp(`^((?:#{1,3} |> |-# )?)(?:\`${EMOJI}\`|${EMOJI}) +(?=\\S)`, 'u')

/** Zeilen, die ohne ihr Emoji nicht mehr sagen, was gemeint ist. */
const LABELS: Array<[RegExp, string]> = [[/^`☠️` › /, '**Ausgeschaltet:** ']]

/** Entfernt die früheren Emojis; der Rest der Zeile bleibt, wie er ist. */
export function restyleDiscordText(text: string) {
  let inCode = false
  return text.split('\n').map((line) => {
    if (line.trimStart().startsWith('```')) {
      inCode = !inCode
      return line
    }
    if (inCode) return line
    const label = LABELS.find(([pattern]) => pattern.test(line))
    if (label) return line.replace(label[0], label[1])
    return line.replace(ICON_ARROW, '').replace(LEADING_ICON, '$1')
  }).join('\n')
}

/** Motiv anhand des Titels; die Reihenfolge zählt (das Genauere zuerst). */
const TITLE_DESIGNS: Array<[RegExp, DesignId]> = [
  [/^Neueinstellung/, 'fib_hr_01'],
  [/^Ausbildung aktualisiert/, 'fib_hr_03'],
  [/^Unit-Zuordnung/, 'fib_hr_04'],
  [/^Sanktion/, 'fib_hr_05'],
  [/^Dienstverhältnis beendet/, 'fib_hr_06'],
  [/^Personalakte aktualisiert/, 'fib_hr_07'],
  [/^Erinnerung zu Ihrem Arbeitsvertrag/, 'fib_vertrag_02'],
  [/^Ihr Arbeitsvertrag/, 'fib_vertrag_01'],
  [/^Dienststatus/, 'fib_dienst_01'],
  [/^(?:Ab sofort manuell einstempeln|Dienstzeiten wieder automatisch)/, 'fib_dienst_02'],
  [/^Sind Sie noch im Dienst/, 'fib_dienst_03'],
  [/^Starten Sie gerade/, 'fib_dienst_04'],
  [/^Ihre Inaktivität/, 'fib_inaktiv_01'],
  [/^Abmeldungen/, 'fib_abmeldung_01'],
  [/^Wochenbericht/, 'fib_woche_01'],
  [/^Laufende Einsatzakten/, 'fib_akten_02'],
  [/^Neue Ermittlungsakte/, 'fib_akten_03'],
  [/^(?:Aktenstatus|Status) geändert/, 'fib_akten_04'],
  [/^Neuer Bodycam-Clip/, 'fib_akten_05'],
  [/^Ermittlung abgeschlossen/, 'fib_akten_06'],
  [/^Ermittler zugewiesen/, 'fib_akten_07'],
  [/^Fallführung übergeben/, 'fib_akten_08'],
  [/^Neuer Eintrag/, 'fib_akten_09'],
  [/^Neue Bilder/, 'fib_akten_10'],
  [/^Familienregister/, 'fib_familie_02'],
  [/^(?:Ermittlungsgruppe erstellt|Gruppe umbenannt|Mitglied hinzugefügt|Mitglied entfernt|Familien & Leitungen aktualisiert|Gruppe aufgelöst)/, 'fib_gruppen_02'],
  [/^Ermittlungsgruppe/, 'fib_gruppen_01'],
  [/^Kill-Clip/, 'fib_clips_01'],
  [/^Tod-Clip/, 'fib_clips_02'],
  [/^Agent gekündigt/, 'fib_kanaele_01'],
  [/^Auffällige Lagerentnahme/, 'fib_lager_01'],
]

const HEADING = /^#{1,3} (?!#)(.+)$/m

/** Motiv einer früheren Meldung, `null` wenn sie sich nicht sicher zuordnen lässt. */
export function designForMessage(text: string): DesignId | null {
  if (/^-# (?:🗂️ )?Einsatzakte `/m.test(text)) return 'fib_akten_01'
  if (/^-# (?:📚 )?Familienakte$/m.test(text)) return 'fib_familie_01'
  if (/^-# (?:`🤖` › )?Vorschlag für die Akte/m.test(text)) return 'fib_ki_01'
  const heading = text.match(HEADING)?.[1]
  if (!heading) return /^`⏹️` › .*ausgestempelt/m.test(text) ? 'fib_dienst_05' : null
  // Monitor-Meldungen haben freie Titel, aber immer eine Quelle in der Fußzeile.
  if (/^-# (?:Information|Erfolg|Warnung|Fehler) · Quelle: /m.test(text)) return /^-# (?:Warnung|Fehler)/m.test(text) ? 'fib_system_01' : 'fib_system_02'
  const title = restyleDiscordText(heading)
  const known = TITLE_DESIGNS.find(([pattern]) => pattern.test(title))
  if (known) return known[1]
  // Freie Titel: Rangänderungen und Aktenänderungen tragen den Anlass, der Kummerkasten den Betreff.
  if (heading.startsWith('`🔼`')) return 'fib_hr_02'
  if (heading.startsWith('`📮`')) return 'fib_kummer_01'
  if (heading.startsWith('`📝`') && /^-# Erfasst von /m.test(text)) return 'fib_hr_07'
  return null
}

type ComponentNode = Record<string, unknown>

const CONTAINER = 17
const TEXT = 10

function collectText(nodes: ComponentNode[]): string {
  return nodes.filter((node) => node.type === TEXT && typeof node.content === 'string').map((node) => node.content).join('\n')
}

function hasBanner(nodes: ComponentNode[]) {
  return JSON.stringify(nodes[0] ?? null).includes('/discord/banners/fib_')
}

/**
 * Stellt die Container einer Nachricht um: Banner nach oben, Emoji in den Titel,
 * alte Emojis raus. Gibt `null` zurück, wenn sich nichts ändert.
 */
export function restyleComponents(components: unknown[]): unknown[] | null {
  let changed = false
  const result = (components as ComponentNode[]).map((node) => {
    if (node?.type !== CONTAINER || !Array.isArray(node.components)) return node
    const children = node.components as ComponentNode[]
    if (hasBanner(children)) return node
    const design = designForMessage(collectText(children))
    let titled = false
    const restyled = children.map((child) => {
      if (child.type !== TEXT || typeof child.content !== 'string') return child
      let content = restyleDiscordText(child.content)
      if (design && !titled && HEADING.test(content)) {
        titled = true
        content = content.replace(/^(#{1,3} )(?!#)/m, `$1${designEmoji(design)} `)
      }
      if (content === child.content) return child
      changed = true
      return { ...child, content }
    })
    if (design) changed = true
    return { ...node, components: design ? [designBanner(design), ...restyled] : restyled }
  })
  return changed ? result : null
}
