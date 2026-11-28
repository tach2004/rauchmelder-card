# Sicherheit

Sicherheits- oder Datenschutzprobleme vertraulich über die private GitHub-Meldefunktion (falls aktiviert) oder einen vereinbarten privaten Kanal melden. Keine persönlichen Daten in öffentlichen Issues oder Logs. Keine Zugangsdaten einsenden.

Die Karte ist nur eine Anzeige und optionale Zusatzbedienung, keine zertifizierte Alarmanlage. Die lokale Rauchwarnfunktion muss unabhängig bleiben. Sirenenbefehle sind standardmäßig aus, benötigen Bestätigung und werden anhand verfügbarer HA-Zustände geprüft. Zwischen Zustandsprüfung und Funkbefehl kann sich der reale Zustand ändern; Frontend-Prüfungen ersetzen keine Sicherheitslogik. Die Statusanzeige beweist weder die tatsächliche Erreichbarkeit noch eine funktionsfähige Rauchwarnung. Bei Brandgefahr lokale Warnung ernst nehmen. Manuelle Funktionen erst nach geeigneter Echtgeräteprüfung freigeben.

Die Karte verlangt für Sirenenbefehle, dass Rauchentität, Sirenenstatus, Zielentität und ein gegebenenfalls zugeordneter Zeitstempel zum selben Home-Assistant-Gerät gehören. Beim Stoppen eines gemeldeten Einbruchalarms müssen die letzte Gerätemeldung und der Sirenenstatus jeweils höchstens zwei Minuten alt sein. Ein kürzeres konfiguriertes Maximalalter gilt für beide Meldungen. Bei deaktivierter Altersprüfung bleibt der Stopp gesperrt.
