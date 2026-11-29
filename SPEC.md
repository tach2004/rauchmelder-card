# Spezifikation

- Eigenständige, deutschsprachige Rauchmelder-Zentrale für Home Assistant, Panel und Sections; dunkles, responsives Layout mit Statusleiste, anklickbarer Hausgrafik, ausgewähltem Gerät, modularen Gerätekarten und separatem Alarmbereich. Die private freigegebene Bildvorlage gehört nicht in dieses Repository.
- Beliebig viele Geräte mit stabilen IDs, expliziten Entitätszuordnungen, unabhängig konfigurierbaren Positionen für Desktop/Mobil und optionalem Verfügbarkeitssensor. Keine festen Raum- oder Entitäts-IDs.
- Alle 15 Felder aus dem unterstützten Geräteprofil; zusätzliche Verfügbarkeit und optionales Alarm-Control-Panel. Status aus Rauchentität und gemeldetem Sirenenstatus, nicht aus dem Voralarm- oder LED-Schalter. Statusfarben: rot für erkannten Rauch und Feueralarmsirene, orange Voralarm, violett Einbruch, blau Test, gelb Batterie, grau offline/unbekannt, grün kein Rauch gemeldet. Keine Garantie für Sicherheit aus Frontend-Daten.
- Standardmäßig sind manuelle Befehle deaktiviert. Das freigegebene Profil unterstützt Voralarmsirene, Feueralarmsirene als manuellen Test, Einbruchalarmsirene und Selbsttest mit Bestätigung. Die Stopp-Funktion erfordert einen eindeutig gemeldeten Einbruchalarm und frische Angaben zur Erreichbarkeit, Sirene und Raucherkennung. Automationen bleiben im HA-Backend.
- Ereignisbasierte Aktualisierung über HA. Nur ein lokaler 30-Sekunden-Takt zur Alterserkennung während die Karte verbunden ist; kein MQTT/Recorder-Polling. Keine externe Kommunikation außer HA-eigenen API-Aufrufen über hass.
- Öffentliche Grafiken eigenständig, neutral, ohne private Vorlagen; benutzerspezifische Fotos separat lokal. Keine Markennamen, Logos oder fremden Bilder im Projekt.

## Einrichtung und Darstellung

Die Karte stellt den Gesamtzustand, die Hausansicht mit Geräteauswahl, die Messwerte des ausgewählten Melders, alle Gerätekacheln und die Sirenenbedienung dar. Die mitgelieferten Haus- und Geräteillustrationen sind Bestandteil des einzelnen JavaScript-Moduls. Zustandsfarben und Raumlabels sind separate, interaktive Elemente. Offline- und unbekannte Melder erscheinen grau. Die Karte unterstützt reduzierte Bewegung.

Räume und Geräte haben dauerhafte IDs und Positionen relativ zur Bildfläche. Geräte lassen sich anhand ihrer Registereinträge suchen. Der Editor schlägt eindeutige Zuordnungen für die 15 Profilfelder vor und erlaubt manuelle Korrekturen. Bei fehlendem Register benötigt ein automatischer Vorschlag einen passenden Entitätspräfix. Die Gerätekonfiguration wird im HA-Karteneditor gespeichert.

Erreichbarkeit, Alarm und Batterie werden getrennt ausgewertet. Ein aktiver Alarm bleibt auch bei veralteten Daten sichtbar. Ein gesendeter Befehl und eine Bestätigung durch den Melder sind getrennte Zustände. Die Altersprüfung berücksichtigt die eingestellte Meldeschwelle schlafender Geräte.

## Sirenensteuerung und visueller Statustest

Die Karte vergleicht Geräte- und Entitätszuordnungen mit Home Assistant. Mehrfache Zuordnungen bleiben zur Korrektur sichtbar und zählen für die Gesamtzahl als ein Gerät. Sammelbefehle zeigen geeignete und übersprungene Geräte in der Bestätigung. Vor jedem einzelnen Serviceaufruf wird erneut geprüft. Die Rückmeldung weist übermittelte, fehlgeschlagene und übersprungene Befehle separat aus. Berichte der Geräte bestimmen die Statusanzeige.

Der Alarmanlagenbereich ist separat konfigurierbar. Unterstützte Scharfschaltmodi werden über die Funktionen der Entität ermittelt. Die Bedienung erfolgt über den nativen Home-Assistant-Dialog. Die Karte speichert keine PIN.

Der visuelle Statustest läuft im Editor in einer separaten Kartenkopie. Testzustände lassen sich pro Melder oder gemeinsam wählen und zurücksetzen. Sie werden nur im Arbeitsspeicher gehalten. Die Vorschau empfängt keine Live-Entitäten und löst keine Home-Assistant-Befehle aus.
