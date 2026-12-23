//Co-created by ai DeepSeek V4.1 Flash 1017
import type { TranslationKey } from "./en";

export const fr: Record<TranslationKey, string> = {
  "common.appTagline":
    "Une salle de contrôle pour les conversations sur votre machine.",
  "common.noCloudAccount": "Aucun compte cloud.",
  "common.noTelemetry": "Aucune télémétrie.",
  "common.yourServer": "Votre serveur.",
  "common.cancel": "Annuler",
  "common.close": "Fermer",
  "common.tryAgain": "Réessayer",
  "common.language": "Langue",
  "common.suggestBetterTranslation": "Proposer une meilleure traduction",
  "common.currentText": "Texte actuel",
  "common.suggestedTranslation": "Traduction proposée",
  "common.openGitHubIssue": "Ouvrir un ticket GitHub",
  "common.githubIssueNote":
    "Ouvre un ticket GitHub prérempli. Rien n'est envoyé avant que vous ne l'envoyiez là-bas.",

  "auth.signIn": "Se connecter",
  "auth.signInLede":
    "Utilisez le mot de passe du compte de ce serveur ppipac.",
  "auth.username": "Nom d'utilisateur",
  "auth.password": "Mot de passe",
  "auth.confirmPassword": "Confirmer le mot de passe",
  "auth.signingIn": "Connexion…",
  "auth.createAccount": "Créer un compte",
  "auth.createAccountLede":
    "Ce compte vit sur votre serveur ppipac, pas dans le cloud.",
  "auth.newHere": "Nouveau ici ?",
  "auth.alreadyHaveAccount": "Vous avez déjà un compte ?",
  "auth.registrationClosed": "Inscriptions fermées",
  "auth.registrationClosedLede":
    "Ce serveur ppipac n'accepte pas de nouveaux comptes pour le moment.",
  "auth.registrationClosedHint":
    "Les comptes existants peuvent toujours se connecter. Le propriétaire peut augmenter ou supprimer la limite dans les Réglages.",
  "auth.goToSignIn": "Aller à la connexion",
  "auth.unlock": "Déverrouiller",
  "auth.unlocking": "Déverrouillage…",
  "auth.unlockLede":
    "Le coffre de {username} est verrouillé. Déverrouillez-le pour lire et envoyer des messages.",
  "auth.vaultPin": "PIN du coffre",
  "auth.accountPassword": "Mot de passe du compte",
  "auth.pinHint":
    "Votre PIN ne quitte jamais cet appareil. Il en dérive la clé qui protège vos messages.",
  "auth.passwordHint":
    "Votre mot de passe ne quitte jamais cet appareil. Il en dérive la clé qui protège vos messages.",
  "auth.notYou": "Pas vous ? Se déconnecter",
  "auth.signOut": "Se déconnecter",
  "auth.signOutAndStartAgain": "Se déconnecter et recommencer",
  "auth.noVault":
    "Cet onglet n'a pas de coffre chiffré à déverrouiller. Reconnectez-vous pour le récupérer du serveur.",
  "auth.lockNote":
    "Le serveur ne garde la clé du coffre en mémoire que lorsqu'il est déverrouillé et l'oublie après le délai d'inactivité.",
  "auth.setupTitle": "Configurer ppipac",
  "auth.setupLede":
    "Ce serveur n'a encore aucun compte. Créez le compte propriétaire pour terminer la configuration.",
  "auth.publicDomain": "Domaine public",
  "auth.maxUsers": "Utilisateurs max.",
  "auth.maxUsersPlaceholder": "Illimité",
  "auth.ownerAccount": "Compte propriétaire",
  "auth.setupCheckFailed":
    "Impossible de vérifier si le serveur est déjà configuré. Vous pouvez quand même essayer.",
  "auth.serverSection": "Ce serveur",
  "auth.serverSectionHint":
    "Où il est joignable et combien de comptes il accepte.",
  "auth.publicDomainHint":
    "L'adresse par laquelle on atteint ce serveur. En général, celle de votre navigateur.",
  "auth.maxUsersHint":
    "Facultatif. Laissez vide ou 0 pour des comptes illimités ; le premier compte est le propriétaire et peut le modifier plus tard.",
  "auth.ownerAccountHint":
    "Utilisez un mot de passe pour vous connecter. Le coffre chiffré est protégé par le même mot de passe ; il n'y a pas de PIN séparé.",
  "auth.passwordMin": "Au moins 8 caractères.",
  "auth.finishSetupHint":
    "Si cette page indique que le serveur est déjà configuré, quelqu'un a terminé avant vous. Connectez-vous avec ce compte.",
  "auth.creatingOwnerAccount": "Création du compte propriétaire…",
  "auth.finishSetup": "Terminer la configuration",
  "auth.creatingOwner": "Création du propriétaire et du coffre…",
  "auth.creatingAccount": "Création de votre compte…",
  "auth.creatingVault": "Création de votre coffre…",
  "auth.passwordMinError":
    "Utilisez un mot de passe d'au moins 8 caractères.",
  "auth.passwordsDontMatch": "Les mots de passe ne correspondent pas.",
  "auth.usernameTaken":
    "Ce nom d'utilisateur est déjà pris sur ce serveur. Connectez-vous plutôt.",
  "auth.usernameHint":
    "3–64 caractères. Lettres, chiffres, points, tirets et traits de soulignement.",
  "auth.encryptedModeNote":
    "Les messages sont chiffrés au repos. Le mot de passe du compte déverrouille le coffre ; il n'y a pas de PIN séparé.",
  "auth.plainModeNote":
    "Ce compte stocke les messages sans chiffrement. Toute personne ayant accès aux fichiers du serveur peut les lire.",
  "auth.signInAgainVault":
    "Reconnectez-vous pour récupérer votre coffre.",
  "auth.noVaultInTab":
    "Cet onglet n'a pas de coffre à déverrouiller. Reconnectez-vous.",
  "auth.wrongPin": "Ce PIN n'a pas déverrouillé le coffre.",
  "auth.unreadableVault": "Le coffre enregistré n'a pas pu être lu.",
  "auth.serverRejectedKey":
    "Le serveur a refusé la clé déverrouillée. Vérifiez le PIN et réessayez.",
  "auth.autoUnlockFailed":
    "Compte créé, mais le coffre n'a pas été déverrouillé automatiquement. Déverrouillez-le avec le PIN.",
  "auth.lockNotConfirmed":
    "Verrouillé sur cet appareil, mais le serveur n'a pas confirmé le verrouillage. Vérifiez la connexion.",
  "auth.missingCredentials": "Saisissez votre nom d'utilisateur et votre mot de passe.",
  "auth.accountUnavailable": "Ce compte ne peut pas être ouvert pour le moment.",
  "auth.serverNoAnswer":
    "Le serveur n'a pas répondu. Vérifiez l'adresse et réessayez.",
  "auth.changeServer": "Changer l'adresse du serveur",
  "common.show": "Afficher",
  "common.hide": "Masquer",
  "auth.badCredentials":
    "Le nom d'utilisateur ou le mot de passe ne correspond pas.",
  "auth.genericError": "Cela n'a pas fonctionné. Réessayez.",
  "auth.sessionEnded": "Votre session a pris fin. Reconnectez-vous.",
  "auth.vaultLockedNotice":
    "Le coffre est verrouillé. Déverrouillez-le pour lire et envoyer des messages.",
  "auth.serverUnreachable":
    "Le serveur est injoignable. Votre dernière session est affichée ; les actions seront réessayées à son retour.",
  "auth.checkingServer": "Vérification du serveur…",
  "auth.alreadySetUp":
    "Ce serveur est déjà configuré. Redirection vers la connexion…",
  "auth.storageQuestion": "Choisissez comment ce serveur stocke les messages.",
  "auth.storageExplain":
    "Le mode chiffré protège le contenu stocké. Le mode non chiffré le stocke sans protection.",
  "auth.storageEncryptedAtRest": "Chiffré au repos",
  "auth.storageEncryptedHint":
    "Le mot de passe du compte dérive la clé sur cet appareil. Il n'y a pas de PIN séparé ni de récupération en cas d'oubli.",
  "auth.storagePlainOption": "Non chiffré",
  "auth.storagePlainHint":
    "Toute personne pouvant lire les fichiers du serveur peut lire vos messages. Rien n'est verrouillé.",
  "auth.storageHeading": "Stockage",
  "auth.encrypted": "Chiffré",
  "auth.plain": "Non chiffré",

  "nav.conversations": "Conversations",
  "nav.sources": "Sources",
  "nav.later": "Plus tard",
  "nav.settings": "Réglages",
  "nav.search": "Rechercher",
  "nav.lockNow": "Verrouiller",
  "nav.logOut": "Se déconnecter",
  "nav.saved": "Messages enregistrés",
  "nav.scheduled": "Messages programmés et rappels",

  "chat.unread": "{count} non lus",
  "chat.searchPlaceholder": "Rechercher des conversations",
  "chat.searchAllMessages": "Rechercher dans tous les messages",
  "chat.newDirect": "Nouveau message ppipac",
  "chat.directHint": "Saisissez le nom d’utilisateur d’un autre compte sur ce serveur. Les messages restent sur cette instance et sont uniquement textuels.",
  "chat.directPlaceholder": "nom d’utilisateur",
  "chat.directStart": "Ouvrir",
  "chat.directStarting": "Ouverture…",
  "chat.directFailed": "Impossible d’ouvrir la conversation.",
  "chat.filterAll": "Toutes",
  "chat.filterUnread": "Non lues",
  "chat.filterSnoozed": "Reportées",
  "chat.filterArchived": "Archivées",
  "chat.allAccounts": "Tous les comptes",
  "chat.filterByAccount": "Filtrer par compte",
  "chat.filterBySource": "Filtrer par source",
  "chat.loading": "Chargement des conversations",
  "chat.serverUnreachableTitle": "Le serveur est injoignable.",
  "chat.loadFailedTitle": "Impossible de charger les conversations.",
  "chat.serverUnreachableBody":
    "Vérifiez que le serveur ppipac est démarré, puis réessayez.",
  "chat.noChatsTitle": "Aucune conversation pour l'instant.",
  "chat.noChatsBody":
    "Connectez WhatsApp, Telegram, Discord, Slack, Matrix, Instagram ou Facebook. Chaque source apparaît ici avec son badge.",
  "chat.connectSource": "Connecter une source",
  "chat.nothingUnread": "Rien de non lu.",
  "chat.nothingArchived": "Rien d'archivé.",
  "chat.nothingSnoozed": "Rien de reporté.",
  "chat.noMatches": "Aucune conversation ne correspond.",
  "chat.nothingUnreadBody":
    "Toutes les conversations de ce filtre ont été lues.",
  "chat.nothingArchivedBody":
    "Les conversations archivées restent ici jusqu'à leur désarchivage.",
  "chat.nothingSnoozedBody":
    "Reportez une conversation depuis ses détails pour la placer ici.",
  "chat.noMatchesBody": "Rien ici ne correspond à « {query} ».",
  "chat.clearFilters": "Effacer la recherche et les filtres",
  "chat.archived": "Archivée",
  "chat.muted": "En sourdine",
  "chat.snoozedUntil": "Reportée jusqu'à {time}",
  "chat.unsnooze": "Annuler le report",
  "chat.filterStarred": "Suivies",
  "chat.nothingStarred": "Aucune conversation suivie.",
  "chat.nothingStarredBody":
    "Suivez une conversation depuis ses détails. Les favoris sont propres à cet appareil.",
  "chat.clearSearch": "Effacer la recherche",
  "chat.snoozeTitle": "Reporter la conversation",
  "chat.snoozeHint":
    "{title} quitte la boîte de réception et revient à l'échéance.",

  "composer.writeMessage": "Écrire un message",
  "composer.editMessage": "Modifier le message",
  "composer.messageText": "Texte du message",
  "composer.editMessageText": "Modifier le texte du message",
  "composer.sendMessage": "Envoyer le message",
  "composer.saveEdit": "Enregistrer la modification",
  "composer.cancelReply": "Annuler la réponse",
  "composer.cancelEdit": "Annuler la modification",
  "composer.removeAttachment": "Retirer la pièce jointe",
  "composer.attachFile": "Joindre une photo, un fichier ou un vocal",
  "composer.attach": "Joindre",
  "composer.voiceNote": "Message vocal",
  "composer.recordVoiceNote": "Enregistrer un message vocal",
  "composer.recording": "Enregistrement",
  "composer.recordingHint": "Parlez maintenant. Arrêtez pour le joindre, puis envoyez.",
  "composer.stopRecording": "Arrêter",
  "composer.cancelRecording": "Supprimer l'enregistrement",
  "composer.recordingUnsupported": "Ce navigateur ne peut pas enregistrer l'audio. Joignez un fichier audio.",
  "composer.recordingEmpty": "Rien n'a été enregistré. Réessayez.",
  "composer.micDenied": "L'accès au microphone a été refusé. Autorisez-le dans le navigateur et réessayez.",
  "composer.recordingFailed": "Le microphone n'a pas pu démarrer.",
  "composer.sticker": "Autocollant",
  "composer.poll": "Sondage",
  "composer.messageNotScheduled": "Le message n'a pas été programmé. Réessayez.",
  "composer.attachVoice": "Joindre un message vocal",
  "composer.sendLater": "Envoyer plus tard",
  "composer.editNotSaved": "La modification n'a pas été enregistrée.",
  "composer.attachFailed":
    "La pièce jointe n'a pas été envoyée. Elle reste jointe ; réessayez.",
  "composer.messageNotSent": "Le message n'a pas été envoyé. Réessayez.",

  "settings.title": "Réglages",
  "settings.lede":
    "Compte, stockage et état de la salle de contrôle de ce serveur.",
  "settings.account": "Compte",
  "settings.storageMode": "Mode de stockage",
  "settings.accountCreated": "Compte créé",
  "settings.accountId": "ID du compte",
  "settings.sessionNote":
    "Le jeton de session vit dans le sessionStorage de cet onglet et est oublié à sa fermeture.",
  "settings.storageAndEncryption": "Stockage et chiffrement",
  "settings.vaultAndLock": "Coffre et verrouillage",
  "settings.sourcesAndAccounts": "Sources et comptes",
  "settings.openSourcesPage": "Ouvrir la page des sources",
  "settings.dangerZone": "Zone sensible",
  "settings.logoutBody":
    "Se déconnecter révoque le jeton et verrouille le coffre. Les messages restent sur le serveur.",
  "settings.logoutTitle": "Se déconnecter ?",
  "settings.logoutDescription":
    "Révoque le jeton de session sur le serveur et l'efface de cet onglet.",
  "settings.logoutDetail":
    "Les messages restent sur le serveur et le coffre se verrouille. Reconnectez-vous avec votre mot de passe puis déverrouillez à nouveau.",
  "settings.language": "Langue",
  "settings.languageLede":
    "Choisissez la langue de ce navigateur. Le choix est stocké sur cet appareil.",
  "settings.interfaceLanguage": "Langue de l'interface",
  "settings.languageHint":
    "Les traductions sont maintenues par la communauté. Le texte manquant s'affiche en anglais.",

  "settings.preferences.title": "Préférences",
  "settings.preferences.lede":
    "Réglages par défaut de confidentialité, d'archivage, de médias, de messagerie et de notifications pour ce compte. Les changements sont enregistrés au fur et à mesure sur le serveur.",

  "settings.encryptedNote1":
    "Les messages et les médias sont chiffrés au repos avec une clé dérivée du mot de passe de votre coffre. Le serveur garde la clé en mémoire tant que le coffre est déverrouillé pour pouvoir synchroniser avec WhatsApp, puis la supprime après le délai d'inactivité ou lorsque vous verrouillez.",
  "settings.encryptedNote2":
    "Il s'agit d'un chiffrement au repos. Tant qu'il est déverrouillé, le serveur peut lire le contenu pour le synchroniser. Un système qui laisserait le serveur sans accès aurait besoin d'une autre conception de clés.",
  "settings.encryptedNote3":
    "Quiconque vole le coffre peut tester un mot de passe faible hors ligne. Un mot de passe plus long ou quelques mots sans rapport est plus sûr.",
  "settings.noPasswordRecovery":
    "Il n'y a pas de récupération de mot de passe. Le perdre, c'est perdre le contenu chiffré.",
  "settings.plainTitle": "Ce compte stocke les messages sans chiffrement.",
  "settings.plainBody":
    "Toute personne pouvant lire les fichiers ou les sauvegardes du serveur peut lire vos messages et médias. C'était un choix explicite à l'inscription, pas un pis-aller.",
  "settings.vaultLockedBody":
    "Le coffre est verrouillé. La lecture et l'envoi restent indisponibles jusqu'à ce que vous le déverrouilliez avec votre mot de passe.",
  "settings.vaultUnlockedBody":
    "Le coffre est déverrouillé. Le verrouillage supprime immédiatement la clé du serveur ; le contenu en attente devient illisible jusqu'au prochain déverrouillage.",
  "settings.vaultPlainBody":
    "Les comptes en mode non chiffré sont toujours déverrouillés. Il n'y a pas de clé de coffre à supprimer.",
  "settings.autoLockNote":
    "Après ce nombre de minutes sans activité, le coffre se verrouille sur le serveur et dans les clients web, mobile et bureau. 0 désactive le verrouillage d'inactivité ; le bouton de verrouillage verrouille toujours immédiatement.",
  "settings.legalAndSource": "Mentions légales et source",
  "settings.legalBody":
    "Ces documents sont des modèles pour la personne qui exploite cette instance. Ils ne constituent pas un conseil juridique. L'opérateur doit renseigner les coordonnées et le lien vers la source de la version exacte déployée ici.",
  "settings.dangerTitle": "Zone dangereuse",
  "settings.dangerBody":
    "La déconnexion révoque le jeton de session et verrouille le coffre. Les messages restent sur le serveur. La suppression du compte n'est pas disponible dans cette version, et cette page ne prétendra pas le contraire.",
  "settings.logOut": "Se déconnecter",

  "prefs.group.privacy": "Confidentialité",
  "prefs.group.archive": "Archives",
  "prefs.group.media": "Médias",
  "prefs.group.messaging": "Messagerie",
  "prefs.group.notifications": "Notifications",
  "prefs.group.system": "Système",

  "prefs.privacy.read_receipts": "Accusés de lecture",
  "prefs.privacy.whatsapp_read_receipts": "Envoyer les accusés de lecture à WhatsApp",
  "prefs.privacy.typing_indicators": "Indicateurs de saisie",
  "prefs.privacy.incognito": "Mode incognito",
  "prefs.archive.keep_deleted": "Conserver les messages supprimés",
  "prefs.archive.keep_view_once": "Conserver les vues uniques ouvertes",
  "prefs.archive.confirm_reveal": "Confirmer avant de révéler",
  "prefs.media.auto_download": "Téléchargement automatique",
  "prefs.media.save_to_device": "Enregistrer les médias sur l'appareil",
  "prefs.messaging.send_voice_notes": "Envoyer des notes vocales",
  "prefs.messaging.local_polls": "Sondages locaux",
  "prefs.messaging.scheduler": "Planification des messages",
  "prefs.messaging.rules": "Règles de messages",
  "prefs.messaging.gen_z_mode": "Mode Gen Z",
  "prefs.notifications.mode": "Me notifier pour",
  "prefs.notifications.sound": "Son des notifications",
  "prefs.notifications.vibration": "Vibration",
  "prefs.system.auto_lock_minutes": "Verrouillage auto après",
  "prefs.system.auto_update": "Mises à jour automatiques",
  "prefs.system.update_channel": "Canal de mise à jour",

  "prefs.privacy.incognito.hint":
    "Les accusés de lecture et les indicateurs de saisie restent masqués pour tout le monde jusqu'à ce que vous désactiviez incognito.",
  "prefs.archive.keep_deleted.hint":
    "Les messages supprimés restent dans les archives au lieu de disparaître.",
  "prefs.archive.keep_view_once.hint":
    "Garde une copie des médias à vue unique après leur ouverture.",
  "prefs.archive.confirm_reveal.hint":
    "Demande confirmation avant de révéler un message supprimé ou un média à vue unique.",
  "prefs.media.auto_download.hint":
    "Si les médias se téléchargent automatiquement en Wi-Fi, en données mobiles ou jamais.",
  "prefs.system.auto_lock_minutes.hint":
    "Minutes d'inactivité avant le verrouillage du coffre. 0 désactive le verrouillage.",

  "prefs.option.never": "Jamais",
  "prefs.option.wifi": "Wi-Fi uniquement",
  "prefs.option.always": "Toujours",
  "prefs.option.all": "Tout",
  "prefs.option.mentions": "Mentions seulement",
  "prefs.option.none": "Rien",
  "prefs.option.stable": "Stable",
  "prefs.option.beta": "Bêta",

  "prefs.incognitoNote":
    "Incognito est activé : les accusés de lecture et les indicateurs de saisie sont suspendus.",
  "prefs.loading": "Chargement des préférences…",
  "prefs.loadFailed": "Les préférences n'ont pas pu être chargées.",
  "prefs.pendingNote":
    "Les réglages grisés sont déjà enregistrés sur votre compte, mais l’application ne les appliquera qu’à partir de la 0.5.0.",
  "prefs.saveFailed": "Le changement n'a pas été enregistré. Réessayez.",

  "feedback.title": "Proposer une meilleure traduction",
  "feedback.description":
    "Le texte actuel et votre proposition sont inclus dans un ticket GitHub. Rien n'est envoyé avant que vous ne l'envoyiez là-bas.",
  "feedback.key": "Clé de traduction",
  "feedback.suggestedPlaceholder":
    "Écrivez une meilleure formulation (facultatif)",
  "feedback.open": "Ouvrir le ticket GitHub",
  "feedback.note": "Aucune télémétrie. Le lien ouvre seulement GitHub.",

  "connections.mode": "Mode de connexion",
  "connections.modeBot": "Bot / intégration",
  "connections.modeUser": "Votre propre compte",
  "connections.modeBotHint": "Agit comme un bot. Ne voit que les discussions auxquelles il est ajouté.",
  "connections.modeUserHint": "Agit comme vous et voit ce que voit votre compte, comme Beeper.",
  "connections.modeUnavailable": "Votre propre compte n'est pas encore disponible pour cette source. Utilisez un bot ou un jeton d'API.",
  "connections.unofficialWarning": "Cela utilise une API non officielle. Elle peut cesser de fonctionner sans préavis, et la plateforme peut limiter ou bannir le compte.",
  "connections.unofficialAcknowledge": "Je comprends que cela peut casser ou faire bannir le compte.",
  "connections.acknowledgeRequired": "Confirmez que vous comprenez le risque avant de vous connecter.",
  "connections.login.title": "Terminer la connexion",
  "connections.login.pending": "Le compte est enregistré. Terminez la connexion maintenant, ou annulez et reconnectez plus tard.",
  "connections.login.sendCode": "Envoyer le code",
  "connections.login.sendingCode": "Envoi du code…",
  "connections.login.code": "Code de connexion",
  "connections.login.codeHint": "Saisissez le code que Telegram a envoyé à {phone}.",
  "connections.login.verify": "Vérifier",
  "connections.login.verifying": "Vérification…",
  "connections.login.password": "Mot de passe de la validation en deux étapes",
  "connections.login.passwordHint": "La validation en deux étapes est activée. Saisissez le mot de passe de ce compte.",
  "connections.login.connected": "Connecté. Le pont démarre.",
  "connections.login.failed": "La connexion a échoué. Vérifiez le code et réessayez.",
  "connections.login.codeInvalid": "Le code n'a pas été accepté. Réessayez.",
  "connections.login.notSupported": "Cette source n'utilise pas de code interactif. Reconnectez-la avec les bons identifiants.",
  "connections.login.retry": "Envoyer un nouveau code",
  "connections.login.cancel": "Annuler la connexion",
  "connections.login.abandoned": "Compte enregistré. La connexion n'a pas été terminée ; reconnectez-vous quand vous voulez.",

  "appearance.modeLabel": "Mode de couleur",
  "appearance.scheme": "Clair ou sombre",
  "appearance.dark": "Sombre",
  "appearance.light": "Clair",
  "appearance.disclaimer":
    "Des études de couleur d'autres applications de bureau. ppipac n'est affilié à aucune d'elles et n'utilise ni leur logo, ni leurs icônes, ni leur marque.",
  "appearance.note.ppipac": "Vert course, crème et laiton. Le style maison.",
  "appearance.note.whatsapp":
    "Fond bleu-vert profond, bulles vertes. D'après WhatsApp Desktop.",
  "appearance.note.beeper":
    "Gris neutres, un accent bleu, lignes compactes. D'après Beeper Desktop.",
  "appearance.note.instagram":
    "Blanc ou noir, bulles grises et bleues. D'après les messages privés d'Instagram sur ordinateur.",

  "settings.appearance.title": "Apparence",
  "settings.appearance.lede":
    "Un mode de couleur pour toute l'interface : barre latérale, listes, bulles, saisie. Enregistré dans ce navigateur avant le premier rendu, donc sans clignotement.",
  "settings.sound.title": "Son",
  "settings.sound.lede":
    "ppipac peut jouer un bref bip lorsqu'un message arrive dans une autre conversation alors que l'application est ouverte.",
  "settings.sound.toggle": "Jouer un son pour les notifications",
  "settings.sound.hint":
    "Les conversations en sourdine et « Me notifier pour » s'appliquent toujours. Vos propres messages et la conversation ouverte restent silencieux.",
  "settings.sound.preview": "Écouter",

  "poll.multipleChoice": "Plusieurs réponses",
  "poll.singleChoice": "Une réponse",
  "poll.votesOne": "{count} voix",
  "poll.votesMany": "{count} voix",
  "poll.anonymous": "Anonyme",
  "poll.closes": "Ferme {time}",
  "poll.soon": "bientôt",
  "poll.statusClosed": "Fermé",
  "poll.statusExpired": "Expiré",
  "poll.statusNative": "Sondage natif",
  "poll.statusLocal": "Sondage local",
  "poll.options": "Options du sondage",
  "poll.anonymousVotes": "Votes anonymes",
  "poll.andMore": "et {count} de plus",
  "poll.voted": "Vous avez voté. Un second vote n'est pas accepté.",
  "poll.yourVote": "Votre vote",
  "poll.resultsOnly": "Résultats uniquement",
  "poll.vote": "Voter",
  "poll.recording": "Enregistrement du vote…",
  "poll.close": "Fermer le sondage",
  "poll.closing": "Fermeture…",
  "poll.closed": "Le vote est fermé.",
  "poll.countsPartial": "votes de cet appareil",
  "poll.hintClosed":
    "Ce sondage est fermé. Les totaux restent dans la conversation.",
  "poll.hintExpired":
    "Ce sondage a expiré. Les totaux restent dans la conversation.",
  "poll.hintNative":
    "Ce sondage vit sur {source}. Le vote fonctionne d'ici et est envoyé comme votre compte associé.",
  "poll.hintNativeReadOnly":
    "Ce sondage vit sur {source}. Le vote se fait là-bas ; ppipac affiche les totaux reçus.",
  "poll.hintLocal":
    "Ceci est un sondage local. ppipac compte les votes sur votre serveur et publie le résultat dans la conversation.",
  "poll.voteFailed": "Le vote n'a pas été enregistré. Réessayez.",
  "poll.closeFailed": "Le sondage n'a pas été fermé. Réessayez.",
  "poll.closeTitle": "Fermer ce sondage ?",
  "poll.closeDescription":
    "Aucun autre vote n'est accepté. Les totaux restent dans la conversation.",
  "poll.closeNativeNote":
    "ppipac demande à {source} de fermer le sondage lorsque l'API le permet. Si le réseau refuse, le sondage reste ouvert.",
  "poll.closeLocalNote":
    "Le sondage local se ferme et son résultat est publié dans la conversation comme un message normal.",

  "pollComposer.title": "Créer un sondage",
  "pollComposer.create": "Créer le sondage",
  "pollComposer.creating": "Création du sondage…",
  "pollComposer.question": "Question",
  "pollComposer.questionHint":
    "Une phrase. Tout le monde dans la conversation la voit.",
  "pollComposer.questionPlaceholder": "Où se retrouve-t-on ?",
  "pollComposer.options": "Options ({count}/{max})",
  "pollComposer.option": "Option {number}",
  "pollComposer.removeOption": "Supprimer l'option {number}",
  "pollComposer.addOption": "Ajouter une option",
  "pollComposer.limits":
    "Au moins {min}, au plus {max}. Les options en double sont refusées.",
  "pollComposer.multiple": "Autoriser plusieurs choix",
  "pollComposer.multipleHint": "Chaque votant peut choisir plusieurs options.",
  "pollComposer.anonymous": "Votes anonymes",
  "pollComposer.anonymousHint": "Les totaux sont affichés ; pas les noms.",
  "pollComposer.closes": "Ferme",
  "pollComposer.closesHint":
    "Laissez vide pour que le sondage reste ouvert jusqu'à ce que quelqu'un le ferme.",
  "pollComposer.nativeKindDetail":
    "Le sondage vit sur {source}. Les votes passent par le réseau et y sont comptés.",
  "pollComposer.localKindDetail":
    "Cette source n'a pas d'API de sondage. ppipac stocke le sondage sur votre serveur et y compte les votes.",
  "pollComposer.nativeNote":
    "Ce sondage est créé sur {source}. Le vote fonctionne d'ici, même après l'envoi.",
  "pollComposer.localNote":
    "ppipac conserve le sondage sur votre serveur et publie un résumé lisible dans la conversation.",
  "pollComposer.createFailed": "Le sondage n'a pas été créé.",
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

  "notifications.title": "Notifications",
  "notifications.levelAll": "Tous les messages",
  "notifications.levelMentions": "Mentions seulement",
  "notifications.levelNone": "Aucun message",
  "notifications.levelAllHint": "Chaque message vous notifie",
  "notifications.levelMentionsHint": "Seulement les mentions, @all et les messages directs",
  "notifications.levelNoneHint": "En sourdine — aucune notification ni son",
  "notifications.hint.mentionsOnlyLocal": "Enregistré dans ppipac uniquement — cette plateforme ne gère pas « mentions seulement ».",
  "notifications.hint.durationUnsupported": "Enregistré dans ppipac uniquement — cette plateforme ne prend pas en charge cette durée de mise en sourdine.",
  "notifications.hint.unsupportedBotApi": "Enregistré dans ppipac uniquement — les comptes bot ne peuvent pas modifier les notifications de la plateforme.",
  "notifications.hint.unsupportedApi": "Enregistré dans ppipac uniquement — cette plateforme n'autorise pas la modification des notifications.",
  "notifications.hint.bridgeError": "Enregistré dans ppipac, mais la plateforme ne l'a pas appliqué. Réessayez lorsque la connexion revient.",
  "notifications.hint.platformDiffers": "La plateforme a appliqué un autre réglage : {mode}.",
  "notifications.hint.generic": "Enregistré dans ppipac uniquement — la plateforme n'a pas appliqué ce niveau de notification.",
  "newChat.title": "Nouvelle conversation",
  "newChat.placeholder": "Rechercher des personnes ou saisir un numéro",
  "newChat.recent": "Conversations récentes",
  "newChat.resultsFor": "Résultats pour « {query} »",
  "newChat.quickActions": "Commencer autrement",
  "newChat.smsQuickAction": "Nouveau SMS par numéro",
  "newChat.ppipacQuickAction": "Nouvelle conversation ppipac",
  "newChat.ppipacRowTitle": "Nouvelle conversation ppipac avec @{username}",
  "newChat.ppipacRowSubtitle": "Salon local sur ce serveur",
  "newChat.smsRowTitle": "Nouveau SMS à {phone}",
  "newChat.smsRowSubtitle": "Écrire à ce numéro",
  "newChat.searching": "Recherche…",
  "newChat.noResultsTitle": "Personne trouvée",
  "newChat.noResultsBody": "Rien ne correspond à « {query} » dans vos comptes connectés.",
  "newChat.emptyTitle": "Aucune conversation récente",
  "newChat.emptyBody": "Recherchez un nom, @utilisateur ou numéro de téléphone pour démarrer une conversation.",
  "newChat.partial": "Certains comptes n'ont pas pu être recherchés. Les résultats peuvent être incomplets.",
  "newChat.actionOpen": "Ouvrir",
  "newChat.actionCreate": "Nouvelle conversation",
  "newChat.actionUnavailable": "Indisponible",
  "newChat.existingOnly": "Seules les conversations existantes peuvent être ouvertes sur {source}.",
  "newChat.errOffline": "Vous êtes hors ligne. Réessayez une fois connecté.",
  "newChat.errInvalid": "Cette demande n'est pas valide. Vérifiez le contact et réessayez.",
  "newChat.errUnsupportedSource": "Cette source ne peut pas démarrer une nouvelle conversation.",
  "newChat.errRateLimited": "Trop de tentatives. Attendez un moment et réessayez.",
  "newChat.errNotFound": "Nous n'avons pas trouvé ce contact.",
  "newChat.errAccountNotFound": "Ce compte n'est plus connecté.",
  "newChat.errAccountRequired": "Choisissez le compte à utiliser pour cette source.",
  "newChat.errBridgeUnavailable": "Cette source est injoignable pour le moment.",
  "newChat.errUnauthorized": "Votre session a pris fin. Reconnectez-vous.",
  "newChat.errLocked": "Le coffre est verrouillé. Déverrouillez-le pour démarrer une conversation.",
  "newChat.errForbidden": "Vous n'avez pas l'autorisation de démarrer cette conversation.",
  "newChat.errConflict": "Ce contact a changé. Actualisez et réessayez.",
  "newChat.errGeneric": "Impossible de démarrer la conversation. Réessayez.",
  "chat.mentionsOnly": "Mentions seulement",
  "message.sendError.format": "Cette source exige une photo JPEG ou une vidéo MP4.",
  "message.sendError.upload": "La pièce jointe n'a pas pu être envoyée.",
  "message.sendError.tooLarge": "Le fichier est trop volumineux pour être envoyé.",
  "message.sendError.unsupported": "Cette source ne prend pas cela en charge.",
  "message.sendError.bridgeDown": "La connexion à cette source est interrompue.",
  "message.sendError.rateLimited": "Trop de tentatives. Attendez un moment et réessayez.",
  "message.sendError.session": "Ce compte doit se reconnecter.",
  "message.sendError.network": "Aucune connexion. Réessayez lorsque vous êtes en ligne.",
  "message.sendError.generic": "Le message n'a pas pu être envoyé.",
  "composer.pollsReadOnly": "La création de sondages n'est pas disponible sur cette source ; les sondages existants restent consultables.",
  "composer.mentionAll": "Mentionner tout le monde",
  "composer.mentions": "Mentionner quelqu'un",
  "prefs.messaging.custom_emoji_palette": "Palette d'emojis personnalisée",
  "prefs.messaging.custom_emoji_palette.hint": "Choisissez des emojis de réaction rapide et des emojis supplémentaires pour le sélecteur.",
  "prefs.customEmoji.enabled": "Utiliser une palette personnalisée",
  "prefs.customEmoji.quick": "Réactions rapides",
  "prefs.customEmoji.emojis": "Emojis du sélecteur",
  "prefs.customEmoji.inputHint": "Séparez les emojis par des espaces ou des virgules.",
  "prefs.customEmoji.save": "Enregistrer la palette",
};
