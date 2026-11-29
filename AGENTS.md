# AGENTS.md

Eigenständige Home-Assistant-Karte. Vor Änderungen SPEC.md lesen. Nur dieses Repository bearbeiten.

## Zusammenarbeit
- Auf einem Branch vom aktuellen main arbeiten. Pull Request auf Deutsch, keine Merges, Tags oder Releases ohne Freigabe. Keine Force-Pushes. Den vereinbarten Aufbau und bestehende Konfigurationen erhalten. Änderungen an Layout, Alarmverhalten und Datenschutz explizit begründen.
- Kein Kopieren veralteter Abhängigkeiten. Abhängigkeiten auf das nötige Minimum begrenzen. Lockfile und Bundle synchron halten. Keine dynamischen Laufzeitimporte, externen Fonts, Telemetrie oder direkte MQTT-Verbindungen.
- Keine erfundenen Messwerte. Unbekannte, fehlende und veraltete Zustände als solche anzeigen. Die Karte ist keine Brandmeldeanlage und ersetzt keine lokale Rauchwarnfunktion. Einstellungen und tatsächliche Alarmzustände unterscheiden. Manuelle akustische Befehle einschließlich der Feueralarmsirene als Test erfordern eine ausdrückliche Konfigurationsfreigabe, Bestätigung und erneute Zustandsprüfung. Stoppen nur mit eindeutigem aktuellem Einbruchalarm und frischer Rauchmeldung ohne erkannten Rauch. Gemeldete Feuer- und Voralarme bleiben bei unklarer Ursache geschützt. Keine Alarmanlagen-Automation im Frontend.
- Tests vor Veröffentlichung: Typprüfung, Unit-Tests, reproduzierbarer Build, Datenschutzprüfung, visuelle und funktionale Prüfung im Browser (Desktop und Mobil). Nicht getestete Funktionen offen nennen. Keine Tests abschwächen.

## Datenschutz und Veröffentlichung
- Private Bilder, Gebäudegeometrien, Entitäts-IDs, Namen, E-Mails, Adressen, Netzwerkdaten, Zugangsdaten, Logs und Screenshots bleiben lokal. Auch keine abgeleiteten Bilder, echten Konfigurationen, Prompts, Source Maps oder vertraulichen Befunde in Commits, Git-Historie, Issues, PRs, Actions, Artefakten oder Releases. Nur neutrale Beispiele mit synthetischen Daten. Keine Produktfotos oder Markenlogos ohne Rechte.
- Vor jedem Push sämtliche Dateien, gestagte Änderungen, alle neuen und historischen Commits, Dateimetadaten, Commit-/Tag-Nachrichten sowie Autor- und Committername und E-Mail prüfen. Nur ausdrücklich zugelassene öffentliche Pseudonyme und GitHub-noreply-Adressen; keine privaten Identitäten, auch nicht in Co-Autor-Trailern. Bei unsicherer Identität nicht veröffentlichen. CI ist nur eine zweite Prüfebene und kann eine Veröffentlichung durch einen Push nicht rückgängig machen.
- PUBLIC_GIT_NAME lokal als freigegebenes öffentliches Pseudonym setzen. CI verwendet den öffentlichen Repository-Inhaber als erwarteten Namen. `node scripts/privacy.mjs --staged --history` ausführen, zusätzlich manuell prüfen. Keine Ausgabe von Fundwerten in Logs. Git-Metadaten vor Veröffentlichung ausdrücklich kontrollieren; keine unsicheren automatischen Erstcommits.
- Actions: minimale Rechte, unveränderliche Action-Referenzen, kein pull_request_target, keine persistierten Zugangsdaten, keine Secrets in Logs, npm ci --ignore-scripts, keine Uploads privater Artefakte. Releases nur aus freigegebenem und geprüftem main. Schreibrechte nur in separatem Veröffentlichungsjob.
- Individuelle Hausgrafiken nur lokal in HA konfigurieren. Bereits öffentliche, generische Hausillustrationen dürfen nach ausdrücklicher Freigabe und Prüfung der Nutzungsrechte und Bildmetadaten übernommen werden. /local/ ist nicht automatisch zugriffsgeschützt. Keine externen Uploads oder URLs. Den Hinweis im Editor erhalten.

## Dashboard und Standardgrafiken

- Die drei freigegebenen generischen WebP-Dateien in `src/assets/` bytegenau erhalten. Prüfsummen, Container und aus dem Bundle dekodierte Bytes prüfen. Die README-Vorschau in `docs/dashboard.png` ausschließlich aus der laufenden Karte mit synthetischen Daten erzeugen und vor der Veröffentlichung visuell prüfen.
- Hausbild, Geräte und Raumlabels verwenden dieselbe proportionale Bildfläche. Bei Änderungen Desktop und Handy in Panel- und Sections-Anordnung prüfen. Geräteauswahl, Fokus, geöffnete Details, gespeicherte Zuordnungen und Positionswerte erhalten.
- Unklare Registertreffer im Editor zur manuellen Auswahl anbieten. Eine Verfügbarkeitsmeldung, eine Batteriewarnung und ein aktiver Alarm können gleichzeitig vorliegen. Diese Kombinationen und die Bestätigung von Einzel- und Gruppenbefehlen mit simulierten Serviceaufrufen testen.
