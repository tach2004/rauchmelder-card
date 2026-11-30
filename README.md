# Rauchmelder Card

Die Rauchmelder-Zentrale zeigt, welcher Melder Rauch meldet, wann er zuletzt erreichbar war und welche Raumwerte er liefert. Wähle einen Melder im Hausbild oder in der Geräteübersicht, um seinen Status und seine Messwerte zu sehen. Das mitgelieferte Hausbild und die beiden Gerätegrafiken funktionieren lokal.

![Dashboard mit vier synthetischen Rauchmeldern, Hausansicht und Messwerten](docs/dashboard.png)

*Browseransicht mit Demodaten.*

## Installation mit HACS

1. Öffne in HACS die **Benutzerdefinierten Repositories** und füge `https://github.com/tach2004/rauchmelder-card` in der Kategorie **Dashboard** hinzu.
2. Lade die gewünschte veröffentlichte Version der **Rauchmelder Card** herunter.
3. Prüfe unter **Einstellungen → Dashboards → Ressourcen**, ob `/hacsfiles/rauchmelder-card/rauchmelder-card.js` als **JavaScript-Modul** eingetragen ist. Ergänze den Eintrag bei Bedarf und lade die Seite neu.

## Manuelle Installation

Lade `rauchmelder-card.js` aus dem gewünschten Release. Bei einem Release ohne separaten JS-Download findest du die Datei unter `dist/` im Quellarchiv. Kopiere sie nach `www/rauchmelder-card.js` im Home-Assistant-Konfigurationsverzeichnis. Trage `/local/rauchmelder-card.js` als Dashboard-Ressource vom Typ **JavaScript-Modul** ein und lade die Seite neu. [Veröffentlichte Versionen](https://github.com/tach2004/rauchmelder-card/releases)

## Einrichtung

1. Öffne dein Dashboard im Bearbeitungsmodus und füge die **Rauchmelder Card** hinzu.
2. Füge im Karteneditor einen Melder hinzu und suche das zugehörige Home-Assistant-Gerät. Prüfe die erkannten Entitäten und ergänze fehlende Zuordnungen über die Suche. Die Rauchentität liefert den tatsächlichen Rauchzustand.
3. Benenne Geräte und Räume. Platziere sie für Desktop und Handy auf dem Hausbild oder gib ihre Position in Prozent ein. Neue Karten starten mit neun Raumlabels für das mitgelieferte Haus. Bestehende Karten können sie unter **Haus und Raumpositionen** übernehmen. Räume lassen sich auch ohne Melder anzeigen. Speichere deine Änderungen im Dashboard.
4. Stelle die Altersschwelle passend zum Meldeintervall deiner Geräte ein. Bei Bedarf lässt sich die Sirenenbedienung gezielt freigeben. Ein bestätigter **Sirene stoppen**-Befehl wird bei unterstützten Meldern unabhängig vom gemeldeten Alarmstatus an Home Assistant übermittelt. Das Gerät entscheidet über die Stummschaltung. Die lokale Rauchwarnfunktion bleibt maßgeblich.

Unter **Visueller Statustest** kannst du Farben, Animationen und Alarmanlagenzustände in einer separaten, vergrößerbaren Vorschau simulieren. Weise einzelnen Meldern unterschiedliche Zustände zu, um gemischte Szenarien zu sehen. Die Vorschau löst keine Gerätebefehle aus. Die Batteriesimulation ist separat wählbar. Die große Vorschau öffnet sich am Handy als bildschirmfüllender Dialog. Am Desktop öffnet sie ein separates Fenster oder bei blockiertem Fenster einen Dialog. Den echten Geräteselbsttest findest du unter **Details & Einstellungen**.

Eine Panel-Ansicht gibt der Hausgrafik viel Platz. In einer Sections-Ansicht lässt sich die Karte mit weiteren Dashboard-Elementen kombinieren. [Panel-Beispiel](examples/panel.yaml) · [Sections-Beispiel](examples/sections.yaml)

Unter **Darstellung Desktop** kannst du die maximale Breite, die Schriftgröße und die gewünschte Kachelbreite einstellen. Unter **Darstellung Handy** stehen eine eigene Schriftgröße, eine oder zwei Kacheln pro Reihe und der kompakte Modus zur Verfügung. Eigene Hausbilder und gespeicherte Raum- und Melderpositionen bleiben beim Ändern dieser Einstellungen erhalten.

## Messwerte

Neben dem Prozentwert zeigt ein farbig gefüllter Ladebalken den Batteriestand proportional an. Symbol und Zahlenwert bleiben neutral. Die individuelle Sirenenmeldung erscheint in der Detailansicht und auf jeder Gerätekachel.

Die Messwertkacheln öffnen die nativen Entitätsdetails in Home Assistant. Letzte Kommunikation zeigt die Zeit seit der letzten Meldung und den exakten Zeitstempel. LQI bleibt ein Zahlenwert mit Balken für die Skala von 0 bis 255. [Messwertformatierung und LQI-Stufen](SPEC.md#messwerte)

Die Kachel **Luftreinheit** zeigt AQI und eCO₂ mit getrennten Links zu ihren Entitätsdetails. eCO₂ ist ein aus AQI abgeleiteter Schätzwert für das CO₂-Äquivalent. Die Twinguard-Bewertung zeigt **Gut** unter AQI 50, **Mittel** von 50 bis einschließlich 100 und **Schlecht** über 100. Die Skala hat drei gleich breite Bewertungsbereiche. [Grenzwerte und Quellen](SPEC.md#luftreinheit)

Unter **Allgemein → Luftqualitätsbewertung** lässt sich die standardmäßig aktive Bewertung ausblenden. AQI und eCO₂ bleiben sichtbar. Im **Visuellen Statustest** kannst du alle Stufen und den unbekannten Zustand ausprobieren.
