# FIB OS

FIB OS ersetzt die klassische Dashboard-Oberfläche (Seitenleiste + Kopfzeile) durch einen
webbasierten Arbeitsplatz mit Fenstern, Dock, Menüleiste, Suche und Arbeitsflächen.
Einstieg ist `/os`. Jede bisherige Dashboard-Seite läuft unverändert als Anwendung in einem Fenster.

## Architektur

```
src/lib/os/                 reine Logik, ohne React – vollständig getestet (tests/os-core.test.ts)
  geometry.ts               Platzierung, Begrenzung, Einrasten, Größenänderung, Fensterübersicht
  registry.ts               Application Registry: alle Apps, Rechte, Fenstergrößen, Menüs, Pfad→App
  preferences.ts            Einstellungen-Schema (zod), Standardwerte, robustes Einlesen
  shortcuts.ts              Tastenkürzel und Plattformregeln
  embed.ts                  Vertrag zwischen OS (Host) und den Seiten in den Fenstern

src/components/os/
  core/store.ts             minimaler externer Store mit Selektoren (keine Re-Render-Lawinen)
  core/window-manager.ts    der Window Manager: Fokus, Stapel, Modi, Arbeitsflächen, Sitzung
  core/preferences-sync.ts  Einstellungen lokal + Server-Abgleich
  core/os-context.tsx       Provider: Apps, Einstellungen, Sitzung, Brücke, Mitteilungen, Sperren
  os-shell.tsx              Zusammenbau, Theme-Attribute, Gerätetyp (Desktop/Tablet/Telefon)
  os-window.tsx             Fensterrahmen: Ziehen, Skalieren, Einrasten, Kontextmenü
  frame-host.tsx            bettet eine bestehende Seite ein (gleicher Origin)
  embed-bridge.tsx          Gegenstück in jeder Seite (Pfad/Titel melden, App-übergreifende Links)
  menu-bar / dock / desktop / widgets / spotlight / launchpad / mission-control /
  notification-center / control-center / lock-screen / mobile-shell / system-controller
  apps/settings-app.tsx     Systemeinstellungen (native App)

src/app/os/                 Route, Boot- und Zugangsprüfung, Designsystem (os.css)
src/app/api/os/preferences  GET/PUT persönliche Einstellungen (nur eigene, validiert, max. 32 KB)
src/app/api/os/profile      Dienstnummer und Rang des Angemeldeten (nur eigene Akte)
```

### Warum Fenster mit eingebetteten Seiten?

Die rund 60 Dashboard-Seiten sind App-Router-Seiten mit eigenen Layouts, Datenabrufen und
Dialogen. Sie als Komponenten in ein Fenstersystem umzubauen hätte jede Seite angefasst. Stattdessen
läuft jede Seite in einem gleich-originigen Frame:

- Alle Funktionen, Formulare, Rechteprüfungen und APIs bleiben exakt wie sie sind.
- Minimierte Fenster und andere Arbeitsflächen behalten ihren Zustand (Frame bleibt geladen).
- Die Seiten werden in schmalen Fenstern automatisch responsiv (ihre Breakpoints gelten pro Fenster).
- Apps laden erst, wenn ihr Fenster zum ersten Mal sichtbar ist (auch nach dem Wiederherstellen).

Die Seite erkennt über `getOsHost()`, dass sie im OS läuft, und blendet dann Seitenleiste,
Suche und Glocke aus. Außerhalb des OS (Lesezeichen, geteilte Links, Benachrichtigungslinks)
leitet `DashboardShell` nach `/os?open=<pfad>` weiter – der Pfad öffnet sich dort im passenden Fenster.
Geteilte Testlinks (`/form-tests/<token>`) bleiben bewusst außerhalb des OS.

### Neue App registrieren

Ein Eintrag in `STATIC_APPS` (`src/lib/os/registry.ts`) genügt: `id`, `name`, `icon`, `tint`,
`category`, `path`, `permissions`, optional `routes` (Gehe-zu-Menü + Suche) und `menus`
(App-Menü in der Menüleiste, auch Seitenaktionen wie „Neue Akte“). Units erscheinen automatisch
als Apps (`/api/navigation/units`). Native Apps (`kind: 'native'`) werden in `os-window.tsx` und
`mobile-shell.tsx` per `next/dynamic` geladen.

## Sicherheit

- Die Registry entscheidet nur über die Anzeige. Jede Seite und jeder Endpunkt prüft weiter selbst.
- Die Suche nutzt den bestehenden, rechtegeprüften `/api/search`; Mitteilungen den bestehenden Inbox-Endpunkt.
- Brücke Host↔Seite nur bei gleichem Origin (`getOsHost`); geöffnete Pfade laufen durch
  `isSafeInternalPath` (keine fremden Hosts, kein `/api`, kein `/login`).
- Sperren löscht das Sitzungs-Cookie serverseitig und entlädt alle Frames. Entsperren = Discord-Login.
- Lokal gespeichert werden nur Einstellungen und die Fensteranordnung (App + Pfad), keine Fachdaten.
  Beim Abmelden wird die Anordnung gelöscht.
- Eigenes Hintergrundbild nur als `https`-URL ohne CSS-Sonderzeichen.

## Tastenkürzel

Systemkürzel: **Alt** (Windows/Linux, nicht AltGr) bzw. **⌃** (macOS). Suche: Strg/⌘+K.
Vollständige Liste in Systemeinstellungen › Tastatur (Quelle: `src/lib/os/shortcuts.ts`).

## Deployment

1. `prisma db push` legt die neue Tabelle `OsPreference` an. Bis dahin arbeitet FIB OS mit
   lokal gespeicherten Einstellungen weiter (der Endpunkt meldet `stored: false`, kein Fehler).
2. Mit demselben Deploy werden die entfernten Module gelöscht (Agent der Woche, Lizenzen, Decknamen).
   `db push` verwirft deren Tabellen – das braucht einmalig `--accept-data-loss`
   (`deploy-server.sh` bricht ohne ab). Vorher Backup (`npm run db:backup`).
3. Discord-Login-Callback leitet standardmäßig nach `/os`.

## Bekannte Grenzen

- Jedes Fenster ist ein eigener Frame mit eigener Next-Laufzeit. Bei vielen offenen Fenstern steigt
  der Speicherbedarf; am Telefon bleiben höchstens fünf Apps geladen.
- Der Hell-Modus für App-Inhalte ist eine farbgetreue Umkehr der dunklen Seiten (Medien werden
  zurückgedreht). Die OS-Oberfläche selbst hat ein echtes helles Design.
- Nach einem Neuladen starten Fenster auf ihrer letzten Seite; nicht gespeicherte Eingaben gehen
  dabei verloren (vor dem Schließen eines Fensters mit Eingaben fragt FIB OS nach).
- Die Suche findet, was `/api/search` liefert (Agents, Akten, Personen, Fahrzeuge, Kartenpunkte,
  Einträge, Sanktionskatalog, Ordnungen), dazu Apps, Bereiche, Einstellungen und Aktionen.
