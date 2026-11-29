# Spezifikation

- Eigenständige, deutschsprachige Rauchmelder-Zentrale für Home Assistant, Panel und Sections; dunkles, responsives Layout mit Statusleiste, anklickbarer Hausgrafik, ausgewähltem Gerät, modularen Gerätekarten und separatem Alarmbereich. Die private freigegebene Bildvorlage gehört nicht in dieses Repository.
- Beliebig viele Geräte mit stabilen IDs, expliziten Entitätszuordnungen, unabhängig konfigurierbaren Positionen für Desktop/Mobil und optionalem Verfügbarkeitssensor. Keine festen Raum- oder Entitäts-IDs.
- Alle 15 Felder aus dem unterstützten Geräteprofil; zusätzliche Verfügbarkeit und optionales Alarm-Control-Panel. Status aus Rauchentität und gemeldetem Sirenenstatus, nicht aus dem Voralarm- oder LED-Schalter. Statusfarben: rot Rauch, orange Voralarm, violett Einbruch, blau Test, gelb Batterie, grau offline/unbekannt, grün kein Rauch gemeldet. Keine Garantie für Sicherheit aus Frontend-Daten.
- In der ersten Entwicklungsstufe sind manuelle Befehle standardmäßig aus. Einbruchalarm, Selbsttest und begrenztes Stoppen eines gemeldeten Einbruchalarms nur mit expliziter Freigabe und Bestätigung. Echtgeräteprüfung vor Freigabe. Kein generischer Stopp und kein manueller Feueralarm. Sicherheitskritische Einstellungen nur über native Entitätsdetails, nicht als Schnellaktion. Automationen bleiben im HA-Backend.
- Ereignisbasierte Aktualisierung über HA. Nur ein lokaler 30-Sekunden-Takt zur Alterserkennung während die Karte verbunden ist; kein MQTT/Recorder-Polling. Keine externe Kommunikation außer HA-eigenen API-Aufrufen über hass.
- Öffentliche Grafiken eigenständig, neutral, ohne private Vorlagen; benutzerspezifische Fotos separat lokal. Keine Markennamen, Logos oder fremden Bilder im Projekt.

## Einrichtung und Darstellung

Die Karte stellt den Gesamtzustand, die Hausansicht mit Geräteauswahl, die Messwerte des ausgewählten Melders, alle Gerätekacheln und die Sirenenbedienung dar. Die mitgelieferten Haus- und Geräteillustrationen sind Bestandteil des einzelnen JavaScript-Moduls. Zustandsfarben und Raumlabels sind separate, interaktive Elemente. Offline- und unbekannte Melder erscheinen grau. Die Karte unterstützt reduzierte Bewegung.

Räume und Geräte haben dauerhafte IDs und Positionen relativ zur Bildfläche. Geräte lassen sich anhand ihrer Registereinträge suchen. Der Editor schlägt eindeutige Zuordnungen für die 15 Profilfelder vor und erlaubt manuelle Korrekturen. Bei fehlendem Register benötigt ein automatischer Vorschlag einen passenden Entitätspräfix. Die Gerätekonfiguration wird im HA-Karteneditor gespeichert.

Erreichbarkeit, Alarm und Batterie werden getrennt ausgewertet. Ein aktiver Alarm bleibt auch bei veralteten Daten sichtbar. Ein gesendeter Befehl und eine Bestätigung durch den Melder sind getrennte Zustände. Die Altersprüfung berücksichtigt die eingestellte Meldeschwelle schlafender Geräte.
