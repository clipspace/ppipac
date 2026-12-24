import type { TranslationKey } from "./en";

export const nl: Record<TranslationKey, string> = {
  "common.appTagline": "Een controlekamer voor gesprekken op je eigen machine.",
  "common.noCloudAccount": "Geen cloudaccount.",
  "common.noTelemetry": "Geen telemetrie.",
  "common.yourServer": "Je server.",
  "common.cancel": "Annuleren",
  "common.close": "Sluiten",
  "common.tryAgain": "Opnieuw proberen",
  "common.language": "Taal",
  "common.suggestBetterTranslation": "Betere vertaling voorstellen",
  "common.currentText": "Huidige tekst",
  "common.suggestedTranslation": "Voorgestelde vertaling",
  "common.openGitHubIssue": "GitHub-issue openen",
  "common.githubIssueNote":
    "Hiermee opent een vooraf ingevuld GitHub-issue. Er wordt niets verzonden tot je het daar indient.",

  "auth.signIn": "Aanmelden",
  "auth.signInLede": "Gebruik het accountwachtwoord voor deze ppipac-server.",
  "auth.username": "Gebruikersnaam",
  "auth.password": "Wachtwoord",
  "auth.confirmPassword": "Wachtwoord bevestigen",
  "auth.signingIn": "Bezig met aanmelden…",
  "auth.createAccount": "Account aanmaken",
  "auth.createAccountLede":
    "Dit account staat op je ppipac-server, niet in een clouddienst.",
  "auth.newHere": "Nieuw hier?",
  "auth.alreadyHaveAccount": "Heb je al een account?",
  "auth.registrationClosed": "Registratie gesloten",
  "auth.registrationClosedLede":
    "Deze ppipac-server accepteert momenteel geen nieuwe accounts.",
  "auth.registrationClosedHint":
    "Bestaande accounts kunnen nog steeds aanmelden. De eigenaar kan de limiet verhogen of verwijderen via Instellingen.",
  "auth.goToSignIn": "Naar aanmelden",
  "auth.unlock": "Ontgrendelen",
  "auth.unlocking": "Bezig met ontgrendelen…",
  "auth.unlockLede":
    "De kluis van {username} is vergrendeld. Ontgrendel om berichten te lezen en te verzenden.",
  "auth.vaultPin": "Kluis-PIN",
  "auth.accountPassword": "Accountwachtwoord",
  "auth.pinHint":
    "Je pincode verlaat dit apparaat nooit. Hij leidt de sleutel af die je berichten beschermt.",
  "auth.passwordHint":
    "Je accountwachtwoord verlaat dit apparaat nooit. Het leidt de sleutel af die je berichten beschermt.",
  "auth.notYou": "Niet jij? Afmelden",
  "auth.signOut": "Afmelden",
  "auth.signOutAndStartAgain": "Afmelden en opnieuw beginnen",
  "auth.noVault":
    "Dit tabblad heeft geen versleutelde kluis om te ontgrendelen. Meld je opnieuw aan om hem van de server op te halen.",
  "auth.lockNote":
    "De server houdt de kluissleutel alleen in het geheugen zolang de kluis ontgrendeld is en verwijdert deze na de inactiviteitstime-out.",
  "auth.setupTitle": "ppipac instellen",
  "auth.setupLede":
    "Deze server heeft nog geen accounts. Maak het eigenaarsaccount aan om de installatie te voltooien.",
  "auth.publicDomain": "Openbaar domein",
  "auth.maxUsers": "Max. gebruikers",
  "auth.maxUsersPlaceholder": "Onbeperkt",
  "auth.ownerAccount": "Eigenaarsaccount",
  "auth.setupCheckFailed":
    "De server was niet bereikbaar om te controleren of deze al is ingesteld. Je kunt het nog wel proberen.",
  "auth.serverSection": "Deze server",
  "auth.serverSectionHint":
    "Waar mensen hem bereiken en hoeveel accounts hij accepteert.",
  "auth.publicDomainHint":
    "Het adres dat mensen gebruiken om deze server te bereiken. Meestal het adres in je browser.",
  "auth.maxUsersHint":
    "Optioneel. Laat leeg of zet 0 voor onbeperkt aantal accounts; het eerste account is de eigenaar en kan dit later wijzigen.",
  "auth.ownerAccountHint":
    "Gebruik een wachtwoord om aan te melden. De versleutelde kluis wordt met hetzelfde wachtwoord beschermd, dus er is geen aparte pincode.",
  "auth.passwordMin": "Minimaal 8 tekens.",
  "auth.finishSetupHint":
    "Als deze pagina zegt dat de server al is ingesteld, heeft iemand anders de installatie eerder voltooid. Meld je in dat geval aan met dat account.",
  "auth.creatingOwnerAccount": "Eigenaarsaccount aanmaken…",
  "auth.finishSetup": "Installatie voltooien",
  "auth.creatingOwner": "Eigenaar en kluis aanmaken…",
  "auth.creatingAccount": "Je account aanmaken…",
  "auth.creatingVault": "Je kluis aanmaken…",
  "auth.passwordMinError": "Gebruik een wachtwoord van minimaal 8 tekens.",
  "auth.passwordsDontMatch": "De wachtwoorden komen niet overeen.",
  "auth.usernameTaken":
    "Die gebruikersnaam is al in gebruik op deze server. Meld je in plaats daarvan aan.",
  "auth.usernameHint":
    "3–64 tekens. Letters, cijfers, punten, streepjes en liggende streepjes.",
  "auth.encryptedModeNote":
    "Berichten worden versleuteld opgeslagen. Je accountwachtwoord ontgrendelt de kluis; er is geen aparte pincode.",
  "auth.plainModeNote":
    "Dit account slaat berichten op zonder versleuteling. Iedereen met toegang tot de serverbestanden kan ze lezen.",
  "auth.signInAgainVault": "Meld je opnieuw aan om je kluis op te halen.",
  "auth.noVaultInTab": "Dit tabblad heeft geen kluis om te ontgrendelen. Meld je opnieuw aan.",
  "auth.wrongPin": "Die pincode heeft de kluis niet ontgrendeld.",
  "auth.unreadableVault": "De opgeslagen kluis kon niet worden gelezen.",
  "auth.serverRejectedKey":
    "De server heeft de ontgrendelde sleutel geweigerd. Controleer de pincode en probeer het opnieuw.",
  "auth.autoUnlockFailed":
    "Account aangemaakt, maar de kluis is niet automatisch ontgrendeld. Ontgrendel met je pincode.",
  "auth.lockNotConfirmed":
    "Vergrendeld op dit apparaat, maar de server heeft de vergrendeling niet bevestigd. Controleer de verbinding.",
  "auth.missingCredentials": "Voer je gebruikersnaam en wachtwoord in.",
  "auth.accountUnavailable": "Dat account kan momenteel niet worden geopend.",
  "auth.serverNoAnswer":
    "De server gaf geen antwoord. Controleer het adres en probeer het opnieuw.",
  "auth.changeServer": "Serveradres wijzigen",
  "common.show": "Tonen",
  "common.hide": "Verbergen",
  "auth.badCredentials": "De gebruikersnaam of het wachtwoord kwam niet overeen.",
  "auth.genericError": "Dat is niet gelukt. Probeer het opnieuw.",
  "auth.sessionEnded": "Je sessie is beëindigd. Meld je opnieuw aan.",
  "auth.vaultLockedNotice":
    "De kluis is vergrendeld. Ontgrendel om berichten te lezen en te verzenden.",
  "auth.serverUnreachable":
    "De server is niet bereikbaar. Je laatste sessie wordt getoond; acties worden opnieuw geprobeerd zodra hij terug is.",
  "auth.checkingServer": "Deze server controleren…",
  "auth.alreadySetUp":
    "Deze server is al ingesteld. Je wordt naar aanmelden gebracht…",
  "auth.storageQuestion": "Kies hoe deze server berichten opslaat.",
  "auth.storageExplain":
    "De versleutelde modus beschermt opgeslagen inhoud. De gewone modus slaat deze onversleuteld op.",
  "auth.storageEncryptedAtRest": "Versleuteld opgeslagen",
  "auth.storageEncryptedHint":
    "Je accountwachtwoord leidt de sleutel op dit apparaat af. Er is geen aparte pincode en geen herstel als je die vergeet.",
  "auth.storagePlainOption": "Gewoon, onversleuteld",
  "auth.storagePlainHint":
    "Iedereen die de serverbestanden kan lezen, kan je berichten lezen. Niets is vergrendeld.",
  "auth.storageHeading": "Opslag",
  "auth.encrypted": "Versleuteld",
  "auth.plain": "Gewoon",

  "nav.conversations": "Gesprekken",
  "nav.sources": "Bronnen",
  "nav.later": "Later",
  "nav.settings": "Instellingen",
  "nav.search": "Zoeken",
  "nav.lockNow": "Nu vergrendelen",
  "nav.logOut": "Afmelden",
  "nav.saved": "Opgeslagen berichten",
  "nav.scheduled": "Geplande berichten en herinneringen",

  "chat.unread": "{count} ongelezen",
  "chat.searchPlaceholder": "Gesprekken zoeken",
  "chat.searchAllMessages": "Alle berichten doorzoeken",
  "chat.newDirect": "Nieuw ppipac-bericht",
  "chat.directHint": "Voer de gebruikersnaam in van een ander account op deze server. Berichten blijven op deze instantie en bevatten alleen tekst.",
  "chat.directPlaceholder": "gebruikersnaam",
  "chat.directStart": "Openen",
  "chat.directStarting": "Openen…",
  "chat.directFailed": "Gesprek kon niet worden geopend.",
  "chat.filterAll": "Alle",
  "chat.filterUnread": "Ongelezen",
  "chat.filterSnoozed": "Uitgesteld",
  "chat.filterArchived": "Gearchiveerd",
  "chat.allAccounts": "Alle accounts",
  "chat.filterByAccount": "Filteren op account",
  "chat.filterBySource": "Filteren op bron",
  "chat.loading": "Gesprekken laden",
  "chat.serverUnreachableTitle": "De server is niet bereikbaar.",
  "chat.loadFailedTitle": "Gesprekken konden niet worden geladen.",
  "chat.serverUnreachableBody":
    "Controleer of de ppipac-server actief is en probeer het opnieuw.",
  "chat.noChatsTitle": "Nog geen gesprekken.",
  "chat.noChatsBody":
    "Verbind WhatsApp, Telegram, Discord, Slack, Matrix, Instagram of Facebook. Elke bron verschijnt hier met een eigen label.",
  "chat.connectSource": "Bron verbinden",
  "chat.nothingUnread": "Niets ongelezen.",
  "chat.nothingArchived": "Niets gearchiveerd.",
  "chat.nothingSnoozed": "Niets uitgesteld.",
  "chat.noMatches": "Geen overeenkomende gesprekken.",
  "chat.nothingUnreadBody":
    "Alle gesprekken in dit filter zijn gelezen.",
  "chat.nothingArchivedBody":
    "Gearchiveerde gesprekken blijven hier tot je ze uit het archief haalt.",
  "chat.nothingSnoozedBody":
    "Stel een gesprek uit via de details om het hier neer te zetten.",
  "chat.noMatchesBody": "Niets hier komt overeen met „{query}”.",
  "chat.clearFilters": "Zoekopdracht en filters wissen",
  "chat.archived": "Gearchiveerd",
  "chat.muted": "Gedempt",
  "chat.snoozedUntil": "Uitgesteld tot {time}",
  "chat.unsnooze": "Uitstellen ongedaan maken",
  "chat.filterStarred": "Met ster",
  "chat.nothingStarred": "Geen gesprekken met een ster.",
  "chat.nothingStarredBody":
    "Geef een gesprek een ster via de details. Sterren zijn lokaal op dit apparaat.",
  "chat.clearSearch": "Zoekopdracht wissen",
  "chat.snoozeTitle": "Gesprek uitstellen",
  "chat.snoozeHint": "{title} verdwijnt uit de inbox en komt terug wanneer het weer tijd is.",

  "composer.writeMessage": "Schrijf een bericht",
  "composer.editMessage": "Bericht bewerken",
  "composer.messageText": "Berichttekst",
  "composer.editMessageText": "Berichttekst bewerken",
  "composer.sendMessage": "Bericht verzenden",
  "composer.saveEdit": "Bewerking opslaan",
  "composer.cancelReply": "Antwoord annuleren",
  "composer.cancelEdit": "Bewerken annuleren",
  "composer.removeAttachment": "Bijlage verwijderen",
  "composer.attachFile": "Foto, bestand of spraakbericht bijvoegen",
  "composer.attach": "Bijvoegen",
  "composer.voiceNote": "Spraakbericht",
  "composer.recordVoiceNote": "Spraakbericht opnemen",
  "composer.recording": "Opnemen",
  "composer.recordingHint": "Spreek nu. Stop om het bij te voegen en verzend het daarna.",
  "composer.stopRecording": "Stoppen",
  "composer.cancelRecording": "Opname weggooien",
  "composer.recordingUnsupported": "Deze browser kan geen audio opnemen. Voeg in plaats daarvan een audiobestand bij.",
  "composer.recordingEmpty": "Er is niets opgenomen. Probeer het opnieuw.",
  "composer.micDenied": "Toegang tot de microfoon is geweigerd. Sta dit toe in de browser en probeer het opnieuw.",
  "composer.recordingFailed": "De microfoon kon niet worden gestart.",
  "composer.sticker": "Sticker",
  "composer.poll": "Peiling",
  "composer.messageNotScheduled": "Het bericht is niet ingepland. Probeer het opnieuw.",
  "composer.attachVoice": "Spraakbericht bijvoegen",
  "composer.sendLater": "Later verzenden",
  "composer.editNotSaved": "De bewerking is niet opgeslagen.",
  "composer.attachFailed":
    "De bijlage is niet geüpload. Hij is nog steeds bijgevoegd; probeer het opnieuw.",
  "composer.messageNotSent": "Het bericht is niet verzonden. Probeer het opnieuw.",

  "settings.title": "Instellingen",
  "settings.lede":
    "Account, opslag en status van de besturingsruimte voor deze server.",
  "settings.account": "Account",
  "settings.storageMode": "Opslagmodus",
  "settings.accountCreated": "Account aangemaakt",
  "settings.accountId": "Account-id",
  "settings.sessionNote":
    "Het sessietoken staat in de sessionStorage van dit tabblad en wordt vergeten wanneer het tabblad sluit.",
  "settings.storageAndEncryption": "Opslag en versleuteling",
  "settings.vaultAndLock": "Kluis en vergrendelgedrag",
  "settings.sourcesAndAccounts": "Bronnen en accounts",
  "settings.openSourcesPage": "Bronnenpagina openen",
  "settings.dangerZone": "Gevarenzone",
  "settings.logoutBody":
    "Afmelden trekt het sessietoken in en vergrendelt de kluis. Berichten blijven op de server.",
  "settings.logoutTitle": "Afmelden?",
  "settings.logoutDescription":
    "Dit trekt het sessietoken op de server in en wist het uit dit tabblad.",
  "settings.logoutDetail":
    "Berichten blijven op de server en de kluis wordt vergrendeld. Meld je aan met je wachtwoord en ontgrendel opnieuw om terug te keren.",
  "settings.language": "Taal",
  "settings.languageLede":
    "Kies de taal voor deze browser. De keuze wordt op dit apparaat opgeslagen.",
  "settings.interfaceLanguage": "Interfacetaal",
  "settings.languageHint":
    "Vertalingen worden door de community onderhouden. Ontbrekende tekst valt terug op Engels.",

  "settings.preferences.title": "Voorkeuren",
  "settings.preferences.lede":
    "Standaardwaarden voor privacy, archief, media, berichten en meldingen voor dit account. Wijzigingen worden direct op de server opgeslagen.",

  "settings.encryptedNote1":
    "Berichten en media worden versleuteld opgeslagen met een sleutel die van je kluiswachtwoord is afgeleid. De server houdt de sleutel in het geheugen zolang de kluis ontgrendeld is om met WhatsApp te synchroniseren, en verwijdert deze na de inactiviteitstime-out of wanneer je vergrendelt.",
  "settings.encryptedNote2":
    "Dit is versleuteling in rust. Zolang de kluis ontgrendeld is, kan de server berichtinhoud lezen om te synchroniseren. Een systeem waarbij de server buitengesloten blijft, zou een ander sleutelontwerp nodig hebben.",
  "settings.encryptedNote3":
    "Iedereen die de kluis steelt, kan offline een zwak wachtwoord raden. Een langer wachtwoord of een paar losse woorden is veiliger.",
  "settings.noPasswordRecovery":
    "Er is geen wachtwoordherstel. Wie het wachtwoord verliest, verliest de versleutelde inhoud.",
  "settings.plainTitle":
    "Dit account slaat berichten op zonder versleuteling.",
  "settings.plainBody":
    "Iedereen die de serverbestanden of back-ups kan lezen, kan je berichten en media lezen. Dit was een expliciete keuze bij registratie; het is geen terugvaloptie.",
  "settings.vaultLockedBody":
    "De kluis is vergrendeld. Lezen en verzenden blijven onbeschikbaar tot je ontgrendelt met je wachtwoord.",
  "settings.vaultUnlockedBody":
    "De kluis is ontgrendeld. Vergrendelen verwijdert de sleutel van de server onmiddellijk; in behandeling zijnde inhoud wordt onleesbaar tot de volgende ontgrendeling.",
  "settings.vaultPlainBody":
    "Accounts in de gewone modus zijn altijd ontgrendeld. Er is geen kluissleutel om te verwijderen.",
  "settings.autoLockNote":
    "Na zoveel minuten zonder activiteit wordt de kluis vergrendeld op de server en in de web-, mobiele en desktopclients. 0 schakelt de inactiviteitsvergrendeling uit; de vergrendelknop vergrendelt nog steeds onmiddellijk.",
  "settings.legalAndSource": "Juridisch en bron",
  "settings.legalBody":
    "Deze documenten zijn sjablonen voor de persoon die deze instantie beheert. Ze zijn geen juridisch advies. De beheerder moet de contactgegevens en de bronlink invullen voor de exacte versie die hier is geïmplementeerd.",
  "settings.dangerTitle": "Gevarenzone",
  "settings.dangerBody":
    "Afmelden trekt het sessietoken in en vergrendelt de kluis. Berichten blijven op de server. Accountverwijdering is niet beschikbaar in deze build, en deze pagina doet niet alsof dat wel kan.",
  "settings.logOut": "Afmelden",

  "prefs.group.privacy": "Privacy",
  "prefs.group.archive": "Archief",
  "prefs.group.media": "Media",
  "prefs.group.messaging": "Berichten",
  "prefs.group.notifications": "Meldingen",
  "prefs.group.system": "Systeem",

  "prefs.privacy.read_receipts": "Leesbevestigingen",
  "prefs.privacy.whatsapp_read_receipts": "Leesbevestigingen naar WhatsApp sturen",
  "prefs.privacy.typing_indicators": "Typindicatoren",
  "prefs.privacy.incognito": "Incognitomodus",
  "prefs.archive.keep_deleted": "Verwijderde berichten bewaren",
  "prefs.archive.keep_view_once": "Geopende eenmalig te bekijken media bewaren",
  "prefs.archive.confirm_reveal": "Bevestigen voor onthullen",
  "prefs.media.auto_download": "Media automatisch downloaden",
  "prefs.media.save_to_device": "Media op apparaat opslaan",
  "prefs.messaging.send_voice_notes": "Spraakberichten verzenden",
  "prefs.messaging.local_polls": "Lokale peilingen",
  "prefs.messaging.scheduler": "Berichtenplanner",
  "prefs.messaging.rules": "Berichtregels",
  "prefs.messaging.gen_z_mode": "Gen Z-modus",
  "prefs.notifications.mode": "Meld me over",
  "prefs.notifications.sound": "Meldingsgeluid",
  "prefs.notifications.vibration": "Trillen",
  "prefs.system.auto_lock_minutes": "Automatisch vergrendelen na",
  "prefs.system.auto_update": "Automatische updates",
  "prefs.system.update_channel": "Updatekanaal",

  "prefs.privacy.incognito.hint":
    "Leesbevestigingen en typindicatoren blijven voor iedereen uit tot incognito wordt uitgeschakeld.",
  "prefs.archive.keep_deleted.hint":
    "Verwijderde berichten blijven in het archief in plaats van te verdwijnen.",
  "prefs.archive.keep_view_once.hint":
    "Bewaart een kopie van eenmalig te bekijken media nadat deze is geopend.",
  "prefs.archive.confirm_reveal.hint":
    "Vraagt om bevestiging voordat een verwijderd bericht of eenmalig te bekijken media wordt onthuld.",
  "prefs.media.auto_download.hint":
    "Of media automatisch worden gedownload via wifi, mobiele data of nooit.",
  "prefs.system.auto_lock_minutes.hint":
    "Minuten zonder activiteit voordat de kluis vergrendelt. 0 schakelt automatisch vergrendelen uit.",

  "prefs.option.never": "Nooit",
  "prefs.option.wifi": "Alleen wifi",
  "prefs.option.always": "Altijd",
  "prefs.option.all": "Alles",
  "prefs.option.mentions": "Alleen vermeldingen",
  "prefs.option.none": "Niets",
  "prefs.option.stable": "Stabiel",
  "prefs.option.beta": "Bèta",

  "prefs.incognitoNote":
    "Incognito staat aan, dus leesbevestigingen en typindicatoren zijn gepauzeerd.",
  "prefs.loading": "Voorkeuren laden…",
  "prefs.loadFailed": "Voorkeuren konden niet worden geladen.",
  "prefs.pendingNote":
    "Grijze instellingen zijn al opgeslagen in je account; de app past ze toe vanaf 0.5.0.",
  "prefs.saveFailed": "Die wijziging is niet opgeslagen. Probeer het opnieuw.",

  "feedback.title": "Betere vertaling voorstellen",
  "feedback.description":
    "De huidige tekst en je suggestie komen in een GitHub-issue. Er wordt niets verzonden tot je het daar indient.",
  "feedback.key": "Vertalingssleutel",
  "feedback.suggestedPlaceholder": "Schrijf een betere formulering (optioneel)",
  "feedback.open": "GitHub-issue openen",
  "feedback.note": "Geen telemetrie. De link opent alleen GitHub.",

  "connections.mode": "Aanmeldmodus",
  "connections.modeBot": "Bot / integratie",
  "connections.modeUser": "Je eigen account",
  "connections.modeBotHint": "Werkt als bot. Alleen gesprekken waar hij aan is toegevoegd, zijn zichtbaar.",
  "connections.modeUserHint": "Werkt als jou en ziet wat je account ziet, zoals Beeper.",
  "connections.modeUnavailable": "Je eigen account is nog niet beschikbaar voor deze bron. Gebruik een bot of API-token.",
  "connections.unofficialWarning": "Dit gebruikt een officieuze API. Het kan zonder aankondiging kapotgaan en het platform kan het account beperken of verbannen.",
  "connections.unofficialAcknowledge": "Ik begrijp dat dit kapot kan gaan of ertoe kan leiden dat het account wordt verbannen.",
  "connections.acknowledgeRequired": "Bevestig dat je het risico begrijpt voordat je verbindt.",
  "connections.login.title": "Aanmelding voltooien",
  "connections.login.pending": "Het account is opgeslagen. Voltooi nu de aanmelding, of annuleer en verbind later opnieuw.",
  "connections.login.sendCode": "Code sturen",
  "connections.login.sendingCode": "Code verzenden…",
  "connections.login.code": "Aanmeldcode",
  "connections.login.codeHint": "Voer de code in die Telegram naar {phone} heeft gestuurd.",
  "connections.login.verify": "Verifiëren",
  "connections.login.verifying": "Verifiëren…",
  "connections.login.password": "Tweestapswachtwoord",
  "connections.login.passwordHint": "Tweestapsverificatie staat aan. Voer het wachtwoord van dit account in.",
  "connections.login.connected": "Aangemeld. De bridge wordt gestart.",
  "connections.login.failed": "Aanmelden mislukt. Controleer de code en probeer het opnieuw.",
  "connections.login.codeInvalid": "Die code is niet geaccepteerd. Probeer het opnieuw.",
  "connections.login.notSupported": "Deze bron gebruikt geen interactieve code. Verbind opnieuw met de juiste inloggegevens.",
  "connections.login.retry": "Nieuwe code sturen",
  "connections.login.cancel": "Aanmelding annuleren",
  "connections.login.abandoned": "Account opgeslagen. Aanmelding is niet voltooid; verbind opnieuw wanneer je klaar bent.",
  "appearance.scheme": "Licht of donker",

  "settings.appearance.title": "Weergave",
  "settings.appearance.lede":
    "Een kleurmodus voor de hele schil — zijbalk, lijsten, bubbels, invoervak. Opgeslagen in deze browser vóór de eerste weergave, dus geen flits.",
  "settings.sound.title": "Geluid",
  "settings.sound.lede":
    "ppipac kan een korte piep afspelen wanneer een bericht binnenkomt in een ander gesprek terwijl de app open is.",
  "settings.sound.toggle": "Geluid afspelen bij meldingen",
  "settings.sound.hint":
    "Gedempte gesprekken en „Meld me over” bij Meldingen blijven gelden. Je eigen berichten en het open gesprek blijven stil.",
  "settings.sound.preview": "Voorbeeld",

  "poll.multipleChoice": "Meerkeuze",
  "poll.singleChoice": "Eén keuze",
  "poll.votesOne": "{count} stem",
  "poll.votesMany": "{count} stemmen",
  "poll.anonymous": "Anoniem",
  "poll.closes": "Sluit {time}",
  "poll.soon": "binnenkort",
  "poll.statusClosed": "Gesloten",
  "poll.statusExpired": "Verlopen",
  "poll.statusNative": "Native peiling",
  "poll.statusLocal": "Lokale peiling",
  "poll.options": "Peilingsopties",
  "poll.anonymousVotes": "Anonieme stemmen",
  "poll.andMore": "en nog {count} meer",
  "poll.voted": "Je hebt gestemd. Een tweede stem wordt niet geaccepteerd.",
  "poll.yourVote": "Je stem",
  "poll.resultsOnly": "Alleen resultaten",
  "poll.vote": "Stemmen",
  "poll.recording": "Stem vastleggen…",
  "poll.close": "Peiling sluiten",
  "poll.closing": "Sluiten…",
  "poll.closed": "Stemmen is gesloten.",
  "poll.countsPartial": "tellingen van dit apparaat",
  "poll.hintClosed": "Deze peiling is gesloten. Totalen blijven bewaard in het gesprek.",
  "poll.hintExpired": "Deze peiling is verlopen. Totalen blijven bewaard in het gesprek.",
  "poll.hintNative":
    "Deze peiling hoort bij {source}. Stemmen werkt vanaf hier en wordt verzonden als je gekoppelde account.",
  "poll.hintNativeReadOnly":
    "Deze peiling hoort bij {source}. Er wordt daar gestemd; ppipac toont de totalen die het ontvangt.",
  "poll.hintLocal":
    "Dit is een lokale peiling. ppipac telt de stemmen op je server en plaatst het resultaat in de chat.",
  "poll.voteFailed": "De stem is niet vastgelegd. Probeer het opnieuw.",
  "poll.closeFailed": "De peiling is niet gesloten. Probeer het opnieuw.",
  "poll.closeTitle": "Deze peiling sluiten?",
  "poll.closeDescription":
    "Er worden geen verdere stemmen geaccepteerd. Totalen blijven in het gesprek.",
  "poll.closeNativeNote":
    "ppipac vraagt {source} de peiling te sluiten waar de API dat toestaat. Als het netwerk weigert, blijft de peiling open.",
  "poll.closeLocalNote":
    "De lokale peiling sluit en het resultaat wordt als een gewoon bericht in de chat geplaatst.",

  "pollComposer.title": "Peiling maken",
  "pollComposer.create": "Peiling maken",
  "pollComposer.creating": "Peiling maken…",
  "pollComposer.question": "Vraag",
  "pollComposer.questionHint":
    "Eén zin. Iedereen in het gesprek ziet deze.",
  "pollComposer.questionPlaceholder": "Waar spreken we af?",
  "pollComposer.options": "Opties ({count}/{max})",
  "pollComposer.option": "Optie {number}",
  "pollComposer.removeOption": "Optie {number} verwijderen",
  "pollComposer.addOption": "Optie toevoegen",
  "pollComposer.limits":
    "Minimaal {min}, maximaal {max}. Dubbele opties worden geweigerd.",
  "pollComposer.multiple": "Meer dan één keuze toestaan",
  "pollComposer.multipleHint": "Elke stemmer kan meerdere opties kiezen.",
  "pollComposer.anonymous": "Anonieme stemmen",
  "pollComposer.anonymousHint": "Totalen worden getoond; namen van stemmers niet.",
  "pollComposer.closes": "Sluit",
  "pollComposer.closesHint":
    "Laat leeg om de peiling open te houden tot iemand deze sluit.",
  "pollComposer.nativeKindDetail":
    "De peiling hoort bij {source}. Stemmen worden via het netwerk uitgebracht en daar geteld.",
  "pollComposer.localKindDetail":
    "Deze bron heeft geen peiling-API. ppipac bewaart de peiling op je server en telt de stemmen daar.",
  "pollComposer.nativeNote":
    "Deze peiling wordt gemaakt op {source}. Stemmen werkt vanaf hier, ook nadat hij is verzonden.",
  "pollComposer.localNote":
    "ppipac bewaart de peiling op je server en plaatst een leesbare samenvatting in de chat.",
  "pollComposer.createFailed": "De peiling is niet gemaakt.",
  "appearance.schemeLabel": "Colour scheme",
  "appearance.schemeSystem": "System",
  "appearance.schemeLight": "Light",
  "appearance.schemeDark": "Dark",
  "appearance.schemeFollows": "Follows the system theme (now {scheme}).",

  "notifications.title": "Meldingen",
  "notifications.levelAll": "Alle berichten",
  "notifications.levelMentions": "Alleen vermeldingen",
  "notifications.levelNone": "Geen berichten",
  "notifications.levelAllHint": "Elk bericht geeft je een melding",
  "notifications.levelMentionsHint": "Alleen vermeldingen, @all en directe berichten",
  "notifications.levelNoneHint": "Gedempt — geen meldingen of geluiden",
  "notifications.hint.mentionsOnlyLocal": "Alleen in ppipac opgeslagen — dit platform kan niet alleen vermeldingen.",
  "notifications.hint.durationUnsupported": "Alleen in ppipac opgeslagen — dit platform ondersteunt die dempingsduur niet.",
  "notifications.hint.unsupportedBotApi": "Alleen in ppipac opgeslagen — botaccounts kunnen platformmeldingen niet wijzigen.",
  "notifications.hint.unsupportedApi": "Alleen in ppipac opgeslagen — dit platform staat niet toe meldingen te wijzigen.",
  "notifications.hint.bridgeError": "Opgeslagen in ppipac, maar het platform heeft het niet toegepast. Probeer het opnieuw als de verbinding terug is.",
  "notifications.hint.platformDiffers": "Het platform heeft een andere instelling toegepast: {mode}.",
  "notifications.hint.generic": "Alleen in ppipac opgeslagen — het platform heeft dit meldingsniveau niet toegepast.",
  "newChat.title": "Nieuw gesprek",
  "newChat.placeholder": "Zoek mensen of typ een nummer",
  "newChat.recent": "Recente gesprekken",
  "newChat.resultsFor": "Resultaten voor “{query}”",
  "newChat.quickActions": "Anders beginnen",
  "newChat.smsQuickAction": "Nieuwe sms op nummer",
  "newChat.ppipacQuickAction": "Nieuw ppipac-gesprek",
  "newChat.ppipacRowTitle": "Nieuw ppipac-gesprek met @{username}",
  "newChat.ppipacRowSubtitle": "Lokale kamer op deze server",
  "newChat.smsRowTitle": "Nieuwe sms naar {phone}",
  "newChat.smsRowSubtitle": "Dit nummer een bericht sturen",
  "newChat.searching": "Zoeken…",
  "newChat.noResultsTitle": "Niemand gevonden",
  "newChat.noResultsBody": "Niets komt overeen met “{query}” in je verbonden accounts.",
  "newChat.emptyTitle": "Nog geen recente gesprekken",
  "newChat.emptyBody": "Zoek een naam, @gebruikersnaam of telefoonnummer om een gesprek te starten.",
  "newChat.partial": "Sommige accounts konden niet worden doorzocht. Resultaten zijn mogelijk onvolledig.",
  "newChat.actionOpen": "Openen",
  "newChat.actionCreate": "Nieuw gesprek",
  "newChat.actionUnavailable": "Niet beschikbaar",
  "newChat.existingOnly": "Op {source} kun je alleen bestaande gesprekken openen.",
  "newChat.errOffline": "Je bent offline. Probeer het opnieuw als je verbonden bent.",
  "newChat.errInvalid": "Dat verzoek is ongeldig. Controleer het contact en probeer het opnieuw.",
  "newChat.errUnsupportedSource": "Deze bron kan geen nieuw gesprek starten.",
  "newChat.errRateLimited": "Te veel pogingen. Wacht even en probeer het opnieuw.",
  "newChat.errNotFound": "We konden dat contact niet vinden.",
  "newChat.errAccountNotFound": "Dat account is niet meer verbonden.",
  "newChat.errAccountRequired": "Kies welk account je voor deze bron wilt gebruiken.",
  "newChat.errBridgeUnavailable": "Deze bron is nu niet bereikbaar.",
  "newChat.errUnauthorized": "Je sessie is verlopen. Meld je opnieuw aan.",
  "newChat.errLocked": "De kluis is vergrendeld. Ontgrendel om een gesprek te starten.",
  "newChat.errForbidden": "Je hebt geen toestemming om dit gesprek te starten.",
  "newChat.errConflict": "Dat contact is gewijzigd. Ververs en probeer het opnieuw.",
  "newChat.errGeneric": "Het gesprek kon niet worden gestart. Probeer het opnieuw.",
  "chat.mentionsOnly": "Alleen vermeldingen",
  "message.sendError.format": "Deze bron heeft een JPEG-foto of MP4-video nodig.",
  "message.sendError.upload": "De bijlage kon niet worden geüpload.",
  "message.sendError.tooLarge": "Het bestand is te groot om te verzenden.",
  "message.sendError.unsupported": "Deze bron ondersteunt dat niet.",
  "message.sendError.bridgeDown": "De verbinding met deze bron is weg.",
  "message.sendError.rateLimited": "Te veel pogingen. Wacht even en probeer het opnieuw.",
  "message.sendError.session": "Dit account moet opnieuw verbinden.",
  "message.sendError.network": "Geen verbinding. Probeer het opnieuw als je online bent.",
  "message.sendError.generic": "Het bericht kon niet worden verzonden.",
  "composer.pollsReadOnly": "Peilingen maken is niet beschikbaar op deze bron; bestaande peilingen blijven leesbaar.",
  "composer.mentionAll": "Iedereen taggen",
  "composer.mentions": "Iemand vermelden",
};
