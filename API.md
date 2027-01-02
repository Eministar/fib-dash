# FIB API

Schnittstelle des FIB-Dashboards für andere Behörden, zum Beispiel das NWPD-Dashboard.

- **Basisadresse:** `https://nerovfib.de/api`
- **Einstieg für Entwickler und KI:** [nerovfib.de/llms.txt](https://nerovfib.de/llms.txt)
- **Was der eigene Token darf:** `GET /api/v1`
- **Maschinenlesbar:** [openapi.json](https://nerovfib.de/api/v1/openapi.json) und [openapi.yaml](https://nerovfib.de/api/v1/openapi.yaml)

Die Übersicht wird aus dem Code erzeugt und nennt zu jedem Endpunkt Rechte, Felder, Antwort und Fehler.

## Auftrag für eine KI

Diesen Text einer KI im anderen Projekt geben, den Token separat als `FIB_API_TOKEN` in der Server-Umgebung hinterlegen:

> Binde die FIB API in dieses Projekt ein. Lies zuerst https://nerovfib.de/llms.txt und folge der Anleitung dort. Der Token liegt in der Umgebungsvariable `FIB_API_TOKEN`. Prüfe mit `GET https://nerovfib.de/api/v1`, was er darf.

## Anmelden

Jede Anfrage braucht einen Token:

```bash
curl https://nerovfib.de/api/agents \
  -H "Authorization: Bearer fib_DEIN_TOKEN"
```

Der Token gehört auf den Server, nie in den Browser oder in ein Repository.

## Zugang einrichten (FIB)

1. Unter **Verwaltung → API-Tokens** einen neuen Token anlegen und zum Beispiel „NWPD Dashboard“ nennen.
2. **Auto Perm** gibt dem Token alle Rechte der Person, der er gehört, auch künftige. Mit ausgewählten Scopes hat er nur diese.
3. Den Token sofort kopieren. Er wird nur einmal angezeigt.

Widerrufen lässt er sich dort jederzeit und gilt dann sofort nicht mehr. Verliert die Person, der er gehört, ein Recht, verliert es auch der Token.

## Im Namen einer Person handeln

Mit `X-Discord-Id: <Discord-ID>` gelten nur die Rechte, die Token **und** Person haben. Die Person muss im FIB-Dashboard bekannt sein, sonst kommt `401`.

## Änderungen zurücknehmen

Lesen und Schreiben sind erlaubt. Vor jeder Änderung über einen Token wird der alte Stand dauerhaft in der Datenbank gespeichert. Lässt er sich nicht speichern, wird die Änderung nicht ausgeführt.

- **Im Dashboard:** Verwaltung → API-Tokens → „Änderungen über die API“
- **Per API:** `POST /api/change-history/{id}/undo`, die ID steht im Antwort-Header `X-Change-Id`

Wurden dieselben Daten danach erneut geändert, kommt `409`; dann zuerst die neuere Änderung zurücknehmen. Verschickte Discord-Nachrichten bleiben bestehen.

## Antworten

```json
{ "success": true, "data": {} }
{ "success": false, "error": "Agent nicht gefunden" }
```

| Code | Bedeutung |
| :-- | :-- |
| `200` / `201` | Erfolgreich / angelegt |
| `400` | Angaben fehlen oder sind ungültig |
| `401` | Token fehlt, ist abgelaufen oder widerrufen |
| `403` | Dem Token fehlt das nötige Recht |
| `404` | Nicht gefunden |
| `409` | Konflikt, zum Beispiel eine doppelte Dienstnummer |
| `500` | Fehler auf unserer Seite |
