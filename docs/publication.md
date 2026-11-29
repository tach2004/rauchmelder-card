# Veröffentlichung und Datenschutz

Das Repository kann erst nach Prüfung der tatsächlichen Git-Identität veröffentlicht werden. Bei einem leeren Remote muss ein geprüfter Initialcommit erstellt werden, bevor ein Entwicklungsbranch und Pull Request möglich sind. Verwende dafür eine lokale Git-Installation mit einem ausdrücklich freigegebenen öffentlichen Pseudonym und der zugehörigen GitHub-noreply-Adresse aus den Kontoeinstellungen. Prüfe die Zuordnung in GitHub; keine privaten Namen oder E-Mail-Adressen verwenden. Keine unkontrollierten Commits über eine API.

1. Quellbaum prüfen, private Dateien außerhalb des Git-Verzeichnisses aufbewahren. Für die drei mitgelieferten WebP-Illustrationen und das synthetische README-Beispielbild gelten die Prüfungen in AGENTS.md. Private Konfigurationen, Aufnahmen und Source Maps aus allen Commits heraushalten.
2. Git-Identität lokal setzen, `git add` nur für geprüfte Dateien. `node scripts/privacy.mjs --staged` ausführen, vollständigen Diff manuell prüfen. Erst dann lokal committen.
3. `PUBLIC_GIT_NAME` auf das freigegebene öffentliche Pseudonym setzen. `node scripts/privacy.mjs --staged --history` ausführen. Commit-Metadaten, Nachrichten, Branch- und Tag-Namen, historische Inhalte sowie Bundle manuell kontrollieren. Erst dann pushen.
4. CI verwendet den öffentlichen Repository-Inhaber als erwartetes Pseudonym. CI muss vollständig bestehen. Branch-Schutz für main und erforderlichen CI-Check aktivieren (soweit im jeweiligen Plan verfügbar).
5. Release bewusst über den Workflow auf main starten, nachdem der Commit geprüft und die Version in package.json und package-lock.json aktualisiert wurde. Der Workflow baut im Nur-Lese-Job, vergleicht das Bundle, führt Tests und Audit durch und veröffentlicht erst im separaten Schreibjob. Kein automatisches Release bei PRs.

CI ist keine Vorabprüfung vor dem Push. Die lokale Freigabe und manuelle Kontrolle sind zwingend. Die Prüfung erkennt Muster und kann nicht jeden privaten Inhalt erkennen. Private lokale Bilder in Home Assistant nicht unter öffentlich erreichbaren URLs bereitstellen; der Karteneditor akzeptiert nur lokale Pfade.

Die mitgelieferte generische Hausgrafik verwendet die Hausgestaltung aus dem MIT-lizenzierten Projekt HausKlima Card als gestalterische Grundlage. Die beiden neutralen Melderillustrationen bilden die mitgelieferten Geräteansichten. [HausKlima Card](https://github.com/tach2004/hausklima-card)
