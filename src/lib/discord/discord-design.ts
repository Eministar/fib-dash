/**
 * Design-Paket „FIB Nerowood“: jeder Container beider Bots hat genau ein Banner
 * und ein Emoji mit derselben Kennung. Reine Logik ohne Netzwerk; das Hochladen
 * der Emojis steckt in `discord-design-emojis.ts`.
 *
 * Banner: `public/discord/banners/<id>.webp`, eingebunden über die öffentliche Adresse.
 * Emojis: `public/discord/emojis/<id>.png`, als Anwendungs-Emojis je Bot hochgeladen.
 * Discord vergibt die Emoji-IDs erst beim Hochladen und je Bot eigene. Texte enthalten
 * deshalb nur den Platzhalter `:fib_hr_01:`; `resolveDesignEmojis` ersetzt ihn beim Senden.
 */

/** Kennung und Schriftzug auf dem Banner. */
export const DESIGNS = {
  fib_hr_01: 'Neueinstellung',
  fib_hr_02: 'Rangänderung',
  fib_hr_03: 'Ausbildung',
  fib_hr_04: 'Unit-Zuordnung',
  fib_hr_05: 'Sanktion',
  fib_hr_06: 'Dienstaustritt',
  fib_hr_07: 'Akte aktualisiert',
  fib_vertrag_01: 'Vertrag',
  fib_vertrag_02: 'Erinnerung',
  fib_dienst_01: 'Dienststatus',
  fib_dienst_02: 'Dienstmodus',
  fib_dienst_03: 'Aktivitätsabfrage',
  fib_dienst_04: 'Einstempeln',
  fib_dienst_05: 'Admin-Log',
  fib_inaktiv_01: 'Warnung',
  fib_abmeldung_01: 'Abmeldungen',
  fib_woche_01: 'Wochenbericht',
  fib_akten_01: 'Aktenkarte',
  fib_akten_02: 'Laufende Akten',
  fib_akten_03: 'Neue Akte',
  fib_akten_04: 'Aktenstatus',
  fib_akten_05: 'Clip',
  fib_akten_06: 'Abschluss',
  fib_akten_07: 'Ermittler',
  fib_akten_08: 'Übergabe',
  fib_akten_09: 'Eintrag',
  fib_akten_10: 'Bilder',
  fib_familie_01: 'Familienakte',
  fib_familie_02: 'Übersicht',
  fib_ki_01: 'KI-Vorschlag',
  fib_gruppen_01: 'Gruppenübersicht',
  fib_gruppen_02: 'Änderungen',
  fib_clips_01: 'Kill-Clip',
  fib_clips_02: 'Tod-Clip',
  fib_kanaele_01: 'Agent gekündigt',
  fib_kummer_01: 'Neue Nachricht',
  fib_lager_01: 'Lagerentnahme',
  fib_system_01: 'Systemfehler',
  fib_system_02: 'Systemhinweis',
  fib_willkommen_01: 'Willkommen',
  fib_info_01: 'Informationen',
  fib_info_02: 'Häufige Fragen',
  fib_ticket_01: 'Tickets',
  fib_ticket_02: 'Ticket eröffnet',
  fib_ticket_03: 'Ticket geschlossen',
  fib_ticket_04: 'Vor dem Öffnen',
  fib_ticket_05: 'Snippets',
  fib_ticket_06: 'Ticketlog',
  fib_ticket_07: 'Transkript',
  fib_bewerbung_01: 'Bewerbungen',
  fib_zugang_01: 'Behördenzugang',
  fib_zugang_02: 'Antrag',
  fib_zugang_03: 'Verwaltung',
  fib_zugang_04: 'Entscheidung',
  fib_mitglieder_01: 'Mitglieder',
  fib_mitglieder_02: 'Rollenauswahl',
  fib_strafbuch_01: 'Strafbuch',
  fib_strafbuch_02: 'Gesetzbücher',
  fib_strafbuch_03: 'Gesetzessuche',
  fib_dashboard_01: 'Dashboard',
  fib_feedback_01: 'Feedback',
  fib_sticky_01: 'Angeheftet',
  fib_giveaway_01: 'Giveaway',
  fib_giveaway_02: 'Gewinner',
  fib_giveaway_03: 'Teilnehmer',
  fib_giveaway_04: 'Verlauf',
  fib_wahl_01: 'Abstimmung',
  fib_wahl_02: 'Ergebnis',
  fib_wahl_03: 'Verlauf',
  fib_check_01: 'Aktivitätscheck',
  fib_check_02: 'Zwischenstand',
  fib_check_03: 'Ergebnis',
  fib_faq_01: 'Antwortvorschlag',
  fib_faq_02: 'Fragen',
  fib_automod_01: 'Trefferlog',
  fib_automod_02: 'Status',
  fib_automod_03: 'Wortlisten',
  fib_falle_01: 'Auto-Bann',
  fib_falle_02: 'Status',
  fib_ghost_01: 'Ghost Ping',
  fib_ghost_02: 'Status',
  fib_admin_01: 'Mitglieder',
  fib_admin_02: 'Rollen',
  fib_admin_03: 'Channels',
  fib_admin_04: 'Nachrichten',
  fib_admin_05: 'Admin-Befehle',
  fib_join_01: 'Join-Role',
  fib_masse_01: 'Massenrolle',
  fib_backup_01: 'Backups',
  fib_backup_02: 'Status',
  fib_backup_03: 'Vergleich',
  fib_rechte_01: 'Berechtigungen',
} as const

export type DesignId = keyof typeof DESIGNS

export const DESIGN_IDS = Object.keys(DESIGNS) as DesignId[]

const BANNER_BASE_URL = 'https://nerovfib.de/discord/banners'
/** Bei neuen Bilddateien erhöhen: Discord merkt sich Bilder je Adresse. */
const BANNER_VERSION = 1

export function designBannerUrl(design: DesignId) {
  return `${BANNER_BASE_URL}/${design}.webp?v=${BANNER_VERSION}`
}

/** Banner als Media Gallery, in beiden Bots gleich. */
export function designBanner(design: DesignId) {
  return { type: 12, items: [{ media: { url: designBannerUrl(design) }, description: `FIB Banner ${DESIGNS[design]}` }] }
}

/** Platzhalter für das Emoji; wird erst beim Senden aufgelöst. */
export function designEmoji(design: DesignId) {
  return `:${design}:`
}

export type DesignBot = 'dashboard' | 'system'

// Next.js bündelt Start-Code und Routen getrennt: nur `globalThis` teilen sich beide.
const shared = globalThis as typeof globalThis & { __fibDesignEmojis?: Record<DesignBot, Map<string, string>> }

export function designEmojiIds(bot: DesignBot) {
  shared.__fibDesignEmojis ??= { dashboard: new Map(), system: new Map() }
  return shared.__fibDesignEmojis[bot]
}

// `<:name:id>` ist schon aufgelöst und bleibt stehen.
const PLACEHOLDER = /(?<!<a?):(fib_[a-z]+_\d{2}):( ?)/g

/**
 * Ersetzt die Platzhalter in Text oder fertigem JSON. Ist das Emoji (noch) nicht
 * hochgeladen, verschwindet der Platzhalter. Ohne Bot (`null`) immer: fremde
 * Webhooks dürfen Anwendungs-Emojis nicht zeigen.
 */
export function resolveDesignEmojis(text: string, bot: DesignBot | null) {
  const ids = bot ? designEmojiIds(bot) : null
  return text.replace(PLACEHOLDER, (_match, name: string, space: string) => {
    const id = ids?.get(name)
    return id ? `<:${name}:${id}>${space}` : ''
  })
}
