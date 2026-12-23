//Co-created by ai DeepSeek V4.1 Flash 1017
import type { TranslationKey } from "./en";

export const cs: Record<TranslationKey, string> = {
  "common.appTagline": "Řídicí místnost pro konverzace na vašem počítači.",
  "common.noCloudAccount": "Žádný cloudový účet.",
  "common.noTelemetry": "Žádná telemetrie.",
  "common.yourServer": "Váš server.",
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
    "Existující účty se mohou přihlásit. Vlastník může limit zvýšit nebo zrušit v Nastavení.",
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
  "auth.maxUsersPlaceholder": "Bez limitu",
  "auth.ownerAccount": "Účet vlastníka",
  "auth.setupCheckFailed":
    "Server nešel zkontrolovat, jestli už je nastavený. Zkusit to můžete i tak.",
  "auth.serverSection": "Tento server",
  "auth.serverSectionHint":
    "Kde je dostupný a kolik účtů přijímá.",
  "auth.publicDomainHint":
    "Adresa, na které lidé dosáhnou tohoto serveru. Obvykle adresa ve vašem prohlížeči.",
  "auth.maxUsersHint":
    "Volitelné. Prázdné nebo 0 znamená bez limitu; první účet je vlastník a může to později změnit.",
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
  "auth.usernameTaken":
    "Tohle uživatelské jméno už na tomto serveru existuje. Přihlas se.",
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
  "composer.recordVoiceNote": "Nahrát hlasovku",
  "composer.recording": "Nahrává se",
  "composer.recordingHint": "Mluv. Zastav nahrávání a pak zprávu pošli.",
  "composer.stopRecording": "Zastavit",
  "composer.cancelRecording": "Zahodit nahrávku",
  "composer.recordingUnsupported": "Tento prohlížeč neumí nahrávat zvuk. Přilož zvukový soubor.",
  "composer.recordingEmpty": "Nic se nenahrálo. Zkus to znovu.",
  "composer.micDenied": "Přístup k mikrofonu byl zamítnut. Povol ho v prohlížeči a zkus to znovu.",
  "composer.recordingFailed": "Mikrofon se nepodařilo spustit.",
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

  "settings.preferences.title": "Předvolby",
  "settings.preferences.lede":
    "Výchozí nastavení soukromí, archivu, médií, zpráv a oznámení pro tento účet. Změny se ukládají na server ihned.",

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
    "Po tolika minutách bez aktivity se trezor zamkne na serveru i v klientech pro web, mobil a desktop. 0 vypne zámek při nečinnosti; tlačítko zámku zamkne okamžitě.",
  "settings.legalAndSource": "Právní informace a zdroj",
  "settings.legalBody":
    "Tyto dokumenty jsou šablony pro provozovatele této instance. Nejsou právní radou. Provozovatel musí doplnit kontaktní údaje a odkaz na zdroj přesné verze nasazené zde.",
  "settings.dangerTitle": "Nebezpečná zóna",
  "settings.dangerBody":
    "Odhlášení zruší token relace a zamkne trezor. Zprávy zůstávají na serveru. Mazání účtu v tomto sestavení není dostupné a tato stránka to nebude předstírat.",
  "settings.logOut": "Odhlásit se",

  "prefs.group.privacy": "Soukromí",
  "prefs.group.archive": "Archiv",
  "prefs.group.media": "Média",
  "prefs.group.messaging": "Zprávy",
  "prefs.group.notifications": "Oznámení",
  "prefs.group.system": "Systém",

  "prefs.privacy.read_receipts": "Potvrzení o přečtení",
  "prefs.privacy.whatsapp_read_receipts": "Posílat potvrzení o přečtení do WhatsAppu",
  "prefs.privacy.typing_indicators": "Indikátor psaní",
  "prefs.privacy.incognito": "Režim inkognito",
  "prefs.archive.keep_deleted": "Zachovat smazané zprávy",
  "prefs.archive.keep_view_once": "Zachovat zhlédnutá jednorázová média",
  "prefs.archive.confirm_reveal": "Ptát se před odhalením",
  "prefs.media.auto_download": "Automatické stahování médií",
  "prefs.media.save_to_device": "Ukládat média do zařízení",
  "prefs.messaging.send_voice_notes": "Posílat hlasové zprávy",
  "prefs.messaging.local_polls": "Místní ankety",
  "prefs.messaging.scheduler": "Plánování zpráv",
  "prefs.messaging.rules": "Pravidla zpráv",
  "prefs.messaging.gen_z_mode": "Gen Z režim",
  "prefs.notifications.mode": "Upozorňovat na",
  "prefs.notifications.sound": "Zvuk oznámení",
  "prefs.notifications.vibration": "Vibrace",
  "prefs.system.auto_lock_minutes": "Automatické zamčení po",
  "prefs.system.auto_update": "Automatické aktualizace",
  "prefs.system.update_channel": "Kanál aktualizací",

  "prefs.privacy.incognito.hint":
    "Potvrzení o přečtení a indikátory psaní zůstanou pro všechny vypnuté, dokud inkognito nevypnete.",
  "prefs.archive.keep_deleted.hint":
    "Smazané zprávy zůstanou v archivu, místo aby zmizely.",
  "prefs.archive.keep_view_once.hint":
    "Uchová kopii jednorázového média i po jeho zhlédnutí.",
  "prefs.archive.confirm_reveal.hint":
    "Zeptá se, než se odhalí smazaná zpráva nebo jednorázové médium.",
  "prefs.media.auto_download.hint":
    "Zda se média stahují automaticky přes Wi-Fi, mobilní data, nebo nikdy.",
  "prefs.system.auto_lock_minutes.hint":
    "Minuty nečinnosti před zamčením trezoru. 0 automatické zamčení vypne.",

  "prefs.option.never": "Nikdy",
  "prefs.option.wifi": "Jen Wi-Fi",
  "prefs.option.always": "Vždy",
  "prefs.option.all": "Vše",
  "prefs.option.mentions": "Jen zmínky",
  "prefs.option.none": "Nic",
  "prefs.option.stable": "Stabilní",
  "prefs.option.beta": "Beta",

  "prefs.incognitoNote":
    "Inkognito je zapnuté, takže potvrzení o přečtení a indikátory psaní jsou pozastavené.",
  "prefs.loading": "Načítání předvoleb…",
  "prefs.loadFailed": "Předvolby se nepodařilo načíst.",
  "prefs.pendingNote":
    "Zašedlá nastavení se už ukládají k účtu, aplikace je ale začne používat až ve verzi 0.5.0.",
  "prefs.saveFailed": "Změna nebyla uložena. Zkuste to znovu.",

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

  "appearance.modeLabel": "Barevný režim",
  "appearance.scheme": "Světlý nebo tmavý",
  "appearance.schemeLabel": "Barevné schéma",
  "appearance.schemeSystem": "Systém",
  "appearance.schemeLight": "Světlý",
  "appearance.schemeDark": "Tmavý",
  "appearance.schemeFollows": "Řídí se tématem systému (nyní {scheme}).",
  "appearance.dark": "Tmavý",
  "appearance.light": "Světlý",
  "appearance.disclaimer":
    "Barevné studie jiných desktopových aplikací. ppipac s nimi není nijak spojený a nepoužívá jejich logo, ikony ani slovní značku.",
  "appearance.note.yord":
    "Černé studio, tmavé karty, zářivě růžový akcent. Vzhled YORD.",
  "appearance.note.ppipac": "Závodní zelená, krémová a mosaz. Domácí vzhled.",
  "appearance.note.whatsapp":
    "Tmavě tyrkysové pozadí, zelené bubliny. Podle WhatsApp Desktop.",
  "appearance.note.beeper":
    "Neutrální šedá, jeden modrý akcent, kompaktní řádky. Podle Beeper Desktop.",
  "appearance.note.instagram":
    "Bílá nebo černá, šedé a modré bubliny. Podle Instagramu v desktopovém prohlížeči.",
  "appearance.paletteLabel": "Barevná paleta",
  "appearance.paletteHint":
    "Přebarví jen ppipac; ostatní vzhledy mají vlastní barvy.",
  "appearance.paletteOwnColours": "Tento vzhled má vlastní barvy.",
  "appearance.paletteHouse": "Použít domácí barvy",
  "appearance.palette.graphite": "Grafit",
  "appearance.palette.moss": "Mech",
  "appearance.palette.cobalt": "Kobalt",
  "appearance.palette.violet": "Fialka",
  "appearance.palette.clay": "Hlína",
  "appearance.palette.custom": "Vlastní",
  "appearance.customPaletteTitle": "Vlastní paleta",
  "appearance.customPaletteBody":
    "Začněte některou z pěti a pak vyberte čtyři barvy. Bubliny, odkazy, časová razítka a odznaky se odvodí tak, aby text zůstal čitelný.",
  "appearance.customPaletteOpen": "Vytvořit vlastní paletu",
  "appearance.customPaletteEdit": "Upravit paletu",
  "appearance.storageSaveFailed":
    "Toto se nepodařilo uložit v prohlížeči. Úložiště může být plné.",
  "appearance.customPaletteBase": "Základní paleta",
  "appearance.customPaletteStartFrom": "Začít od {name}",
  "appearance.customRole.ground": "Základ",
  "appearance.customRole.surface": "Plocha",
  "appearance.customRole.ink": "Text",
  "appearance.customRole.accent": "Akcent",
  "appearance.customRole.groundHint": "Tapeta chatu a každá obrazovka za ní.",
  "appearance.customRole.surfaceHint": "Karty, řádky schránky a pole pro psaní.",
  "appearance.customRole.inkHint": "Text zpráv; upravený tak, aby zůstal čitelný na základu.",
  "appearance.customRole.accentHint": "Jedna signální barva: odeslání, odznaky, odkazy.",
  "appearance.customPaletteSave": "Uložit paletu",
  "appearance.wallpaperLabel": "Tapeta chatu",
  "appearance.wallpaperHint": "Za každou konverzací, která nemá vlastní obrázek.",
  "appearance.wallpaperOwnBackground":
    "YORD maluje vlastní pozadí; tapeta je během něj pozastavená.",
  "appearance.wallpaperChoose": "Vybrat obrázek",
  "appearance.wallpaperChange": "Změnit obrázek",
  "appearance.wallpaperRemove": "Odstranit tapetu",
  "appearance.wallpaperTooLarge":
    "Obrázek je příliš velký na uložení v tomto prohlížeči (max. 2 MB).",
  "appearance.wallpaperTypeError": "Vyberte obrázkový soubor.",
  "appearance.wallpaperReadFailed": "Obrázek se nepodařilo přečíst.",
  "appearance.avatarShape": "Tvar avataru",
  "appearance.avatarCircle": "Kruh",
  "appearance.avatarRounded": "Zaoblený",
  "appearance.avatarSquare": "Čtverec",
  "appearance.avatarShapeHint":
    "Řídí se jím každá profilová fotka; výchozí jsou kruhy.",
  "appearance.emojiOnlyBackground": "Pozadí pro zprávy jen s emoji",
  "appearance.emojiOnlyBackgroundHint":
    "Vypnuto ponechá bublinu za každým emoji.",

  "settings.appearance.title": "Vzhled",
  "settings.appearance.lede":
    "Barevný režim pro celé rozhraní — postranní panel, seznamy, bubliny, psaní. Ukládá se v tomto prohlížeči ještě před prvním vykreslením, takže nic nebliká.",
  "settings.sound.title": "Zvuk",
  "settings.sound.lede":
    "ppipac může krátce pípnout, když dorazí zpráva do jiné konverzace a aplikace je otevřená.",
  "settings.sound.toggle": "Přehrávat zvuk u oznámení",
  "settings.sound.hint":
    "Ztlumené chaty a „Upozorňovat na“ v Oznámeních platí dál. Vlastní zprávy a otevřená konverzace zůstávají bez zvuku.",
  "settings.sound.preview": "Vyzkoušet",

  "poll.multipleChoice": "Více možností",
  "poll.singleChoice": "Jedna možnost",
  "poll.votesOne": "{count} hlas",
  "poll.votesMany": "{count} hlasů",
  "poll.anonymous": "Anonymní",
  "poll.closes": "Zavírá se {time}",
  "poll.soon": "brzy",
  "poll.statusClosed": "Uzavřeno",
  "poll.statusExpired": "Vypršelo",
  "poll.statusNative": "Nativní anketa",
  "poll.statusLocal": "Místní anketa",
  "poll.options": "Možnosti ankety",
  "poll.anonymousVotes": "Anonymní hlasy",
  "poll.andMore": "a další {count}",
  "poll.voted": "Hlasovali jste. Druhý hlas se nepřijímá.",
  "poll.yourVote": "Váš hlas",
  "poll.resultsOnly": "Jen výsledky",
  "poll.vote": "Hlasovat",
  "poll.recording": "Zaznamenávám hlas…",
  "poll.close": "Uzavřít anketu",
  "poll.closing": "Uzavírám…",
  "poll.closed": "Hlasování je uzavřeno.",
  "poll.countsPartial": "hlasy z tohoto zařízení",
  "poll.hintClosed": "Tato anketa je uzavřená. Součty zůstávají v konverzaci.",
  "poll.hintExpired": "Této anketě vypršela platnost. Součty zůstávají v konverzaci.",
  "poll.hintNative":
    "Tato anketa žije na {source}. Hlasovat lze odsud a hlas se odešle jako váš propojený účet.",
  "poll.hintNativeReadOnly":
    "Tato anketa žije na {source}. Hlasuje se tam; ppipac zobrazuje součty, které obdrží.",
  "poll.hintLocal":
    "Toto je místní anketa. ppipac počítá hlasy na vašem serveru a výsledek posílá do konverzace.",
  "poll.voteFailed": "Hlas se nezaznamenal. Zkuste to znovu.",
  "poll.closeFailed": "Anketu se nepodařilo uzavřít. Zkuste to znovu.",
  "poll.closeTitle": "Uzavřít tuto anketu?",
  "poll.closeDescription": "Další hlasy se nepřijímají. Součty zůstávají v konverzaci.",
  "poll.closeNativeNote":
    "ppipac požádá {source} o uzavření ankety, kde to API umožňuje. Pokud síť odmítne, anketa zůstane otevřená.",
  "poll.closeLocalNote":
    "Místní anketa se uzavře a její výsledek se pošle do konverzace jako běžná zpráva.",

  "pollComposer.title": "Vytvořit anketu",
  "pollComposer.create": "Vytvořit anketu",
  "pollComposer.creating": "Vytvářím anketu…",
  "pollComposer.question": "Otázka",
  "pollComposer.questionHint": "Jedna věta. Uvidí ji všichni v konverzaci.",
  "pollComposer.questionPlaceholder": "Kde se sejdeme?",
  "pollComposer.options": "Možnosti ({count}/{max})",
  "pollComposer.option": "Možnost {number}",
  "pollComposer.removeOption": "Odstranit možnost {number}",
  "pollComposer.addOption": "Přidat možnost",
  "pollComposer.limits":
    "Nejméně {min}, nejvýše {max}. Duplicitní možnosti se odmítají.",
  "pollComposer.multiple": "Povolit více než jednu volbu",
  "pollComposer.multipleHint": "Každý hlasující může vybrat několik možností.",
  "pollComposer.anonymous": "Anonymní hlasy",
  "pollComposer.anonymousHint": "Součty se zobrazují; jména hlasujících ne.",
  "pollComposer.closes": "Uzavření",
  "pollComposer.closesHint":
    "Nechte prázdné, pokud má anketa zůstat otevřená, dokud ji někdo neuzavře.",
  "pollComposer.nativeKindDetail":
    "Anketa žije na {source}. Hlasy se odesílají přes síť a počítají se tam.",
  "pollComposer.localKindDetail":
    "Tento zdroj nemá API pro ankety. ppipac uchová anketu na vašem serveru a počítá hlasy tam.",
  "pollComposer.nativeNote":
    "Tato anketa vzniká na {source}. Hlasovat lze odsud, i po jejím odeslání.",
  "pollComposer.localNote":
    "ppipac uchová anketu na vašem serveru a pošle do konverzace čitelný souhrn.",
  "pollComposer.createFailed": "Anketu se nepodařilo vytvořit.",

  "notifications.title": "Oznámení",
  "notifications.levelAll": "Všechny zprávy",
  "notifications.levelMentions": "Jen zmínky",
  "notifications.levelNone": "Žádné zprávy",
  "notifications.levelAllHint": "Upozorní vás každá zpráva",
  "notifications.levelMentionsHint": "Jen zmínky, @all a přímé zprávy",
  "notifications.levelNoneHint": "Ztlumeno — žádná oznámení ani zvuky",
  "notifications.hint.mentionsOnlyLocal":
    "Uloženo jen v ppipacu — tato platforma neumí jen zmínky.",
  "notifications.hint.durationUnsupported":
    "Uloženo jen v ppipacu — tato platforma nepodporuje takové trvání ztlumení.",
  "notifications.hint.unsupportedBotApi":
    "Uloženo jen v ppipacu — boti nemohou měnit oznámení platformy.",
  "notifications.hint.unsupportedApi":
    "Uloženo jen v ppipacu — tato platforma neumožňuje měnit oznámení.",
  "notifications.hint.bridgeError":
    "Uloženo v ppipacu, ale platforma to nepoužila. Zkuste to znovu, až bude připojení zpět.",
  "notifications.hint.platformDiffers":
    "Platforma použila jiné nastavení: {mode}.",
  "notifications.hint.generic":
    "Uloženo jen v ppipacu — platforma tuto úroveň oznámení nepoužila.",

  "newChat.title": "Nová konverzace",
  "newChat.placeholder": "Hledejte lidi nebo napište číslo",
  "newChat.recent": "Nedávné konverzace",
  "newChat.resultsFor": "Výsledky pro „{query}“",
  "newChat.quickActions": "Začít jinak",
  "newChat.smsQuickAction": "Nová SMS podle čísla",
  "newChat.ppipacQuickAction": "Nová konverzace ppipac",
  "newChat.ppipacRowTitle": "Nová konverzace ppipac s @{username}",
  "newChat.ppipacRowSubtitle": "Místnost na tomto serveru",
  "newChat.smsRowTitle": "Nová SMS na {phone}",
  "newChat.smsRowSubtitle": "Napsat tomuto číslu",
  "newChat.searching": "Hledám…",
  "newChat.noResultsTitle": "Nikdo nenalezen",
  "newChat.noResultsBody":
    "Ničemu „{query}“ neodpovídá ve vašich připojených účtech.",
  "newChat.emptyTitle": "Zatím žádné nedávné konverzace",
  "newChat.emptyBody":
    "Pro začátek konverzace hledejte jméno, @uživatele nebo telefonní číslo.",
  "newChat.partial":
    "Některé účty se nepodařilo prohledat. Výsledky mohou být neúplné.",
  "newChat.actionOpen": "Otevřít",
  "newChat.actionCreate": "Nová konverzace",
  "newChat.actionUnavailable": "Nedostupné",
  "newChat.existingOnly": "Na zdroji {source} lze otevřít jen existující konverzace.",
  "newChat.errOffline": "Jste offline. Zkuste to znovu, až budete připojeni.",
  "newChat.errInvalid":
    "Tento požadavek není platný. Zkontrolujte kontakt a zkuste to znovu.",
  "newChat.errUnsupportedSource": "Tento zdroj nemůže začít novou konverzaci.",
  "newChat.errRateLimited":
    "Příliš mnoho pokusů. Chvíli počkejte a zkuste to znovu.",
  "newChat.errNotFound": "Tento kontakt jsme nenašli.",
  "newChat.errAccountNotFound": "Tento účet už není připojený.",
  "newChat.errAccountRequired": "Vyberte, který účet použít pro tento zdroj.",
  "newChat.errBridgeUnavailable": "Tento zdroj teď není dostupný.",
  "newChat.errUnauthorized": "Vaše relace skončila. Přihlaste se znovu.",
  "newChat.errLocked": "Trezor je zamčený. Pro zahájení konverzace ho odemkněte.",
  "newChat.errForbidden": "Nemáte oprávnění tuto konverzaci zahájit.",
  "newChat.errConflict": "Kontakt se změnil. Obnovte a zkuste to znovu.",
  "newChat.errGeneric": "Konverzaci se nepodařilo zahájit. Zkuste to znovu.",

  "chat.mentionsOnly": "Jen zmínky",

  "message.sendError.format":
    "Tento zdroj vyžaduje fotku JPEG nebo video MP4.",
  "message.sendError.upload": "Přílohu se nepodařilo nahrát.",
  "message.sendError.tooLarge": "Soubor je pro odeslání příliš velký.",
  "message.sendError.unsupported": "Tento zdroj to nepodporuje.",
  "message.sendError.bridgeDown": "Připojení k tomuto zdroji je přerušené.",
  "message.sendError.rateLimited":
    "Příliš mnoho pokusů. Chvíli počkejte a zkuste to znovu.",
  "message.sendError.session": "Tento účet se musí znovu připojit.",
  "message.sendError.network":
    "Žádné připojení. Zkuste to znovu, až budete online.",
  "message.sendError.generic": "Zprávu se nepodařilo odeslat.",

  "composer.pollsReadOnly":
    "Vytváření anket není na tomto zdroji dostupné; existující ankety zůstávají čitelné.",
  "composer.mentionAll": "Označit všechny",
  "composer.mentions": "Zmínit někoho",

  "prefs.messaging.custom_emoji_palette": "Vlastní paleta emoji",
  "prefs.messaging.custom_emoji_palette.hint":
    "Vyberte emoji Rychlých reakcí a další emoji pro výběr.",
  "prefs.customEmoji.enabled": "Použít vlastní paletu",
  "prefs.customEmoji.quick": "Rychlé reakce",
  "prefs.customEmoji.emojis": "Emoji pro výběr",
  "prefs.customEmoji.inputHint": "Emoji oddělte mezerami nebo čárkami.",
  "prefs.customEmoji.save": "Uložit paletu",
};
