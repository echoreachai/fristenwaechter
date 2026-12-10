# Fristen-Wächter – Android-App mit Capacitor

Die Android-App wird hier nicht mehr als TWA gebaut, sondern als
Capacitor-App wie bei iOS. Neu dabei: lokale Erinnerungen 7, 5 und 3 Tage
vor jeder Frist und am Fristtag (9:00 Uhr), ohne Server.

Die TWA (Ordner `android/`) bleibt unverändert und läuft weiter, bis die
neue App im Play Store freigegeben wird.

## Was neu ist

| Datei / Ordner        | Zweck |
|-----------------------|-------|
| `android-app/`        | natives Android-Projekt (Capacitor 8, targetSdk 36) |
| `android/`            | alte TWA (Bubblewrap) – unverändert, Rückfallebene |
| `android-web/`        | Android-Version von `app.js`, `index.html`, `styles.css` |
| `package.json`        | Capacitor + Plugins (Erinnerungen, Käufe, Dateien teilen, Zurück-Taste) |
| `capacitor.config.json` | App-ID `com.echoreach.fristenwaechter`, Symbol für Erinnerungen |
| `codemagic.yaml`      | zusätzlicher Workflow „Android Capacitor Build“, startet nur von Hand |

In `app.js` im Hauptordner ist nur ein Hinweis für TWA-Nutzer dazugekommen:
„Bitte jetzt ein Backup speichern“ (siehe unten). Browser und iOS sehen ihn nicht.

## Einmalig in Codemagic einrichten

1. Die Live-App in Codemagic nutzt schon `codemagic.yaml` – der neue
   Workflow erscheint dort automatisch.
2. **Keystore:** Der für den Staging-Test hochgeladene Keystore
   `fristenwaechter_upload` (Team settings → Code signing identities →
   Android keystores) gilt für alle Apps im Team – nichts zu tun.
3. Build starten: App öffnen → „Start new build“ → Workflow
   „Android Capacitor Build“.

Ergebnis (Artifacts): `app-release.aab` für Google Play und
`app-release.apk` zum direkten Installieren.

## In Google Play hochladen

1. Play Console → Fristen-Wächter → Testen → **Interner Test** →
   Neuen Release erstellen → `app-release.aab` hochladen.
2. Die versionCode ist 200 + Codemagic-Buildnummer, also höher als die
   TWA (zuletzt 10) und die Staging-Tests (ab 101). Meldet Google „Versionscode bereits verwendet“, in
   `codemagic.yaml` `VERSION_CODE_BASE` erhöhen.
3. Meldet Google, der Upload-Schlüssel passe nicht: In Codemagic wurde ein
   anderer Keystore oder Alias verwendet als bei der TWA.

## Umstieg für die Nutzer (Reihenfolge!)

Die neue App hat einen eigenen Speicher. Einträge aus der TWA werden
**nicht** automatisch übernommen.

1. **Push ins Live-Repo** → sofort sehen alle TWA-Nutzer den Hinweis
   „Bitte jetzt ein Backup speichern“ (mit Knopf zum Export). „Später“
   blendet ihn 2 Tage aus, nach einem Backup 7 Tage.
2. **Einige Tage warten**, damit möglichst viele ein Backup machen.
3. **Neue App im Play Store freigeben** (geschlossener Test, dann Produktion).
   Google ersetzt die TWA beim Update automatisch.
4. In der neuen App erscheint beim ersten Start, solange sie leer ist:
   „Willkommen in der neuen Version! … Backup importieren“.

`assetlinks.json` (Repo `echoreachai.github.io`, Ordner `.well-known/`) und
den Ordner `android/` erst löschen, wenn praktisch alle umgestiegen sind.

## Testen

- Menü unten: „Version 2026-12-10a-android · Android-App“ zeigt, dass die
  neue App läuft.
- Beim ersten Eintrag erscheint der Banner „Erinnerungen aktivieren“ →
  Android fragt nach der Benachrichtigungs-Berechtigung.
- Menü → **🔔 Erinnerungen** → Test: vier Benachrichtigungen im Minutentakt.
  Android kann sie um einige Minuten verzögern (bewusst ohne exakte Wecker).
- Zurück-Taste/-Geste: schließt erst Menü, Dialog oder Suche, danach geht die
  App in den Hintergrund.
- Pro-Kauf, Wiederherstellen, Kündigungs-PDF, Backup-Export, Beleg-Foto und
  Login-Seite öffnen einmal durchklicken.

**APK statt Play-Store:** Die APK ist mit dem Upload-Schlüssel signiert, die
Play-Version mit Googles Schlüssel. Ist die TWA aus dem Play Store
installiert, muss sie vor dem APK-Test deinstalliert werden (vorher Backup).
Pro-Käufe funktionieren nur mit der Version aus dem Play Store (interner Test).

## Bekannte Punkte für später

- Ein Tipp auf eine Erinnerung öffnet die App, springt aber nicht direkt zum Eintrag.
