# FIB-System-Bot im Dashboard

Der System-Bot läuft als TypeScript-Code im Node-Prozess des Dashboards. Java wird nicht benötigt. Er verwendet weiterhin die **bisherige Discord-Anwendung und deren Token**, damit bestehende Nachrichten, Buttons, Rollen und Channel-IDs gültig bleiben. Die bestehende Dashboard-Discord-Anwendung kann parallel mit ihrem bisherigen Token weiterlaufen.

Die Warteliste ist auf Wunsch ausgenommen. Ihre Tabellen bleiben in der alten Datenbank unverändert. Die dort gespeicherte Mitarbeiterrolle wird als `ticket.staff-role-id.<guildId>` übernommen, weil auch Unit-Bewerbungen diese Rolle verwenden.

## Vorbereitung auf dem Server

1. Dashboard aktualisieren und `npm ci` ausführen (Node 22).
2. Beide Datenbanken sichern. Den Java-Bot stoppen. Den neuen System-Bot bis nach dem Import deaktiviert lassen.
3. In der Dashboard-`.env` konfigurieren:

   ```dotenv
   DATABASE_URL="mysql://DASH_USER:DASH_PASS@localhost:3306/DASH_DB"
   SYSTEM_BOT_SOURCE_DATABASE_URL="mysql://BOT_READ_USER:BOT_PASS@localhost:3306/ALTE_BOT_DB"
   SYSTEM_BOT_TOKEN="DER_BISHERIGE_JAVA_BOT_TOKEN"
   SYSTEM_BOT_ENABLED=0
   ```

   Sonderzeichen in URL-Zugangsdaten percent-encodieren. Der Quellbenutzer benötigt nur Leserechte. Quell- und Zieldatenbank dürfen auf verschiedenen MySQL/MariaDB-Servern liegen.

4. Die alte `config.properties` auf dem Server bereithalten. Ihr Token und ihre Datenbank-Zugangsdaten werden **nicht** in die Dashboard-Datenbank importiert. Der Upload-Schlüssel wird wie bisher als Bot-Konfiguration übernommen; `UPLOAD_API_KEY` hat zur Laufzeit Vorrang.

## Import

Im Dashboard-Projektverzeichnis ausführen:

```bash
# Legt ausschließlich die 28 neuen bot_*-Tabellen an, ohne bestehende Tabellen zu ändern.
npm run bot:setup-db

# Alle Daten prüfen, ohne Datensätze zu schreiben.
npm run bot:import -- --config /pfad/zum/alten-bot/config.properties

# Erst wenn der Prüflauf erfolgreich war:
npm run bot:import -- --config /pfad/zum/alten-bot/config.properties --apply
```

Das Skript übernimmt 27 Datentabellen plus die Konfiguration. Die Quelltabellen werden in einer konsistenten, schreibgeschützten Transaktion gelesen. Discord-IDs bleiben Strings, große Primärschlüssel BigInts; Java-ISO-Zeitstempel werden in UTC-DATETIME(3) umgewandelt. Panel-, Nachrichten-, Channel-IDs, Claims, Teilnehmer, Umfragen, Giveaways und deren Fristen bleiben erhalten.

Der Schreibimport erfolgt vollständig in einer Zieltransaktion. Bei einem Fehler werden die importierten Datensätze zurückgerollt. Bereits gefüllte Zieltabellen führen zum Abbruch; es gibt kein automatisches Überschreiben, Leeren oder Zusammenführen. Auch ein zweiter erfolgreicher Import wird deshalb abgewiesen. Ein fehlender Quelltabellen-/Spaltenstand muss zuerst durch die Migrationen der aktuellen Java-Version vervollständigt werden.

`bot:setup-db` führt nur CREATE TABLE IF NOT EXISTS aus. Bei einem schon vorhandenen, abweichenden `bot_*`-Schema muss dieses separat migriert werden. Der Prüflauf validiert Datentypen; erst der Schreibimport prüft zusätzlich die tatsächlichen Datenbank-Constraints. `--apply` überprüft vor dem Commit die Anzahl der übertragenen Zeilen.

Server-Backups aus dem Java-Bot sind **Dateien, keine Datenbankzeilen**. Falls du `/backup list` und `/backup load` für bestehende Backups weiterverwenden willst, kopiere zusätzlich den bisherigen Inhalt von `backup.directory` in denselben Pfad relativ zum Dashboard-Projekt. Absolute Pfade in der alten Konfiguration prüfen. Das Dateiformat bleibt kompatibel.

## Einschalten

1. Im Discord Developer Portal bei der **alten Bot-Anwendung** Server Members Intent und Message Content Intent aktivieren bzw. aktiviert lassen. Wie beim Java-Bot werden Interactions über das Gateway empfangen; für diese Anwendung darf keine HTTP Interactions Endpoint URL gesetzt sein. Die separate Dashboard-Anwendung behält ihren HTTP-Endpoint.
2. `SYSTEM_BOT_ENABLED=1` setzen und `npm run build` ausführen.
3. Dashboard neu starten (`npm run start:production`, bestehender Service oder Container). Den Java-Bot ausgeschaltet lassen.
4. Im Log auf `[SystemBot] Bereit als …` und `Commands synchronisiert` achten. Die Registrierung überschreibt keine fremden Dashboard-Commands; den alten `/warteliste`-Command entfernt sie im konfigurierten Command-Scope.
5. Vorhandenes Ticket öffnen, Claim/Unclaim, Kategorienwechsel, Schließen/Transkript und Wiederöffnen prüfen. Zusätzlich bestehende Bewerbungs-, Feedback-, Umfrage- und Giveaway-Panels sowie Rollenvergabe prüfen.

`SYSTEM_BOT_GUILD_ID` kann optional `bot.guild-id` aus der importierten Konfiguration überschreiben. In der Entwicklung bleibt der Bot aus, außer **zusätzlich** `FIB_DEV_BACKGROUND=1` gesetzt ist. Builds starten keinen Bot. Ein MySQL-Verbindungslock verhindert mehrere aktive System-Bot-Instanzen gegen denselben DB-Server; beim Verlust der Sperrverbindung hält der Bot an. Alle produktiven Instanzen müssen dieselbe Datenbank verwenden. Ein paralleler Java-Prozess kennt diese Sperre nicht und muss separat gestoppt sein.

Nach erfolgreichem Import `SYSTEM_BOT_SOURCE_DATABASE_URL` entfernen. Die alte Datenbank als Sicherung behalten.

## Rückkehr zum Java-Bot

`SYSTEM_BOT_ENABLED=0` setzen und das Dashboard neu starten, anschließend den Java-Bot mit der unveränderten alten Datenbank starten. **Änderungen seit dem Wechsel werden nicht automatisch zurückübertragen**; diese müssen vor einer Rückkehr gesondert berücksichtigt werden. Insbesondere inzwischen geänderte Discord-Channels und Nachrichten werden durch die Datenbank-Sicherung nicht zurückgesetzt.

## Prüfung im Repository

```bash
npm run typecheck
npx eslint src/lib/system-bot scripts/import-system-bot.ts scripts/system-bot-import-utils.mjs
npx tsx --test tests/system-bot.test.ts tests/system-bot-import.test.ts
npm run build
```

`src/lib/system-bot/legacy-commands.json` ist der Export von `CommandRegistrar.commands()` aus dem ursprünglichen Java-Bot, ohne Warteliste. Er erhält die ursprünglichen Command-Texte und Optionsdefinitionen. Automatische Tests prüfen Modul-/Command-Abdeckung, alte Komponenten-IDs, Rechteprüfung, Importkonvertierung, Namen und Zeitangaben. Ein produktiver Discord-Umschalttest und ein Import der echten Serverdaten werden damit nicht ersetzt.
