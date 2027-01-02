<div align="center">

<img src="public/logo.webp" alt="FIB-Logo" width="120">

# FIB Dashboard

Website und interne Verwaltung des Federal Investigation Bureau in Nerowood.

[nerovfib.de](https://nerovfib.de) · [Loslegen](#loslegen) · [Entwickeln](#entwickeln) · [Betrieb](#betrieb) · [Dokumentation](#dokumentation)

</div>

![Startseite nach der Anmeldung](docs/screenshots/start.webp)

Abgemeldet ist die Seite die öffentliche Website des FIB: Pressemitteilungen, Schwarzes Brett und Bewerbung. Nach der Anmeldung über Discord wird daraus das interne Dashboard. Was jemand sieht und darf, ergibt sich aus den Discord-Rollen.

## Was drin ist

| Bereich | Inhalt |
| --- | --- |
| **Dienst** | Dienstzeiten, Kalender, Notizen, Statistik |
| **Personal** | Personalakten, Rangänderungen, Probezeiten, Sanktionen, Vereinbarungen, Kündigungen |
| **Ermittlungen** | Ermittlungsakten, Bodycams, Korruptions- und Qualitätskontrollen, Kummerkasten, Ermittlungsgruppen |
| **Dokumente** | Dienstvorschriften, Schreiben und Dateien, Aushänge |
| **Units** | Eigene Bereiche der einzelnen Units |
| **Verwaltung** | Benutzer, Gruppen, Ränge, Ausbildungen, API-Tokens, Exporte, Lagerlogs |

Dazu gehören ein Discord-Bot und eine [Desktop-App](desktop) für Windows.

<table>
  <tr>
    <td width="50%"><img src="docs/screenshots/akten.webp" alt="Ermittlungsakten mit Register und Aktenvorschau"><br><sub>Ermittlungsakten</sub></td>
    <td width="50%"><img src="docs/screenshots/personal.webp" alt="Personalbestand mit geöffneter Akte"><br><sub>Personalakten</sub></td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/zeiten.webp" alt="Zeiterfassung mit den Agents im Dienst"><br><sub>Dienstzeiten</sub></td>
    <td><img src="docs/screenshots/kalender.webp" alt="Dienstkalender in der Wochenansicht"><br><sub>Dienstkalender</sub></td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/oeffentlich.webp" alt="Öffentliche Startseite"><br><sub>Öffentliche Website</sub></td>
    <td><img src="docs/screenshots/dunkel.webp" alt="Startseite im dunklen Design"><br><sub>Dunkles Design</sub></td>
  </tr>
</table>

<sub>Alle Personen und Akten auf den Bildern sind erfunden.</sub>

## Loslegen

Du brauchst Node.js 22, eine MySQL- oder MariaDB-Datenbank und eine Discord-Anwendung mit Bot. Für die Komprimierung von Clips muss zusätzlich `ffmpeg` installiert sein.

```bash
git clone https://github.com/Eministar/fib-dash.git
cd fib-dash
npm install
npm run dev
```

Öffne danach <http://localhost:3000/setup>. Die Einrichtung fragt Datenbank, Bot und berechtigte Rollen ab und schreibt die Konfiguration selbst.

Lieber von Hand? Dann kopiere [`.env.example`](.env.example) nach `.env`, trage die Werte ein und lege die Tabellen mit `npm run db:setup` an. In der Datei steht zu jeder Einstellung, wofür sie da ist.

> [!WARNING]
> Zeigt deine lokale `.env` auf die Produktionsdatenbank, schreibt auch `npm run dev` in echte Daten. Nimm zum Entwickeln eine eigene Datenbank. Bot und Hintergrund-Jobs bleiben lokal aus, bis du `FIB_DEV_BACKGROUND=1` setzt.

## Entwickeln

Gebaut mit Next.js 16, React 19, TypeScript, Tailwind CSS 4 und Prisma 7.

| Befehl | Zweck |
| --- | --- |
| `npm run dev` | Entwicklungsserver |
| `npm run check` | Typprüfung, Lint und Tests ohne Datenbank |
| `npm run test:db` | Datenbanktests, brauchen eine eigene `.env.test` |
| `npm run build` | Produktions-Build |
| `npm run db:push` | Backup anlegen, dann das Schema übertragen |
| `npm run db:studio` | Datenbank im Browser ansehen |
| `npm run laws:sync` | Gesetze neu einlesen |

`npm run db:seed` setzt die Rechte von Gruppen und Units zurück. Führe es nicht auf einer laufenden Installation aus.

```text
src/app/          Seiten und API-Routen
src/components/   Oberfläche
src/lib/          Fachlogik, nach Bereichen sortiert
prisma/           Datenbankschema, Grunddaten, Backup
scripts/          Deploy, Import und Wartung
desktop/          Desktop-App (Tauri)
tests/            Tests
```

Wie die Oberfläche aufgebaut ist und wie ein neues Werkzeug dazukommt, steht in [docs/dashboard.md](docs/dashboard.md).

## Betrieb

Ein Push auf `main` startet den [Deploy](.github/workflows/deploy.yml). Er führt nur aus, was sich geändert hat, sichert vor Schemaänderungen die Datenbank und bricht ab, wenn dabei Daten verloren gingen. Die nötigen GitHub-Secrets stehen am Anfang der Datei.

Andere Wege:

- **Docker:** `docker compose up -d` startet App und MariaDB
- **Plesk:** Anleitung in [PLESK.md](PLESK.md)
- **Andere Hoster:** `node start.js` nach dem Build, `Procfile` und `nixpacks.toml` liegen bei

`/api/health` zeigt, ob Datenbank, Anmeldung, Discord und Dienstzeiten funktionieren.

### Dienstzeiten

Die Zeiten kommen von der Player-Online-API des Spielservers oder aus der Stempeluhr. Umschalten lässt sich das in den Einstellungen. Die API lässt nur freigegebene Server-IPs zu. Meldet sie `403`, prüfe zuerst, ob IPv4 **und** IPv6 des Servers freigegeben sind.

### API

API-Tokens legst du unter **Verwaltung → API-Tokens** an. Ein Token hat nie mehr Rechte als die Person, die es erstellt.

```bash
curl https://nerovfib.de/api/agents -H "Authorization: Bearer fib_DEIN_TOKEN"
```

Einstieg für Entwickler und KI ist `/llms.txt`, maschinenlesbar ist `/api/v1/openapi.json`. Beides entsteht aus dem Code. Die Anleitung für andere Behörden ist [API.md](API.md). Nach neuen oder geänderten Routen `npm run api:routes` ausführen.

## Dokumentation

| Thema | Datei |
| --- | --- |
| Aufbau der Oberfläche | [dashboard.md](docs/dashboard.md) |
| Fotos, Bodycams und Familienakten | [investigation-media-setup.md](docs/investigation-media-setup.md) |
| Große Uploads und Einstellungs-Ping | [large-uploads-and-hire-ping.md](docs/large-uploads-and-hire-ping.md) |
| Upload-API | [upload-api.md](docs/upload-api.md) |
| Einsatzcodes aus dem MDT | [fib-einsatzcodes.md](docs/fib-einsatzcodes.md) |
| Korruptionskontrollen | [corruption-checks-setup.md](docs/corruption-checks-setup.md) |
| LSPD-Anbindung und Qualitätskontrollen | [lspd-and-quality-checks.md](docs/lspd-and-quality-checks.md) |
| Ermittlungsgruppen | [leadership-groups.md](docs/leadership-groups.md) |
| Freigabelinks | [record-shares.md](docs/record-shares.md) |
| Benachrichtigungen und Beweiskette | [notifications-and-custody.md](docs/notifications-and-custody.md) |
| System-Bot | [system-bot-migration.md](docs/system-bot-migration.md) |

---

Entwickelt von [Eministar](https://github.com/Eministar). Ein Fanprojekt für Roleplay, ohne Verbindung zu echten Behörden.
