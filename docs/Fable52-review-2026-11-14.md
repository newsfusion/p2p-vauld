# Code Review & Security Review — 2026-11-14

- **Reviewer:** Claude Fable 5.2
- **Stand:** `main` @ `3b4ef5a` plus uncommitted Working Tree (32 geänderte, 4 neue Dateien, +1140/−431)
- **Umfang:** (1) Code Review der uncommitted Änderungen, (2) Security Review der Änderungen und der sicherheitskritischen Bereiche des Bestands (Keystore/Crypto, Messaging, Manifest, DOM-Sinks, Export/Backup, Debug-HTML)
- **Methode:** manuelle Code-Lektüre, `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm validate:manifest manifest.json`, `pnpm audit --prod`. Keine Laufzeittests im Browser, keine E2E-Tests.

## Fazit

Die Änderungen sind insgesamt solide, gut kommentiert und fast durchgehend getestet. Die Architektur-Regeln (kein Dexie im Service Worker, Schreibzugriffe über Background-Messages, keine Netzwerk-APIs) werden eingehalten bzw. durch die Änderung sogar verschärft (`DebugPanel` schreibt nicht mehr direkt in Dexie).

Vor dem Commit sollten drei Punkte behoben werden:

1. **C1** — Ein vom Nutzer abgebrochener Einzel-Sync wird als „All platforms failed" / `failed` gespeichert.
2. **C2** — Speichern von Zugangsdaten macht automatisch aktiviertes Safe Mode dauerhaft (kein Reset mehr nach Erfolg).
3. **S2** — Der Master-Passwort-Schlüssel liegt neu in `chrome.storage.session`; das ist vertretbar, widerspricht aber Code-Kommentaren und ist nirgends dokumentiert.

Unabhängig von den Änderungen ist **S1** (erfasstes Plattform-HTML als `blob:`-Dokument im Extension-Origin) der wichtigste Härtungspunkt im Bestand.

## Verifikation

| Check | Ergebnis |
| --- | --- |
| `pnpm typecheck` | OK |
| `pnpm lint` | OK — 0 Errors, 84 Warnings (fast alle `no-explicit-any` in Tests) |
| `pnpm test` | 1100 bestanden, 3 übersprungen, **7 fehlgeschlagen** (alle in `tests/unit/popup-app.test.ts`) |
| `pnpm test` mit `NODE_OPTIONS=--no-experimental-webstorage` (nur Popup-Tests) | 8/8 bestanden — die 7 Fehler sind umgebungsbedingt (lokales Node 26, siehe C8), nicht durch die Änderungen verursacht |
| `pnpm validate:manifest manifest.json` | OK; `host_permissions` und `content_scripts.matches` sind identisch (106 Hosts) |
| `pnpm audit --prod` | 1 Advisory (zod, siehe S4) |

Nicht geprüft: Verhalten im echten Chrome (insbesondere CSP-Vererbung auf `blob:`-Dokumente, S1), E2E/Playwright, Demo-Modus.

---

## Security Review

### Positiv

- Keine Netzwerk-APIs im Quellcode (`fetch`, `XMLHttpRequest`, `WebSocket`, `sendBeacon`), kein `chrome.storage.sync`, kein `externally_connectable`, keine `web_accessible_resources`.
- Keine HTML-Sinks (`innerHTML =`, `dangerouslySetInnerHTML`, `eval`, `new Function`); `innerHTML` wird nur gelesen.
- Sender-Validierung an beiden Empfängern: Service Worker (`assertBackgroundMessageSender`, Content Scripts dürfen nur `PROXY_CHECK_AI`/`PROXY_AI_PROMPT`) und Offscreen-Dokument (`assertInternalSender` vor jedem `DB_*`-Request). Ein kompromittierter Renderer einer Plattformseite kommt damit nicht an Credentials oder den Invisible Key.
- Zod-Validierung (`.strict()`) auf Background-Messages und dem DB-Proxy.
- AES-GCM mit frischem IV pro Verschlüsselung und AAD-Bindung an `platformId` + Feld; getrennte Salts für Schlüssel und Verifikations-Hash.
- `chrome.storage.session.setAccessLevel` wird nirgends aufgerufen — Session-Storage bleibt für Content Scripts unzugänglich.
- Logger schwärzt URLs, E-Mails, Secrets und Finanzwerte; in Produktion nur `warn`/`error`.
- Erfasstes Debug-HTML wird im Content Script bereinigt (Scripts, Iframes, Input-Werte entfernt) und nur im Speicher gehalten.

### S1 — Erfasstes Plattform-HTML wird als `blob:`-Dokument im Extension-Origin geöffnet (Mittel, Bestand)

`src/dashboard/components/DashboardExtractorTab.tsx:208`, `LoginExtractorTab.tsx:108` (Aufrufe mit `transfer.html` in Zeile 742 bzw. 427), außerdem `ExtractorTestPanel.tsx:150` für Fixtures.

```ts
const blob = new Blob([html], { type: "text/html" });
window.open(URL.createObjectURL(blob), "_blank");
```

Das HTML stammt von Drittseiten. Ein `blob:`-Dokument, das eine Extension-Seite erzeugt, läuft im Origin `chrome-extension://<id>` — mit Zugriff auf `chrome.runtime` und IndexedDB (inkl. Invisible Key). Gegen Script-Ausführung schützen nur zwei Dinge: `cleanHtml` entfernt `<script>`-Elemente (nicht aber `on*`-Attribute, `javascript:`-Links oder Formulare), und die vom Ersteller geerbte CSP `script-src 'self'`. Die Vererbung habe ich nicht im Browser nachgeprüft. Solange sie greift, ist das nicht ausnutzbar — aber es ist eine einzige Schutzschicht vor dem wertvollsten Origin der Extension.

Zusätzlich lädt das Dokument entfernte Bilder der Plattform nach (siehe S7).

**Empfehlung:** HTML nie als Top-Level-Dokument im Extension-Origin rendern. Stattdessen wie in `DebugPanel.tsx:419` ein `<iframe sandbox="" srcDoc=…>` auf einer Extension-Seite verwenden (opaker Origin, keine Scripts). Die Funktion „HTML ansehen" bleibt dabei erhalten (preservation-sensitive Debug-Flow).

### S2 — Master-Passwort-Schlüssel wird in `chrome.storage.session` gespiegelt (Mittel, neue Änderung)

`src/background/keystore.ts:48`, `:67`, `:200`, `:263`.

Bisher lag der abgeleitete Schlüssel nur im Speicher des Service Workers; ein SW-Neustart sperrte faktisch. Jetzt wird er als Base64 exportiert und in Session-Storage abgelegt.

Bewertung:

- Session-Storage ist nur im Speicher, wird beim Beenden des Browsers geleert und ist für Content Scripts gesperrt. `lockSession` und Auto-Lock löschen den Eintrag. Das Bedrohungsmodell ändert sich gegenüber „Schlüssel im SW-Speicher" kaum.
- Das implizite Sperren durch SW-Neustart entfällt. Ist Auto-Lock deaktiviert, bleibt der Tresor bis zum Browser-Ende offen. Läuft Chrome im Hintergrund weiter, kann das lange sein.
- Der Rohschlüssel existiert jetzt als JS-String, der sich nicht überschreiben lässt.
- `src/shared/crypto/index.ts:77` sagt weiterhin „Never export a key derived from a master password", Zeile 35 „kept in memory". `AGENTS.md` nennt Session-Storage nur für Laufzeit-State wie `activeSyncRunId`.

**Empfehlung:** Die Entscheidung bewusst treffen und dokumentieren (`AGENTS.md`, Kommentare in `crypto/index.ts`, ggf. PRD/Privacy Policy). Überlegen, ob Auto-Lock im Master-Passwort-Modus abschaltbar bleiben soll, oder ob die Einstellung einen Hinweis bekommt.

### S3 — Kein Abgleich der Tab-URL mit der Plattform vor dem Versand der Zugangsdaten (Niedrig–Mittel, Bestand)

`src/background/sync.ts:1379 ff.` entschlüsselt Benutzername und Passwort und sendet sie per `LOGIN` an den Tab, ohne zu prüfen, ob dessen aktuelle URL zu `platform.domains` gehört. `resolvePlatformUrl` (`sync.ts:445`) macht genau diese Prüfung, wird aber nur für gelernte Navigations-URLs benutzt. Auch `src/content/login.ts` prüft den Host nicht.

Begrenzt wird das dadurch, dass das Content Script nur auf den 106 Katalog-Hosts läuft — Zugangsdaten können also nur auf einer Seite einer Katalog-Domain landen, nicht auf beliebigen Seiten. Leitet eine Plattform aber auf eine andere Katalog-Domain weiter (Übernahme, abgelaufene Domain einer eingestellten Plattform), würden die Daten dort eingetippt.

**Empfehlung:** Direkt vor dem Entschlüsseln `resolvePlatformUrl(tab.url, platform)` prüfen und bei Abweichung mit `failed_login` abbrechen; Regressionstest für Debitum (Landing-Page → Login-Navigation) ergänzen.

### S4 — `zod` 4.4.3 mit gemeldeter Schwachstelle (Niedrig)

`pnpm audit --prod` meldet GHSA-mrhx-c7xc-m3w5 (Einstufung „high", Speichererschöpfung beim Validieren übergroßer Collections), behoben ab 4.6.6. Erreichbar ist das über Backup-Validierung/-Restore mit einer vom Nutzer gewählten Datei; Messages kommen nur von internen Sendern. Praktisch also ein lokaler DoS durch eine präparierte Backup-Datei.

**Empfehlung:** `zod` auf ≥ 4.6.6 anheben (der Bereich `^4.4.3` erlaubt das) und Lockfile aktualisieren. Zusätzlich Obergrenzen (`.max()`) für die Arrays im Backup-Schema.

### S5 — CSV-Export ohne Schutz gegen Formel-Injection (Niedrig, Bestand)

`src/shared/export-backup.ts:33` (`csvCell`) maskiert nur `"`, `,` und Zeilenumbrüche. `fetchedAt` ist beim Backup-Restore und im neuen `UPSERT_METRICS_SNAPSHOT` ein freier String bis 100 Zeichen, `currency` bis 10 Zeichen. Pfad: präparierte Backup-Datei → Restore → CSV-Export → Excel wertet `=HYPERLINK(...)` aus.

**Empfehlung:** `fetchedAt` als ISO-Datetime und `currency` als `^[A-Z]{3}$` validieren; in `csvCell` Zellen mit führendem `=`, `+`, `-`, `@`, Tab oder CR mit `'` präfixen (Zahlen ausgenommen).

### S6 — `INIT_INVISIBLE_KEY` ohne Prüfung auf Master-Passwort-Modus (Niedrig, Bestand)

`src/background/index.ts:1240`. Im Master-Passwort-Modus existiert kein Invisible Key, also erzeugt `initInvisibleKey()` einen neuen, setzt `hasMasterPassword` auf `false` und ersetzt den Session-Schlüssel. Die vorhandenen Credentials sind danach nicht mehr entschlüsselbar und die UI fragt nicht mehr nach dem Passwort. Auslösbar nur von Extension-Seiten, also ein Robustheits-, kein Angriffsproblem.

**Empfehlung:** Handler mit `if (await hasMasterPassword()) → Fehler` absichern, plus Test.

### S7 — Debug-Vorschau lädt entfernte Ressourcen; CSP erzwingt „keine Server-Aufrufe" nicht (Info)

Das Iframe in `DebugPanel.tsx:419` ist mit `sandbox=""` korrekt abgesichert, lädt aber `<img src="https://…">` und CSS-`url()` aus dem erfassten HTML. Die Extension-CSP ist nur `script-src 'self'; object-src 'self'`.

**Empfehlung:** Im `srcDoc` ein `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:">` voranstellen. Als generelle Härtung die Extension-CSP um `default-src 'self'; connect-src 'none'; img-src 'self' data:` erweitern (vorher testen) — dann ist das Local-only-Versprechen technisch erzwungen, nicht nur per Konvention.

### S8 — Weitere Hinweise (Info)

- **PBKDF2-Iterationen:** 310.000 (SHA-256) liegt unter der aktuellen OWASP-Empfehlung von 600.000. Eine Erhöhung braucht einen Migrationspfad (Iterationszahl in den Keystore-Metadaten speichern).
- **Invisible-Key-Modus:** Der Schlüssel liegt in derselben IndexedDB wie die Ciphertexte. Das schützt nicht gegen jemanden mit Zugriff auf das Browser-Profil. Die README-Formulierung („stronger protection" mit Master-Passwort) ist ehrlich; das sollte so bleiben.
- **`PROXY_AI_PROMPT`:** Content Scripts dürfen beliebige Prompts (bis ~500 KB) an Gemini Nano schicken. Lokal und größenbegrenzt, daher unkritisch.

---

## Code Review der uncommitted Änderungen

### C1 — Abgebrochener Einzel-Sync wird als Fehlschlag gespeichert (Mittel)

`src/background/index.ts:712` (`hasNoPlatformSuccess`) und `:1981–2015`.

`hasNoPlatformSuccess` liefert `true`, sobald kein Plattform-Status `success` ist. Bricht der Nutzer eine einzelne Plattform ab (`CANCEL_SYNC_PLATFORM`), wird nur deren Controller abgebrochen, nicht der Run-Controller. Damit ist `cancelled === false`, die Status sind `["cancelled"]`, und der Run endet mit `sync_failed` / `state: "failed"` / „All platforms failed". Dasselbe gilt, wenn alle Plattformen auf `failed_2fa`/`failed_captcha` enden — dort ist „failed" vertretbar, die Meldung aber irreführend.

**Empfehlung:** Nur `failed_*`-Status als Fehlschlag zählen; sind alle Plattformen `cancelled`, den Run als `cancelled` abschließen. Test in `sync-finalization.test.ts` ergänzen.

### C2 — Zugangsdaten speichern macht automatisches Safe Mode dauerhaft (Mittel)

`src/background/index.ts:1549–1554` setzt `safeModeSource: "user"`, sobald `config.safeModeEnabled` definiert ist. `SettingsPanel.tsx:800` schickt beim Speichern immer `safeModeEnabled: form.safeModeEnabled`, und das Formular wird aus dem gespeicherten Zustand vorbelegt (`:317`).

Ablauf: Login schlägt fehl → Safe Mode wird automatisch aktiviert → Nutzer korrigiert das Passwort → Speichern markiert Safe Mode als Nutzerwunsch → `persistSafeMode` (`sync.ts:348`) setzt es nach erfolgreichem Sync nicht mehr zurück. Das widerspricht dem Vertrag „Safe mode … reset on success" genau im häufigsten Fall. Der Umschalter (`UPDATE_PLATFORM_MODES`) ist korrekt, er sendet nur den geänderten Modus.

**Empfehlung:** In `handleSaveCredentials` die Quelle nur dann auf `"user"` setzen, wenn sich der Wert gegenüber `existing.safeModeEnabled` ändert. Tests für die Übergänge in `mergeLoginFailure`, `mergeCredentialModeUpdate` und `handleSaveCredentials` fehlen bisher (nur ein Test nutzt `safeModeSource`).

Nebenbei: `persistSafeMode` schreibt beim Abschalten `safeModeSource: "auto"`. Das Feld zu entfernen wäre klarer.

### C3 — Run-Timeout kann als „Cancelled by user" enden (Niedrig–Mittel)

`src/background/sync.ts:3096–3100` setzt im `finally` alle nicht gestarteten Plattformen auf `cancelled` / „Cancelled by user", sobald `runSignal` abgebrochen ist. `runSignal` kombiniert aber Nutzer-Abbruch **und** Run-Timeout.

Im sequentiellen Modus fängt der `catch`-Zweig den `TimeoutError` vorher korrekt ab. Im Parallelmodus reicht `src/background/sync/sync-runner.ts:86` den Abbruchgrund nicht weiter (`controller.abort()` ohne `reason`), sodass der Launcher einen `CancelledError` wirft und der Timeout als Nutzer-Abbruch klassifiziert wird. Der Reason-Verlust ist Bestand; neu ist, dass dadurch Plattformen einen falschen Endstatus samt Meldung bekommen.

**Empfehlung:** In `sync-runner.ts` `controller.abort(parentSignal.reason)` verwenden; im `finally` Status und Meldung aus `runSignal.reason` ableiten.

### C4 — `UPSERT_METRICS_SNAPSHOT`: Validierung und Tests (Niedrig)

`src/shared/validation.ts:134`, `src/background/index.ts:1392`.

- `fetchedAt` wird nur auf Länge geprüft, `date` nur per Regex (`2026-13-45` und Zukunftsdaten gehen durch).
- `db.metricsHistory.put` ersetzt die ganze Zeile. Ein vorhandener Tages-Snapshot aus einem Sync verliert `batchId` und `warnings`; das Verhalten gab es schon beim direkten Dexie-Schreibzugriff, es wurde nur verschoben.
- Für den Background-Handler gibt es keinen eigenen Test (Busy-Guard, Ablehnung ungültiger Payloads). Getestet ist nur die Verdrahtung im `DebugPanel`. Laut `AGENTS.md` ist ein Test pro Vertragsgrenze gewünscht.

### C5 — Sync-Tab-Registry: kleine Inkonsistenzen (Niedrig)

`src/background/sync/sync-tab-registry.ts`, `src/background/index.ts:728–776`.

- `closeRegisteredSyncTabs()` im `else`-Zweig von `recoverStaleSyncRun` ist praktisch toter Code: Der Zweig wird nur bei `onStartup` erreicht, wo Session-Storage leer ist.
- Der zweite Zweig von `reconcileOrphanedSyncRuns` (laufender Run ohne Active-Marker) schließt registrierte Fenster dagegen nicht.
- Nur der erste Tab eines Sync-Fensters wird registriert; von der Plattform geöffnete Zusatzfenster (SSO-Popups) bleiben unerfasst.

Die Registry selbst ist sauber: serialisierte Read-Modify-Write-Zugriffe, Fehler brechen keinen Sync ab, Tests vorhanden.

### C6 — Veraltete Kommentare und Doku (Niedrig)

- `src/background/index.ts:2053`: „…so UI can update and clear syncing state" stimmt nicht mehr — `METRICS_UPDATED` beendet die Sync-Anzeige in Dashboard und Popup nicht mehr.
- `src/shared/crypto/index.ts:35` und `:77` (siehe S2).
- `AGENTS.md` verweist auf `docs/connector-architektur.md`; die Datei heißt `docs/connector-architecture.md`.
- `docs/PRD.md:155` („decrypted in memory only") auf den neuen Session-Storage-Stand prüfen.

### C7 — `docs/release-status.json` wirkt veraltet (Mittel, Prozess)

Die Datei sagt `"publicRelease": false`. README (Chrome Web Store als Installationsweg), der Commit „Initial public release" und `releases/p2p-extension-webstore-v1.1.2.zip` deuten auf eine öffentliche Version hin. Trifft das zu, gilt der Persistence-Compatibility-Modus bereits, ohne dass das Flag ihn einschaltet.

Die vorliegenden Änderungen wären damit verträglich: `safeModeSource` ist optional und additiv, `p2p_sync_tabs` ist ein neuer Session-Key. Einzige Verschärfung: Das Backup-Schema akzeptiert für `metricsHistory[].date` nur noch `YYYY-MM-DD` (`validation.ts:358`). Von der App erzeugte Backups erfüllen das; von Hand bearbeitete Dateien mit ISO-Zeitstempel werden jetzt als „Invalid financial backup file" abgelehnt. Das sollte im Commit erwähnt werden, weil Backup-Validate/-Restore preservation-sensitive ist.

### C8 — Tooling (Niedrig)

- **Node-Version:** Mit lokalem Node 26 schlagen 7 Popup-Tests fehl, weil Nodes eingebautes `localStorage` das von happy-dom überdeckt und `src/shared/theme.tsx:9` ungeschützt `window.localStorage.getItem` aufruft. CI nutzt Node 24. Empfehlung: `engines` in `package.json` bzw. `.nvmrc` setzen und den Zugriff in `theme.tsx` mit `try/catch` absichern.
- **`bun.lock`:** geändert (+110/−65), ohne dass sich `package.json` oder `pnpm-lock.yaml` geändert haben. Paketmanager ist pnpm; ein zweites, abweichendes Lockfile ist ein Lieferketten-Risiko. Nicht committen, besser ganz entfernen.

### Ohne Befund

- **Sync-Finalisierung** (`cleanupStaleSyncRun`, `reconcileOrphanedSyncRuns`): Die Prüfung auf `activeSyncTask === null` schließt das Rennen zwischen Finalisierung und `GET_SYNC_STATUS`; ein bereits abgeschlossener Run behält seinen Status. Alle Sync-Endpfade im Background senden ein terminales `SYNC_PROGRESS`-Event, sodass das Entfernen des Sync-Resets aus `METRICS_UPDATED` in Dashboard und Popup keinen hängenden „Syncing"-Zustand erzeugt.
- **`settleUnprocessedPlatforms`:** Idempotent, maskiert den ursprünglichen Fehler nicht, Test vorhanden.
- **Offscreen-Idle-Close:** Timer wird bei jedem Acquire und beim expliziten Schließen abgebrochen; Lease-Zählung läuft weiter über die serielle Queue. Stirbt der Service Worker vor Ablauf, bleibt das Dokument bis zum nächsten Lease-Zyklus offen — harmlos.
- **Content-Script-Guard:** Verhindert doppelte Listener bei statischer plus programmatischer Injektion; der Rest des Diffs in `content/index.ts` ist reine Umformatierung. Debitum-Login-Vertrag unberührt.
- **Master-Passwort-Setup:** Rollback der Auto-Lock-Einstellungen und des Session-Schlüssels bei Fehlschlag ist korrekt.
- **Preservation-Contracts:** Keine Entfernung von Debug-, Recovery-, Export- oder Fallback-Flows. Die Metrik-Überschreibung im `DebugPanel` wurde umgeleitet (Dexie direkt → `UPSERT_METRICS_SNAPSHOT`); das gehört in die Commit-Message.

---

## Empfohlene Reihenfolge

| # | Befund | Schwere | Aufwand |
| --- | --- | --- | --- |
| 1 | C1 Abbruch als Fehlschlag | Mittel | klein |
| 2 | C2 Safe-Mode-Quelle beim Speichern | Mittel | klein |
| 3 | S2 Session-Key dokumentieren, Kommentare korrigieren | Mittel | klein |
| 4 | S1 `blob:`-Vorschau durch Sandbox-Iframe ersetzen | Mittel | mittel |
| 5 | C7 Release-Flag klären | Mittel | klein |
| 6 | S3 URL-Prüfung vor `LOGIN` | Niedrig–Mittel | klein |
| 7 | C3 Timeout-Klassifizierung | Niedrig–Mittel | klein |
| 8 | S4 zod aktualisieren | Niedrig | klein |
| 9 | S5, S6, C4, C5, C6, C8 | Niedrig | klein |
| 10 | S7, S8 Härtung | Info | mittel |
