//Co-created by ai DeepSeek V4.1 Flash 1017
import type { TranslationKey } from "./en";

export const pl: Record<TranslationKey, string> = {
  "common.appTagline": "Pokój sterowania rozmowami na Twoim komputerze.",
  "common.noCloudAccount": "Bez konta w chmurze.",
  "common.noTelemetry": "Bez telemetrii.",
  "common.yourServer": "Twój serwer.",
  "common.cancel": "Anuluj",
  "common.close": "Zamknij",
  "common.tryAgain": "Spróbuj ponownie",
  "common.language": "Język",
  "common.suggestBetterTranslation": "Zaproponuj lepsze tłumaczenie",
  "common.currentText": "Obecny tekst",
  "common.suggestedTranslation": "Proponowane tłumaczenie",
  "common.openGitHubIssue": "Otwórz zgłoszenie na GitHubie",
  "common.githubIssueNote":
    "Otwiera wstępnie wypełnione zgłoszenie na GitHubie. Nic nie zostanie wysłane, dopóki nie wyślesz go tam.",

  "auth.signIn": "Zaloguj się",
  "auth.signInLede": "Użyj hasła konta na tym serwerze ppipac.",
  "auth.username": "Nazwa użytkownika",
  "auth.password": "Hasło",
  "auth.confirmPassword": "Potwierdź hasło",
  "auth.signingIn": "Logowanie…",
  "auth.createAccount": "Utwórz konto",
  "auth.createAccountLede":
    "To konto mieszka na Twoim serwerze ppipac, a nie w chmurze.",
  "auth.newHere": "Pierwszy raz?",
  "auth.alreadyHaveAccount": "Masz już konto?",
  "auth.registrationClosed": "Rejestracja zamknięta",
  "auth.registrationClosedLede":
    "Ten serwer ppipac nie przyjmuje teraz nowych kont.",
  "auth.registrationClosedHint":
    "Istniejące konta nadal mogą się logować. Właściciel może podnieść lub usunąć limit w Ustawieniach.",
  "auth.goToSignIn": "Przejdź do logowania",
  "auth.unlock": "Odblokuj",
  "auth.unlocking": "Odblokowywanie…",
  "auth.unlockLede":
    "Skarbiec użytkownika {username} jest zablokowany. Odblokuj go, aby czytać i wysyłać wiadomości.",
  "auth.vaultPin": "PIN skarbca",
  "auth.accountPassword": "Hasło konta",
  "auth.pinHint":
    "Twój PIN nigdy nie opuszcza tego urządzenia. Z niego powstaje klucz chroniący wiadomości.",
  "auth.passwordHint":
    "Twoje hasło nigdy nie opuszcza tego urządzenia. Z niego powstaje klucz chroniący wiadomości.",
  "auth.notYou": "To nie Ty? Wyloguj się",
  "auth.signOut": "Wyloguj się",
  "auth.signOutAndStartAgain": "Wyloguj się i zacznij od nowa",
  "auth.noVault":
    "Ta karta nie ma zaszyfrowanego skarbca do odblokowania. Zaloguj się ponownie, aby pobrać go z serwera.",
  "auth.lockNote":
    "Serwer trzyma klucz skarbca w pamięci tylko podczas odblokowania i usuwa go po czasie bezczynności.",
  "auth.setupTitle": "Skonfiguruj ppipac",
  "auth.setupLede":
    "Ten serwer nie ma jeszcze kont. Utwórz konto właściciela, aby dokończyć konfigurację.",
  "auth.publicDomain": "Domena publiczna",
  "auth.maxUsers": "Maks. użytkowników",
  "auth.maxUsersPlaceholder": "Bez limitu",
  "auth.ownerAccount": "Konto właściciela",
  "auth.setupCheckFailed":
    "Nie udało się sprawdzić, czy serwer jest już skonfigurowany. Możesz spróbować mimo to.",
  "auth.serverSection": "Ten serwer",
  "auth.serverSectionHint":
    "Gdzie jest dostępny i ile kont przyjmuje.",
  "auth.publicDomainHint":
    "Adres, pod którym ludzie osiągają ten serwer. Zwykle adres w przeglądarce.",
  "auth.maxUsersHint":
    "Opcjonalne. Puste lub 0 oznacza brak limitu; pierwsze konto jest właścicielem i może to później zmienić.",
  "auth.ownerAccountHint":
    "Do logowania użyj hasła. Skarbiec jest chroniony tym samym hasłem, więc nie ma osobnego PIN-u.",
  "auth.passwordMin": "Co najmniej 8 znaków.",
  "auth.finishSetupHint":
    "Jeśli ta strona mówi, że serwer jest już skonfigurowany, ktoś zrobił to wcześniej. Zaloguj się tym kontem.",
  "auth.creatingOwnerAccount": "Tworzenie konta właściciela…",
  "auth.finishSetup": "Zakończ konfigurację",
  "auth.creatingOwner": "Tworzenie właściciela i skarbca…",
  "auth.creatingAccount": "Tworzenie konta…",
  "auth.creatingVault": "Tworzenie skarbca…",
  "auth.passwordMinError": "Użyj hasła o długości co najmniej 8 znaków.",
  "auth.passwordsDontMatch": "Hasła nie są zgodne.",
  "auth.usernameTaken":
    "Ta nazwa użytkownika jest już zajęta na tym serwerze. Zaloguj się.",
  "auth.usernameHint":
    "3–64 znaki. Litery, cyfry, kropki, myślniki i podkreślenia.",
  "auth.encryptedModeNote":
    "Wiadomości są szyfrowane w spoczynku. Hasło konta odblokowuje skarbiec; nie ma osobnego PIN-u.",
  "auth.plainModeNote":
    "To konto przechowuje wiadomości bez szyfrowania. Każdy z dostępem do plików serwera może je przeczytać.",
  "auth.signInAgainVault": "Zaloguj się ponownie, aby pobrać skarbiec.",
  "auth.noVaultInTab":
    "Ta karta nie ma skarbca do odblokowania. Zaloguj się ponownie.",
  "auth.wrongPin": "Ten PIN nie odblokował skarbca.",
  "auth.unreadableVault": "Nie udało się odczytać zapisanego skarbca.",
  "auth.serverRejectedKey":
    "Serwer odrzucił odblokowany klucz. Sprawdź PIN i spróbuj ponownie.",
  "auth.autoUnlockFailed":
    "Konto utworzone, ale skarbiec nie został automatycznie odblokowany. Odblokuj go PIN-em.",
  "auth.lockNotConfirmed":
    "Zablokowano na tym urządzeniu, ale serwer nie potwierdził blokady. Sprawdź połączenie.",
  "auth.missingCredentials": "Wpisz nazwę użytkownika i hasło.",
  "auth.accountUnavailable": "Tego konta nie można teraz otworzyć.",
  "auth.serverNoAnswer":
    "Serwer nie odpowiedział. Sprawdź adres i spróbuj ponownie.",
  "auth.changeServer": "Zmień adres serwera",
  "common.show": "Pokaż",
  "common.hide": "Ukryj",
  "auth.badCredentials": "Nazwa użytkownika lub hasło nie pasują.",
  "auth.genericError": "To nie zadziałało. Spróbuj ponownie.",
  "auth.sessionEnded": "Sesja wygasła. Zaloguj się ponownie.",
  "auth.vaultLockedNotice":
    "Skarbiec jest zablokowany. Odblokuj go, aby czytać i wysyłać wiadomości.",
  "auth.serverUnreachable":
    "Serwer jest nieosiągalny. Pokazujemy ostatnią sesję; akcje zostaną ponowione, gdy wróci.",
  "auth.checkingServer": "Sprawdzanie serwera…",
  "auth.alreadySetUp":
    "Serwer jest już skonfigurowany. Przenosimy Cię do logowania…",
  "auth.storageQuestion": "Wybierz, jak ten serwer przechowuje wiadomości.",
  "auth.storageExplain":
    "Tryb szyfrowany chroni zapisane treści. Tryb niezaszyfrowany zapisuje je bez ochrony.",
  "auth.storageEncryptedAtRest": "Zaszyfrowane w spoczynku",
  "auth.storageEncryptedHint":
    "Hasło konta wyprowadza klucz na tym urządzeniu. Nie ma osobnego PIN-u ani odzyskiwania, jeśli je zapomnisz.",
  "auth.storagePlainOption": "Niezaszyfrowane",
  "auth.storagePlainHint":
    "Każdy, kto może czytać pliki serwera, może czytać Twoje wiadomości. Nic nie jest zablokowane.",
  "auth.storageHeading": "Pamięć",
  "auth.encrypted": "Zaszyfrowane",
  "auth.plain": "Niezaszyfrowane",

  "nav.conversations": "Rozmowy",
  "nav.sources": "Źródła",
  "nav.later": "Później",
  "nav.settings": "Ustawienia",
  "nav.search": "Szukaj",
  "nav.lockNow": "Zablokuj teraz",
  "nav.logOut": "Wyloguj się",
  "nav.saved": "Zapisane wiadomości",
  "nav.scheduled": "Zaplanowane wiadomości i przypomnienia",

  "chat.unread": "{count} nieprzeczytanych",
  "chat.searchPlaceholder": "Szukaj rozmów",
  "chat.searchAllMessages": "Szukaj we wszystkich wiadomościach",
  "chat.newDirect": "Nowa wiadomość ppipac",
  "chat.directHint": "Podaj nazwę użytkownika innego konta na tym serwerze. Wiadomości zostają na tej instancji i są tylko tekstowe.",
  "chat.directPlaceholder": "nazwa użytkownika",
  "chat.directStart": "Otwórz",
  "chat.directStarting": "Otwieranie…",
  "chat.directFailed": "Nie udało się otworzyć rozmowy.",
  "chat.filterAll": "Wszystkie",
  "chat.filterUnread": "Nieprzeczytane",
  "chat.filterSnoozed": "Odłożone",
  "chat.filterArchived": "Zarchiwizowane",
  "chat.allAccounts": "Wszystkie konta",
  "chat.filterByAccount": "Filtruj według konta",
  "chat.filterBySource": "Filtruj według źródła",
  "chat.loading": "Ładowanie rozmów",
  "chat.serverUnreachableTitle": "Serwer jest nieosiągalny.",
  "chat.loadFailedTitle": "Nie udało się wczytać rozmów.",
  "chat.serverUnreachableBody":
    "Sprawdź, czy serwer ppipac działa, i spróbuj ponownie.",
  "chat.noChatsTitle": "Nie ma jeszcze rozmów.",
  "chat.noChatsBody":
    "Połącz WhatsApp, Telegram, Discord, Slack, Matrix, Instagram lub Facebook. Każde źródło pojawi się tu z własną odznaką.",
  "chat.connectSource": "Połącz źródło",
  "chat.nothingUnread": "Nic nieprzeczytanego.",
  "chat.nothingArchived": "Nic zarchiwizowanego.",
  "chat.nothingSnoozed": "Nic odłożonego.",
  "chat.noMatches": "Żadna rozmowa nie pasuje.",
  "chat.nothingUnreadBody":
    "Wszystkie rozmowy w tym filtrze są przeczytane.",
  "chat.nothingArchivedBody":
    "Zarchiwizowane rozmowy zostają tu, dopóki ich nie przywrócisz.",
  "chat.nothingSnoozedBody":
    "Odłóż rozmowę w jej szczegółach, aby trafiła tutaj.",
  "chat.noMatchesBody": "Nic tu nie pasuje do „{query}”.",
  "chat.clearFilters": "Wyczyść wyszukiwanie i filtry",
  "chat.archived": "Zarchiwizowana",
  "chat.muted": "Wyciszona",
  "chat.snoozedUntil": "Odłożona do {time}",
  "chat.unsnooze": "Anuluj odłożenie",
  "chat.filterStarred": "Ulubione",
  "chat.nothingStarred": "Brak ulubionych rozmów.",
  "chat.nothingStarredBody":
    "Oznacz rozmowę gwiazdką w jej szczegółach. Gwiazdki są tylko na tym urządzeniu.",
  "chat.clearSearch": "Wyczyść wyszukiwanie",
  "chat.snoozeTitle": "Odłóż rozmowę",
  "chat.snoozeHint":
    "{title} znika ze skrzynki i wraca, gdy nadejdzie czas.",

  "composer.writeMessage": "Napisz wiadomość",
  "composer.editMessage": "Edytuj wiadomość",
  "composer.messageText": "Treść wiadomości",
  "composer.editMessageText": "Edytuj treść wiadomości",
  "composer.sendMessage": "Wyślij wiadomość",
  "composer.saveEdit": "Zapisz zmianę",
  "composer.cancelReply": "Anuluj odpowiedź",
  "composer.cancelEdit": "Anuluj edycję",
  "composer.removeAttachment": "Usuń załącznik",
  "composer.attachFile": "Dołącz zdjęcie, plik lub notatkę głosową",
  "composer.attach": "Dołącz",
  "composer.voiceNote": "Notatka głosowa",
  "composer.recordVoiceNote": "Nagraj wiadomość głosową",
  "composer.recording": "Nagrywanie",
  "composer.recordingHint": "Mów teraz. Zatrzymaj, aby ją załączyć, i wyślij.",
  "composer.stopRecording": "Zatrzymaj",
  "composer.cancelRecording": "Odrzuć nagranie",
  "composer.recordingUnsupported": "Ta przeglądarka nie umie nagrywać dźwięku. Załącz plik audio.",
  "composer.recordingEmpty": "Nic nie nagrano. Spróbuj ponownie.",
  "composer.micDenied": "Odmówiono dostępu do mikrofonu. Zezwól w przeglądarce i spróbuj ponownie.",
  "composer.recordingFailed": "Nie udało się uruchomić mikrofonu.",
  "composer.sticker": "Naklejka",
  "composer.poll": "Ankieta",
  "composer.messageNotScheduled": "Nie udało się zaplanować wiadomości. Spróbuj ponownie.",
  "composer.attachVoice": "Dołącz notatkę głosową",
  "composer.sendLater": "Wyślij później",
  "composer.editNotSaved": "Zmiana nie została zapisana.",
  "composer.attachFailed":
    "Załącznik nie został wysłany. Nadal jest dołączony; spróbuj ponownie.",
  "composer.messageNotSent":
    "Wiadomość nie została wysłana. Spróbuj ponownie.",

  "settings.title": "Ustawienia",
  "settings.lede":
    "Konto, pamięć i stan pokoju sterowania tego serwera.",
  "settings.account": "Konto",
  "settings.storageMode": "Tryb pamięci",
  "settings.accountCreated": "Konto utworzone",
  "settings.accountId": "ID konta",
  "settings.sessionNote":
    "Token sesji żyje w sessionStorage tej karty i jest zapominany po jej zamknięciu.",
  "settings.storageAndEncryption": "Pamięć i szyfrowanie",
  "settings.vaultAndLock": "Skarbiec i blokada",
  "settings.sourcesAndAccounts": "Źródła i konta",
  "settings.openSourcesPage": "Otwórz stronę źródeł",
  "settings.dangerZone": "Strefa zagrożenia",
  "settings.logoutBody":
    "Wylogowanie unieważnia token sesji i blokuje skarbiec. Wiadomości zostają na serwerze.",
  "settings.logoutTitle": "Wylogować się?",
  "settings.logoutDescription":
    "Unieważnia token sesji na serwerze i usuwa go z tej karty.",
  "settings.logoutDetail":
    "Wiadomości zostają na serwerze, a skarbiec się blokuje. Aby wrócić, zaloguj się hasłem i odblokuj ponownie.",
  "settings.language": "Język",
  "settings.languageLede":
    "Wybierz język dla tej przeglądarki. Wybór jest zapisywany na tym urządzeniu.",
  "settings.interfaceLanguage": "Język interfejsu",
  "settings.languageHint":
    "Tłumaczenia utrzymuje społeczność. Brakujący tekst jest wyświetlany po angielsku.",

  "settings.preferences.title": "Preferencje",
  "settings.preferences.lede":
    "Domyślne ustawienia prywatności, archiwum, multimediów, wiadomości i powiadomień dla tego konta. Zmiany zapisują się od razu na serwerze.",

  "settings.encryptedNote1":
    "Wiadomości i multimedia są szyfrowane w spoczynku kluczem wyprowadzonym z hasła skarbca. Serwer trzyma klucz w pamięci, dopóki skarbiec jest odblokowany, aby móc synchronizować z WhatsAppem, i odrzuca go po limicie bezczynności lub przy blokadzie.",
  "settings.encryptedNote2":
    "To szyfrowanie w spoczynku. Gdy jest odblokowany, serwer może czytać treść, aby ją synchronizować. System, który trzymałby serwer poza dostępem, potrzebowałby innego projektu kluczy.",
  "settings.encryptedNote3":
    "Kto ukradnie skarbiec, może offline zgadywać słabe hasło. Dłuższe hasło lub kilka niepowiązanych słów jest bezpieczniejsze.",
  "settings.noPasswordRecovery":
    "Nie ma odzyskiwania hasła. Utrata hasła oznacza utratę zaszyfrowanej treści.",
  "settings.plainTitle": "To konto przechowuje wiadomości bez szyfrowania.",
  "settings.plainBody":
    "Każdy, kto może czytać pliki serwera lub kopie zapasowe, może czytać Twoje wiadomości i multimedia. Był to świadomy wybór przy rejestracji, nie rozwiązanie zastępcze.",
  "settings.vaultLockedBody":
    "Skarbiec jest zablokowany. Odczyt i wysyłanie pozostają niedostępne, dopóki nie odblokujesz go hasłem.",
  "settings.vaultUnlockedBody":
    "Skarbiec jest odblokowany. Zablokowanie natychmiast odrzuca klucz serwera; oczekująca treść staje się nieczytelna do następnego odblokowania.",
  "settings.vaultPlainBody":
    "Konta w trybie niezaszyfrowanym są zawsze odblokowane. Nie ma klucza skarbca do odrzucenia.",
  "settings.autoLockNote":
    "Po tylu minutach bezczynności sejf zablokuje się na serwerze oraz w klientach web, mobilnym i desktopowym. 0 wyłącza blokadę bezczynności; przycisk blokady nadal blokuje od razu.",
  "settings.legalAndSource": "Informacje prawne i źródło",
  "settings.legalBody":
    "Te dokumenty to szablony dla osoby prowadzącej tę instancję. Nie są poradą prawną. Operator musi uzupełnić dane kontaktowe i link do źródła dokładnej wersji wdrożonej tutaj.",
  "settings.dangerTitle": "Strefa niebezpieczna",
  "settings.dangerBody":
    "Wylogowanie unieważnia token sesji i blokuje skarbiec. Wiadomości zostają na serwerze. Usuwanie konta nie jest dostępne w tej kompilacji, a ta strona nie będzie udawać inaczej.",
  "settings.logOut": "Wyloguj się",

  "prefs.group.privacy": "Prywatność",
  "prefs.group.archive": "Archiwum",
  "prefs.group.media": "Multimedia",
  "prefs.group.messaging": "Wiadomości",
  "prefs.group.notifications": "Powiadomienia",
  "prefs.group.system": "System",

  "prefs.privacy.read_receipts": "Potwierdzenia przeczytania",
  "prefs.privacy.whatsapp_read_receipts": "Wysyłać potwierdzenia odczytu do WhatsApp",
  "prefs.privacy.typing_indicators": "Wskaźniki pisania",
  "prefs.privacy.incognito": "Tryb incognito",
  "prefs.archive.keep_deleted": "Zachowuj usunięte wiadomości",
  "prefs.archive.keep_view_once": "Zachowuj otwarte jednorazowe",
  "prefs.archive.confirm_reveal": "Pytaj przed ujawnieniem",
  "prefs.media.auto_download": "Automatyczne pobieranie multimediów",
  "prefs.media.save_to_device": "Zapisuj multimedia na urządzeniu",
  "prefs.messaging.send_voice_notes": "Wysyłaj wiadomości głosowe",
  "prefs.messaging.local_polls": "Lokalne ankiety",
  "prefs.messaging.scheduler": "Harmonogram wiadomości",
  "prefs.messaging.rules": "Reguły wiadomości",
  "prefs.messaging.gen_z_mode": "Tryb Gen Z",
  "prefs.notifications.mode": "Powiadamiaj o",
  "prefs.notifications.sound": "Dźwięk powiadomień",
  "prefs.notifications.vibration": "Wibracja",
  "prefs.system.auto_lock_minutes": "Automatyczna blokada po",
  "prefs.system.auto_update": "Automatyczne aktualizacje",
  "prefs.system.update_channel": "Kanał aktualizacji",

  "prefs.privacy.incognito.hint":
    "Potwierdzenia przeczytania i wskaźniki pisania pozostają ukryte dla wszystkich, dopóki nie wyłączysz incognito.",
  "prefs.archive.keep_deleted.hint":
    "Usunięte wiadomości zostają w archiwum, zamiast znikać.",
  "prefs.archive.keep_view_once.hint":
    "Zachowuje kopię multimediów jednorazowych po ich otwarciu.",
  "prefs.archive.confirm_reveal.hint":
    "Pyta przed ujawnieniem usuniętej wiadomości lub multimediów jednorazowych.",
  "prefs.media.auto_download.hint":
    "Czy multimedia pobierają się automatycznie przez Wi-Fi, dane mobilne, czy nigdy.",
  "prefs.system.auto_lock_minutes.hint":
    "Minuty bezczynności przed zablokowaniem skarbca. 0 wyłącza automatyczną blokadę.",

  "prefs.option.never": "Nigdy",
  "prefs.option.wifi": "Tylko Wi-Fi",
  "prefs.option.always": "Zawsze",
  "prefs.option.all": "Wszystko",
  "prefs.option.mentions": "Tylko wzmianki",
  "prefs.option.none": "Nic",
  "prefs.option.stable": "Stabilna",
  "prefs.option.beta": "Beta",

  "prefs.incognitoNote":
    "Incognito jest włączone, więc potwierdzenia przeczytania i wskaźniki pisania są wstrzymane.",
  "prefs.loading": "Wczytywanie preferencji…",
  "prefs.loadFailed": "Nie udało się wczytać preferencji.",
  "prefs.pendingNote":
    "Wyszarzone ustawienia są już zapisywane na koncie, ale aplikacja zacznie je stosować dopiero w wersji 0.5.0.",
  "prefs.saveFailed": "Zmiana nie została zapisana. Spróbuj ponownie.",

  "feedback.title": "Zaproponuj lepsze tłumaczenie",
  "feedback.description":
    "Obecny tekst i Twoja propozycja trafią do zgłoszenia na GitHubie. Nic nie zostanie wysłane, dopóki nie wyślesz go tam.",
  "feedback.key": "Klucz tłumaczenia",
  "feedback.suggestedPlaceholder":
    "Napisz lepsze sformułowanie (opcjonalnie)",
  "feedback.open": "Otwórz zgłoszenie na GitHubie",
  "feedback.note": "Bez telemetrii. Link tylko otwiera GitHuba.",

  "connections.mode": "Sposób logowania",
  "connections.modeBot": "Bot / integracja",
  "connections.modeUser": "Twoje konto",
  "connections.modeBotHint": "Działa jako bot. Widzi tylko czaty, do których został dodany.",
  "connections.modeUserHint": "Działa jako Ty i widzi to, co Twoje konto, podobnie jak Beeper.",
  "connections.modeUnavailable": "Twoje konto nie jest jeszcze dostępne dla tego źródła. Użyj bota lub tokenu API.",
  "connections.unofficialWarning": "To korzysta z nieoficjalnego API. Może przestać działać bez ostrzeżenia, a platforma może ograniczyć lub zbanować konto.",
  "connections.unofficialAcknowledge": "Rozumiem, że to może się zepsuć lub doprowadzić do bana.",
  "connections.acknowledgeRequired": "Potwierdź, że rozumiesz ryzyko, zanim połączysz.",
  "connections.login.title": "Dokończ logowanie",
  "connections.login.pending": "Konto zostało zapisane. Dokończ logowanie teraz albo anuluj i połącz się później.",
  "connections.login.sendCode": "Wyślij kod",
  "connections.login.sendingCode": "Wysyłanie kodu…",
  "connections.login.code": "Kod logowania",
  "connections.login.codeHint": "Wpisz kod, który Telegram wysłał na {phone}.",
  "connections.login.verify": "Zweryfikuj",
  "connections.login.verifying": "Weryfikacja…",
  "connections.login.password": "Hasło weryfikacji dwuetapowej",
  "connections.login.passwordHint": "Weryfikacja dwuetapowa jest włączona. Wpisz hasło tego konta.",
  "connections.login.connected": "Zalogowano. Bridge się uruchamia.",
  "connections.login.failed": "Logowanie nie powiodło się. Sprawdź kod i spróbuj ponownie.",
  "connections.login.codeInvalid": "Kod nie został przyjęty. Spróbuj ponownie.",
  "connections.login.notSupported": "To źródło nie używa interaktywnego kodu. Połącz je ponownie z poprawnymi danymi.",
  "connections.login.retry": "Wyślij nowy kod",
  "connections.login.cancel": "Anuluj logowanie",
  "connections.login.abandoned": "Konto zapisane. Logowanie nie zostało dokończone; połącz się, gdy chcesz.",
  "appearance.scheme": "Jasny lub ciemny",

  "settings.appearance.title": "Wygląd",
  "settings.appearance.lede":
    "Tryb kolorów dla całej powłoki: panel boczny, listy, dymki, pole pisania. Zapisany w tej przeglądarce przed pierwszym renderowaniem, więc nic nie miga.",
  "settings.sound.title": "Dźwięk",
  "settings.sound.lede":
    "ppipac może odegrać krótki sygnał, gdy wiadomość trafi do innej rozmowy, a aplikacja jest otwarta.",
  "settings.sound.toggle": "Odtwarzaj dźwięk powiadomień",
  "settings.sound.hint":
    "Wyciszone czaty i „Powiadamiaj o” nadal obowiązują. Twoje własne wiadomości i otwarta rozmowa pozostają ciche.",
  "settings.sound.preview": "Posłuchaj",

  "poll.multipleChoice": "Wiele odpowiedzi",
  "poll.singleChoice": "Jedna odpowiedź",
  "poll.votesOne": "{count} głos",
  "poll.votesMany": "{count} głosów",
  "poll.anonymous": "Anonimowa",
  "poll.closes": "Zamyka {time}",
  "poll.soon": "wkrótce",
  "poll.statusClosed": "Zamknięta",
  "poll.statusExpired": "Wygasła",
  "poll.statusNative": "Natywna ankieta",
  "poll.statusLocal": "Lokalna ankieta",
  "poll.options": "Opcje ankiety",
  "poll.anonymousVotes": "Anonimowe głosy",
  "poll.andMore": "i {count} więcej",
  "poll.voted": "Oddałeś głos. Drugi głos nie jest przyjmowany.",
  "poll.yourVote": "Twój głos",
  "poll.resultsOnly": "Tylko wyniki",
  "poll.vote": "Głosuj",
  "poll.recording": "Zapisywanie głosu…",
  "poll.close": "Zamknij ankietę",
  "poll.closing": "Zamykanie…",
  "poll.closed": "Głosowanie jest zamknięte.",
  "poll.countsPartial": "głosy z tego urządzenia",
  "poll.hintClosed": "Ta ankieta jest zamknięta. Sumy pozostają w rozmowie.",
  "poll.hintExpired": "Ta ankieta wygasła. Sumy pozostają w rozmowie.",
  "poll.hintNative":
    "Ta ankieta żyje na {source}. Głosować można stąd, a głos jest wysyłany jako Twoje połączone konto.",
  "poll.hintNativeReadOnly":
    "Ta ankieta żyje na {source}. Głosuje się tam; ppipac pokazuje otrzymane sumy.",
  "poll.hintLocal":
    "To jest lokalna ankieta. ppipac liczy głosy na Twoim serwerze i publikuje wynik w rozmowie.",
  "poll.voteFailed": "Głos nie został zapisany. Spróbuj ponownie.",
  "poll.closeFailed": "Ankieta nie została zamknięta. Spróbuj ponownie.",
  "poll.closeTitle": "Zamknąć tę ankietę?",
  "poll.closeDescription":
    "Nie są przyjmowane kolejne głosy. Sumy pozostają w rozmowie.",
  "poll.closeNativeNote":
    "ppipac prosi {source} o zamknięcie ankiety, gdzie API na to pozwala. Jeśli sieć odmówi, ankieta pozostaje otwarta.",
  "poll.closeLocalNote":
    "Lokalna ankieta zostaje zamknięta, a jej wynik trafia do rozmowy jako zwykła wiadomość.",

  "pollComposer.title": "Utwórz ankietę",
  "pollComposer.create": "Utwórz ankietę",
  "pollComposer.creating": "Tworzenie ankiety…",
  "pollComposer.question": "Pytanie",
  "pollComposer.questionHint": "Jedno zdanie. Widzą je wszyscy w rozmowie.",
  "pollComposer.questionPlaceholder": "Gdzie się spotkamy?",
  "pollComposer.options": "Opcje ({count}/{max})",
  "pollComposer.option": "Opcja {number}",
  "pollComposer.removeOption": "Usuń opcję {number}",
  "pollComposer.addOption": "Dodaj opcję",
  "pollComposer.limits":
    "Co najmniej {min}, co najwyżej {max}. Zduplikowane opcje są odrzucane.",
  "pollComposer.multiple": "Zezwól na więcej niż jedną odpowiedź",
  "pollComposer.multipleHint": "Każdy głosujący może wybrać kilka opcji.",
  "pollComposer.anonymous": "Anonimowe głosy",
  "pollComposer.anonymousHint": "Pokazywane są sumy, nie nazwiska.",
  "pollComposer.closes": "Zamyka",
  "pollComposer.closesHint":
    "Pozostaw puste, aby ankieta była otwarta, dopóki ktoś jej nie zamknie.",
  "pollComposer.nativeKindDetail":
    "Ankieta żyje na {source}. Głosy przechodzą przez sieć i są tam liczone.",
  "pollComposer.localKindDetail":
    "To źródło nie ma API ankiet. ppipac przechowuje ankietę na Twoim serwerze i liczy tam głosy.",
  "pollComposer.nativeNote":
    "Ta ankieta powstaje na {source}. Głosować można stąd, także po jej wysłaniu.",
  "pollComposer.localNote":
    "ppipac przechowuje ankietę na Twoim serwerze i publikuje czytelne podsumowanie w rozmowie.",
  "pollComposer.createFailed": "Ankieta nie została utworzona.",
  "appearance.schemeLabel": "Colour scheme",
  "appearance.schemeSystem": "System",
  "appearance.schemeLight": "Light",
  "appearance.schemeDark": "Dark",
  "appearance.schemeFollows": "Follows the system theme (now {scheme}).",

  "notifications.title": "Powiadomienia",
  "notifications.levelAll": "Wszystkie wiadomości",
  "notifications.levelMentions": "Tylko wzmianki",
  "notifications.levelNone": "Brak wiadomości",
  "notifications.levelAllHint": "Każda wiadomość wyśle powiadomienie",
  "notifications.levelMentionsHint": "Tylko wzmianki, @all i wiadomości prywatne",
  "notifications.levelNoneHint": "Wyciszone — bez powiadomień i dźwięków",
  "notifications.hint.mentionsOnlyLocal": "Zapisano tylko w ppipac — ta platforma nie obsługuje trybu tylko wzmianek.",
  "notifications.hint.durationUnsupported": "Zapisano tylko w ppipac — ta platforma nie obsługuje takiego czasu wyciszenia.",
  "notifications.hint.unsupportedBotApi": "Zapisano tylko w ppipac — konta botów nie mogą zmieniać powiadomień platformy.",
  "notifications.hint.unsupportedApi": "Zapisano tylko w ppipac — ta platforma nie pozwala zmieniać powiadomień.",
  "notifications.hint.bridgeError": "Zapisano w ppipac, ale platforma tego nie zastosowała. Spróbuj ponownie, gdy połączenie wróci.",
  "notifications.hint.platformDiffers": "Platforma zastosowała inne ustawienie: {mode}.",
  "notifications.hint.generic": "Zapisano tylko w ppipac — platforma nie zastosowała tego poziomu powiadomień.",
  "newChat.title": "Nowa rozmowa",
  "newChat.placeholder": "Szukaj osób lub wpisz numer",
  "newChat.recent": "Ostatnie rozmowy",
  "newChat.resultsFor": "Wyniki dla „{query}”",
  "newChat.quickActions": "Zacznij inaczej",
  "newChat.smsQuickAction": "Nowy SMS według numeru",
  "newChat.ppipacQuickAction": "Nowa rozmowa ppipac",
  "newChat.ppipacRowTitle": "Nowa rozmowa ppipac z @{username}",
  "newChat.ppipacRowSubtitle": "Lokalny pokój na tym serwerze",
  "newChat.smsRowTitle": "Nowy SMS na {phone}",
  "newChat.smsRowSubtitle": "Napisz na ten numer",
  "newChat.searching": "Szukanie…",
  "newChat.noResultsTitle": "Nikogo nie znaleziono",
  "newChat.noResultsBody": "Nic nie pasuje do „{query}” na Twoich połączonych kontach.",
  "newChat.emptyTitle": "Brak ostatnich rozmów",
  "newChat.emptyBody": "Szukaj imienia, @użytkownika lub numeru telefonu, aby zacząć rozmowę.",
  "newChat.partial": "Nie udało się przeszukać niektórych kont. Wyniki mogą być niepełne.",
  "newChat.actionOpen": "Otwórz",
  "newChat.actionCreate": "Nowa rozmowa",
  "newChat.actionUnavailable": "Niedostępne",
  "newChat.existingOnly": "Na {source} można otworzyć tylko istniejące rozmowy.",
  "newChat.errOffline": "Jesteś offline. Spróbuj ponownie po połączeniu.",
  "newChat.errInvalid": "To żądanie jest nieprawidłowe. Sprawdź kontakt i spróbuj ponownie.",
  "newChat.errUnsupportedSource": "To źródło nie może rozpocząć nowej rozmowy.",
  "newChat.errRateLimited": "Zbyt wiele prób. Odczekaj chwilę i spróbuj ponownie.",
  "newChat.errNotFound": "Nie udało się znaleźć tego kontaktu.",
  "newChat.errAccountNotFound": "To konto nie jest już połączone.",
  "newChat.errAccountRequired": "Wybierz, którego konta użyć dla tego źródła.",
  "newChat.errBridgeUnavailable": "To źródło jest teraz niedostępne.",
  "newChat.errUnauthorized": "Sesja wygasła. Zaloguj się ponownie.",
  "newChat.errLocked": "Skarbiec jest zablokowany. Odblokuj go, aby zacząć rozmowę.",
  "newChat.errForbidden": "Nie masz uprawnień do rozpoczęcia tej rozmowy.",
  "newChat.errConflict": "Kontakt się zmienił. Odśwież i spróbuj ponownie.",
  "newChat.errGeneric": "Nie udało się rozpocząć rozmowy. Spróbuj ponownie.",
  "chat.mentionsOnly": "Tylko wzmianki",
  "message.sendError.format": "To źródło wymaga zdjęcia JPEG lub wideo MP4.",
  "message.sendError.upload": "Nie udało się przesłać załącznika.",
  "message.sendError.tooLarge": "Plik jest zbyt duży do wysłania.",
  "message.sendError.unsupported": "To źródło tego nie obsługuje.",
  "message.sendError.bridgeDown": "Połączenie z tym źródłem jest przerwane.",
  "message.sendError.rateLimited": "Zbyt wiele prób. Odczekaj chwilę i spróbuj ponownie.",
  "message.sendError.session": "To konto musi połączyć się ponownie.",
  "message.sendError.network": "Brak połączenia. Spróbuj ponownie, gdy będziesz online.",
  "message.sendError.generic": "Nie udało się wysłać wiadomości.",
  "composer.pollsReadOnly": "Tworzenie ankiet nie jest dostępne na tym źródle; istniejące ankiety pozostają czytelne.",
  "composer.mentionAll": "Oznacz wszystkich",
  "composer.mentions": "Wspomnij kogoś",
};
