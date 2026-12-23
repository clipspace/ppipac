//Co-created by ai DeepSeek V4.1 Flash 1017
import type { TranslationKey } from "./en";

export const it: Record<TranslationKey, string> = {
  "common.appTagline":
    "Una sala di controllo per le conversazioni sul tuo computer.",
  "common.noCloudAccount": "Nessun account cloud.",
  "common.noTelemetry": "Nessuna telemetria.",
  "common.yourServer": "Il tuo server.",
  "common.cancel": "Annulla",
  "common.close": "Chiudi",
  "common.tryAgain": "Riprova",
  "common.language": "Lingua",
  "common.suggestBetterTranslation": "Suggerisci una traduzione migliore",
  "common.currentText": "Testo attuale",
  "common.suggestedTranslation": "Traduzione suggerita",
  "common.openGitHubIssue": "Apri issue su GitHub",
  "common.githubIssueNote":
    "Apre una issue GitHub precompilata. Nulla viene inviato finché non la invii lì.",

  "auth.signIn": "Accedi",
  "auth.signInLede":
    "Usa la password dell'account di questo server ppipac.",
  "auth.username": "Nome utente",
  "auth.password": "Password",
  "auth.confirmPassword": "Conferma password",
  "auth.signingIn": "Accesso…",
  "auth.createAccount": "Crea un account",
  "auth.createAccountLede":
    "Questo account vive sul tuo server ppipac, non nel cloud.",
  "auth.newHere": "Sei nuovo?",
  "auth.alreadyHaveAccount": "Hai già un account?",
  "auth.registrationClosed": "Registrazione chiusa",
  "auth.registrationClosedLede":
    "Questo server ppipac non accetta nuovi account in questo momento.",
  "auth.registrationClosedHint":
    "Gli account esistenti possono ancora accedere. Il proprietario può alzare o rimuovere il limite nelle Impostazioni.",
  "auth.goToSignIn": "Vai all'accesso",
  "auth.unlock": "Sblocca",
  "auth.unlocking": "Sblocco…",
  "auth.unlockLede":
    "La cassaforte di {username} è bloccata. Sbloccala per leggere e inviare messaggi.",
  "auth.vaultPin": "PIN della cassaforte",
  "auth.accountPassword": "Password dell'account",
  "auth.pinHint":
    "Il tuo PIN non lascia mai questo dispositivo. Da esso deriva la chiave che protegge i messaggi.",
  "auth.passwordHint":
    "La tua password non lascia mai questo dispositivo. Da essa deriva la chiave che protegge i messaggi.",
  "auth.notYou": "Non sei tu? Esci",
  "auth.signOut": "Esci",
  "auth.signOutAndStartAgain": "Esci e ricomincia",
  "auth.noVault":
    "Questa scheda non ha una cassaforte cifrata da sbloccare. Accedi di nuovo per recuperarla dal server.",
  "auth.lockNote":
    "Il server tiene la chiave della cassaforte in memoria solo mentre è sbloccata e la elimina dopo il timeout di inattività.",
  "auth.setupTitle": "Configura ppipac",
  "auth.setupLede":
    "Questo server non ha ancora account. Crea l'account proprietario per completare la configurazione.",
  "auth.publicDomain": "Dominio pubblico",
  "auth.maxUsers": "Utenti max",
  "auth.maxUsersPlaceholder": "Illimitato",
  "auth.ownerAccount": "Account proprietario",
  "auth.setupCheckFailed":
    "Impossibile verificare se il server è già configurato. Puoi comunque provare.",
  "auth.serverSection": "Questo server",
  "auth.serverSectionHint":
    "Dove si raggiunge e quanti account accetta.",
  "auth.publicDomainHint":
    "L'indirizzo con cui si raggiunge questo server. Di solito quello nel browser.",
  "auth.maxUsersHint":
    "Facoltativo. Lascia vuoto o 0 per account illimitati; il primo account è il proprietario e può cambiarlo in seguito.",
  "auth.ownerAccountHint":
    "Usa una password per accedere. La cassaforte cifrata è protetta dalla stessa password, quindi non c'è un PIN separato.",
  "auth.passwordMin": "Almeno 8 caratteri.",
  "auth.finishSetupHint":
    "Se questa pagina dice che il server è già configurato, qualcuno ha finito prima. Accedi con quell'account.",
  "auth.creatingOwnerAccount": "Creazione dell'account proprietario…",
  "auth.finishSetup": "Completa configurazione",
  "auth.creatingOwner": "Creazione del proprietario e della cassaforte…",
  "auth.creatingAccount": "Creazione del tuo account…",
  "auth.creatingVault": "Creazione della cassaforte…",
  "auth.passwordMinError": "Usa una password di almeno 8 caratteri.",
  "auth.passwordsDontMatch": "Le password non coincidono.",
  "auth.usernameTaken":
    "Questo nome utente è già in uso su questo server. Accedi invece.",
  "auth.usernameHint":
    "3–64 caratteri. Lettere, numeri, punti, trattini e underscore.",
  "auth.encryptedModeNote":
    "I messaggi sono cifrati a riposo. La password dell'account sblocca la cassaforte; non c'è un PIN separato.",
  "auth.plainModeNote":
    "Questo account memorizza i messaggi senza cifratura. Chiunque abbia accesso ai file del server può leggerli.",
  "auth.signInAgainVault":
    "Accedi di nuovo per recuperare la cassaforte.",
  "auth.noVaultInTab":
    "Questa scheda non ha una cassaforte da sbloccare. Accedi di nuovo.",
  "auth.wrongPin": "Quel PIN non ha sbloccato la cassaforte.",
  "auth.unreadableVault": "Impossibile leggere la cassaforte salvata.",
  "auth.serverRejectedKey":
    "Il server ha rifiutato la chiave sbloccata. Controlla il PIN e riprova.",
  "auth.autoUnlockFailed":
    "Account creato, ma la cassaforte non è stata sbloccata automaticamente. Sbloccala con il PIN.",
  "auth.lockNotConfirmed":
    "Bloccato su questo dispositivo, ma il server non ha confermato il blocco. Controlla la connessione.",
  "auth.missingCredentials": "Inserisci nome utente e password.",
  "auth.accountUnavailable": "Quell'account non può essere aperto ora.",
  "auth.serverNoAnswer":
    "Il server non ha risposto. Controlla l'indirizzo e riprova.",
  "auth.changeServer": "Cambia indirizzo del server",
  "common.show": "Mostra",
  "common.hide": "Nascondi",
  "auth.badCredentials": "Nome utente o password non corrispondono.",
  "auth.genericError": "Non ha funzionato. Riprova.",
  "auth.sessionEnded": "La sessione è terminata. Accedi di nuovo.",
  "auth.vaultLockedNotice":
    "La cassaforte è bloccata. Sbloccala per leggere e inviare messaggi.",
  "auth.serverUnreachable":
    "Il server non è raggiungibile. Mostriamo l'ultima sessione; le azioni verranno ritentate quando torna.",
  "auth.checkingServer": "Controllo del server…",
  "auth.alreadySetUp":
    "Questo server è già configurato. Reindirizzamento all'accesso…",
  "auth.storageQuestion": "Scegli come questo server memorizza i messaggi.",
  "auth.storageExplain":
    "La modalità cifrata protegge il contenuto salvato. La modalità non cifrata lo salva senza protezione.",
  "auth.storageEncryptedAtRest": "Cifrato a riposo",
  "auth.storageEncryptedHint":
    "La password dell'account deriva la chiave su questo dispositivo. Non c'è un PIN separato né recupero se la dimentichi.",
  "auth.storagePlainOption": "Non cifrato",
  "auth.storagePlainHint":
    "Chiunque possa leggere i file del server può leggere i tuoi messaggi. Nulla è bloccato.",
  "auth.storageHeading": "Archiviazione",
  "auth.encrypted": "Cifrato",
  "auth.plain": "Non cifrato",

  "nav.conversations": "Conversazioni",
  "nav.sources": "Sorgenti",
  "nav.later": "Più tardi",
  "nav.settings": "Impostazioni",
  "nav.search": "Cerca",
  "nav.lockNow": "Blocca ora",
  "nav.logOut": "Esci",
  "nav.saved": "Messaggi salvati",
  "nav.scheduled": "Messaggi programmati e promemoria",

  "chat.unread": "{count} non letti",
  "chat.searchPlaceholder": "Cerca conversazioni",
  "chat.searchAllMessages": "Cerca in tutti i messaggi",
  "chat.newDirect": "Nuovo messaggio ppipac",
  "chat.directHint": "Inserisci il nome utente di un altro account su questo server. I messaggi restano su questa istanza e sono solo testo.",
  "chat.directPlaceholder": "nome utente",
  "chat.directStart": "Apri",
  "chat.directStarting": "Apertura…",
  "chat.directFailed": "Impossibile aprire la conversazione.",
  "chat.filterAll": "Tutte",
  "chat.filterUnread": "Non lette",
  "chat.filterSnoozed": "Rimandate",
  "chat.filterArchived": "Archiviate",
  "chat.allAccounts": "Tutti gli account",
  "chat.filterByAccount": "Filtra per account",
  "chat.filterBySource": "Filtra per sorgente",
  "chat.loading": "Caricamento conversazioni",
  "chat.serverUnreachableTitle": "Il server non è raggiungibile.",
  "chat.loadFailedTitle": "Impossibile caricare le conversazioni.",
  "chat.serverUnreachableBody":
    "Controlla che il server ppipac sia attivo e riprova.",
  "chat.noChatsTitle": "Ancora nessuna conversazione.",
  "chat.noChatsBody":
    "Collega WhatsApp, Telegram, Discord, Slack, Matrix, Instagram o Facebook. Ogni sorgente appare qui con il suo badge.",
  "chat.connectSource": "Collega una sorgente",
  "chat.nothingUnread": "Niente di non letto.",
  "chat.nothingArchived": "Niente di archiviato.",
  "chat.nothingSnoozed": "Niente di rimandato.",
  "chat.noMatches": "Nessuna conversazione corrisponde.",
  "chat.nothingUnreadBody":
    "Tutte le conversazioni di questo filtro sono state lette.",
  "chat.nothingArchivedBody":
    "Le conversazioni archiviate restano qui finché non le ripristini.",
  "chat.nothingSnoozedBody":
    "Rimanda una conversazione dai suoi dettagli per metterla qui.",
  "chat.noMatchesBody": "Qui nulla corrisponde a «{query}».",
  "chat.clearFilters": "Cancella ricerca e filtri",
  "chat.archived": "Archiviata",
  "chat.muted": "Silenziata",
  "chat.snoozedUntil": "Rimandata fino a {time}",
  "chat.unsnooze": "Annulla rinvio",
  "chat.filterStarred": "Preferite",
  "chat.nothingStarred": "Nessuna conversazione preferita.",
  "chat.nothingStarredBody":
    "Aggiungi una conversazione ai preferiti dai suoi dettagli. I preferiti sono locali a questo dispositivo.",
  "chat.clearSearch": "Cancella ricerca",
  "chat.snoozeTitle": "Rimanda conversazione",
  "chat.snoozeHint":
    "{title} esce dalla casella e torna quando è ora.",

  "composer.writeMessage": "Scrivi un messaggio",
  "composer.editMessage": "Modifica il messaggio",
  "composer.messageText": "Testo del messaggio",
  "composer.editMessageText": "Modifica il testo del messaggio",
  "composer.sendMessage": "Invia messaggio",
  "composer.saveEdit": "Salva modifica",
  "composer.cancelReply": "Annulla risposta",
  "composer.cancelEdit": "Annulla modifica",
  "composer.removeAttachment": "Rimuovi allegato",
  "composer.attachFile": "Allega foto, file o nota vocale",
  "composer.attach": "Allega",
  "composer.voiceNote": "Nota vocale",
  "composer.recordVoiceNote": "Registra un messaggio vocale",
  "composer.recording": "Registrazione",
  "composer.recordingHint": "Parla ora. Ferma per allegarlo, poi invia.",
  "composer.stopRecording": "Ferma",
  "composer.cancelRecording": "Scarta la registrazione",
  "composer.recordingUnsupported": "Questo browser non può registrare l'audio. Allega un file audio.",
  "composer.recordingEmpty": "Non è stato registrato nulla. Riprova.",
  "composer.micDenied": "L'accesso al microfono è stato negato. Consentilo nel browser e riprova.",
  "composer.recordingFailed": "Impossibile avviare il microfono.",
  "composer.sticker": "Sticker",
  "composer.poll": "Sondaggio",
  "composer.messageNotScheduled": "Il messaggio non è stato programmato. Riprova.",
  "composer.attachVoice": "Allega una nota vocale",
  "composer.sendLater": "Invia più tardi",
  "composer.editNotSaved": "La modifica non è stata salvata.",
  "composer.attachFailed":
    "L'allegato non è stato caricato. È ancora allegato; riprova.",
  "composer.messageNotSent":
    "Il messaggio non è stato inviato. Riprova.",

  "settings.title": "Impostazioni",
  "settings.lede":
    "Account, archiviazione e stato della sala di controllo di questo server.",
  "settings.account": "Account",
  "settings.storageMode": "Modalità di archiviazione",
  "settings.accountCreated": "Account creato",
  "settings.accountId": "ID account",
  "settings.sessionNote":
    "Il token di sessione vive nel sessionStorage di questa scheda e viene dimenticato alla chiusura.",
  "settings.storageAndEncryption": "Archiviazione e cifratura",
  "settings.vaultAndLock": "Cassaforte e blocco",
  "settings.sourcesAndAccounts": "Sorgenti e account",
  "settings.openSourcesPage": "Apri la pagina delle sorgenti",
  "settings.dangerZone": "Zona pericolosa",
  "settings.logoutBody":
    "Uscendo si revoca il token e si blocca la cassaforte. I messaggi restano sul server.",
  "settings.logoutTitle": "Uscire?",
  "settings.logoutDescription":
    "Revoca il token di sessione sul server e lo cancella da questa scheda.",
  "settings.logoutDetail":
    "I messaggi restano sul server e la cassaforte si blocca. Per tornare, accedi con la password e sblocca di nuovo.",
  "settings.language": "Lingua",
  "settings.languageLede":
    "Scegli la lingua per questo browser. La scelta è salvata su questo dispositivo.",
  "settings.interfaceLanguage": "Lingua dell'interfaccia",
  "settings.languageHint":
    "Le traduzioni sono mantenute dalla community. Il testo mancante appare in inglese.",

  "settings.preferences.title": "Preferenze",
  "settings.preferences.lede":
    "Impostazioni predefinite di privacy, archivio, media, messaggi e notifiche per questo account. Le modifiche vengono salvate subito sul server.",

  "settings.encryptedNote1":
    "I messaggi e i media sono cifrati a riposo con una chiave derivata dalla password della cassaforte. Il server tiene la chiave in memoria finché la cassaforte è sbloccata per poter sincronizzare con WhatsApp, e la scarta dopo il timeout di inattività o quando blocchi.",
  "settings.encryptedNote2":
    "Questa è cifratura a riposo. Finché è sbloccata, il server può leggere il contenuto per sincronizzarlo. Un sistema che tenesse il server senza accesso avrebbe bisogno di un altro progetto delle chiavi.",
  "settings.encryptedNote3":
    "Chi ruba la cassaforte può provare password deboli offline. Una password più lunga o alcune parole non correlate è più sicuro.",
  "settings.noPasswordRecovery":
    "Non c'è recupero della password. Perderla significa perdere il contenuto cifrato.",
  "settings.plainTitle": "Questo account memorizza i messaggi senza cifratura.",
  "settings.plainBody":
    "Chiunque possa leggere i file o i backup del server può leggere i tuoi messaggi e media. È stata una scelta esplicita alla registrazione, non un ripiego.",
  "settings.vaultLockedBody":
    "La cassaforte è bloccata. Lettura e invio restano non disponibili finché non la sblocchi con la password.",
  "settings.vaultUnlockedBody":
    "La cassaforte è sbloccata. Bloccare scarta subito la chiave del server; il contenuto in sospeso diventa illeggibile fino al prossimo sblocco.",
  "settings.vaultPlainBody":
    "Gli account in modalità non cifrata sono sempre sbloccati. Non c'è una chiave della cassaforte da scartare.",
  "settings.autoLockNote":
    "Dopo questi minuti di inattività la cassaforte si blocca sul server e nei client web, mobile e desktop. 0 disattiva il blocco per inattività; il pulsante di blocco blocca comunque subito.",
  "settings.legalAndSource": "Note legali e sorgente",
  "settings.legalBody":
    "Questi documenti sono modelli per chi gestisce questa istanza. Non sono consulenza legale. L'operatore deve inserire i contatti e il link al sorgente della versione esatta distribuita qui.",
  "settings.dangerTitle": "Zona pericolosa",
  "settings.dangerBody":
    "Uscire revoca il token di sessione e blocca la cassaforte. I messaggi restano sul server. L'eliminazione dell'account non è disponibile in questa build, e questa pagina non fingerà il contrario.",
  "settings.logOut": "Esci",

  "prefs.group.privacy": "Privacy",
  "prefs.group.archive": "Archivio",
  "prefs.group.media": "Media",
  "prefs.group.messaging": "Messaggistica",
  "prefs.group.notifications": "Notifiche",
  "prefs.group.system": "Sistema",

  "prefs.privacy.read_receipts": "Conferme di lettura",
  "prefs.privacy.whatsapp_read_receipts": "Invia conferme di lettura a WhatsApp",
  "prefs.privacy.typing_indicators": "Indicatori di digitazione",
  "prefs.privacy.incognito": "Modalità incognito",
  "prefs.archive.keep_deleted": "Mantieni messaggi eliminati",
  "prefs.archive.keep_view_once": "Mantieni i media a vista singola",
  "prefs.archive.confirm_reveal": "Chiedi conferma prima di rivelare",
  "prefs.media.auto_download": "Download automatico dei media",
  "prefs.media.save_to_device": "Salva media sul dispositivo",
  "prefs.messaging.send_voice_notes": "Invia messaggi vocali",
  "prefs.messaging.local_polls": "Sondaggi locali",
  "prefs.messaging.scheduler": "Pianificazione messaggi",
  "prefs.messaging.rules": "Regole dei messaggi",
  "prefs.messaging.gen_z_mode": "Modalità Gen Z",
  "prefs.notifications.mode": "Notificami per",
  "prefs.notifications.sound": "Suono delle notifiche",
  "prefs.notifications.vibration": "Vibrazione",
  "prefs.system.auto_lock_minutes": "Blocco automatico dopo",
  "prefs.system.auto_update": "Aggiornamenti automatici",
  "prefs.system.update_channel": "Canale di aggiornamento",

  "prefs.privacy.incognito.hint":
    "Le conferme di lettura e gli indicatori di digitazione restano nascosti a tutti finché non disattivi incognito.",
  "prefs.archive.keep_deleted.hint":
    "I messaggi eliminati restano nell'archivio invece di sparire.",
  "prefs.archive.keep_view_once.hint":
    "Conserva una copia dei media a vista singola dopo l'apertura.",
  "prefs.archive.confirm_reveal.hint":
    "Chiede conferma prima di rivelare un messaggio eliminato o un media a vista singola.",
  "prefs.media.auto_download.hint":
    "Se i media si scaricano automaticamente via Wi-Fi, rete mobile o mai.",
  "prefs.system.auto_lock_minutes.hint":
    "Minuti di inattività prima del blocco della cassaforte. 0 disattiva il blocco.",

  "prefs.option.never": "Mai",
  "prefs.option.wifi": "Solo Wi-Fi",
  "prefs.option.always": "Sempre",
  "prefs.option.all": "Tutto",
  "prefs.option.mentions": "Solo menzioni",
  "prefs.option.none": "Niente",
  "prefs.option.stable": "Stabile",
  "prefs.option.beta": "Beta",

  "prefs.incognitoNote":
    "Incognito è attivo, quindi le conferme di lettura e gli indicatori di digitazione sono sospesi.",
  "prefs.loading": "Caricamento delle preferenze…",
  "prefs.loadFailed": "Non è stato possibile caricare le preferenze.",
  "prefs.pendingNote":
    "Le impostazioni in grigio vengono già salvate sul tuo account, ma l’app inizierà ad applicarle dalla 0.5.0.",
  "prefs.saveFailed": "La modifica non è stata salvata. Riprova.",

  "feedback.title": "Suggerisci una traduzione migliore",
  "feedback.description":
    "Il testo attuale e il tuo suggerimento finiscono in una issue GitHub. Nulla viene inviato finché non la invii lì.",
  "feedback.key": "Chiave di traduzione",
  "feedback.suggestedPlaceholder":
    "Scrivi una formulazione migliore (facoltativo)",
  "feedback.open": "Apri issue GitHub",
  "feedback.note": "Nessuna telemetria. Il link apre solo GitHub.",

  "connections.mode": "Modalità di accesso",
  "connections.modeBot": "Bot / integrazione",
  "connections.modeUser": "Il tuo account",
  "connections.modeBotHint": "Agisce come un bot. Vede solo le chat a cui è stato aggiunto.",
  "connections.modeUserHint": "Agisce come te e vede ciò che vede il tuo account, come Beeper.",
  "connections.modeUnavailable": "Il tuo account non è ancora disponibile per questa fonte. Usa un bot o un token API.",
  "connections.unofficialWarning": "Questo usa un'API non ufficiale. Può smettere di funzionare senza preavviso e la piattaforma può limitare o bannare l'account.",
  "connections.unofficialAcknowledge": "Capisco che questo può rompersi o far bannare l'account.",
  "connections.acknowledgeRequired": "Conferma di aver capito il rischio prima di connettere.",
  "connections.login.title": "Completa l'accesso",
  "connections.login.pending": "L'account è salvato. Completa l'accesso ora, oppure annulla e riconnetti più tardi.",
  "connections.login.sendCode": "Invia codice",
  "connections.login.sendingCode": "Invio del codice…",
  "connections.login.code": "Codice di accesso",
  "connections.login.codeHint": "Inserisci il codice che Telegram ha inviato a {phone}.",
  "connections.login.verify": "Verifica",
  "connections.login.verifying": "Verifica in corso…",
  "connections.login.password": "Password della verifica in due passaggi",
  "connections.login.passwordHint": "La verifica in due passaggi è attiva. Inserisci la password di questo account.",
  "connections.login.connected": "Accesso eseguito. Il bridge si sta avviando.",
  "connections.login.failed": "Accesso non riuscito. Controlla il codice e riprova.",
  "connections.login.codeInvalid": "Il codice non è stato accettato. Riprova.",
  "connections.login.notSupported": "Questa fonte non usa un codice interattivo. Riconnettila con le credenziali corrette.",
  "connections.login.retry": "Invia un nuovo codice",
  "connections.login.cancel": "Annulla accesso",
  "connections.login.abandoned": "Account salvato. L'accesso non è stato completato; riconnettiti quando vuoi.",

  "appearance.modeLabel": "Modalità colore",
  "appearance.scheme": "Chiaro o scuro",
  "appearance.dark": "Scuro",
  "appearance.light": "Chiaro",
  "appearance.disclaimer":
    "Studi di colore di altre app desktop. ppipac non è affiliata a esse e non usa loghi, icone o marchi altrui.",
  "appearance.note.ppipac": "Verde corsa, crema e ottone. Lo stile di casa.",
  "appearance.note.whatsapp":
    "Sfondo verde petrolio, bolle verdi. Da WhatsApp Desktop.",
  "appearance.note.beeper":
    "Grigi neutri, un accento blu, righe compatte. Da Beeper Desktop.",
  "appearance.note.instagram":
    "Bianco o nero, bolle grigie e blu. Dai messaggi diretti di Instagram su desktop.",

  "settings.appearance.title": "Aspetto",
  "settings.appearance.lede":
    "Una modalità colore per tutta l'interfaccia: barra laterale, elenchi, bolle, compositore. Salvata in questo browser prima del primo disegno, quindi senza sfarfallio.",
  "settings.sound.title": "Suono",
  "settings.sound.lede":
    "ppipac può riprodurre un breve bip quando arriva un messaggio in un'altra conversazione con l'app aperta.",
  "settings.sound.toggle": "Riproduci un suono per le notifiche",
  "settings.sound.hint":
    "Le chat silenziate e «Notificami per» valgono ancora. I tuoi messaggi e la conversazione aperta restano muti.",
  "settings.sound.preview": "Prova",

  "poll.multipleChoice": "Scelta multipla",
  "poll.singleChoice": "Una scelta",
  "poll.votesOne": "{count} voto",
  "poll.votesMany": "{count} voti",
  "poll.anonymous": "Anonimo",
  "poll.closes": "Chiude {time}",
  "poll.soon": "presto",
  "poll.statusClosed": "Chiuso",
  "poll.statusExpired": "Scaduto",
  "poll.statusNative": "Sondaggio nativo",
  "poll.statusLocal": "Sondaggio locale",
  "poll.options": "Opzioni del sondaggio",
  "poll.anonymousVotes": "Voti anonimi",
  "poll.andMore": "e altri {count}",
  "poll.voted": "Hai votato. Un secondo voto non viene accettato.",
  "poll.yourVote": "Il tuo voto",
  "poll.resultsOnly": "Solo risultati",
  "poll.vote": "Vota",
  "poll.recording": "Registrazione del voto…",
  "poll.close": "Chiudi sondaggio",
  "poll.closing": "Chiusura…",
  "poll.closed": "La votazione è chiusa.",
  "poll.countsPartial": "voti da questo dispositivo",
  "poll.hintClosed":
    "Questo sondaggio è chiuso. I totali restano nella conversazione.",
  "poll.hintExpired":
    "Questo sondaggio è scaduto. I totali restano nella conversazione.",
  "poll.hintNative":
    "Questo sondaggio vive su {source}. Si vota da qui e il voto viene inviato come il tuo account collegato.",
  "poll.hintNativeReadOnly":
    "Questo sondaggio vive su {source}. Si vota lì; ppipac mostra i totali che riceve.",
  "poll.hintLocal":
    "Questo è un sondaggio locale. ppipac conta i voti sul tuo server e pubblica il risultato nella conversazione.",
  "poll.voteFailed": "Il voto non è stato registrato. Riprova.",
  "poll.closeFailed": "Il sondaggio non è stato chiuso. Riprova.",
  "poll.closeTitle": "Chiudere questo sondaggio?",
  "poll.closeDescription":
    "Non vengono accettati altri voti. I totali restano nella conversazione.",
  "poll.closeNativeNote":
    "ppipac chiede a {source} di chiudere il sondaggio dove l'API lo consente. Se la rete rifiuta, il sondaggio resta aperto.",
  "poll.closeLocalNote":
    "Il sondaggio locale si chiude e il risultato viene pubblicato nella conversazione come un messaggio normale.",

  "pollComposer.title": "Crea un sondaggio",
  "pollComposer.create": "Crea sondaggio",
  "pollComposer.creating": "Creazione del sondaggio…",
  "pollComposer.question": "Domanda",
  "pollComposer.questionHint":
    "Una frase. La vedono tutti nella conversazione.",
  "pollComposer.questionPlaceholder": "Dove ci incontriamo?",
  "pollComposer.options": "Opzioni ({count}/{max})",
  "pollComposer.option": "Opzione {number}",
  "pollComposer.removeOption": "Rimuovi opzione {number}",
  "pollComposer.addOption": "Aggiungi opzione",
  "pollComposer.limits":
    "Almeno {min}, al massimo {max}. Le opzioni duplicate vengono rifiutate.",
  "pollComposer.multiple": "Consenti più di una scelta",
  "pollComposer.multipleHint": "Ogni votante può scegliere più opzioni.",
  "pollComposer.anonymous": "Voti anonimi",
  "pollComposer.anonymousHint": "Si mostrano i totali, non i nomi.",
  "pollComposer.closes": "Chiude",
  "pollComposer.closesHint":
    "Lascia vuoto per mantenere il sondaggio aperto finché qualcuno non lo chiude.",
  "pollComposer.nativeKindDetail":
    "Il sondaggio vive su {source}. I voti passano dalla rete e vengono contati lì.",
  "pollComposer.localKindDetail":
    "Questa fonte non ha un'API per i sondaggi. ppipac salva il sondaggio sul tuo server e conta i voti lì.",
  "pollComposer.nativeNote":
    "Questo sondaggio viene creato su {source}. Si vota da qui, anche dopo l'invio.",
  "pollComposer.localNote":
    "ppipac conserva il sondaggio sul tuo server e pubblica un riepilogo leggibile nella conversazione.",
  "pollComposer.createFailed": "Il sondaggio non è stato creato.",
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

  "notifications.title": "Notifiche",
  "notifications.levelAll": "Tutti i messaggi",
  "notifications.levelMentions": "Solo menzioni",
  "notifications.levelNone": "Nessun messaggio",
  "notifications.levelAllHint": "Ogni messaggio ti invia una notifica",
  "notifications.levelMentionsHint": "Solo menzioni, @all e messaggi diretti",
  "notifications.levelNoneHint": "Silenziato — nessuna notifica né suono",
  "notifications.hint.mentionsOnlyLocal": "Salvato solo in ppipac — questa piattaforma non supporta «solo menzioni».",
  "notifications.hint.durationUnsupported": "Salvato solo in ppipac — questa piattaforma non supporta questa durata di silenziamento.",
  "notifications.hint.unsupportedBotApi": "Salvato solo in ppipac — gli account bot non possono cambiare le notifiche della piattaforma.",
  "notifications.hint.unsupportedApi": "Salvato solo in ppipac — questa piattaforma non consente di cambiare le notifiche.",
  "notifications.hint.bridgeError": "Salvato in ppipac, ma la piattaforma non l'ha applicato. Riprova quando la connessione torna attiva.",
  "notifications.hint.platformDiffers": "La piattaforma ha applicato un'impostazione diversa: {mode}.",
  "notifications.hint.generic": "Salvato solo in ppipac — la piattaforma non ha applicato questo livello di notifica.",
  "newChat.title": "Nuova chat",
  "newChat.placeholder": "Cerca persone o digita un numero",
  "newChat.recent": "Chat recenti",
  "newChat.resultsFor": "Risultati per «{query}»",
  "newChat.quickActions": "Inizia in un altro modo",
  "newChat.smsQuickAction": "Nuovo SMS per numero",
  "newChat.ppipacQuickAction": "Nuova chat ppipac",
  "newChat.ppipacRowTitle": "Nuova chat ppipac con @{username}",
  "newChat.ppipacRowSubtitle": "Stanza locale su questo server",
  "newChat.smsRowTitle": "Nuovo SMS a {phone}",
  "newChat.smsRowSubtitle": "Scrivi a questo numero",
  "newChat.searching": "Ricerca…",
  "newChat.noResultsTitle": "Nessuno trovato",
  "newChat.noResultsBody": "Nulla corrisponde a «{query}» nei tuoi account connessi.",
  "newChat.emptyTitle": "Ancora nessuna chat recente",
  "newChat.emptyBody": "Cerca un nome, @utente o numero di telefono per iniziare una chat.",
  "newChat.partial": "Non è stato possibile cercare alcuni account. I risultati potrebbero essere incompleti.",
  "newChat.actionOpen": "Apri",
  "newChat.actionCreate": "Nuova chat",
  "newChat.actionUnavailable": "Non disponibile",
  "newChat.existingOnly": "Su {source} puoi aprire solo chat esistenti.",
  "newChat.errOffline": "Sei offline. Riprova quando ti ricolleghi.",
  "newChat.errInvalid": "La richiesta non è valida. Controlla il contatto e riprova.",
  "newChat.errUnsupportedSource": "Questa sorgente non può iniziare una nuova chat.",
  "newChat.errRateLimited": "Troppi tentativi. Aspetta un momento e riprova.",
  "newChat.errNotFound": "Non siamo riusciti a trovare quel contatto.",
  "newChat.errAccountNotFound": "Quell'account non è più connesso.",
  "newChat.errAccountRequired": "Scegli quale account usare per questa sorgente.",
  "newChat.errBridgeUnavailable": "Questa sorgente non è raggiungibile in questo momento.",
  "newChat.errUnauthorized": "La sessione è terminata. Accedi di nuovo.",
  "newChat.errLocked": "La cassaforte è bloccata. Sbloccala per iniziare una chat.",
  "newChat.errForbidden": "Non hai il permesso di iniziare questa chat.",
  "newChat.errConflict": "Quel contatto è cambiato. Aggiorna e riprova.",
  "newChat.errGeneric": "Impossibile iniziare la chat. Riprova.",
  "chat.mentionsOnly": "Solo menzioni",
  "message.sendError.format": "Questa sorgente richiede una foto JPEG o un video MP4.",
  "message.sendError.upload": "Non è stato possibile caricare l'allegato.",
  "message.sendError.tooLarge": "Il file è troppo grande per essere inviato.",
  "message.sendError.unsupported": "Questa sorgente non lo supporta.",
  "message.sendError.bridgeDown": "La connessione a questa sorgente è interrotta.",
  "message.sendError.rateLimited": "Troppi tentativi. Aspetta un momento e riprova.",
  "message.sendError.session": "Questo account deve ricollegarsi.",
  "message.sendError.network": "Nessuna connessione. Riprova quando sei online.",
  "message.sendError.generic": "Il messaggio non è stato inviato.",
  "composer.pollsReadOnly": "La creazione di sondaggi non è disponibile su questa sorgente; i sondaggi esistenti restano leggibili.",
  "composer.mentionAll": "Tagga tutti",
  "composer.mentions": "Menziona qualcuno",
  "prefs.messaging.custom_emoji_palette": "Palette emoji personalizzata",
  "prefs.messaging.custom_emoji_palette.hint": "Scegli emoji di reazione rapida ed emoji aggiuntivi per il selettore.",
  "prefs.customEmoji.enabled": "Usa palette personalizzata",
  "prefs.customEmoji.quick": "Reazioni rapide",
  "prefs.customEmoji.emojis": "Emoji del selettore",
  "prefs.customEmoji.inputHint": "Separa gli emoji con spazi o virgole.",
  "prefs.customEmoji.save": "Salva palette",
};
