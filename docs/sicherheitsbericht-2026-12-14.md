# Sicherheitsbericht vom 14. Dezember 2026

**Für keinen der acht Punkte aus dem [Bericht vom 14. November](Fable52-review-2026-11-14.md) ist eine vollständige Behebung belegt.** S1 und S3 bis S7 sind offen. Bei S2 ist die Entscheidung im Code dokumentiert und das Sperrverhalten getestet. S8 umfasst drei technische Hinweise ohne gemeinsamen Behebungsstatus.

Der frühere Bericht bewertete keinen Punkt als kritisch. Ob der aktuelle Code weitere kritische Fehler enthält, lässt sich aus dieser Nachprüfung nicht ableiten.

## Prüfstand und Methode

Geprüft wurde der lokale Arbeitsstand auf `main` bei `a6b5b8f` einschließlich der nicht eingecheckten Änderungen. Der zuvor gemeldete Rückstand von drei Commits besteht nicht mehr. Der lokale Branch liegt einen Commit vor dem lokal bekannten `origin/main`.

Ich habe die im früheren Bericht genannten Schutzmaßnahmen direkt mit den aktuellen Implementierungen, dem Manifest und den Lockdateien abgeglichen. Die Einstufungen stammen aus dem damaligen Bericht. „Offen“ bedeutet, dass die empfohlene Änderung im geprüften Code fehlt. Es ist keine Aussage darüber, ob sich das beschriebene Szenario praktisch reproduzieren lässt.

## Abgleich der Sicherheitsbefunde

| ID und damalige Einstufung | Stand | Nachweis im aktuellen Arbeitsstand |
| --- | --- | --- |
| S1 · Mittel | Offen | [LoginExtractorTab](../src/dashboard/components/LoginExtractorTab.tsx#L109), [DashboardExtractorTab](../src/dashboard/components/DashboardExtractorTab.tsx#L209) und [ExtractorTestPanel](../src/dashboard/components/ExtractorTestPanel.tsx#L149) öffnen HTML weiterhin als Blob in einem eigenen Fenster. Die Sandbox in [DebugPanel](../src/dashboard/components/DebugPanel.tsx#L421) gilt für die eingebettete Vorschau. |
| S2 · Mittel | Dokumentiert, Verhalten beibehalten | Der [Keystore](../src/background/keystore.ts#L7) erläutert, warum der abgeleitete Schlüssel in der Browsersitzung bleibt. Die [Tests](../tests/unit/keystore.test.ts) bestätigen die Wiederherstellung nach einem Worker-Neustart und das Entfernen der Kopie beim Sperren. Die Dokumentation allein belegt keine Risikominderung während der entsperrten Sitzung. |
| S3 · Niedrig bis mittel | Offen | Der in der Empfehlung genannte Abgleich mit den Plattformdomains fehlt weiterhin in [sendLoginAttempt](../src/background/sync.ts#L1380). Die [Prüfung gelernter Navigationsziele](../src/background/sync.ts#L1905) betrifft einen anderen Schritt. |
| S4 · Niedrig | Versionswechsel ausstehend | [pnpm-lock.yaml](../pnpm-lock.yaml#L42) und [bun.lock](../bun.lock#L1172) führen Zod 4.4.3. Auch die empfohlenen Obergrenzen für die [Backup-Listen](../src/shared/validation.ts#L430) fehlen. Die externe Meldung und deren Versionsangaben wurden nicht neu bewertet. |
| S5 · Niedrig | Offen | [csvCell](../src/shared/export-backup.ts#L32) behandelt CSV-Sonderzeichen. Die empfohlene Behandlung von Formelpräfixen fehlt. [Zeitstempel und Währung](../src/shared/validation.ts#L206) werden bei diesen Backup-Feldern nur anhand der Textlänge geprüft. |
| S6 · Niedrig | Offen | Weder der [Nachrichtenhandler](../src/background/index.ts#L1240) noch [initInvisibleKey](../src/background/keystore.ts#L85) enthalten die empfohlene Prüfung des Master-Passwort-Modus. |
| S7 · Info | Offen | Die [Vorschau](../src/dashboard/components/DebugPanel.tsx#L421) verwendet eine Sandbox und übergibt das HTML direkt an srcDoc. Die empfohlenen zusätzlichen Ressourcenbeschränkungen fehlen dort und in der [Manifest-Richtlinie](../manifest.json). Netzwerkverkehr wurde nicht gemessen. |
| S8 · Info | Hinweise einzeln geprüft | [PBKDF2](../src/shared/crypto/index.ts#L6) verwendet weiterhin 310.000 Iterationen. Der [automatisch erzeugte Schlüssel](../src/background/keystore.ts#L5) bleibt in IndexedDB. Der [KI-Handler](../src/background/index.ts#L1267) validiert Nachrichten weiterhin über ein Schema. Die Berechtigungen der Absender wurden nicht separat bewertet. |

## Testumfang und Grenzen

**46 von 46 Unit-Tests in sieben Dateien bestanden.** Ausgeführt wurden unter `tests/unit/` die Testsuiten `crypto`, `keystore`, `manifest-domain-permissions`, `export-backup`, `content-script-guard`, `sync-tab-registry` und `debug-panel-sync`.

Die Tests bestätigen unter anderem, dass die Entschlüsselung bei manipulierten Daten scheitert und dass die Sitzungskopie beim Sperren entfernt wird. Sie decken nicht jede Empfehlung der Tabelle ab. Die Prüfung umfasste keine offene Suche nach neuen Schwachstellen, keine manuellen Browserläufe und keinen neuen Abhängigkeitsscan.
