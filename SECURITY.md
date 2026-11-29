# Sicherheit

Sicherheits- oder Datenschutzprobleme vertraulich über die private GitHub-Meldefunktion (falls aktiviert) oder einen vereinbarten privaten Kanal melden. Keine persönlichen Daten in öffentlichen Issues oder Logs. Keine Zugangsdaten einsenden.

Die Karte ist nur eine Anzeige und optionale Zusatzbedienung, keine zertifizierte Alarmanlage. Die lokale Rauchwarnfunktion muss unabhängig bleiben. Sirenenbefehle sind standardmäßig aus, benötigen Bestätigung und werden anhand verfügbarer HA-Zustände geprüft. Zwischen Zustandsprüfung und Funkbefehl kann sich der reale Zustand ändern; Frontend-Prüfungen ersetzen keine Sicherheitslogik. Die Statusanzeige beweist weder die tatsächliche Erreichbarkeit noch eine funktionsfähige Rauchwarnung. Bei Brandgefahr lokale Warnung ernst nehmen. Manuelle Funktionen erst nach geeigneter Echtgeräteprüfung freigeben.

Die Karte verlangt für Sirenenbefehle, dass Rauchentität, Sirenenstatus, Zielentität und ein gegebenenfalls zugeordneter Zeitstempel zum selben Home-Assistant-Gerät gehören. Beim Stoppen eines gemeldeten Einbruchalarms dürfen die letzte Gerätemeldung, der Sirenenstatus und die Rauchmeldung höchstens zwei Minuten alt sein. Ein kürzeres konfiguriertes Maximalalter gilt für alle drei Meldungen. Die Rauchentität muss einen rauchfreien Zustand melden. Bei deaktivierter Altersprüfung bleibt der Stopp gesperrt.

Der Feueralarmsirenenbefehl dient dem ausdrücklich bestätigten manuellen Sirenentest. Die Karte unterscheidet einen gemeldeten Feueralarmsirenenstatus von gemeldetem Rauch. Das Geräteprofil kann die Ursache eines Feuer- oder Voralarms nicht zuverlässig bestätigen. Diese Sirenenzustände bleiben auch nach einem lokalen Befehl vor einem Stopp aus der Karte geschützt.

Der Karteneditor verwaltet die Freigabe für einzelne Melder in der Gruppe. Bei einem Sammelbefehl wird jeder Melder unmittelbar vor seinem Serviceaufruf erneut geprüft. Die Rückmeldung unterscheidet übermittelte, fehlgeschlagene und übersprungene Befehle. Der von Home Assistant gemeldete Zustand bleibt für die Anzeige maßgeblich.

Das optionale Alarm-Control-Panel liefert seinen Home-Assistant-Zustand an die Karte. Bei expliziter Freigabe öffnet die Karte die native Entitätsansicht, in der Home Assistant Berechtigungen und gegebenenfalls einen PIN prüft. Die Karte speichert keine Alarmcodes.
