//Co-created by ai DeepSeek V4.1 Flash 1017
import type { TranslationKey } from "./en";

export const cs: Record<TranslationKey, string> = {
  "common.appTagline": "Řídicí místnost pro konverzace na vašem počítači.",
  "common.noCloudAccount": "Žádný cloudový účet.",
  "common.noTelemetry": "Žádná telemetrie.",
  "common.yourServer": "Váš server.",
  "common.back": "Zpět",
  "common.cancel": "Zrušit",
  "common.close": "Zavřít",
  "common.tryAgain": "Zkusit znovu",
  "common.language": "Jazyk",
  "common.suggestBetterTranslation": "Navrhnout lepší překlad",
  "common.currentText": "Současný text",
  "common.suggestedTranslation": "Navrhovaný překlad",
  "common.openGitHubIssue": "Otevřít issue na GitHubu",
  "common.githubIssueNote":
    "Otevře předvyplněné issue na GitHubu. Nic se neodešle, dokud je tam nepotvrdíte.",

  "auth.signIn": "Přihlásit se",
  "auth.signInLede": "Použijte heslo k účtu na tomto serveru ppipac.",
  "auth.username": "Uživatelské jméno",
  "auth.password": "Heslo",
  "auth.confirmPassword": "Potvrdit heslo",
  "auth.signingIn": "Přihlašování…",
  "auth.createAccount": "Vytvořit účet",
  "auth.createAccountLede":
    "Tento účet žije na vašem serveru ppipac, ne v cloudu.",
  "auth.newHere": "Jste tu noví?",
  "auth.alreadyHaveAccount": "Už máte účet?",
  "auth.registrationClosed": "Registrace uzavřena",
  "auth.registrationClosedLede":
    "Tento server ppipac teď nepřijímá nové účty.",
  "auth.registrationClosedHint":
    "Existující účty se mohou přihlásit. Vlastník může limit zvýšit v Nastavení.",
  "auth.goToSignIn": "Přejít k přihlášení",
  "auth.unlock": "Odemknout",
  "auth.unlocking": "Odemknutí…",
  "auth.unlockLede":
    "Trezor pro {username} je uzamčen. Odemkněte ho pro čtení a odesílání zpráv.",
  "auth.vaultPin": "PIN trezoru",
  "auth.accountPassword": "Heslo účtu",
  "auth.pinHint":
    "Váš PIN nikdy neopustí toto zařízení. Odvozuje z něj klíč, který chrání vaše zprávy.",
  "auth.passwordHint":
    "Vaše heslo nikdy neopustí toto zařízení. Odvozuje z něj klíč, který chrání vaše zprávy.",
  "auth.notYou": "Nejste to vy? Odhlásit se",
  "auth.signOut": "Odhlásit se",
  "auth.signOutAndStartAgain": "Odhlásit se a začít znovu",
  "auth.noVault":
    "Tato karta nemá šifrovaný trezor k odemknutí. Přihlaste se znovu, aby se načetl ze serveru.",
  "auth.lockNote":
    "Server drží klíč trezoru v paměti pouze po dobu odemčení a po nečinnosti ho zahodí.",
  "auth.setupTitle": "Nastavit ppipac",
  "auth.setupLede":
    "Tento server zatím nemá žádné účty. Vytvořte účet vlastníka a dokončete nastavení.",
  "auth.publicDomain": "Veřejná doména",
  "auth.maxUsers": "Max. uživatelů",
  "auth.ownerAccount": "Účet vlastníka",
  "auth.setupCheckFailed":
    "Server nešel zkontrolovat, jestli už je nastavený. Zkusit to můžete i tak.",
  "auth.serverSection": "Tento server",
  "auth.serverSectionHint":
    "Kde je dostupný a kolik účtů přijímá.",
  "auth.publicDomainHint":
    "Adresa, na které lidé dosáhnou tohoto serveru. Obvykle adresa ve vašem prohlížeči.",
  "auth.maxUsersHint":
    "První účet je vlastník a může limit později zvýšit.",
  "auth.ownerAccountHint":
    "K přihlašování použijte heslo. Šifrovaný trezor je obalen stejným heslem, takže samostatný PIN neexistuje.",
  "auth.passwordMin": "Alespoň 8 znaků.",
  "auth.finishSetupHint":
    "Pokud stránka říká, že server je už nastavený, někdo nastavení dokončil dřív. Přihlaste se tímto účtem.",
  "auth.creatingOwnerAccount": "Vytváření účtu vlastníka…",
  "auth.finishSetup": "Dokončit nastavení",
  "auth.creatingOwner": "Vytváření vlastníka a trezoru…",
  "auth.creatingAccount": "Vytváření účtu…",
  "auth.creatingVault": "Vytváření trezoru…",
  "auth.passwordMinError": "Použijte heslo o alespoň 8 znacích.",
  "auth.passwordsDontMatch": "Hesla se neshodují.",
  "auth.usernameHint":
    "3–64 znaků. Písmena, čísla, tečky, pomlčky a podtržítka.",
  "auth.encryptedModeNote":
    "Zprávy jsou šifrovány v klidu. Trezor odemyká heslo účtu; samostatný PIN neexistuje.",
  "auth.plainModeNote":
    "Tento účet ukládá zprávy bez šifrování. Kdokoli s přístupem k souborům serveru je může číst.",
  "auth.signInAgainVault": "Přihlaste se znovu, aby se načetl váš trezor.",
  "auth.noVaultInTab": "Tato karta nemá trezor k odemknutí. Přihlaste se znovu.",
  "auth.wrongPin": "Tento PIN trezor neodemkl.",
  "auth.unreadableVault": "Uložený trezor nešlo přečíst.",
  "auth.serverRejectedKey":
    "Server odmítl odemčený klíč. Zkontrolujte PIN a zkuste to znovu.",
  "auth.autoUnlockFailed":
    "Účet byl vytvořen, ale trezor se automaticky neodemkl. Odemkněte ho PINem.",
  "auth.lockNotConfirmed":
    "Na tomto zařízení zamčeno, ale server zámek nepotvrdil. Zkontrolujte připojení.",
  "auth.missingCredentials": "Zadejte uživatelské jméno a heslo.",
  "auth.accountUnavailable": "Tento účet teď nejde otevřít.",
  "auth.serverNoAnswer":
    "Server neodpověděl. Zkontrolujte adresu a zkuste to znovu.",
  "auth.changeServer": "Změnit adresu serveru",
  "common.show": "Zobrazit",
  "common.hide": "Skrýt",
  "auth.badCredentials": "Uživatelské jméno nebo heslo nesedí.",
  "auth.genericError": "To se nepovedlo. Zkuste to znovu.",
  "auth.sessionEnded": "Relace skončila. Přihlaste se znovu.",
  "auth.vaultLockedNotice":
    "Trezor je uzamčen. Odemkněte ho pro čtení a odesílání zpráv.",
  "auth.serverUnreachable":
    "Server je nedostupný. Zobrazujeme poslední relaci; akce se zopakují, až bude zpět.",
  "auth.checkingServer": "Kontrola serveru…",
  "auth.alreadySetUp": "Server je už nastavený. Přesouváme vás k přihlášení…",
  "auth.storageQuestion": "Vyberte, jak tento server ukládá zprávy.",
  "auth.storageExplain":
    "Šifrovaný režim chrání uložený obsah. Nešifrovaný režim ho ukládá bez ochrany.",
  "auth.storageEncryptedAtRest": "Šifrované v klidu",
  "auth.storageEncryptedHint":
    "Heslo účtu odvozuje klíč na tomto zařízení. Neexistuje samostatný PIN ani obnova, pokud ho zapomenete.",
  "auth.storagePlainOption": "Nešifrované",
  "auth.storagePlainHint":
    "Kdokoli s přístupem k souborům serveru může číst vaše zprávy. Nic není zamčené.",
  "auth.storageHeading": "Úložiště",
  "auth.encrypted": "Šifrované",
  "auth.plain": "Nešifrované",

  "nav.conversations": "Konverzace",
  "nav.sources": "Zdroje",
  "nav.later": "Později",
  "nav.settings": "Nastavení",
  "nav.search": "Hledat",
  "nav.lockNow": "Uzamknout",
  "nav.logOut": "Odhlásit se",
  "nav.saved": "Uložené zprávy",
  "nav.scheduled": "Naplánované zprávy a připomínky",

  "chat.unread": "{count} nepřečtených",
  "chat.searchPlaceholder": "Hledat konverzace",
  "chat.searchAllMessages": "Hledat ve všech zprávách",
  "chat.newDirect": "Nová zpráva ppipac",
  "chat.directHint": "Zadej uživatelské jméno jiného účtu na tomto serveru. Zprávy zůstávají na této instanci a jsou jen textové.",
  "chat.directPlaceholder": "uživatelské jméno",
  "chat.directStart": "Otevřít",
  "chat.directStarting": "Otevírám…",
  "chat.directFailed": "Konverzaci se nepodařilo otevřít.",
  "chat.filterAll": "Vše",
  "chat.filterUnread": "Nepřečtené",
  "chat.filterSnoozed": "Odložené",
  "chat.filterArchived": "Archivované",
  "chat.allAccounts": "Všechny účty",
  "chat.filterByAccount": "Filtrovat podle účtu",
  "chat.filterBySource": "Filtrovat podle zdroje",
  "chat.loading": "Načítání konverzací",
  "chat.serverUnreachableTitle": "Server je nedostupný.",
  "chat.loadFailedTitle": "Konverzace se nepodařilo načíst.",
  "chat.serverUnreachableBody":
    "Zkontrolujte, že server ppipac běží, a zkuste to znovu.",
  "chat.noChatsTitle": "Zatím žádné konverzace.",
  "chat.noChatsBody":
    "Připojte WhatsApp, Telegram, Discord, Slack, Matrix, Instagram nebo Facebook. Každý zdroj se tu objeví se svým odznakem.",
  "chat.connectSource": "Připojit zdroj",
  "chat.nothingUnread": "Nic nepřečteného.",
  "chat.nothingArchived": "Nic archivovaného.",
  "chat.nothingSnoozed": "Nic odloženého.",
  "chat.noMatches": "Žádné konverzace neodpovídají.",
  "chat.nothingUnreadBody": "Všechny konverzace v tomto filtru jsou přečtené.",
  "chat.nothingArchivedBody":
    "Archivované konverzace zůstanou tady, dokud je neodarchivujete.",
  "chat.nothingSnoozedBody":
    "Odložte konverzaci v jejích detailech a objeví se tady.",
  "chat.noMatchesBody": "Nic tu neodpovídá „{query}“.",
  "chat.clearFilters": "Vymazat hledání a filtry",
  "chat.archived": "Archivováno",
  "chat.muted": "Ztlumeno",
  "chat.snoozedUntil": "Odloženo do {time}",
  "chat.unsnooze": "Zrušit odložení",
  "chat.filterStarred": "S hvězdičkou",
  "chat.nothingStarred": "Žádné konverzace s hvězdičkou.",
  "chat.nothingStarredBody":
    "Označte konverzaci hvězdičkou v jejích detailech. Hvězdičky jsou jen na tomto zařízení.",
  "chat.clearSearch": "Vymazat hledání",
  "chat.snoozeTitle": "Odložit konverzaci",
  "chat.snoozeHint": "{title} zmizí ze schránky a vrátí se, až bude čas.",

  "composer.writeMessage": "Napište zprávu",
  "composer.editMessage": "Upravit zprávu",
  "composer.messageText": "Text zprávy",
  "composer.editMessageText": "Upravit text zprávy",
  "composer.sendMessage": "Odeslat zprávu",
  "composer.saveEdit": "Uložit úpravu",
  "composer.cancelReply": "Zrušit odpověď",
  "composer.cancelEdit": "Zrušit úpravu",
  "composer.removeAttachment": "Odebrat přílohu",
  "composer.attachFile": "Přiložit fotku, soubor nebo hlasovou zprávu",
  "composer.attach": "Přiložit",
  "composer.voiceNote": "Hlasová zpráva",
  "composer.recording": "Nahrává se",
  "composer.stopRecording": "Zastavit",
  "composer.cancelRecording": "Zahodit nahrávku",
  "composer.recordingFailed": "Mikrofon se nepodařilo spustit.",
  "composer.micDenied": "Přístup k mikrofonu byl zamítnut. Povol ho v nastavení systému a zkus to znovu.",
  "composer.audioFile": "Zvukový soubor",
  "composer.sticker": "Samolepka",
  "composer.poll": "Anketa",
  "composer.messageNotScheduled": "Zprávu se nepodařilo naplánovat. Zkuste to znovu.",
  "composer.attachVoice": "Přiložit hlasovou zprávu",
  "composer.sendLater": "Odeslat později",
  "composer.editNotSaved": "Úprava nebyla uložena.",
  "composer.attachFailed":
    "Příloha se nenahrála. Zůstává přiložená; zkuste to znovu.",
  "composer.messageNotSent": "Zpráva nebyla odeslána. Zkuste to znovu.",

  "settings.title": "Nastavení",
  "settings.lede": "Účet, úložiště a stav řídicí místnosti tohoto serveru.",
  "settings.account": "Účet",
  "settings.storageMode": "Režim úložiště",
  "settings.accountCreated": "Účet vytvořen",
  "settings.accountId": "ID účtu",
  "settings.sessionNote":
    "Token relace žije v sessionStorage této karty a po zavření karty se zapomene.",
  "settings.storageAndEncryption": "Úložiště a šifrování",
  "settings.vaultAndLock": "Trezor a zamykání",
  "settings.sourcesAndAccounts": "Zdroje a účty",
  "settings.openSourcesPage": "Otevřít stránku zdrojů",
  "settings.dangerZone": "Nebezpečná zóna",
  "settings.logoutBody":
    "Odhlášením zrušíte token relace a zamknete trezor. Zprávy zůstanou na serveru.",
  "settings.logoutTitle": "Odhlásit se?",
  "settings.logoutDescription":
    "Zruší token relace na serveru a vymaže ho z této karty.",
  "settings.logoutDetail":
    "Zprávy zůstanou na serveru a trezor se zamkne. Pro návrat se přihlaste heslem a znovu odemkněte.",
  "settings.language": "Jazyk",
  "settings.languageLede":
    "Vyberte jazyk pro tento prohlížeč. Volba se ukládá na tomto zařízení.",
  "settings.interfaceLanguage": "Jazyk rozhraní",
  "settings.languageHint":
    "Překlady spravuje komunita. Chybějící text se zobrazí anglicky.",

  "settings.encryptedNote1":
    "Zprávy a média jsou šifrována v klidu klíčem odvozeným z hesla trezoru. Server drží klíč v paměti, dokud je trezor odemčený, aby mohl synchronizovat s WhatsAppem, a zahodí ho po limitu nečinnosti nebo když zamknete.",
  "settings.encryptedNote2":
    "Jde o šifrování v klidu. Dokud je odemčeno, server může číst obsah zpráv kvůli synchronizaci. Systém, který by server nechal zamčený, by potřeboval jiný návrh klíčů.",
  "settings.encryptedNote3":
    "Kdokoli, kdo ukradne trezor, může slabé heslo zkoušet offline. Delší heslo nebo několik nesouvisejících slov je bezpečnější.",
  "settings.noPasswordRecovery":
    "Obnova hesla neexistuje. Ztráta hesla znamená ztrátu šifrovaného obsahu.",
  "settings.plainTitle": "Tento účet ukládá zprávy bez šifrování.",
  "settings.plainBody":
    "Kdokoli, kdo může číst soubory serveru nebo zálohy, může číst vaše zprávy a média. Byla to výslovná volba při registraci, ne náhradní řešení.",
  "settings.vaultLockedBody":
    "Trezor je zamčený. Čtení a odesílání nejsou dostupné, dokud ho neodemknete heslem.",
  "settings.vaultUnlockedBody":
    "Trezor je odemčený. Zamčení okamžitě zahodí klíč na serveru; čekající obsah bude nečitelný do dalšího odemčení.",
  "settings.vaultPlainBody":
    "Účty v nešifrovaném režimu jsou vždy odemčené. Neexistuje klíč trezoru, který by se zahazoval.",
  "settings.autoLockNote":
    "Server se automaticky zamkne po nastaveném limitu nečinnosti. Webový klient nemá vlastní časovač; sleduje stav zámku serveru přes události a při dalším požadavku.",
  "settings.legalAndSource": "Právní informace a zdroj",
  "settings.legalBody":
    "Tyto dokumenty jsou šablony pro provozovatele této instance. Nejsou právní radou. Provozovatel musí doplnit kontaktní údaje a odkaz na zdroj přesné verze nasazené zde.",
  "settings.dangerTitle": "Nebezpečná zóna",
  "settings.dangerBody":
    "Odhlášení zruší token relace a zamkne trezor. Zprávy zůstávají na serveru. Mazání účtu v tomto sestavení není dostupné a tato stránka to nebude předstírat.",
  "settings.logOut": "Odhlásit se",

  "settings.preferences.title": "Předvolby",
  "settings.preferences.lede":
    "Synchronizuje se s vaším účtem na tomto serveru. Změny se ukládají hned.",
  "settings.preferences.saveFailed": "Změna nebyla uložena. Zkuste to znovu.",

  "prefs.group.privacy": "Soukromí",
  "prefs.group.archive": "Archiv",
  "prefs.group.media": "Média",
  "prefs.group.messaging": "Zprávy",
  "prefs.group.notifications": "Oznámení",
  "prefs.group.system": "Systém",
  "prefs.incognitoGating": "Pozastaveno, dokud je inkognito zapnuté.",
  "prefs.pendingNote":
    "Zašedlá nastavení se už ukládají k účtu, aplikace je ale začne používat až ve verzi 0.5.0.",
  "prefs.option.never": "Nikdy",
  "prefs.option.wifi": "Jen Wi-Fi",
  "prefs.option.always": "Vždy",
  "prefs.option.all": "Všechny zprávy",
  "prefs.option.mentions": "Jen zmínky",
  "prefs.option.none": "Žádná",
  "prefs.option.stable": "Stabilní",
  "prefs.option.beta": "Beta",
  "prefs.privacy.read_receipts": "Potvrzení o přečtení",
  "prefs.privacy.typing_indicators": "Indikátor psaní",
  "prefs.privacy.incognito": "Inkognito",
  "prefs.privacy.incognito.hint":
    "Zapnutím pozastavíte potvrzení o přečtení a indikátor psaní všude.",
  "prefs.archive.keep_deleted": "Uchovávat smazané zprávy",
  "prefs.archive.keep_deleted.hint":
    "Smazané zprávy zůstanou v archivu, dokud je neodstraníte.",
  "prefs.archive.keep_view_once": "Uchovávat otevřená média na jedno zhlédnutí",
  "prefs.archive.keep_view_once.hint":
    "Otevřená média na jedno zhlédnutí zůstanou uložená na tomto serveru.",
  "prefs.archive.confirm_reveal": "Ptát se před odhalením",
  "prefs.archive.confirm_reveal.hint":
    "Zeptá se před odhalením smazané zprávy nebo média na jedno zhlédnutí.",
  "prefs.media.auto_download": "Automatické stahování",
  "prefs.media.auto_download.hint":
    "Jen Wi-Fi stahuje v sítích bez účtování. Vždy používá i mobilní data.",
  "prefs.media.save_to_device": "Ukládat do zařízení",
  "prefs.messaging.send_voice_notes": "Posílat hlasové zprávy",
  "prefs.messaging.local_polls": "Vytvářet místní ankety",
  "prefs.messaging.scheduler": "Naplánované zprávy",
  "prefs.messaging.rules": "Automatizační pravidla",
  "prefs.notifications.mode": "Úroveň oznámení",
  "prefs.notifications.sound": "Zvuk",
  "prefs.notifications.vibration": "Vibrace",
  "prefs.system.auto_lock_minutes": "Automatické zamčení po",
  "prefs.system.auto_lock_minutes.hint":
    "Minuty nečinnosti před zamčením trezoru. 0 vypne zamykání při nečinnosti.",
  "prefs.system.auto_update": "Automatické aktualizace",
  "prefs.system.update_channel": "Kanál aktualizací",

  "feedback.title": "Navrhnout lepší překlad",
  "feedback.description":
    "Současný text a váš návrh se vloží do issue na GitHubu. Nic se neodešle, dokud je tam nepotvrdíte.",
  "feedback.key": "Klíč překladu",
  "feedback.suggestedPlaceholder": "Napište lepší znění (nepovinné)",
  "feedback.open": "Otevřít issue na GitHubu",
  "feedback.note": "Žádná telemetrie. Odkaz pouze otevře GitHub.",

  "connections.mode": "Způsob přihlášení",
  "connections.modeBot": "Bot / integrace",
  "connections.modeUser": "Váš vlastní účet",
  "connections.modeBotHint": "Vystupuje jako bot. Vidí jen chaty, do kterých byl přidán.",
  "connections.modeUserHint": "Vystupuje jako vy a vidí to, co váš účet, stejně jako Beeper.",
  "connections.modeUnavailable": "Vlastní účet zatím u tohoto zdroje není dostupný. Použijte bota nebo API token.",
  "connections.unofficialWarning": "Používá neoficiální API. Může se kdykoli rozbít a platforma může účet omezit nebo zabanovat.",
  "connections.unofficialAcknowledge": "Rozumím, že se to může rozbít nebo účet dostat ban.",
  "connections.acknowledgeRequired": "Před připojením potvrďte, že rozumíte riziku.",
  "connections.login.title": "Dokončit přihlášení",
  "connections.login.pending": "Účet je uložený. Dokončete přihlášení teď, nebo to zrušte a připojte se později.",
  "connections.login.sendCode": "Poslat kód",
  "connections.login.sendingCode": "Posílám kód…",
  "connections.login.code": "Přihlašovací kód",
  "connections.login.codeHint": "Zadejte kód, který Telegram poslal na {phone}.",
  "connections.login.verify": "Ověřit",
  "connections.login.verifying": "Ověřuji…",
  "connections.login.password": "Heslo dvoufázového ověření",
  "connections.login.passwordHint": "Dvoufázové ověření je zapnuté. Zadejte heslo tohoto účtu.",
  "connections.login.connected": "Přihlášeno. Bridge se spouští.",
  "connections.login.failed": "Přihlášení se nezdařilo. Zkontrolujte kód a zkuste to znovu.",
  "connections.login.codeInvalid": "Kód nebyl přijat. Zkuste to znovu.",
  "connections.login.notSupported": "Tento zdroj nepoužívá interaktivní kód. Připojte ho znovu se správnými údaji.",
  "connections.login.retry": "Poslat nový kód",
  "connections.login.cancel": "Zrušit přihlášení",
  "connections.login.abandoned": "Účet je uložený. Přihlášení nebylo dokončeno; připojte se, až budete chtít.",

  "setup.lede": "Vaše zprávy žijí na stroji, který ovládáte.",
  "setup.server": "Adresa serveru",
  "setup.serverHint": "Instance ppipac, kterou chcete používat. Zadejte adresu, na kterou se telefon dostane.",
  "setup.address": "Adresa",
  "setup.continue": "Uložit a pokračovat",
  "setup.test": "Otestovat připojení",
  "setup.reachable": "ppipac {version} odpovídá.",
  "setup.switchWarning": "Uložením jiného serveru se na tomto zařízení odhlásíte z účtu {username}. Starý server si svá data ponechá.",
  "setup.advanced": "Pokročilé",
  "setup.hideAdvanced": "Skrýt pokročilé možnosti",
  "setup.advancedHint": "Hostujete sami v domácí síti? Použijte LAN adresu počítače, mimo domov Tailscale nebo VPN. Veřejné servery musí používat HTTPS.",
  "setup.emulatorHint": "Android emulátor: http://10.0.2.2:8080. Fyzický telefon localhost nepoužije.",
  "setup.footer": "Adresa se ukládá jen do tohoto zařízení.",
  "setup.invalid": "Tato adresa není platná.",
  "setup.saveFailed": "Adresu se nepodařilo uložit.",
};
