//Co-created by ai DeepSeek V4.1 Flash 1017
import type { TranslationKey } from "./en";

export const de: Record<TranslationKey, string> = {
  "common.appTagline": "Ein Leitstand für Gespräche auf deinem Rechner.",
  "common.noCloudAccount": "Kein Cloud-Konto.",
  "common.noTelemetry": "Keine Telemetrie.",
  "common.yourServer": "Dein Server.",
  "common.back": "Zurück",
  "common.cancel": "Abbrechen",
  "common.close": "Schließen",
  "common.tryAgain": "Erneut versuchen",
  "common.language": "Sprache",
  "common.suggestBetterTranslation": "Bessere Übersetzung vorschlagen",
  "common.currentText": "Aktueller Text",
  "common.suggestedTranslation": "Vorgeschlagene Übersetzung",
  "common.openGitHubIssue": "GitHub-Issue öffnen",
  "common.githubIssueNote":
    "Öffnet ein vorausgefülltes GitHub-Issue. Nichts wird gesendet, bis du es dort abschickst.",

  "auth.signIn": "Anmelden",
  "auth.signInLede": "Verwende das Kontopasswort für diesen ppipac-Server.",
  "auth.username": "Benutzername",
  "auth.password": "Passwort",
  "auth.confirmPassword": "Passwort bestätigen",
  "auth.signingIn": "Anmeldung…",
  "auth.createAccount": "Konto erstellen",
  "auth.createAccountLede":
    "Dieses Konto liegt auf deinem ppipac-Server, nicht in einer Cloud.",
  "auth.newHere": "Neu hier?",
  "auth.alreadyHaveAccount": "Schon ein Konto?",
  "auth.registrationClosed": "Registrierung geschlossen",
  "auth.registrationClosedLede":
    "Dieser ppipac-Server nimmt derzeit keine neuen Konten an.",
  "auth.registrationClosedHint":
    "Bestehende Konten können sich weiter anmelden. Der Eigentümer kann das Limit in den Einstellungen erhöhen.",
  "auth.goToSignIn": "Zur Anmeldung",
  "auth.unlock": "Entsperren",
  "auth.unlocking": "Entsperren…",
  "auth.unlockLede":
    "Der Tresor für {username} ist gesperrt. Entsperre ihn, um Nachrichten zu lesen und zu senden.",
  "auth.vaultPin": "Tresor-PIN",
  "auth.accountPassword": "Kontopasswort",
  "auth.pinHint":
    "Deine PIN verlässt dieses Gerät nie. Aus ihr wird der Schlüssel für deine Nachrichten abgeleitet.",
  "auth.passwordHint":
    "Dein Kontopasswort verlässt dieses Gerät nie. Daraus wird der Schlüssel für deine Nachrichten abgeleitet.",
  "auth.notYou": "Nicht du? Abmelden",
  "auth.signOut": "Abmelden",
  "auth.signOutAndStartAgain": "Abmelden und neu starten",
  "auth.noVault":
    "Dieser Tab hat keinen verschlüsselten Tresor zum Entsperren. Melde dich erneut an, um ihn vom Server zu laden.",
  "auth.lockNote":
    "Der Server hält den Tresorschlüssel nur im entsperrten Zustand im Speicher und verwirft ihn nach der Leerlaufzeit.",
  "auth.setupTitle": "ppipac einrichten",
  "auth.setupLede":
    "Dieser Server hat noch keine Konten. Erstelle das Eigentümerkonto, um die Einrichtung abzuschließen.",
  "auth.publicDomain": "Öffentliche Domain",
  "auth.maxUsers": "Max. Benutzer",
  "auth.ownerAccount": "Eigentümerkonto",
  "auth.setupCheckFailed":
    "Der Server konnte nicht geprüft werden. Du kannst es trotzdem versuchen.",
  "auth.serverSection": "Dieser Server",
  "auth.serverSectionHint":
    "Wo er erreichbar ist und wie viele Konten er annimmt.",
  "auth.publicDomainHint":
    "Die Adresse, unter der dieser Server erreichbar ist. Meist die Adresse in deinem Browser.",
  "auth.maxUsersHint":
    "Das erste Konto ist der Eigentümer und kann das Limit später erhöhen.",
  "auth.ownerAccountHint":
    "Verwende ein Passwort zum Anmelden. Der verschlüsselte Tresor ist mit demselben Passwort gesichert; eine separate PIN gibt es nicht.",
  "auth.passwordMin": "Mindestens 8 Zeichen.",
  "auth.finishSetupHint":
    "Wenn diese Seite sagt, der Server sei bereits eingerichtet, war jemand schneller. Melde dich mit diesem Konto an.",
  "auth.creatingOwnerAccount": "Eigentümerkonto wird erstellt…",
  "auth.finishSetup": "Einrichtung abschließen",
  "auth.creatingOwner": "Eigentümer und Tresor werden erstellt…",
  "auth.creatingAccount": "Konto wird erstellt…",
  "auth.creatingVault": "Tresor wird erstellt…",
  "auth.passwordMinError": "Verwende ein Passwort mit mindestens 8 Zeichen.",
  "auth.passwordsDontMatch": "Die Passwörter stimmen nicht überein.",
  "auth.usernameHint":
    "3–64 Zeichen. Buchstaben, Zahlen, Punkte, Bindestriche und Unterstriche.",
  "auth.encryptedModeNote":
    "Nachrichten werden im Ruhezustand verschlüsselt. Das Kontopasswort entsperrt den Tresor; eine separate PIN gibt es nicht.",
  "auth.plainModeNote":
    "Dieses Konto speichert Nachrichten unverschlüsselt. Wer Zugriff auf die Serverdateien hat, kann sie lesen.",
  "auth.signInAgainVault":
    "Melde dich erneut an, um deinen Tresor zu laden.",
  "auth.noVaultInTab":
    "Dieser Tab hat keinen Tresor zum Entsperren. Melde dich erneut an.",
  "auth.wrongPin": "Diese PIN hat den Tresor nicht entsperrt.",
  "auth.unreadableVault":
    "Der gespeicherte Tresor konnte nicht gelesen werden.",
  "auth.serverRejectedKey":
    "Der Server hat den entsperrten Schlüssel abgelehnt. Prüfe die PIN und versuche es erneut.",
  "auth.autoUnlockFailed":
    "Konto erstellt, aber der Tresor wurde nicht automatisch entsperrt. Entsperre ihn mit der PIN.",
  "auth.lockNotConfirmed":
    "Auf diesem Gerät gesperrt, aber der Server hat die Sperre nicht bestätigt. Prüfe die Verbindung.",
  "auth.missingCredentials": "Gib Benutzername und Passwort ein.",
  "auth.accountUnavailable": "Dieses Konto kann gerade nicht geöffnet werden.",
  "auth.serverNoAnswer":
    "Der Server hat nicht geantwortet. Prüfe die Adresse und versuche es erneut.",
  "auth.changeServer": "Serveradresse ändern",
  "common.show": "Zeigen",
  "common.hide": "Verbergen",
  "auth.badCredentials": "Benutzername oder Passwort stimmen nicht.",
  "auth.genericError": "Das hat nicht funktioniert. Versuche es erneut.",
  "auth.sessionEnded": "Deine Sitzung ist beendet. Melde dich erneut an.",
  "auth.vaultLockedNotice":
    "Der Tresor ist gesperrt. Entsperre ihn, um Nachrichten zu lesen und zu senden.",
  "auth.serverUnreachable":
    "Der Server ist nicht erreichbar. Die letzte Sitzung wird angezeigt; Aktionen werden später erneut versucht.",
  "auth.checkingServer": "Server wird geprüft…",
  "auth.alreadySetUp":
    "Dieser Server ist bereits eingerichtet. Weiterleitung zur Anmeldung…",
  "auth.storageQuestion": "Wähle, wie dieser Server Nachrichten speichert.",
  "auth.storageExplain":
    "Der verschlüsselte Modus schützt gespeicherte Inhalte. Der unverschlüsselte Modus speichert sie ohne Schutz.",
  "auth.storageEncryptedAtRest": "Verschlüsselt im Ruhezustand",
  "auth.storageEncryptedHint":
    "Dein Kontopasswort leitet den Schlüssel auf diesem Gerät ab. Es gibt keine separate PIN und keine Wiederherstellung, wenn du sie vergisst.",
  "auth.storagePlainOption": "Unverschlüsselt",
  "auth.storagePlainHint":
    "Wer die Serverdateien lesen kann, kann deine Nachrichten lesen. Nichts ist gesperrt.",
  "auth.storageHeading": "Speicher",
  "auth.encrypted": "Verschlüsselt",
  "auth.plain": "Unverschlüsselt",

  "nav.conversations": "Gespräche",
  "nav.sources": "Quellen",
  "nav.later": "Später",
  "nav.settings": "Einstellungen",
  "nav.search": "Suchen",
  "nav.lockNow": "Jetzt sperren",
  "nav.logOut": "Abmelden",
  "nav.saved": "Gespeicherte Nachrichten",
  "nav.scheduled": "Geplante Nachrichten und Erinnerungen",

  "chat.unread": "{count} ungelesen",
  "chat.searchPlaceholder": "Gespräche suchen",
  "chat.searchAllMessages": "Alle Nachrichten durchsuchen",
  "chat.newDirect": "Neue ppipac-Nachricht",
  "chat.directHint": "Gib den Benutzernamen eines anderen Kontos auf diesem Server ein. Nachrichten bleiben auf dieser Instanz und sind reiner Text.",
  "chat.directPlaceholder": "Benutzername",
  "chat.directStart": "Öffnen",
  "chat.directStarting": "Wird geöffnet…",
  "chat.directFailed": "Unterhaltung konnte nicht geöffnet werden.",
  "chat.filterAll": "Alle",
  "chat.filterUnread": "Ungelesen",
  "chat.filterSnoozed": "Zurückgestellt",
  "chat.filterArchived": "Archiviert",
  "chat.allAccounts": "Alle Konten",
  "chat.filterByAccount": "Nach Konto filtern",
  "chat.filterBySource": "Nach Quelle filtern",
  "chat.loading": "Gespräche werden geladen",
  "chat.serverUnreachableTitle": "Der Server ist nicht erreichbar.",
  "chat.loadFailedTitle": "Gespräche konnten nicht geladen werden.",
  "chat.serverUnreachableBody":
    "Prüfe, ob der ppipac-Server läuft, und versuche es erneut.",
  "chat.noChatsTitle": "Noch keine Gespräche.",
  "chat.noChatsBody":
    "Verbinde WhatsApp, Telegram, Discord, Slack, Matrix, Instagram oder Facebook. Jede Quelle erscheint hier mit ihrem Abzeichen.",
  "chat.connectSource": "Quelle verbinden",
  "chat.sourceConnected": "Connected",
  "chat.sourceOff": "Off",
  "chat.nothingUnread": "Nichts Ungelesenes.",
  "chat.nothingArchived": "Nichts Archiviertes.",
  "chat.nothingSnoozed": "Nichts Zurückgestelltes.",
  "chat.noMatches": "Keine Gespräche passen.",
  "chat.nothingUnreadBody": "Alle Gespräche in diesem Filter sind gelesen.",
  "chat.nothingArchivedBody":
    "Archivierte Gespräche bleiben hier, bis du sie wiederherstellst.",
  "chat.nothingSnoozedBody":
    "Stelle ein Gespräch in seinen Details zurück, um es hier abzulegen.",
  "chat.noMatchesBody": "Hier passt nichts zu „{query}“.",
  "chat.clearFilters": "Suche und Filter löschen",
  "chat.archived": "Archiviert",
  "chat.muted": "Stumm",
  "chat.snoozedUntil": "Zurückgestellt bis {time}",
  "chat.unsnooze": "Zurückstellen aufheben",
  "chat.filterStarred": "Markiert",
  "chat.nothingStarred": "Keine markierten Unterhaltungen.",
  "chat.nothingStarredBody":
    "Markiere eine Unterhaltung in ihren Details. Markierungen gelten nur auf diesem Gerät.",
  "chat.clearSearch": "Suche löschen",
  "chat.snoozeTitle": "Unterhaltung zurückstellen",
  "chat.snoozeHint":
    "{title} verlässt den Posteingang und kehrt zurück, wenn es fällig ist.",

  "composer.writeMessage": "Nachricht schreiben",
  "composer.caption": "Bildunterschrift",
  "compose.open": "Aktionsmenü öffnen",
  "compose.close": "Aktionsmenü schließen",
  "composer.editMessage": "Nachricht bearbeiten",
  "composer.messageText": "Nachrichtentext",
  "composer.editMessageText": "Nachrichtentext bearbeiten",
  "composer.sendMessage": "Nachricht senden",
  "composer.saveEdit": "Änderung speichern",
  "composer.cancelReply": "Antwort abbrechen",
  "composer.cancelEdit": "Bearbeiten abbrechen",
  "composer.removeAttachment": "Anhang entfernen",
  "composer.attachFile": "Foto, Datei oder Sprachnachricht anhängen",
  "composer.attach": "Anhängen",
  "composer.voiceNote": "Sprachnachricht",
  "composer.recording": "Aufnahme",
  "composer.stopRecording": "Stopp",
  "composer.cancelRecording": "Aufnahme verwerfen",
  "composer.recordingFailed": "Das Mikrofon konnte nicht gestartet werden.",
  "composer.micDenied": "Zugriff auf das Mikrofon wurde verweigert. Erlaube ihn in den Systemeinstellungen und versuche es erneut.",
  "composer.audioFile": "Audiodatei",
  "composer.sticker": "Sticker",
  "composer.poll": "Umfrage",
  "composer.messageNotScheduled": "Die Nachricht wurde nicht geplant. Versuche es erneut.",
  "composer.attachVoice": "Sprachnachricht anhängen",
  "composer.sendLater": "Später senden",
  "composer.editNotSaved": "Die Änderung wurde nicht gespeichert.",
  "composer.attachFailed":
    "Der Anhang wurde nicht hochgeladen. Er ist noch angehängt; versuche es erneut.",
  "composer.messageNotSent":
    "Die Nachricht wurde nicht gesendet. Versuche es erneut.",

  "settings.title": "Einstellungen",
  "settings.lede": "Konto, Speicher und Zustand des Leitstands für diesen Server.",
  "settings.account": "Konto",
  "settings.storageMode": "Speichermodus",
  "settings.accountCreated": "Konto erstellt",
  "settings.accountId": "Konto-ID",
  "settings.sessionNote":
    "Das Sitzungstoken liegt im sessionStorage dieses Tabs und wird beim Schließen vergessen.",
  "settings.storageAndEncryption": "Speicher und Verschlüsselung",
  "settings.vaultAndLock": "Tresor und Sperre",
  "settings.sourcesAndAccounts": "Quellen und Konten",
  "settings.openSourcesPage": "Quellenseite öffnen",
  "settings.dangerZone": "Gefahrenzone",
  "settings.logoutBody":
    "Abmelden widerruft das Sitzungstoken und sperrt den Tresor. Nachrichten bleiben auf dem Server.",
  "settings.logoutTitle": "Abmelden?",
  "settings.logoutDescription":
    "Widerruft das Sitzungstoken auf dem Server und löscht es aus diesem Tab.",
  "settings.logoutDetail":
    "Nachrichten bleiben auf dem Server und der Tresor wird gesperrt. Melde dich zum Zurückkehren mit Passwort an und entsperre erneut.",
  "settings.language": "Sprache",
  "settings.languageLede":
    "Wähle die Sprache für diesen Browser. Die Auswahl wird auf diesem Gerät gespeichert.",
  "settings.interfaceLanguage": "Sprache der Oberfläche",
  "settings.languageHint":
    "Übersetzungen werden von der Community gepflegt. Fehlender Text fällt auf Englisch zurück.",

  "settings.encryptedNote1":
    "Nachrichten und Medien werden im Ruhezustand mit einem Schlüssel verschlüsselt, der aus deinem Tresorpasswort abgeleitet wird. Der Server hält den Schlüssel im Speicher, solange der Tresor entsperrt ist, damit er mit WhatsApp synchronisieren kann, und verwirft ihn nach der Leerlaufzeit oder beim Sperren.",
  "settings.encryptedNote2":
    "Das ist Verschlüsselung im Ruhezustand. Solange entsperrt ist, kann der Server den Nachrichteninhalt zum Synchronisieren lesen. Ein System, das den Server ausgesperrt hielte, bräuchte ein anderes Schlüsseldesign.",
  "settings.encryptedNote3":
    "Wer den Tresor stiehlt, kann ein schwaches Passwort offline durchprobieren. Ein längeres Passwort oder ein paar unzusammenhängende Wörter ist sicherer.",
  "settings.noPasswordRecovery":
    "Es gibt keine Passwortwiederherstellung. Geht das Passwort verloren, ist der verschlüsselte Inhalt verloren.",
  "settings.plainTitle": "Dieses Konto speichert Nachrichten ohne Verschlüsselung.",
  "settings.plainBody":
    "Wer die Serverdateien oder Sicherungen lesen kann, kann deine Nachrichten und Medien lesen. Das war eine ausdrückliche Wahl bei der Registrierung, kein Notbehelf.",
  "settings.vaultLockedBody":
    "Der Tresor ist gesperrt. Lesen und Senden bleiben nicht verfügbar, bis du mit deinem Passwort entsperrst.",
  "settings.vaultUnlockedBody":
    "Der Tresor ist entsperrt. Sperren verwirft den Serverschlüssel sofort; ausstehende Inhalte werden bis zur nächsten Entsperrung unlesbar.",
  "settings.vaultPlainBody":
    "Konten im unverschlüsselten Modus sind immer entsperrt. Es gibt keinen Tresorschlüssel zum Verwerfen.",
  "settings.autoLockNote":
    "Nach so vielen Minuten ohne Aktivität sperrt sich der Tresor auf dem Server und in den Web-, Mobil- und Desktop-Clients. 0 schaltet die Leerlaufsperre aus; die Sperrtaste sperrt weiterhin sofort.",
  "settings.legalAndSource": "Rechtliches und Quelle",
  "settings.legalBody":
    "Diese Dokumente sind Vorlagen für die Person, die diese Instanz betreibt. Sie sind keine Rechtsberatung. Der Betreiber muss Kontaktdaten und Quellenlink für die hier eingesetzte Version ergänzen.",
  "settings.dangerTitle": "Gefahrenzone",
  "settings.dangerBody":
    "Abmelden widerruft das Sitzungstoken und sperrt den Tresor. Nachrichten bleiben auf dem Server. Kontolöschung gibt es in diesem Build nicht, und diese Seite tut nicht so, als gäbe es sie.",
  "settings.logOut": "Abmelden",

  "settings.preferences.title": "Präferenzen",
  "settings.preferences.lede":
    "Wird mit deinem Konto auf diesem Server synchronisiert. Änderungen werden sofort gespeichert.",
  "settings.preferences.saveFailed":
    "Die Änderung wurde nicht gespeichert. Versuche es erneut.",

  "prefs.group.privacy": "Datenschutz",
  "prefs.group.archive": "Archiv",
  "prefs.group.media": "Medien",
  "prefs.group.messaging": "Nachrichten",
  "prefs.group.notifications": "Benachrichtigungen",
  "prefs.group.system": "System",
  "prefs.incognitoGating": "Pausiert, solange Inkognito an ist.",
  "prefs.pendingNote":
    "Ausgegraute Einstellungen werden bereits gespeichert; angewendet werden sie ab Version 0.5.0.",
  "prefs.option.never": "Nie",
  "prefs.option.wifi": "Nur WLAN",
  "prefs.option.always": "Immer",
  "prefs.option.all": "Alle Nachrichten",
  "prefs.option.mentions": "Nur Erwähnungen",
  "prefs.option.none": "Keine",
  "prefs.option.stable": "Stabil",
  "prefs.option.beta": "Beta",
  "prefs.privacy.read_receipts": "Lesebestätigungen",
  "prefs.privacy.whatsapp_read_receipts": "Lesebestätigungen an WhatsApp senden",
  "prefs.privacy.whatsapp_read_receipts.hint":
    "Wenn aus, markiert Lesen in ppipac Nachrichten auf WhatsApp nie als gelesen.",
  "prefs.privacy.typing_indicators": "Tippanzeigen",
  "prefs.privacy.incognito": "Inkognito",
  "prefs.privacy.incognito.hint":
    "Sperrt Lesebestätigungen und Tippanzeigen überall, solange dies an ist.",
  "prefs.archive.keep_deleted": "Gelöschte Nachrichten behalten",
  "prefs.archive.keep_deleted.hint":
    "Gelöschte Nachrichten bleiben im Archiv, bis du sie entfernst.",
  "prefs.archive.keep_view_once": "Geöffnete Einmal-Medien behalten",
  "prefs.archive.keep_view_once.hint":
    "Geöffnete Einmal-Medien bleiben auf diesem Server gespeichert.",
  "prefs.archive.confirm_reveal": "Vor dem Freigeben nachfragen",
  "prefs.archive.confirm_reveal.hint":
    "Fragt nach, bevor eine gelöschte Nachricht oder ein Einmal-Medium freigegeben wird.",
  "prefs.media.auto_download": "Automatisch herunterladen",
  "prefs.media.auto_download.hint":
    "Nur WLAN lädt in Netzen ohne Datenlimit. Immer nutzt auch mobile Daten.",
  "prefs.media.save_to_device": "Auf Gerät speichern",
  "prefs.messaging.send_voice_notes": "Sprachnachrichten senden",
  "prefs.messaging.local_polls": "Lokale Umfragen erstellen",
  "prefs.messaging.scheduler": "Geplante Nachrichten",
  "prefs.messaging.rules": "Automatisierungsregeln",
  "prefs.messaging.gen_z_mode": "Gen-Z-Modus",
  "prefs.notifications.mode": "Benachrichtigungsstufe",
  "prefs.notifications.sound": "Ton",
  "prefs.notifications.vibration": "Vibration",
  "prefs.system.auto_lock_minutes": "Automatisch sperren nach",
  "prefs.system.auto_lock_minutes.hint":
    "Minuten der Inaktivität, bevor der Tresor sperrt. 0 deaktiviert die Leerlaufsperre.",
  "prefs.system.auto_update": "Automatische Updates",
  "prefs.system.update_channel": "Update-Kanal",

  "feedback.title": "Bessere Übersetzung vorschlagen",
  "feedback.description":
    "Der aktuelle Text und dein Vorschlag werden in ein GitHub-Issue eingetragen. Nichts wird gesendet, bis du es dort abschickst.",
  "feedback.key": "Übersetzungsschlüssel",
  "feedback.suggestedPlaceholder": "Besseren Wortlaut schreiben (optional)",
  "feedback.open": "GitHub-Issue öffnen",
  "feedback.note": "Keine Telemetrie. Der Link öffnet nur GitHub.",

  "connections.mode": "Anmeldeart",
  "connections.modeBot": "Bot / Integration",
  "connections.modeUser": "Eigenes Konto",
  "connections.modeBotHint": "Handelt als Bot. Sieht nur Chats, in denen er Mitglied ist.",
  "connections.modeUserHint": "Handelt als Sie und sieht, was Ihr Konto sieht – wie Beeper.",
  "connections.modeUnavailable": "Das eigene Konto ist für diese Quelle noch nicht verfügbar. Nutzen Sie einen Bot oder ein API-Token.",
  "connections.unofficialWarning": "Dies nutzt eine inoffizielle API. Sie kann ohne Vorwarnung ausfallen, und die Plattform kann das Konto einschränken oder sperren.",
  "connections.unofficialAcknowledge": "Ich verstehe, dass dies ausfallen oder das Konto gesperrt werden kann.",
  "connections.acknowledgeRequired": "Bestätigen Sie das Risiko, bevor Sie fortfahren.",
  "connections.login.title": "Anmeldung abschließen",
  "connections.login.pending": "Das Konto ist gespeichert. Schließen Sie die Anmeldung jetzt ab oder brechen Sie ab und verbinden Sie später erneut.",
  "connections.login.continue": "Continue",
  "connections.login.sendCode": "Code senden",
  "connections.login.sendingCode": "Code wird gesendet…",
  "connections.login.code": "Anmeldecode",
  "connections.login.codeHint": "Geben Sie den Code ein, den Telegram an {phone} gesendet hat.",
  "connections.login.mfaApp": "Gib den Code aus deiner Authenticator-App ein (Google Authenticator, Aegis, …).",
  "connections.login.mfaSms": "Der Code wurde per SMS an dein Telefon gesendet.",
  "connections.login.mfaSmsTo": "Der Code wurde an {destination} gesendet.",
  "connections.login.mfaEmail": "Der Code wurde an deine E-Mail-Adresse gesendet.",
  "connections.login.mfaEmailTo": "Der Code wurde an {destination} gesendet.",
  "connections.login.mfaBackup": "Gib einen Backup-Code ein.",
  "connections.login.mfaSecurityKey": "Bestätige die Anmeldung mit deinem Sicherheitsschlüssel.",
  "connections.login.verify": "Bestätigen",
  "connections.login.verifying": "Wird geprüft…",
  "connections.login.password": "Passwort der Zwei-Faktor-Authentifizierung",
  "connections.login.passwordHint": "Die Zwei-Faktor-Authentifizierung ist aktiv. Geben Sie das Passwort dieses Kontos ein.",
  "connections.login.connected": "Angemeldet. Die Bridge startet.",
  "connections.login.failed": "Anmeldung fehlgeschlagen. Prüfen Sie den Code und versuchen Sie es erneut.",
  "connections.login.codeInvalid": "Der Code wurde nicht akzeptiert. Versuchen Sie es erneut.",
  "connections.login.notSupported": "Diese Quelle nutzt keinen interaktiven Code. Verbinden Sie sie erneut mit den richtigen Zugangsdaten.",
  "connections.login.retry": "Neuen Code senden",
  "connections.login.cancel": "Anmeldung abbrechen",
  "connections.login.abandoned": "Konto gespeichert. Die Anmeldung wurde nicht abgeschlossen; verbinden Sie sich, wenn Sie bereit sind.",

  "setup.lede": "Ihre Nachrichten liegen auf einem Rechner, den Sie kontrollieren.",
  "setup.server": "Serveradresse",
  "setup.serverHint": "Die ppipac-Instanz, die Sie nutzen möchten. Verwenden Sie die Adresse, die Ihr Telefon erreicht.",
  "setup.address": "Adresse",
  "setup.continue": "Speichern und fortfahren",
  "setup.test": "Verbindung testen",
  "setup.reachable": "ppipac {version} antwortet.",
  "setup.switchWarning": "Beim Speichern eines anderen Servers werden Sie auf diesem Gerät von {username} abgemeldet. Der alte Server behält seine Daten.",
  "setup.advanced": "Erweitert",
  "setup.hideAdvanced": "Erweiterte Optionen ausblenden",
  "setup.advancedHint": "Selbst gehostet im Heimnetz? Nutzen Sie die LAN-Adresse des Rechners, unterwegs Tailscale oder ein VPN. Öffentliche Server müssen HTTPS verwenden.",
  "setup.emulatorHint": "Android-Emulator: http://10.0.2.2:8080. Ein echtes Telefon kann localhost nicht erreichen.",
  "setup.footer": "Die Adresse wird nur auf diesem Gerät gespeichert.",
  "setup.invalid": "Diese Adresse ist ungültig.",
  "setup.saveFailed": "Die Adresse wurde nicht gespeichert.",
};
