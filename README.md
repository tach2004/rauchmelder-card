# Rauchmelder Card

Die Rauchmelder-Zentrale zeigt, welcher Melder Rauch meldet, wann er zuletzt erreichbar war und welche Raumwerte er liefert. Wähle einen Melder im Hausbild oder in der Geräteübersicht, um seinen Status und seine Messwerte zu sehen. Das mitgelieferte Hausbild und die beiden Gerätegrafiken funktionieren lokal.

![Dashboard mit vier synthetischen Rauchmeldern, Hausansicht und Messwerten](docs/dashboard.png)

*Browseransicht mit Demodaten.*

## Installation

Die Rauchmelder Card besteht aus einer eigenständigen Dashboard-Karte und einer optionalen Backend-Integration. Die Karte übernimmt Anzeige, manuelle Bedienung und Konfiguration. Das Backend kann ausgewählte Alarme auch bei geschlossenem Dashboard an weitere Melder weiterleiten.

**1. Rauchmelder-Card**

Öffne in Home Assistant ab 2026.11 **Einstellungen → Marketplace**, füge `https://github.com/tach2004/rauchmelder-card` per Link mit dem Inhaltstyp **Dashboard** hinzu und installiere die Karte. Lade den Browser neu. Prüfe bei Bedarf die JavaScript-Modulressource `/local/community/rauchmelder-card/rauchmelder-card.js`. Ältere HACS-Installationen können ihre bestehende Ressource beibehalten. [Home Assistant Marketplace](https://www.home-assistant.io/integrations/marketplace/)

Für die manuelle Karteninstallation kopiere `dist/rauchmelder-card.js` aus dem Release-Quellarchiv nach `www/rauchmelder-card.js`. Trage `/local/rauchmelder-card.js` als JavaScript-Modulressource ein und lade den Browser neu. [Veröffentlichte Versionen](https://github.com/tach2004/rauchmelder-card/releases)

**2. Optionales Rauchmelder-Backend**

Das Backend für die automatische Vernetzung wird manuell installiert. In Home Assistant 2026.11.3 ist dieses Repository im Marketplace als Dashboard registriert.

1. Lade das **Quellarchiv derselben Release-Version** herunter und entpacke es.
2. Kopiere daraus den vollständigen Ordner `custom_components/rauchmelder_backend/` nach `/config/custom_components/rauchmelder_backend/`, beispielsweise über Samba oder Studio Code Server. Die Datei `manifest.json` muss sich direkt in diesem Verzeichnis befinden.
3. Starte Home Assistant neu. Öffne anschließend **Einstellungen → Geräte & Dienste → Integration hinzufügen** und wähle **Rauchmelder Backend**.
4. Öffne als Administrator den Karteneditor und richte unter **Automatische Alarmvernetzung** die gewünschten Quellen und Ziele ein. Die Vernetzung und alle neuen Regeln sind zunächst deaktiviert. Aktiviere die gewünschten Regeln und speichere die Einstellungen ausdrücklich.
5. **Verfügbare Alarmereignisse**

   Für die automatische Weiterleitung stehen fünf Ereignisarten zur Verfügung. Die Tabelle zeigt, welche Zustandsänderung am Quellgerät die Weiterleitung auslöst und welcher Alarmbefehl anschließend an die Zielmelder übermittelt wird.

   | Alarmereignis | Auslöser am Quellgerät | Befehl an die Zielmelder |
   | --- | --- | --- |
   | Rauch erkannt | Rauchentität wechselt von `off` auf `on` | `fire` |
   | Feueralarmsirene gemeldet | Sirenenstatus wechselt auf `fire` | `fire` |
   | Voralarm gemeldet | Sirenenstatus wechselt auf `pre_alarm` | `pre_alarm` |
   | Einbruchalarm gemeldet | Sirenenstatus wechselt auf `burglar` | `burglar` |
   | Alarmanlage ausgelöst | Home-Assistant-Alarmanlage wechselt auf `triggered` | `burglar` |

   **Hinweise:** Sirenenbasierte Ereignisse müssen in der jeweiligen Regel ausdrücklich freigegeben werden. Sie werden nur bei einem neu gemeldeten Alarmzustand aus einem niedrigeren bekannten Sirenenzustand berücksichtigt. Für die Weiterleitung eines Rauchalarms ist diese zusätzliche Freigabe nicht erforderlich. Ein ausgelöster Alarm der Home-Assistant-Alarmanlage wird als Einbruchalarm an die Zielmelder weitergegeben.

**3. Aktualisierung und Deinstallation**

Sichere vor Updates deine HA-Konfiguration. Aktualisiere die Karte im Marketplace. Bei Backend-Updates ersetze die Integrationsdateien durch die passende Version aus demselben Quellarchiv und starte Home Assistant neu. Lokale Regeln bleiben bei einem Dateiupdate erhalten. Zum Abschalten deaktiviere die Vernetzung im Editor oder die Integration unter **Geräte & Dienste**. Entferne dort die Integration, um ihre Regeln zu löschen. Anschließend kannst du das Integrationsverzeichnis entfernen und Home Assistant neu starten.

Das Backend arbeitet auch weiter, wenn die Anzeige ausgeblendet oder die Karte aus dem Dashboard entfernt wird. Die Vernetzung ist eine zusätzliche softwarebasierte Warnfunktion. Die lokale Rauchwarnfunktion und eine zertifizierte Warnanlage bleiben maßgeblich. Eine HA-Serviceübermittlung bestätigt die akustische Wirkung nicht. [Sicherheitsgrenzen und Neustartverhalten](SPEC.md#automatische-alarmvernetzung)

Erkannte manuelle Sirenentests werden von der Vernetzung nicht weitergeleitet. Administratoren können abgeschlossene Ereignisse über **Alarmvernetzung zurücksetzen** im Dashboard oder über die gleichnamige native HA-Button-Entität freigeben. Ein bestätigter Stopp für **alle freigegebenen Melder** fordert anschließend ebenfalls eine globale Rücksetzung an. Aktive und unklare Ereignisse bleiben bis zur gemeldeten Entwarnung geschützt. Regeln und Freigaben bleiben erhalten.

## Unabhängige HA-Benachrichtigungen

Die Benachrichtigungen sind ein eigenständiger Backend-Bereich und benötigen **keine aktive Alarmvernetzung**. Ihre Regeln, ihr Hauptschalter, die Speicherung und der Ereignisverlauf sind von der Weiterleitung getrennt. Eine Rauchbenachrichtigung kann daher auch dann ausgelöst werden, wenn keine Rauch-Weiterleitungsregel existiert.

1. Installiere und lade das Rauchmelder-Backend wie oben beschrieben.
2. Öffne den Karteneditor und den Bereich **HA-Benachrichtigungen**. Aktiviere den installationsweiten Hauptschalter und lege über **Neue Benachrichtigungsregel** für jedes gewünschte Ereignis eine eigene Regel an. Wähle das Ereignis aus und hake in der Regelliste die Quellmelder an, auf die es reagieren soll. Rauch, Feueralarmsirene, Voralarm, Einbruchalarm und Alarmanlage sind getrennte Ereignisse. Eine Regel kann mehrere Quellmelder enthalten; die Alarmanlage wird als eigene Quelle ausgewählt. Aktiviere die Regel und speichere anschließend.
3. Importiere `blueprints/automation/rauchmelder_backend/rauchmelder_ha_benachrichtigungen.yaml` in Home Assistant unter **Einstellungen → Automatisierungen & Szenen → Blueprints** und erstelle daraus eine Automation.
4. Wähle im Blueprint entweder eine **Notify-Entität** (für normale Nachrichten) oder den **klassischen Mobile-App-Dienst**. Wenn beides eingetragen ist, hat die Notify-Entität Vorrang. Bestehende Automationen mit dem bisherigen Texteingabefeld `notify_service` bleiben kompatibel.
5. Lege einen **Titel** fest. Die Überschrift erhält automatisch ein passendes Ereignis-Icon. Die Nachricht wird übersichtlich in Quelle und Alarmdetails gegliedert. Für Voralarm und Feueralarm wird zusätzlich der aktuelle Zustand der Rauch-Erkennung angezeigt; bei Einbruchalarm entfällt diese Zeile.

Eine einzige Automation aus dem Blueprint genügt für alle Benachrichtigungsregeln. Sie hört auf die vom Backend erzeugten Ereignisse; du musst keine Automation pro Melder oder Alarmereignis anlegen. Das Dashboard ordnet Regeln keiner bestimmten Automation zu.

Die **iOS-Unterbrechungsstufe wird pro Regel** gewählt und gilt für alle darin ausgewählten Quellmelder. Da jedes Ereignis eine eigene Regel erhält, bleiben Rauch, Feueralarmsirene, Voralarm, Einbruchalarm und Alarmanlage unabhängig konfigurierbar. Bestehende unterschiedliche Stufen innerhalb einer zusammengefassten Ereignisregel werden angezeigt und bleiben erhalten, bis eine gemeinsame Stufe gewählt wird. „Blueprint-Einstellung übernehmen“ ist der Standard und verwendet die Stufe aus dem Blueprint als Rückfallwert. Alternativ kann jede Regel ausdrücklich eine der folgenden Stufen erhalten:

- **Standard:** normale Zustellung; es wird kein zusätzliches iOS-Unterbrechungsfeld gesetzt.
- **Passiv:** ohne aktive Unterbrechung.
- **Aktiv:** normale aktive Benachrichtigung.
- **Zeitkritisch:** kann einen Fokus-Modus durchbrechen, sofern iOS dies für Home Assistant und den jeweiligen Fokus erlaubt.
- **Kritisch:** kann Fokus und Stummmodus übergehen. Dafür muss Home Assistant auf dem iPhone die Berechtigung für kritische Hinweise besitzen.

Die individuellen iOS-Stufen werden nur beim klassischen Mobile-App-Dienst `notify.mobile_app_…` übergeben. Die Notify-Entität unterstützt den normalen Titel und Nachrichtentext, aber nicht diese integrationsspezifischen Push-Daten. Die globale Stufe im Blueprint bleibt als Rückfallwert für Regeln mit „Blueprint-Einstellung übernehmen“ erhalten. Die tatsächliche Anzeige hängt zusätzlich von den iOS-Mitteilungs- und Fokus-Einstellungen ab.

Die Mitteilung verwendet Emojis und getrennte Abschnitte, damit sie auf dem Handy und in Home Assistant schnell erfassbar ist. Bei **Voralarm** und **Feueralarm** stehen Auslöser, Sirenenstatus und der aktuelle Zustand der Rauch-Erkennung in der Nachricht. **Rauch erkannt** zeigt die Rauch-Erkennung, **Einbruchalarm** nur den Sirenenstatus und **Alarmanlage ausgelöst** den Zustand der Alarmanlage. Als Meldername wird bevorzugt der Anzeigename des Home-Assistant-Geräts verwendet; dadurch entfällt der technische Entitätszusatz wie „Sirenen Status“.

Unterstützt werden **Rauch erkannt**, **Voralarm**, **Feueralarm**, **Einbruchalarm** und **Alarmanlage ausgelöst**. Voralarm und Feueralarm sind getrennte Ereignisse. Eine spätere Eskalation kann daher eine weitere Benachrichtigung auslösen. Aktive Alarmzustände werden auch gemeldet, wenn ein Melder nach `unknown`/`unavailable` oder einem Selbsttest den Alarmzustand zurückmeldet. Auch ein durch einen manuellen HA-Sirenenbefehl ausgelöster und anschließend neu gemeldeter Alarmzustand löst die passende Benachrichtigungsregel aus. Der Verlauf kennzeichnet solche Einträge als manuell ausgelöst.

Rückmeldungen automatisch weitergeleiteter Sirenenbefehle werden zur Vermeidung doppelter Benachrichtigungen weiterhin unterdrückt. Diese Unterdrückungen erscheinen nun als eigene Statuszeilen im Benachrichtigungsverlauf einschließlich des Grundes. Reine MQTT-Statusabfragen unterdrücken keine echten Alarme. Die Regeln, Reservierungen und Prioritätslogik der Alarmvernetzung bleiben unverändert.

Im unteren Kartenbereich erscheint **HA-Benachrichtigungen** mit eigenem Betriebsstatus, aktiver Regelanzahl und dem Verlauf der letzten 32 Ereignisse. Ein Infotext erklärt dort die Verbindung zwischen Dashboard-Regeln und der einzelnen Blueprint-Automation. Ein eigener Button **Benachrichtigungsverlauf zurücksetzen** löscht ausschließlich diese gespeicherten Verlaufseinträge. Die Benachrichtigungsregeln bleiben erhalten; HA-Mitteilungen, Handy-Pushs und das Journal der Alarmvernetzung werden nicht verändert. Die Anzeige lässt sich im Karteneditor unter **HA-Benachrichtigungen → Benachrichtigungsstatus auf dieser Karte anzeigen** unabhängig von der Alarmvernetzung ausblenden. Der Verlauf wird installationsweit im lokalen Backend-Store gespeichert; dafür ist keine zusätzliche HA-Entität erforderlich.

Für jedes Ereignis wartet das Backend auf eine Rückmeldung der Blueprint-Automation. Erst nachdem der ausgewählte Notify-Service-Aufruf erfolgreich zurückgekehrt ist, wird der Eintrag als **Notify-Service erfolgreich ausgeführt** markiert. Fehlt die Rückmeldung, wird der Eintrag nach 60 Sekunden als **nicht bestätigt** angezeigt. Nach einem Home-Assistant-Neustart werden noch offene Vorgänge ebenfalls als nicht bestätigt geführt. Das ist ausdrücklich keine Bestätigung, dass die Push-Nachricht auf dem iPhone angekommen, angezeigt oder gelesen wurde. Das Backend selbst überträgt keine Daten an externe Dienste; der Übertragungsweg hängt vom gewählten Notify-Dienst ab.

## Einrichtung

1. Öffne dein Dashboard im Bearbeitungsmodus und füge die **Rauchmelder Card** hinzu.
2. Füge im Karteneditor einen Melder hinzu und suche das zugehörige Home-Assistant-Gerät. Prüfe die erkannten Entitäten und ergänze fehlende Zuordnungen über die Suche. Die Rauchentität liefert den tatsächlichen Rauchzustand.
3. Benenne Geräte und Räume. Platziere sie für Desktop und Handy auf dem Hausbild oder gib ihre Position in Prozent ein. Neue Karten starten mit neun Raumlabels für das mitgelieferte Haus. Bestehende Karten können sie unter **Haus und Raumpositionen** übernehmen. Räume lassen sich auch ohne Melder anzeigen. Speichere deine Änderungen im Dashboard.
4. Stelle die Altersschwelle passend zum Meldeintervall deiner Geräte ein. Bei Bedarf lässt sich die Sirenenbedienung gezielt freigeben. Ein bestätigter **Sirene stoppen**-Befehl wird bei unterstützten Meldern unabhängig vom gemeldeten Alarmstatus an Home Assistant übermittelt. Das Gerät entscheidet über die Stummschaltung. Die lokale Rauchwarnfunktion bleibt maßgeblich.

Mit **Sirenenstatus abfragen** können HA-Administratoren die gewählten Melder einmalig über HA abfragen. Die Karte ermittelt das Geräte-Topic aus MQTT-Discovery. Ist die Zuordnung unvollständig, kann sie pro Melder im Editor ausdrücklich bestätigt werden. Die Rückmeldung zeigt, welche Abfragen HA angenommen hat. Sirenen- und Rauchzustände stammen weiterhin aus den jeweiligen Entitäten. [Topic-Zuordnung und Rückmeldungen](SPEC.md#manuelle-sirenenstatus-abfrage)

Unter **Visueller Statustest** kannst du Farben, Animationen und Alarmanlagenzustände in einer separaten, vergrößerbaren Vorschau simulieren. Weise einzelnen Meldern unterschiedliche Zustände zu, um gemischte Szenarien zu sehen. Die Vorschau löst keine Gerätebefehle aus. Die Batteriesimulation ist separat wählbar. Die große Vorschau öffnet sich am Handy als bildschirmfüllender Dialog. Am Desktop öffnet sie ein separates Fenster oder bei blockiertem Fenster einen Dialog. Den echten Geräteselbsttest findest du unter **Details & Einstellungen**.

Eine Panel-Ansicht gibt der Hausgrafik viel Platz. In einer Sections-Ansicht lässt sich die Karte mit weiteren Dashboard-Elementen kombinieren. [Panel-Beispiel](examples/panel.yaml) · [Sections-Beispiel](examples/sections.yaml)

Unter **Darstellung Desktop** kannst du die maximale Breite, die Schriftgröße und die gewünschte Kachelbreite einstellen. Unter **Darstellung Handy** stehen eine eigene Schriftgröße, eine oder zwei Kacheln pro Reihe und der kompakte Modus zur Verfügung. Eigene Hausbilder und gespeicherte Raum- und Melderpositionen bleiben beim Ändern dieser Einstellungen erhalten.

## Messwerte

Neben dem Prozentwert zeigt ein farbig gefüllter Ladebalken den Batteriestand proportional an. Symbol und Zahlenwert bleiben neutral. Die individuelle Sirenenmeldung erscheint in der Detailansicht und auf jeder Gerätekachel.

Für jeden Melder kannst du im Karteneditor das Installationsdatum und die Nutzungsdauer einstellen. Neue Einträge übernehmen den lokalen Einrichtungstag in der Karte und starten mit zehn Jahren. Wenn der Melder an einem anderen Tag in Betrieb genommen wurde, korrigiere das Datum im Editor. Bei bestehenden Einträgen ohne Datum kannst du das tatsächliche Installationsdatum nachtragen. Das berechnete Ablaufdatum in der Detailansicht ist eine Wartungserinnerung. Berücksichtige abweichende Herstellervorgaben und aufgedruckte Austauschdaten.

Die Messwertkacheln öffnen die nativen Entitätsdetails in Home Assistant. Letzte Kommunikation zeigt die Zeit seit der letzten Meldung und den exakten Zeitstempel. LQI bleibt ein Zahlenwert mit Balken für die Skala von 0 bis 255. [Messwertformatierung und LQI-Stufen](SPEC.md#messwerte)

Die Kachel **Luftreinheit** zeigt AQI und eCO₂ mit getrennten Links zu ihren Entitätsdetails. eCO₂ ist ein aus AQI abgeleiteter Schätzwert für das CO₂-Äquivalent. Die Twinguard-Bewertung zeigt **Gut** unter AQI 50, **Mittel** von 50 bis einschließlich 100 und **Schlecht** über 100. Die Skala hat drei gleich breite Bewertungsbereiche. [Grenzwerte und Quellen](SPEC.md#luftreinheit)

Unter **Allgemein → Luftqualitätsbewertung** lässt sich die standardmäßig aktive Bewertung ausblenden. AQI und eCO₂ bleiben sichtbar. Im **Visuellen Statustest** kannst du alle Stufen und den unbekannten Zustand ausprobieren.
