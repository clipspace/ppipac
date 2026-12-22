import type { TranslationKey } from "./en";

export const sk: Record<TranslationKey, string> = {
  "common.appTagline": "Riadiaca miestnosť pre konverzácie na vašom počítači.",
  "common.noCloudAccount": "Žiadny cloudový účet.",
  "common.noTelemetry": "Žiadna telemetria.",
  "common.yourServer": "Váš server.",
  "common.cancel": "Zrušiť",
  "common.close": "Zavrieť",
  "common.tryAgain": "Skúsiť znova",
  "common.language": "Jazyk",
  "common.suggestBetterTranslation": "Navrhnúť lepší preklad",
  "common.currentText": "Súčasný text",
  "common.suggestedTranslation": "Navrhovaný preklad",
  "common.openGitHubIssue": "Otvoriť issue na GitHube",
  "common.githubIssueNote":
    "Otvorí predvyplnené issue na GitHube. Nič sa neodošle, kým ho tam neodošlete.",

  "auth.signIn": "Prihlásiť sa",
  "auth.signInLede": "Použite heslo účtu pre tento server ppipac.",
  "auth.username": "Používateľské meno",
  "auth.password": "Heslo",
  "auth.confirmPassword": "Potvrdiť heslo",
  "auth.signingIn": "Prihlasovanie…",
  "auth.createAccount": "Vytvoriť účet",
  "auth.createAccountLede":
    "Tento účet žije na vašom serveri ppipac, nie v cloudovej službe.",
  "auth.newHere": "Ste tu noví?",
  "auth.alreadyHaveAccount": "Už máte účet?",
  "auth.registrationClosed": "Registrácia uzavretá",
  "auth.registrationClosedLede":
    "Tento server ppipac momentálne neprijíma nové účty.",
  "auth.registrationClosedHint":
    "Existujúce účty sa stále môžu prihlásiť. Vlastník môže limit zvýšiť alebo odstrániť v Nastaveniach.",
  "auth.goToSignIn": "Prejsť na prihlásenie",
  "auth.unlock": "Odemknúť",
  "auth.unlocking": "Odmýkanie…",
  "auth.unlockLede":
    "Trezor pre {username} je zamknutý. Odemknite ho na čítanie a odosielanie správ.",
  "auth.vaultPin": "PIN trezora",
  "auth.accountPassword": "Heslo účtu",
  "auth.pinHint":
    "Váš PIN nikdy neopustí toto zariadenie. Odvodzuje z neho kľúč, ktorý chráni vaše správy.",
  "auth.passwordHint":
    "Vaše heslo účtu nikdy neopustí toto zariadenie. Odvodzuje z neho kľúč, ktorý chráni vaše správy.",
  "auth.notYou": "Nie ste to vy? Odhlásiť sa",
  "auth.signOut": "Odhlásiť sa",
  "auth.signOutAndStartAgain": "Odhlásiť sa a začať znova",
  "auth.noVault":
    "Táto karta nemá šifrovaný trezor na odomknutie. Prihláste sa znova, aby sa načítal zo servera.",
  "auth.lockNote":
    "Server drží kľúč trezora v pamäti, iba kým je odomknutý, a po časovom limite nečinnosti ho zahodí.",
  "auth.setupTitle": "Nastaviť ppipac",
  "auth.setupLede":
    "Tento server zatiaľ nemá žiadne účty. Vytvorte účet vlastníka a dokončite nastavenie.",
  "auth.publicDomain": "Verejná doména",
  "auth.maxUsers": "Max. používateľov",
  "auth.maxUsersPlaceholder": "Neobmedzene",
  "auth.ownerAccount": "Účet vlastníka",
  "auth.setupCheckFailed":
    "Server sa nepodarilo skontaktovať, aby sa overilo, či je už nastavený. Skúsiť to môžete aj tak.",
  "auth.serverSection": "Tento server",
  "auth.serverSectionHint":
    "Kde je dostupný a koľko účtov prijíma.",
  "auth.publicDomainHint":
    "Adresa, ktorú ľudia používajú na prístup k tomuto serveru. Zvyčajne adresa vo vašom prehliadači.",
  "auth.maxUsersHint":
    "Nepovinné. Prázdne alebo 0 znamená neobmedzený počet účtov; prvý účet je vlastník a môže to neskôr zmeniť.",
  "auth.ownerAccountHint":
    "Na prihlásenie použite heslo. Šifrovaný trezor je obalený rovnakým heslom, takže neexistuje samostatný PIN.",
  "auth.passwordMin": "Aspoň 8 znakov.",
  "auth.finishSetupHint":
    "Ak táto stránka hlási, že server je už nastavený, niekto dokončil nastavenie skôr. Prihláste sa namiesto toho týmto účtom.",
  "auth.creatingOwnerAccount": "Vytvára sa účet vlastníka…",
  "auth.finishSetup": "Dokončiť nastavenie",
  "auth.creatingOwner": "Vytvára sa vlastník a trezor…",
  "auth.creatingAccount": "Vytvára sa váš účet…",
  "auth.creatingVault": "Vytvára sa váš trezor…",
  "auth.passwordMinError": "Použite heslo s aspoň 8 znakmi.",
  "auth.passwordsDontMatch": "Heslá sa nezhodujú.",
  "auth.usernameTaken":
    "Toto používateľské meno je na tomto serveri už obsadené. Namiesto toho sa prihláste.",
  "auth.usernameHint":
    "3–64 znakov. Písmená, čísla, bodky, pomlčky a podčiarkovníky.",
  "auth.encryptedModeNote":
    "Správy sú šifrované v pokoji. Trezor odomyká vaše heslo účtu; neexistuje samostatný PIN.",
  "auth.plainModeNote":
    "Tento účet ukladá správy bez šifrovania. Ktokoľvek s prístupom k súborom servera ich môže čítať.",
  "auth.signInAgainVault": "Prihláste sa znova, aby sa načítal váš trezor.",
  "auth.noVaultInTab": "Táto karta nemá trezor na odomknutie. Prihláste sa znova.",
  "auth.wrongPin": "Tento PIN neodomkol trezor.",
  "auth.unreadableVault": "Uložený trezor sa nepodarilo prečítať.",
  "auth.serverRejectedKey":
    "Server odmietol odomknutý kľúč. Skontrolujte PIN a skúste znova.",
  "auth.autoUnlockFailed":
    "Účet bol vytvorený, ale trezor sa neodomkol automaticky. Odomknite ho svojím PIN-om.",
  "auth.lockNotConfirmed":
    "V tomto zariadení je zamknuté, ale server zamknutie nepotvrdil. Skontrolujte pripojenie.",
  "auth.missingCredentials": "Zadajte používateľské meno a heslo.",
  "auth.accountUnavailable": "Tento účet sa momentálne nedá otvoriť.",
  "auth.serverNoAnswer":
    "Server neodpovedal. Skontrolujte adresu a skúste znova.",
  "auth.changeServer": "Zmeniť adresu servera",
  "common.show": "Zobraziť",
  "common.hide": "Skryť",
  "auth.badCredentials": "Používateľské meno alebo heslo nesedí.",
  "auth.genericError": "Nepodarilo sa. Skúste znova.",
  "auth.sessionEnded": "Vaša relácia skončila. Prihláste sa znova.",
  "auth.vaultLockedNotice":
    "Trezor je zamknutý. Odemknite ho na čítanie a odosielanie správ.",
  "auth.serverUnreachable":
    "Server je nedostupný. Zobrazuje sa vaša posledná relácia; akcie sa zopakujú, keď bude znova dostupný.",
  "auth.checkingServer": "Kontroluje sa tento server…",
  "auth.alreadySetUp":
    "Tento server je už nastavený. Presúvame vás na prihlásenie…",
  "auth.storageQuestion": "Vyberte, ako tento server ukladá správy.",
  "auth.storageExplain":
    "Šifrovaný režim chráni uložený obsah. Nešifrovaný režim ho ukladá bez šifrovania.",
  "auth.storageEncryptedAtRest": "Šifrované v pokoji",
  "auth.storageEncryptedHint":
    "Heslo vášho účtu odvodzuje kľúč v tomto zariadení. Neexistuje samostatný PIN ani obnova, ak ho zabudnete.",
  "auth.storagePlainOption": "Nešifrovaný",
  "auth.storagePlainHint":
    "Ktokoľvek, kto môže čítať súbory servera, môže čítať vaše správy. Nič nie je zamknuté.",
  "auth.storageHeading": "Úložisko",
  "auth.encrypted": "Šifrovaný",
  "auth.plain": "Nešifrovaný",

  "nav.conversations": "Konverzácie",
  "nav.sources": "Zdroje",
  "nav.later": "Neskôr",
  "nav.settings": "Nastavenia",
  "nav.search": "Hľadať",
  "nav.lockNow": "Zamknúť teraz",
  "nav.logOut": "Odhlásiť sa",
  "nav.saved": "Uložené správy",
  "nav.scheduled": "Naplánované správy a pripomienky",

  "chat.unread": "{count} neprečítaných",
  "chat.searchPlaceholder": "Hľadať konverzácie",
  "chat.searchAllMessages": "Hľadať všetky správy",
  "chat.newDirect": "Nová správa ppipac",
  "chat.directHint": "Zadajte používateľské meno iného účtu na tomto serveri. Správy zostávajú na tejto inštancii a sú iba textové.",
  "chat.directPlaceholder": "používateľské meno",
  "chat.directStart": "Otvoriť",
  "chat.directStarting": "Otvára sa…",
  "chat.directFailed": "Konverzáciu sa nepodarilo otvoriť.",
  "chat.filterAll": "Všetko",
  "chat.filterUnread": "Neprečítané",
  "chat.filterSnoozed": "Odložené",
  "chat.filterArchived": "Archivované",
  "chat.allAccounts": "Všetky účty",
  "chat.filterByAccount": "Filtrovať podľa účtu",
  "chat.filterBySource": "Filtrovať podľa zdroja",
  "chat.loading": "Načítavajú sa konverzácie",
  "chat.serverUnreachableTitle": "Server je nedostupný.",
  "chat.loadFailedTitle": "Konverzácie sa nepodarilo načítať.",
  "chat.serverUnreachableBody":
    "Skontrolujte, či server ppipac beží, a skúste znova.",
  "chat.noChatsTitle": "Zatiaľ žiadne konverzácie.",
  "chat.noChatsBody":
    "Pripojte WhatsApp, Telegram, Discord, Slack, Matrix, Instagram alebo Facebook. Každý zdroj sa tu zobrazí s vlastným odznakom.",
  "chat.connectSource": "Pripojiť zdroj",
  "chat.nothingUnread": "Nič neprečítané.",
  "chat.nothingArchived": "Nič archivované.",
  "chat.nothingSnoozed": "Nič odložené.",
  "chat.noMatches": "Žiadne konverzácie nevyhovujú.",
  "chat.nothingUnreadBody":
    "Všetky konverzácie v tomto filtri sú prečítané.",
  "chat.nothingArchivedBody":
    "Archivované konverzácie zostanú tu, kým ich neodarchivujete.",
  "chat.nothingSnoozedBody":
    "Odložte konverzáciu v jej detailoch a uloží sa tu.",
  "chat.noMatchesBody": "Nič tu nevyhovuje „{query}“.",
  "chat.clearFilters": "Vymazať hľadanie a filtre",
  "chat.archived": "Archivované",
  "chat.muted": "Stíšené",
  "chat.snoozedUntil": "Odložené do {time}",
  "chat.unsnooze": "Zrušiť odloženie",
  "chat.filterStarred": "S hviezdičkou",
  "chat.nothingStarred": "Žiadne konverzácie s hviezdičkou.",
  "chat.nothingStarredBody":
    "Označte konverzáciu hviezdičkou v jej detailoch. Hviezdičky sú len v tomto zariadení.",
  "chat.clearSearch": "Vymazať hľadanie",
  "chat.snoozeTitle": "Odložiť konverzáciu",
  "chat.snoozeHint": "{title} zmizne zo schránky a vráti sa, keď príde čas.",

  "composer.writeMessage": "Napíšte správu",
  "composer.editMessage": "Upraviť správu",
  "composer.messageText": "Text správy",
  "composer.editMessageText": "Upraviť text správy",
  "composer.sendMessage": "Odoslať správu",
  "composer.saveEdit": "Uložiť úpravu",
  "composer.cancelReply": "Zrušiť odpoveď",
  "composer.cancelEdit": "Zrušiť úpravu",
  "composer.removeAttachment": "Odstrániť prílohu",
  "composer.attachFile": "Pripojiť fotku, súbor alebo hlasovú správu",
  "composer.attach": "Pripojiť",
  "composer.voiceNote": "Hlasová správa",
  "composer.recordVoiceNote": "Nahrať hlasovú správu",
  "composer.recording": "Nahráva sa",
  "composer.recordingHint": "Hovorte teraz. Zastavte nahrávanie, pripojte ho a potom odošlite.",
  "composer.stopRecording": "Zastaviť",
  "composer.cancelRecording": "Zahodiť nahrávku",
  "composer.recordingUnsupported": "Tento prehliadač nevie nahrávať zvuk. Pripojte namiesto toho zvukový súbor.",
  "composer.recordingEmpty": "Nič sa nenahralo. Skúste znova.",
  "composer.micDenied": "Prístup k mikrofónu bol zamietnutý. Povoľte ho v prehliadači a skúste znova.",
  "composer.recordingFailed": "Mikrofón sa nepodarilo spustiť.",
  "composer.sticker": "Nálepka",
  "composer.poll": "Anketa",
  "composer.messageNotScheduled": "Správu sa nepodarilo naplánovať. Skúste znova.",
  "composer.attachVoice": "Pripojiť hlasovú správu",
  "composer.sendLater": "Odoslať neskôr",
  "composer.editNotSaved": "Úprava nebola uložená.",
  "composer.attachFailed":
    "Prílohu sa nepodarilo nahrať. Stále je pripojená; skúste znova.",
  "composer.messageNotSent": "Správa nebola odoslaná. Skúste znova.",

  "settings.title": "Nastavenia",
  "settings.lede":
    "Účet, úložisko a stav riadiacej miestnosti tohto servera.",
  "settings.account": "Účet",
  "settings.storageMode": "Režim úložiska",
  "settings.accountCreated": "Účet vytvorený",
  "settings.accountId": "ID účtu",
  "settings.sessionNote":
    "Token relácie žije v sessionStorage tejto karty a zabudne sa po zatvorení karty.",
  "settings.storageAndEncryption": "Úložisko a šifrovanie",
  "settings.vaultAndLock": "Trezor a správanie zámku",
  "settings.sourcesAndAccounts": "Zdroje a účty",
  "settings.openSourcesPage": "Otvoriť stránku zdrojov",
  "settings.dangerZone": "Nebezpečná zóna",
  "settings.logoutBody":
    "Odhlásením sa zruší token relácie a zamkne sa trezor. Správy zostanú na serveri.",
  "settings.logoutTitle": "Odhlásiť sa?",
  "settings.logoutDescription":
    "Tým sa na serveri zruší token relácie a vymaže sa z tejto karty.",
  "settings.logoutDetail":
    "Správy zostanú na serveri a trezor sa zamkne. Ak sa chcete vrátiť, prihláste sa heslom a znova ho odemknite.",
  "settings.language": "Jazyk",
  "settings.languageLede":
    "Vyberte jazyk pre tento prehliadač. Voľba sa ukladá v tomto zariadení.",
  "settings.interfaceLanguage": "Jazyk rozhrania",
  "settings.languageHint":
    "Preklady spravuje komunita. Chýbajúci text sa zobrazí po anglicky.",

  "settings.preferences.title": "Predvoľby",
  "settings.preferences.lede":
    "Predvolené nastavenia súkromia, archívu, médií, správ a oznámení pre tento účet. Zmeny sa ukladajú na server, ako ich robíte.",

  "settings.encryptedNote1":
    "Správy a médiá sú šifrované v pokoji kľúčom odvodeným z hesla trezora. Server drží kľúč v pamäti, kým je trezor odomknutý, aby sa mohol synchronizovať s WhatsApp, a zahodí ho po časovom limite nečinnosti alebo keď zamknete.",
  "settings.encryptedNote2":
    "Ide o šifrovanie v pokoji. Kým je odomknutý, server môže čítať obsah správ, aby ich synchronizoval. Systém, ktorý by server nechával zamknutý, by potreboval iný návrh kľúčov.",
  "settings.encryptedNote3":
    "Ktokoľvek, kto ukradne trezor, môže slabé heslo hádať offline. Dlhšie heslo alebo niekoľko nesúvisiacich slov je bezpečnejšie.",
  "settings.noPasswordRecovery":
    "Neexistuje obnova hesla. Stratou hesla prídete o šifrovaný obsah.",
  "settings.plainTitle":
    "Tento účet ukladá správy bez šifrovania.",
  "settings.plainBody":
    "Ktokoľvek, kto môže čítať súbory servera alebo zálohy, môže čítať vaše správy a médiá. Bol to výslovný výber pri registrácii; nie je to náhradné riešenie.",
  "settings.vaultLockedBody":
    "Trezor je zamknutý. Čítanie a odosielanie nie sú dostupné, kým ho neodomknete heslom.",
  "settings.vaultUnlockedBody":
    "Trezor je odomknutý. Zamknutím sa kľúč servera okamžite zahodí; čakajúci obsah bude nečitateľný až do ďalšieho odomknutia.",
  "settings.vaultPlainBody":
    "Účty v nešifrovanom režime sú vždy odomknuté. Neexistuje žiadny kľúč trezora, ktorý by sa dal zahodiť.",
  "settings.autoLockNote":
    "Po tomto počte minút bez aktivity sa trezor zamkne na serveri a v klientoch pre web, mobil a počítač. 0 vypne zámok pri nečinnosti; tlačidlo zámku stále zamkne okamžite.",
  "settings.legalAndSource": "Právne informácie a zdroj",
  "settings.legalBody":
    "Tieto dokumenty sú šablóny pre osobu, ktorá prevádzkuje túto inštanciu. Nie sú právnym poradenstvom. Prevádzkovateľ musí doplniť kontaktné údaje a odkaz na zdroj presnej verzie nasadenej tu.",
  "settings.dangerTitle": "Nebezpečná zóna",
  "settings.dangerBody":
    "Odhlásením sa zruší token relácie a zamkne sa trezor. Správy zostanú na serveri. Mazanie účtu v tomto builde nie je dostupné a táto stránka nebude predstierať opak.",
  "settings.logOut": "Odhlásiť sa",

  "prefs.group.privacy": "Súkromie",
  "prefs.group.archive": "Archív",
  "prefs.group.media": "Médiá",
  "prefs.group.messaging": "Správy",
  "prefs.group.notifications": "Oznámenia",
  "prefs.group.system": "Systém",

  "prefs.privacy.read_receipts": "Potvrdenia o prečítaní",
  "prefs.privacy.whatsapp_read_receipts": "Posielať potvrdenia o prečítaní do WhatsApp",
  "prefs.privacy.typing_indicators": "Indikátory písania",
  "prefs.privacy.incognito": "Režim inkognito",
  "prefs.archive.keep_deleted": "Uchovávať vymazané správy",
  "prefs.archive.keep_view_once": "Uchovávať otvorené jednorazové médiá",
  "prefs.archive.confirm_reveal": "Potvrdiť pred odhalením",
  "prefs.media.auto_download": "Automatické sťahovanie médií",
  "prefs.media.save_to_device": "Ukladať médiá do zariadenia",
  "prefs.messaging.send_voice_notes": "Posielať hlasové správy",
  "prefs.messaging.local_polls": "Lokálne ankety",
  "prefs.messaging.scheduler": "Plánovač správ",
  "prefs.messaging.rules": "Pravidlá správ",
  "prefs.messaging.gen_z_mode": "Gen Z režim",
  "prefs.notifications.mode": "Upozorňovať na",
  "prefs.notifications.sound": "Zvuk oznámenia",
  "prefs.notifications.vibration": "Vibrácie",
  "prefs.system.auto_lock_minutes": "Automatické zamknutie po",
  "prefs.system.auto_update": "Automatické aktualizácie",
  "prefs.system.update_channel": "Kanál aktualizácií",

  "prefs.privacy.incognito.hint":
    "Potvrdenia o prečítaní a indikátory písania zostávajú pre všetkých vypnuté, kým nevypnete inkognito.",
  "prefs.archive.keep_deleted.hint":
    "Vymazané správy zostanú v archíve, namiesto toho aby zmizli.",
  "prefs.archive.keep_view_once.hint":
    "Uchová kópiu jednorazového média po jeho otvorení.",
  "prefs.archive.confirm_reveal.hint":
    "Opýta sa pred odhalením vymazanej správy alebo jednorazového média.",
  "prefs.media.auto_download.hint":
    "Či sa médiá sťahujú automaticky cez Wi-Fi, mobilné dáta, alebo nikdy.",
  "prefs.system.auto_lock_minutes.hint":
    "Minúty bez aktivity pred zamknutím trezora. 0 vypne automatické zamknutie.",

  "prefs.option.never": "Nikdy",
  "prefs.option.wifi": "Iba Wi-Fi",
  "prefs.option.always": "Vždy",
  "prefs.option.all": "Všetko",
  "prefs.option.mentions": "Iba zmienky",
  "prefs.option.none": "Nič",
  "prefs.option.stable": "Stabilná",
  "prefs.option.beta": "Beta",

  "prefs.incognitoNote":
    "Inkognito je zapnuté, takže potvrdenia o prečítaní a indikátory písania sú pozastavené.",
  "prefs.loading": "Načítavajú sa predvoľby…",
  "prefs.loadFailed": "Predvoľby sa nepodarilo načítať.",
  "prefs.pendingNote":
    "Zašednuté nastavenia sú už uložené vo vašom účte; aplikácia ich začne uplatňovať v 0.5.0.",
  "prefs.saveFailed": "Táto zmena nebola uložená. Skúste znova.",

  "feedback.title": "Navrhnúť lepší preklad",
  "feedback.description":
    "Súčasný text a váš návrh sa vložia do issue na GitHube. Nič sa neodošle, kým ho tam neodošlete.",
  "feedback.key": "Kľúč prekladu",
  "feedback.suggestedPlaceholder": "Napíšte lepšie znenie (nepovinné)",
  "feedback.open": "Otvoriť issue na GitHube",
  "feedback.note": "Žiadna telemetria. Odkaz iba otvorí GitHub.",

  "connections.mode": "Spôsob prihlásenia",
  "connections.modeBot": "Bot / integrácia",
  "connections.modeUser": "Váš vlastný účet",
  "connections.modeBotHint": "Vystupuje ako bot. Vidí iba chaty, do ktorých bol pridaný.",
  "connections.modeUserHint": "Vystupuje ako vy a vidí to, čo váš účet, podobne ako Beeper.",
  "connections.modeUnavailable": "Vlastný účet zatiaľ nie je pre tento zdroj dostupný. Použite bota alebo API token.",
  "connections.unofficialWarning": "Používa neoficiálne API. Môže sa pokaziť bez upozornenia a platforma môže účet obmedziť alebo zabanovať.",
  "connections.unofficialAcknowledge": "Rozumiem, že sa to môže pokaziť alebo účet dostať ban.",
  "connections.acknowledgeRequired": "Pred pripojením potvrďte, že rozumiete riziku.",
  "connections.login.title": "Dokončiť prihlásenie",
  "connections.login.pending": "Účet je uložený. Dokončite prihlásenie teraz alebo zrušte a pripojte sa neskôr.",
  "connections.login.sendCode": "Odoslať kód",
  "connections.login.sendingCode": "Odosiela sa kód…",
  "connections.login.code": "Prihlasovací kód",
  "connections.login.codeHint": "Zadajte kód, ktorý Telegram poslal na {phone}.",
  "connections.login.verify": "Overiť",
  "connections.login.verifying": "Overuje sa…",
  "connections.login.password": "Heslo dvojfázového overenia",
  "connections.login.passwordHint": "Dvojfázové overenie je zapnuté. Zadajte heslo tohto účtu.",
  "connections.login.connected": "Prihlásené. Most sa spúšťa.",
  "connections.login.failed": "Prihlásenie zlyhalo. Skontrolujte kód a skúste znova.",
  "connections.login.codeInvalid": "Tento kód nebol prijatý. Skúste znova.",
  "connections.login.notSupported": "Tento zdroj nepoužíva interaktívny kód. Pripojte ho znova so správnymi údajmi.",
  "connections.login.retry": "Odoslať nový kód",
  "connections.login.cancel": "Zrušiť prihlásenie",
  "connections.login.abandoned": "Účet je uložený. Prihlásenie nebolo dokončené; pripojte sa, keď budete pripravení.",
  "appearance.modeLabel": "Farebný režim",
  "appearance.scheme": "Svetlý alebo tmavý",
  "appearance.dark": "Tmavý",
  "appearance.light": "Svetlý",
  "appearance.disclaimer":
    "Farebné štúdie iných desktopových aplikácií. ppipac s nimi nie je prepojený a nepoužíva ich logo, ikonu ani slovnú značku.",
  "appearance.note.ppipac": "Pretekárska zelená, krémová a mosadz. Domáci vzhľad.",
  "appearance.note.whatsapp":
    "Tmavotyrkysové plátno, zelené bubliny. Podľa WhatsApp Desktop.",
  "appearance.note.beeper":
    "Neutrálne šedé, jeden modrý akcent, kompaktné riadky. Podľa Beeper Desktop.",
  "appearance.note.instagram":
    "Biela alebo čierna, šedé a modré bubliny. Podľa desktopových DM Instagramu.",

  "settings.appearance.title": "Vzhľad",
  "settings.appearance.lede":
    "Farebný režim pre celé rozhranie — postranný panel, zoznamy, bubliny, písanie. Ukladá sa v tomto prehliadači pred prvým vykreslením, takže nič neblikne.",
  "settings.sound.title": "Zvuk",
  "settings.sound.lede":
    "ppipac môže krátko pípnuť, keď príde správa do inej konverzácie, kým je aplikácia otvorená.",
  "settings.sound.toggle": "Prehrávať zvuk pri oznámeniach",
  "settings.sound.hint":
    "Stíšené chaty a „Upozorňovať na“ v Oznámeniach stále platia. Vaše vlastné správy a otvorená konverzácia zostávajú ticho.",
  "settings.sound.preview": "Ukážka",

  "poll.multipleChoice": "Viac možností",
  "poll.singleChoice": "Jedna možnosť",
  "poll.votesOne": "{count} hlas",
  "poll.votesMany": "{count} hlasov",
  "poll.anonymous": "Anonymná",
  "poll.closes": "Zatvára sa {time}",
  "poll.soon": "čoskoro",
  "poll.statusClosed": "Uzavretá",
  "poll.statusExpired": "Vypršala",
  "poll.statusNative": "Natívna anketa",
  "poll.statusLocal": "Lokálna anketa",
  "poll.options": "Možnosti ankety",
  "poll.anonymousVotes": "Anonymné hlasy",
  "poll.andMore": "a ďalších {count}",
  "poll.voted": "Hlasovali ste. Druhý hlas sa neprijme.",
  "poll.yourVote": "Váš hlas",
  "poll.resultsOnly": "Iba výsledky",
  "poll.vote": "Hlasovať",
  "poll.recording": "Zaznamenáva sa hlas…",
  "poll.close": "Uzavrieť anketu",
  "poll.closing": "Uzatvára sa…",
  "poll.closed": "Hlasovanie je uzavreté.",
  "poll.countsPartial": "hlasy z tohto zariadenia",
  "poll.hintClosed": "Táto anketa je uzavretá. Súčty zostávajú v konverzácii.",
  "poll.hintExpired": "Tejto ankete vypršala platnosť. Súčty zostávajú v konverzácii.",
  "poll.hintNative":
    "Táto anketa je na {source}. Hlasovať možno odtiaľto a hlas sa odošle ako váš pripojený účet.",
  "poll.hintNativeReadOnly":
    "Táto anketa je na {source}. Hlasuje sa tam; ppipac zobrazuje súčty, ktoré dostane.",
  "poll.hintLocal":
    "Toto je lokálna anketa. ppipac počíta hlasy na vašom serveri a výsledok pošle do chatu.",
  "poll.voteFailed": "Hlas sa nezaznamenal. Skúste znova.",
  "poll.closeFailed": "Anketu sa nepodarilo uzavrieť. Skúste znova.",
  "poll.closeTitle": "Uzavrieť túto anketu?",
  "poll.closeDescription":
    "Ďalšie hlasy sa neprijímajú. Súčty zostávajú v konverzácii.",
  "poll.closeNativeNote":
    "ppipac požiada {source} o uzavretie ankety, kde to API umožňuje. Ak to sieť odmietne, anketa zostane otvorená.",
  "poll.closeLocalNote":
    "Lokálna anketa sa uzavrie a jej výsledok sa pošle do chatu ako bežná správa.",

  "pollComposer.title": "Vytvoriť anketu",
  "pollComposer.create": "Vytvoriť anketu",
  "pollComposer.creating": "Vytvára sa anketa…",
  "pollComposer.question": "Otázka",
  "pollComposer.questionHint":
    "Jedna veta. Uvidia ju všetci v konverzácii.",
  "pollComposer.questionPlaceholder": "Kde sa stretneme?",
  "pollComposer.options": "Možnosti ({count}/{max})",
  "pollComposer.option": "Možnosť {number}",
  "pollComposer.removeOption": "Odstrániť možnosť {number}",
  "pollComposer.addOption": "Pridať možnosť",
  "pollComposer.limits":
    "Aspoň {min}, nanajvýš {max}. Duplicitné možnosti sa odmietnu.",
  "pollComposer.multiple": "Povoliť viac ako jednu voľbu",
  "pollComposer.multipleHint": "Každý hlasujúci si môže vybrať viac možností.",
  "pollComposer.anonymous": "Anonymné hlasy",
  "pollComposer.anonymousHint": "Súčty sa zobrazujú; mená hlasujúcich nie.",
  "pollComposer.closes": "Uzavretie",
  "pollComposer.closesHint":
    "Nechajte prázdne, ak má anketa zostať otvorená, kým ju niekto neuzavrie.",
  "pollComposer.nativeKindDetail":
    "Anketa je na {source}. Hlasy sa odovzdávajú cez sieť a počítajú sa tam.",
  "pollComposer.localKindDetail":
    "Tento zdroj nemá API na ankety. ppipac uchová anketu na vašom serveri a počíta hlasy tam.",
  "pollComposer.nativeNote":
    "Táto anketa sa vytvára na {source}. Hlasovať možno odtiaľto, aj po jej odoslaní.",
  "pollComposer.localNote":
    "ppipac uchová anketu na vašom serveri a pošle do chatu čitateľné zhrnutie.",
  "pollComposer.createFailed": "Anketu sa nepodarilo vytvoriť.",
  "appearance.schemeLabel": "Colour scheme",
  "appearance.schemeSystem": "System",
  "appearance.schemeLight": "Light",
  "appearance.schemeDark": "Dark",
  "appearance.schemeFollows": "Follows the system theme (now {scheme}).",
  "appearance.note.yord": "Black studio canvas, dark cards, hot pink accent. The YORD look.",
  "appearance.paletteLabel": "Colour palette",
  "appearance.paletteHint": "Repaints ppipac only; other looks keep their own colours.",
  "appearance.paletteOwnColours": "This look brings its own colours.",
  "appearance.paletteHouse": "Use house colours",
  "appearance.palette.graphite": "Graphite",
  "appearance.palette.moss": "Moss",
  "appearance.palette.cobalt": "Cobalt",
  "appearance.palette.violet": "Violet",
  "appearance.palette.clay": "Clay",
  "appearance.palette.custom": "Custom",
  "appearance.customPaletteTitle": "Custom palette",
  "appearance.customPaletteBody": "Start from one of the five, then pick four colours. Bubbles, links, timestamps and badges are derived so the text stays readable.",
  "appearance.customPaletteOpen": "Build a custom palette",
  "appearance.customPaletteEdit": "Edit palette",
  "appearance.storageSaveFailed":
    "Could not save this in the browser. Storage may be full.",
  "appearance.customPaletteBase": "Base palette",
  "appearance.customPaletteStartFrom": "Start from {name}",
  "appearance.customRole.ground": "Ground",
  "appearance.customRole.surface": "Surface",
  "appearance.customRole.ink": "Ink",
  "appearance.customRole.accent": "Accent",
  "appearance.customRole.groundHint": "The chat wall and every screen behind it.",
  "appearance.customRole.surfaceHint": "Cards, inbox rows and the composer.",
  "appearance.customRole.inkHint": "Body text; pushed to stay readable on the ground.",
  "appearance.customRole.accentHint": "One signal colour: send, badges, links.",
  "appearance.customPaletteSave": "Save palette",
  "appearance.wallpaperLabel": "Chat wallpaper",
  "appearance.wallpaperHint": "Behind every chat that has no image of its own.",
  "appearance.wallpaperOwnBackground": "YORD paints its own background; wallpaper is paused while it is active.",
  "appearance.wallpaperChoose": "Choose image",
  "appearance.wallpaperChange": "Change image",
  "appearance.wallpaperRemove": "Remove wallpaper",
  "appearance.wallpaperTooLarge": "That image is too large to store in this browser (max 2 MB).",
  "appearance.wallpaperTypeError": "Choose an image file.",
  "appearance.wallpaperReadFailed": "The image could not be read.",
  "appearance.avatarShape": "Avatar shape",
  "appearance.avatarCircle": "Circle",
  "appearance.avatarRounded": "Rounded",
  "appearance.avatarSquare": "Square",
  "appearance.avatarShapeHint": "Every profile photo follows it; circles by default.",
  "appearance.emojiOnlyBackground": "Background for emoji-only messages",
  "appearance.emojiOnlyBackgroundHint": "Off keeps a bubble behind every emoji.",
};
