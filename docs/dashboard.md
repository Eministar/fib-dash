# Dashboard

Öffentliche Seite und Dashboard sind eine Website. Abgemeldet zeigt `/` die öffentliche Startseite mit Discord-Anmeldung in der Seitenspalte. Nach der Anmeldung zeigt dieselbe Adresse die persönliche Übersicht, darunter den öffentlichen Inhalt. Alte Adressen (`/dashboard`, `/login`, `/os?open=<pfad>`) leiten weiter.

## Aufbau

- `src/app/(dashboard)/layout.tsx` umfasst alle Seiten der Website, auch `/`, `/aushang` und `/besucherportal`. `src/lib/public-paths.ts` legt fest, welche davon ohne Anmeldung sichtbar sind.
- `dashboard-shell.tsx` prüft Sitzung, Besucherkonten, laufende Tests und geteilte Testlinks.
- `dashboard-frame.tsx` zeichnet Kopf, Menü und Fußzeile. `src/lib/dashboard-areas.ts` ordnet die Werkzeuge den Menübereichen zu.
- `dashboard-content.tsx` wählt zur Adresse das Werkzeug: eigene Komponente aus `native-registry.tsx`, sonst die Routentabelle in `module-app.tsx`. Passt kein Werkzeug, erscheint der Inhalt der Seite selbst, bei fehlenden Rechten also deren Hinweis.

## Farben, hell und dunkel

Alle Farben stehen in `src/app/theme.css`, je Name ein heller und ein dunkler Wert. Neue Styles verwenden diese Variablen (`--r-…`) statt fester Farben. `theme-toggle.tsx` setzt `data-theme` an `<html>` und merkt sich die Wahl im Browser; ein kleines Skript in `src/app/layout.tsx` setzt sie vor dem ersten Zeichnen. Ohne Wahl ist die Website hell. Gedruckt wird immer hell.

## Neues Werkzeug

1. Eintrag in `src/lib/os/registry.ts` mit Pfad und Rechten.
2. Komponente in `native-registry.tsx` oder `module-app.tsx` eintragen.
3. ID in `dashboard-areas.ts` einem Bereich zuordnen (Units und Verwaltung kommen über die Kategorie dazu). `tests/os-core.test.ts` meldet vergessene Werkzeuge.
4. Zu jeder Adresse eine `page.tsx` unter `src/app/(dashboard)` anlegen, sonst antwortet Next mit 404.

Das Menü ist nur Anzeige. Die Daten-Endpunkte prüfen Berechtigungen und den Zugriff auf den konkreten Datensatz selbst.

## Sitzung und Speicherung

Unter „Mein Konto“ lässt sich die automatische Abmeldung bei Inaktivität einstellen (`OsPreference`, geräteübergreifend). Ungespeicherte Eingaben schützt `use-unsaved-changes.ts` vor Links und dem Schließen des Tabs. Die Zurück-Taste des Browsers kann der App Router nicht aufhalten.

Der Schreibplatz verwendet `/api/os/documents` und speichert Entwürfe in `OsDocument`. Schreibzugriffe prüfen Eigentümer und Revisionsnummer.
