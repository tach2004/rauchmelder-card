# Spezifikation

- Eigenständige, deutschsprachige Rauchmelder-Zentrale für Home Assistant, Panel und Sections; dunkles, responsives Layout mit Statusleiste, anklickbarer Hausgrafik, ausgewähltem Gerät, modularen Gerätekarten und separatem Alarmbereich. Die private freigegebene Bildvorlage gehört nicht in dieses Repository.
- Beliebig viele Geräte mit stabilen IDs, expliziten Entitätszuordnungen, unabhängig konfigurierbaren Positionen für Desktop/Mobil und optionalem Verfügbarkeitssensor. Keine festen Raum- oder Entitäts-IDs.
- Alle 15 Felder aus dem unterstützten Geräteprofil; zusätzliche Verfügbarkeit und optionales Alarm-Control-Panel. Status aus Rauchentität und gemeldetem Sirenenstatus, nicht aus dem Voralarm- oder LED-Schalter. Statusfarben: rot für erkannten Rauch und Feueralarmsirene, orange Voralarm, violett Einbruch, blau Test, gelb Batterie, grau offline/unbekannt, grün kein Rauch gemeldet. Keine Garantie für Sicherheit aus Frontend-Daten.
- Standardmäßig sind manuelle Befehle deaktiviert. Das freigegebene Profil unterstützt Voralarmsirene, Feueralarmsirene als manuellen Test, Einbruchalarmsirene und Selbsttest mit Bestätigung. Der native Stopp wird bei eindeutiger Gerätezuordnung und unterstützter Select-Option nach ausdrücklicher Bestätigung gesendet. Rauch- und Sirenenstatus, deren Alter und die Herkunft des Alarms haben darauf keinen Einfluss.
- Der aktuelle Funktionsumfang verarbeitet HA-Zustände und Registerdaten passiv. Der lokale 30-Sekunden-Takt aktualisiert ausschließlich die Anzeige. Gerätebefehle werden nur nach Benutzeraktion über die entsprechenden HA-Services gesendet. Eine künftige optionale Alarmvernetzung ist als dashboardunabhängige Funktion im HA-Backend vorgesehen.
- Öffentliche Grafiken eigenständig, neutral, ohne private Vorlagen; benutzerspezifische Fotos separat lokal. Keine Markennamen, Logos oder fremden Bilder im Projekt.

## Einrichtung und Darstellung

Die Karte stellt den Gesamtzustand, die Hausansicht mit Geräteauswahl, die Messwerte des ausgewählten Melders, alle Gerätekacheln und die Sirenenbedienung dar. Die mitgelieferten Haus- und Geräteillustrationen sind Bestandteil des einzelnen JavaScript-Moduls. Zustandsfarben und Raumlabels sind separate, interaktive Elemente. Offline- und unbekannte Melder erscheinen grau. Die Karte unterstützt reduzierte Bewegung.

Räume und Geräte haben dauerhafte IDs und Positionen relativ zur Bildfläche. Geräte lassen sich anhand ihrer Registereinträge suchen. Der Editor schlägt eindeutige Zuordnungen für die 15 Profilfelder vor und erlaubt manuelle Korrekturen. Bei fehlendem Register benötigt ein automatischer Vorschlag einen passenden Entitätspräfix. Die Gerätekonfiguration wird im HA-Karteneditor gespeichert. Neue Karten mit dem Standardhaus starten mit neun Raumlabels ohne Gerätezuteilung. Für gespeicherte Karten mit Standardhaus ergänzt der Editor diese Labels auf ausdrücklichen Wunsch. Er erhält bestehende Labels, Zuordnungen und Positionen. Bei einem konfigurierten eigenen Hausbild blendet er das Angebot aus.

Erreichbarkeit, Alarm und Batterie werden getrennt ausgewertet. Ein aktiver Alarm bleibt auch bei veralteten Daten sichtbar. Ein gesendeter Befehl und eine Bestätigung durch den Melder sind getrennte Zustände. Die Altersprüfung berücksichtigt die eingestellte Meldeschwelle schlafender Geräte.

## Messwerte

Temperatur und Luftfeuchtigkeit werden mit einer Nachkommastelle angezeigt, Batterie, eCO₂ und Helligkeit ganzzahlig und mit deutscher Tausendertrennung. Der Luftqualitätsindex zeigt bis zu zwei Nachkommastellen. Bei fehlenden oder ungültigen Messwerten erscheint ein Gedankenstrich. Die eingestellte Einheit der HA-Entität bleibt erhalten. Die Meldungszeit wird relativ und als Zeitstempel in der lokalen Zeitzone angezeigt. Ihr Alter wird über den bestehenden 30-Sekunden-Takt aus bereits empfangenen HA-Daten aktualisiert.

Das Batteriesymbol wird proportional zum gemeldeten Prozentwert gefüllt. Die Farbe richtet sich nach dem ungerundeten Wert. Ab 30 % ist die Anzeige grün, ab 20 % gelb, darunter rot und bei fehlenden oder ungültigen Werten grau. Die konfigurierbare Warnschwelle für den Gesamtstatus und die Warnungsanzahl bleibt separat. Kritische Batteriewerte bleiben auch in kompakten Handykacheln sichtbar.

Die Balken für LQI veranschaulichen die dokumentierte Zigbee2MQTT-Skala. Bei 0 bleiben die Balken leer, bei 1–64, 65–128, 129–192 und 193–255 werden ein bis vier Balken gefüllt. Die Stufen teilen die Skala in Abschnitte. Eine Bewertung der Funkverbindung oder eine Umrechnung in dBm erfolgt nicht. [Zigbee2MQTT zu Linkqualität](https://www.zigbee2mqtt.io/guide/faq/)

### Luftreinheit

Der Zigbee2MQTT-Converter übernimmt `airpurity` als AQI und berechnet daraus `eCO₂ = AQI × 10 + 500`. eCO₂ ist ein TVOC-basierter Schätzwert für das CO₂-Äquivalent. Die Kachel nutzt die vorhandenen Home-Assistant-Entitäten und öffnet ihre Details getrennt. [Zigbee2MQTT-Geräteprofil](https://www.zigbee2mqtt.io/devices/8750001213.html) · [Converter-Quellcode](https://github.com/Koenkk/zigbee-herdsman-converters/blob/3f16a42398824ecd81f7f7d0d5dd391b76663c21/src/devices/bosch.ts#L276-L281)

Die Twinguard-Grenzen folgen der Auskunft der Bosch-Smart-Home-Community-Leitung. Die AQI-Grenzen ergeben sich aus der Umrechnung des Converters. [Bosch zum Messbereich](https://www.bosch-smarthome.com/de/de/support/hilfe/hilfe-zum-produkt/hilfe-zum-twinguard/) · [Bosch-Auskunft zu den Schwellen](https://community.bosch-smarthome.com/t5/funktionen-und-nutzung/twinguard-wie-sind-die-grenzwerte-f%C3%BCr-die-luftg%C3%BCte/td-p/477)

| Bewertung | AQI | eCO₂ | Farbe |
| --- | --- | --- | --- |
| Gut | 0 bis unter 50 | 500 bis unter 1.000 ppm | `#63ed8c` |
| Mittel | 50 bis einschließlich 100 | 1.000 bis einschließlich 1.500 ppm | `#eac34b` |
| Schlecht | über 100 bis 500 | über 1.500 bis 5.500 ppm | `#ff505b` |

Die Qualitätsskala besteht aus drei gleich breiten Bereichen. Innerhalb eines Bereichs liegt der Marker proportional zum jeweiligen AQI-Intervall. Die gesamte Skala ist damit abschnittsweise linear. Die Einstufung nutzt primär den AQI. Fehlt er, ist eine Einstufung aus eCO₂ nur nach bestätigter Zuordnung zum selben Twinguard-MQTT-Gerät möglich. Ungültige oder außerhalb des Profilbereichs liegende Werte führen zur Anzeige „Unbekannt“ ohne Marker. Dasselbe gilt, wenn die vorhandenen Angaben um mehr als 0,5 ppm von der Converter-Beziehung abweichen. Die Toleranz entspricht einer Rundung auf ganze ppm. Fehlende Messwerte erscheinen weiterhin als Gedankenstrich.

`air_quality_rating` ist in bestehenden und neuen Konfigurationen standardmäßig aktiv. Der Editor speichert ein ausdrückliches Ausschalten unter **Allgemein → Luftqualitätsbewertung**. Die Einstellung steuert Farbakzente, Skala und Bewertungstext für Desktop und Handy, einschließlich des AQI-Werts in der Geräteübersicht. Die Bewertung arbeitet unabhängig von Rauch, Sirene, Verfügbarkeit und Alarmanimationen.

## Sirenensteuerung und visueller Statustest

Die Karte vergleicht Geräte- und Entitätszuordnungen mit Home Assistant. Mehrfache Zuordnungen bleiben zur Korrektur sichtbar und zählen für die Gesamtzahl als ein Gerät. Die Zielauswahl unterscheidet einen einzelnen Melder, eine freie Auswahl und alle für Gruppenbefehle freigegebenen Melder. Sammelbefehle zeigen geeignete und übersprungene Geräte in der Bestätigung. Vor jedem einzelnen Serviceaufruf wird erneut geprüft. Die Rückmeldung weist übermittelte, fehlgeschlagene und übersprungene Befehle separat aus. Die Statusanzeige liest ausschließlich HA-Zustände. Ein vom Converter gemeldeter passender Sirenenstatus bestätigt für sich keine physische Auslösung. Bei Rauchmeldung bleibt die Anzeige rot. Eine gleichzeitig stumm gemeldete Sirene wird separat angezeigt.

Detailansicht und Gerätekacheln zeigen den individuellen, von Home Assistant gemeldeten Sirenenstatus. Die Detailanzeige öffnet die native Entitätsansicht. Die Rohwerte `clear`, `pre_alarm`, `fire`, `burglar`, `self_test` und `silenced` entsprechen dem Twinguard-Converter. Eine unbekannte, nicht verfügbare oder nicht zugeordnete Entität erhält eine neutrale Anzeige. [Zigbee2MQTT-Converter](https://github.com/Koenkk/zigbee-herdsman-converters/blob/3f16a42398824ecd81f7f7d0d5dd391b76663c21/src/devices/bosch.ts#L319-L332)

Die Alarm-Select-Entität liefert die Befehlsoptionen `stop`, `fire`, `pre_alarm` und `burglar` im Attribut `options`. Auch bei ihrem üblichen Zustand `unknown` stehen diese Optionen für die manuelle Bedienung bereit, sofern die übrigen Prüfungen erfüllt sind. Der Detaildialog kennzeichnet den Select als Befehlsentität. Für die Raucherkennung und den gemeldeten Sirenenstatus sind die Rauchentität und `siren_state` maßgeblich. Die Rückkehr des Selects zu `unknown` beeinflusst weder diese Anzeigen noch die Erreichbarkeit oder den Gesamtstatus.

Der Alarmanlagenbereich ist separat konfigurierbar. Unterstützte Scharfschaltmodi werden über die Funktionen der Entität ermittelt. Bei Freigabe zeigt die Karte das native HA-Alarm-Panel mit den unterstützten Modi an. Falls die integrierte Karte nicht verfügbar ist, öffnet sie die native Entitätsansicht. PIN und Berechtigungen bleiben in Home Assistant.

Der visuelle Statustest läuft im Editor in einer separaten Kartenkopie. Eine größere Vorschau lässt sich in einem eigenen Fenster öffnen. Sirenenstatus, optionale Alarmanlage und die Stufen Gut, Mittel, Schlecht und Unbekannt der Luftreinheit lassen sich ebenfalls simulieren. Testzustände lassen sich pro Melder oder gemeinsam wählen und zurücksetzen. „Rauch erkannt“ simuliert eine aktive Rauchentität. „Feueralarmsirene (ohne Rauchmeldung)“ simuliert Rauch aus und Sirenenstatus `fire`. Der simulierte Batteriestand lässt sich unabhängig von den übrigen Testzuständen einstellen. Änderungen an den Testauswahlen aktualisieren die eingebaute und die separate Vorschau, während die Auswahlfelder im Editor erhalten bleiben. Sie werden nur im Arbeitsspeicher gehalten. Die Vorschau empfängt keine Live-Entitäten und löst keine Home-Assistant-Befehle aus.
