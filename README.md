# Rauchmelder Card

Eigenständige deutschsprachige Home-Assistant-Karte für mehrere Rauchwarnmelder mit Hausübersicht, Sensorwerten und optionaler Sirenenbedienung.

**Entwicklungsstand:** erster lokaler Teststand; keine Freigabe für produktive Alarmfunktionen. Die Karte ersetzt keine Rauchwarnmelder oder Alarmanlage. Eine grüne Anzeige bedeutet lediglich, dass die konfigurierten Entitäten aktuell keinen Alarm melden.

## Einrichtung (nach Freigabe)

Für einen lokalen Test `dist/rauchmelder-card.js` nach `www/rauchmelder-card.js` im Home-Assistant-Konfigurationsverzeichnis kopieren und `/local/rauchmelder-card.js` als Dashboard-Ressource vom Typ JavaScript-Modul eintragen. Im Dashboard den Kartentyp `custom:rauchmelder-card` auswählen und im Karteneditor die Rauchentität und die übrigen Entitäten zuordnen. Der Editor schlägt passende Entitäten anhand der Gerätegruppe bzw. des Entitätspräfixes vor. Die Vorschläge vor dem Speichern kontrollieren. Für die Hausansicht ein lokales Bild auswählen und die Rauchmelder per Drag-and-drop positionieren.

Weitere Rauchmelder können im Editor ergänzt werden. Verfügbarkeit und maximal zulässiges Alter der letzten Meldung je Installation prüfen. Manuelle Sirenenbefehle sind standardmäßig deaktiviert und setzen eine eindeutige Gerätezuordnung in Home Assistant voraus. Die Installation über HACS ist nach dem ersten geprüften Release vorgesehen.

## Entwicklung

Node 22+, `npm ci --ignore-scripts`, `npm run check`, `npm run build`, `npm test`, `npm run privacy`. Siehe AGENTS.md und SPEC.md. Private Bilder, Entitäten und Konfigurationen bleiben auf der jeweiligen HA-Instanz. Keine externen Laufzeitabhängigkeiten.
