# FIB OS

`/os` öffnet den Schreibtisch. Taskleiste, Startmenü und App-Übersicht öffnen die verfügbaren Werkzeuge in eigenen Fenstern. Die Taskleiste zeigt die aktiven Fenster und lässt zwischen Arbeitsflächen wechseln. Auf dem Telefon belegt eine App den Bildschirm.

## Apps und Navigation

Die Registry in `src/lib/os/registry.ts` ordnet einer App ihre Routen, Rechte, Fenstermaße und Suchbegriffe zu. `native-registry.tsx` lädt die spezialisierten Arbeitsflächen bei Bedarf. `module-app.tsx` bindet die Werkzeuge aus Verwaltung, Units und den übrigen Fachbereichen direkt als React-Komponenten ein. Vorhandene Fachformulare nutzen ihre bisherigen Endpunkte.

- Personalverwaltung zeigt Personalbestand, Filter und Dienstausweisvorschau. Einstellung, Aktenverwaltung und Dienstverlauf bleiben im Personalfenster.
- Dienstvorschriften zeigt eine Bibliothek mit Kategorien und Suche. Der Lesebereich lädt serverseitig gerendertes Markdown und unterstützt Sprungmarken.
- Ermittlungsakten bündelt Register, Aktenvorschau und Chronologie. Register, Medienkataloge, Freigaben und Beweisketten behalten ihre eigenen Zugriffsprüfungen.
- Dokumente verbindet Schreibplatz, Dateiablage und Upload-Schlüssel. Persönliche Entwürfe sind kontogebunden. Der Export erzeugt eine `.docx`-Datei. Die Aktion „In Dateiablage“ veröffentlicht eine HTML-Fassung in der gemeinsamen Ablage.

Bestehende Lesezeichen und Links übergibt das Dashboard an `/os?open=<pfad>`. `AppNavigation` hält Pfad und Suchparameter je Fenster. Verweise auf andere Apps öffnen deren Fenster. Geteilte Tests und öffentliche Freigaben sind eigenständige Seiten.

Ein App-Eintrag erhält `kind: 'native'`. Die Komponente wird in `native-registry.tsx` registriert. Gemeinsame Fachwerkzeuge können über die Routentabelle in `module-app.tsx` gebunden werden. Units und deren freigegebene Module kommen aus `/api/navigation/units`.

## Sitzungen und Speicherung

Die App-Registry steuert, welche Apps der Arbeitsplatz anbietet. Die Daten-Endpunkte prüfen weiterhin Berechtigungen und Zugriff auf den konkreten Datensatz. Sperren beendet die Sitzung serverseitig. Nach der erneuten Anmeldung kann FIB OS die gespeicherten Fenster und Pfade wieder öffnen.

Der Schreibplatz verwendet `/api/os/documents` und speichert Entwürfe in der neuen Tabelle `OsDocument`. Schreibzugriffe prüfen Eigentümer und Revisionsnummer. Ungespeicherte Eingaben bleiben bis zum Speichern im Fenster. Die übrigen OS-Einstellungen liegen in `OsPreference`.

Für den Schreibplatz muss das Prisma-Schema mit dem bestehenden Deployment-Ablauf ausgerollt werden. Der neue Tabelleneintrag ist additiv. Die Dateiablage nutzt den bestehenden Upload-Endpunkt.

## Bildmaterial

Die App-Symbole unter `public/os/icons/` stammen aus drei mit ImageGen erstellten Bildrastern. Die Motive sind fotografisch gerenderte Dienstausrüstung, Register, Bürogegenstände und Unit-Symbole auf transparentem Grund. Die Zellen wurden einzeln zugeschnitten und als WebP aufbereitet. Das Hafenpanorama unter `public/os/wallpapers/harbor.webp` ist eine mit ImageGen erstellte Luftaufnahme einer fiktiven Küstenstadt in der blauen Stunde.

## Tastenkürzel

Die Suche öffnet sich mit Strg/⌘+K. Systemkürzel verwenden **Alt** unter Windows und Linux beziehungsweise **⌃** unter macOS. Die vollständige Liste steht in den Systemeinstellungen unter „Tastatur“.
