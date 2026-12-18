//Co-created by ai DeepSeek V4.1 Flash 1017

/**
 * English is the source dictionary. Every other locale must provide the same
 * keys; `lib/i18n/i18n.test.ts` enforces that, so a missing translation is a
 * failing test rather than a raw key in the interface.
 */
export const en = {
  "common.appTagline": "Your messages, your server.",
  "common.noCloudAccount": "No cloud account.",
  "common.noTelemetry": "No telemetry.",
  "common.yourServer": "Your server.",
  "common.back": "Back",
  "common.cancel": "Cancel",
  "common.close": "Close",
  "common.tryAgain": "Try again",
  "common.language": "Language",
  "common.suggestBetterTranslation": "Suggest a better translation",
  "common.currentText": "Current text",
  "common.suggestedTranslation": "Suggested translation",
  "common.openGitHubIssue": "Open GitHub issue",
  "common.githubIssueNote":
    "This opens a prefilled GitHub issue. Nothing is sent until you submit it there.",

  "auth.signIn": "Sign in",
  "auth.signInLede": "Your password for this server.",
  "auth.username": "Username",
  "auth.password": "Password",
  "auth.confirmPassword": "Confirm password",
  "auth.signingIn": "Signing in…",
  "auth.createAccount": "Create an account",
  "auth.createAccountLede": "Lives only on your server.",
  "auth.newHere": "New here?",
  "auth.alreadyHaveAccount": "Already have an account?",
  "auth.registrationClosed": "Registration closed",
  "auth.registrationClosedLede":
    "This ppipac server is not accepting new accounts right now.",
  "auth.registrationClosedHint":
    "Existing accounts can still sign in. The owner can raise the limit from Settings.",
  "auth.goToSignIn": "Go to sign in",
  "auth.unlock": "Unlock",
  "auth.unlocking": "Unlocking…",
  "auth.unlockLede": "Unlock {username} to read messages.",
  "auth.vaultPin": "Vault PIN",
  "auth.accountPassword": "Account password",
  "auth.pinHint":
    "The PIN stays on this device and derives the key.",
  "auth.passwordHint":
    "The password stays on this device and derives the key.",
  "auth.notYou": "Not you? Sign out",
  "auth.signOut": "Sign out",
  "auth.signOutAndStartAgain": "Sign out and start again",
  "auth.noVault": "No vault in this tab. Sign in again.",
  "auth.lockNote": "The server drops the key after the idle timeout.",
  "auth.setupTitle": "Set up ppipac",
  "auth.setupLede":
    "This server has no accounts yet. Create the owner account to finish setting it up.",
  "auth.publicDomain": "Public domain",
  "auth.maxUsers": "Max users",
  "auth.ownerAccount": "Owner account",
  "auth.setupCheckFailed":
    "The server could not be reached to check whether it is already set up. You can still try.",
  "auth.serverSection": "This server",
  "auth.serverSectionHint":
    "Where people reach it, and how many accounts it accepts.",
  "auth.publicDomainHint":
    "The address people use to reach this server. Usually the address in your browser.",
  "auth.maxUsersHint":
    "The first account is the owner and can raise this limit later.",
  "auth.ownerAccountHint":
    "Use a password for signing in. The encrypted vault is wrapped with the same password, so there is no separate PIN.",
  "auth.passwordMin": "At least 8 characters.",
  "auth.finishSetupHint":
    "If this page says the server is already set up, someone finished setup first. Sign in with that account instead.",
  "auth.creatingOwnerAccount": "Creating the owner account…",
  "auth.finishSetup": "Finish setup",
  "auth.creatingOwner": "Creating the owner and vault…",
  "auth.creatingAccount": "Creating your account…",
  "auth.creatingVault": "Creating your vault…",
  "auth.passwordMinError": "Use a password of at least 8 characters.",
  "auth.passwordsDontMatch": "The passwords do not match.",
  "auth.usernameHint":
    "3–64 characters. Letters, numbers, dots, dashes, and underscores.",
  "auth.encryptedModeNote":
    "Messages are encrypted at rest. Your account password unlocks the vault; there is no separate PIN.",
  "auth.plainModeNote":
    "This account stores messages without encryption. Anyone with access to the server files can read them.",
  "auth.signInAgainVault": "Sign in again to fetch your vault.",
  "auth.noVaultInTab": "This tab has no vault to unlock. Sign in again.",
  "auth.wrongPin": "That PIN did not unlock the vault.",
  "auth.unreadableVault": "The stored vault could not be read.",
  "auth.serverRejectedKey":
    "The server rejected the unlocked key. Check the PIN and try again.",
  "auth.autoUnlockFailed":
    "Account created, but the vault was not unlocked automatically. Unlock with your PIN.",
  "auth.lockNotConfirmed":
    "Locked on this device, but the server did not confirm the lock. Check the connection.",
  "auth.missingCredentials": "Enter username and password.",
  "auth.accountUnavailable": "This account cannot be opened.",
  "auth.serverNoAnswer": "No answer. Check the address.",
  "auth.changeServer": "Server address",
  "common.show": "Show",
  "common.hide": "Hide",
  "auth.badCredentials": "Wrong username or password.",
  "auth.genericError": "That did not work. Try again.",
  "auth.sessionEnded": "Your session ended. Sign in again.",
  "auth.vaultLockedNotice": "Locked. Unlock to read messages.",
  "auth.serverUnreachable": "Server unreachable. Showing the last session.",
  "auth.checkingServer": "Checking server…",
  "auth.alreadySetUp": "Already set up. Opening sign in…",
  "auth.storageQuestion": "Choose how this server stores messages.",
  "auth.storageExplain":
    "Encrypted mode protects stored content. Plain mode stores it unencrypted.",
  "auth.storageEncryptedAtRest": "Encrypted at rest",
  "auth.storageEncryptedHint":
    "Your account password derives the key on this device. There is no separate PIN and no recovery if you forget it.",
  "auth.storagePlainOption": "Plain, unencrypted",
  "auth.storagePlainHint":
    "Anyone who can read the server files can read your messages. Nothing is locked.",
  "auth.storageHeading": "Storage",
  "auth.encrypted": "Encrypted",
  "auth.plain": "Plain",

  "nav.conversations": "Conversations",
  "nav.sources": "Sources",
  "nav.later": "Later",
  "nav.settings": "Settings",
  "nav.search": "Search",
  "nav.lockNow": "Lock now",
  "nav.logOut": "Log out",
  "nav.saved": "Saved messages",
  "nav.scheduled": "Scheduled messages and reminders",

  "chat.unread": "{count} unread",
  "chat.searchPlaceholder": "Search conversations",
  "chat.searchAllMessages": "Search all messages",
  "chat.newDirect": "New ppipac message",
  "chat.directHint": "Username on this server. Text only.",
  "chat.directPlaceholder": "username",
  "chat.directStart": "Open",
  "chat.directStarting": "Opening…",
  "chat.directFailed": "Conversation could not be opened.",
  "chat.filterAll": "All",
  "chat.filterUnread": "Unread",
  "chat.filterSnoozed": "Snoozed",
  "chat.filterArchived": "Archived",
  "chat.allAccounts": "All accounts",
  "chat.filterByAccount": "Filter by account",
  "chat.filterBySource": "Filter by source",
  "chat.loading": "Loading conversations",
  "chat.serverUnreachableTitle": "The server cannot be reached.",
  "chat.loadFailedTitle": "Conversations could not load.",
  "chat.serverUnreachableBody":
    "Check that the ppipac server is running, then try again.",
  "chat.noChatsTitle": "No conversations yet.",
  "chat.noChatsBody":
    "Add apps to see conversations here.",
  "chat.connectSource": "Add apps",
  "chat.sourceConnected": "Connected",
  "chat.sourceOff": "Off",
  "chat.nothingUnread": "Nothing unread.",
  "chat.nothingArchived": "Nothing archived.",
  "chat.nothingSnoozed": "Nothing snoozed.",
  "chat.noMatches": "No conversations match.",
  "chat.nothingUnreadBody":
    "Every conversation in this filter has been read.",
  "chat.nothingArchivedBody":
    "Archived conversations stay here until you unarchive them.",
  "chat.nothingSnoozedBody":
    "Snooze a conversation from its details to park it here.",
  "chat.noMatchesBody": "Nothing here matches “{query}”.",
  "chat.clearFilters": "Clear search and filters",
  "chat.archived": "Archived",
  "chat.muted": "Muted",
  "chat.snoozedUntil": "Snoozed until {time}",
  "chat.unsnooze": "Unsnooze",
  "chat.filterStarred": "Starred",
  "chat.nothingStarred": "No starred conversations.",
  "chat.nothingStarredBody":
    "Star a conversation from its details. Stars are local to this device.",
  "chat.clearSearch": "Clear search",
  "chat.snoozeTitle": "Snooze conversation",
  "chat.snoozeHint": "{title} leaves the inbox and returns when due.",

  "composer.writeMessage": "Write a message",
  "composer.caption": "Add a caption",
  "compose.open": "Open the action menu",
  "compose.close": "Close the action menu",
  "composer.editMessage": "Edit the message",
  "composer.messageText": "Message text",
  "composer.editMessageText": "Edit message text",
  "composer.sendMessage": "Send message",
  "composer.saveEdit": "Save edit",
  "composer.cancelReply": "Cancel reply",
  "composer.cancelEdit": "Cancel editing",
  "composer.removeAttachment": "Remove attachment",
  "composer.attachFile": "Attach a photo, file or voice note",
  "composer.attach": "Attach",
  "composer.voiceNote": "Voice note",
  "composer.recording": "Recording",
  "composer.stopRecording": "Stop",
  "composer.cancelRecording": "Discard the recording",
  "composer.recordingFailed": "The microphone could not be started.",
  "composer.micDenied": "Microphone access was denied. Allow it in the system settings and try again.",
  "composer.audioFile": "Audio file",
  "composer.sticker": "Sticker",
  "composer.poll": "Poll",
  "composer.messageNotScheduled": "The message was not scheduled. Try again.",
  "composer.attachVoice": "Attach a voice note",
  "composer.sendLater": "Send later",
  "composer.editNotSaved": "The edit was not saved.",
  "composer.attachFailed":
    "The attachment did not upload. It is still attached; try again.",
  "composer.messageNotSent": "The message was not sent. Try again.",

  "settings.title": "Settings",
  "settings.lede":
    "Account, storage, and control room state for this server.",
  "settings.account": "Account",
  "settings.storageMode": "Storage mode",
  "settings.accountCreated": "Account created",
  "settings.accountId": "Account id",
  "settings.sessionNote":
    "The session token lives in this tab's sessionStorage and is forgotten when the tab closes.",
  "settings.storageAndEncryption": "Storage and encryption",
  "settings.vaultAndLock": "Vault and lock behavior",
  "settings.sourcesAndAccounts": "Sources and accounts",
  "settings.openSourcesPage": "Open the sources page",
  "settings.dangerZone": "Danger zone",
  "settings.logoutBody":
    "Logging out revokes the session token and locks the vault. Messages stay on the server.",
  "settings.logoutTitle": "Log out?",
  "settings.logoutDescription":
    "This revokes the session token on the server and clears it from this tab.",
  "settings.logoutDetail":
    "Messages stay on the server and the vault locks. Sign in with your password and unlock again to return.",
  "settings.language": "Language",
  "settings.languageLede":
    "Choose the language for this browser. The choice is stored on this device.",
  "settings.interfaceLanguage": "Interface language",
  "settings.languageHint":
    "Translations are community-maintained. Missing text falls back to English.",

  "settings.encryptedNote1":
    "Messages and media are encrypted at rest with a key derived from your vault password. The server holds the key in memory while the vault is unlocked so it can sync with WhatsApp, and drops it after the idle timeout or when you lock.",
  "settings.encryptedNote2":
    "This is encryption at rest. While unlocked, the server can read message content to sync it. A system that kept the server locked out would need a different key design.",
  "settings.encryptedNote3":
    "Anyone who steals the vault can guess a weak password offline. A longer password or a few unrelated words is safer.",
  "settings.noPasswordRecovery":
    "There is no password recovery. Losing the password loses the encrypted content.",
  "settings.plainTitle":
    "This account stores messages without encryption.",
  "settings.plainBody":
    "Anyone who can read the server files or backups can read your messages and media. This was an explicit choice at registration; it is not a fallback.",
  "settings.vaultLockedBody":
    "The vault is locked. Read and send remain unavailable until you unlock with your password.",
  "settings.vaultUnlockedBody":
    "The vault is unlocked. Locking drops the server's key immediately; pending content becomes unreadable until the next unlock.",
  "settings.vaultPlainBody":
    "Plain-mode accounts are always unlocked. There is no vault key to drop.",
  "settings.autoLockNote":
    "After this many minutes without activity the vault locks on the server and in the web, mobile and desktop clients. 0 turns the idle lock off; the lock button still locks immediately.",
  "settings.legalAndSource": "Legal and source",
  "settings.legalBody":
    "These documents are templates for the person running this instance. They are not legal advice. The operator must fill in the contact details and the source link for the exact version deployed here.",
  "settings.dangerTitle": "Danger zone",
  "settings.dangerBody":
    "Logging out revokes the session token and locks the vault. Messages stay on the server. Account deletion is not available in this build, and this page will not pretend otherwise.",
  "settings.logOut": "Log out",

  "settings.preferences.title": "Preferences",
  "settings.preferences.lede":
    "Synced to your account on this server. Changes save as you make them.",
  "settings.preferences.saveFailed": "That change was not saved. Try again.",

  "prefs.group.privacy": "Privacy",
  "prefs.group.archive": "Archive",
  "prefs.group.media": "Media",
  "prefs.group.messaging": "Messaging",
  "prefs.group.notifications": "Notifications",
  "prefs.group.system": "System",
  "prefs.incognitoGating": "Paused while incognito is on.",
  "prefs.pendingNote":
    "Greyed-out settings are already saved to your account; the app starts applying them in 0.5.0.",
  "prefs.option.never": "Never",
  "prefs.option.wifi": "Wi-Fi only",
  "prefs.option.always": "Always",
  "prefs.option.all": "All messages",
  "prefs.option.mentions": "Mentions only",
  "prefs.option.none": "None",
  "prefs.option.stable": "Stable",
  "prefs.option.beta": "Beta",
  "prefs.privacy.read_receipts": "Read receipts",
  "prefs.privacy.whatsapp_read_receipts": "Send read receipts to WhatsApp",
  "prefs.privacy.whatsapp_read_receipts.hint":
    "When off, reading in ppipac never marks messages read on WhatsApp.",
  "prefs.privacy.typing_indicators": "Typing indicators",
  "prefs.privacy.incognito": "Incognito",
  "prefs.privacy.incognito.hint":
    "Pauses read receipts and typing indicators everywhere while this is on.",
  "prefs.archive.keep_deleted": "Keep deleted messages",
  "prefs.archive.keep_deleted.hint":
    "Deleted messages stay in the archive until you remove them.",
  "prefs.archive.keep_view_once": "Keep opened view-once media",
  "prefs.archive.keep_view_once.hint":
    "Opened view-once media stays saved on this server.",
  "prefs.archive.confirm_reveal": "Confirm before revealing",
  "prefs.archive.confirm_reveal.hint":
    "Asks before revealing a deleted message or view-once media.",
  "prefs.media.auto_download": "Auto-download",
  "prefs.media.auto_download.hint":
    "Wi-Fi only downloads on unmetered networks. Always uses mobile data too.",
  "prefs.media.save_to_device": "Save to device",
  "prefs.messaging.send_voice_notes": "Send voice notes",
  "prefs.messaging.local_polls": "Create local polls",
  "prefs.messaging.scheduler": "Scheduled messages",
  "prefs.messaging.rules": "Automation rules",
  "prefs.messaging.gen_z_mode": "Gen Z mode",
  "prefs.notifications.mode": "Notification level",
  "prefs.notifications.sound": "Sound",
  "prefs.notifications.vibration": "Vibration",
  "prefs.system.auto_lock_minutes": "Auto-lock after",
  "prefs.system.auto_lock_minutes.hint":
    "Minutes of inactivity before the vault locks. 0 disables the idle lock.",
  "prefs.system.auto_update": "Automatic updates",
  "prefs.system.update_channel": "Update channel",

  "feedback.title": "Suggest a better translation",
  "feedback.description":
    "The current text and your suggestion go into a GitHub issue. Nothing is sent until you submit it there.",
  "feedback.key": "Translation key",
  "feedback.suggestedPlaceholder": "Write a better wording (optional)",
  "feedback.open": "Open GitHub issue",
  "feedback.note": "No telemetry. The link only opens GitHub.",

  "connections.mode": "Mode",
  "connections.modeBot": "Bot",
  "connections.modeUser": "Your account",
  "connections.modeBotHint": "Only chats it is added to.",
  "connections.modeUserHint": "Sees what your account sees.",
  "connections.modeUnavailable": "Your account is not supported here yet.",
  "connections.unofficialWarning": "Unofficial API: can break or get the account banned.",
  "connections.unofficialAcknowledge": "I understand the ban risk.",
  "connections.acknowledgeRequired": "Confirm the risk first.",
  "connections.login.title": "Finish sign-in",
  "connections.login.pending": "Account saved. Finish sign-in.",
  "connections.login.continue": "Continue",
  "connections.login.sendCode": "Send code",
  "connections.login.sendingCode": "Sending…",
  "connections.login.code": "Enter the code:",
  "connections.login.codeHint": "Telegram sent it to {phone}.",
  "connections.login.mfaApp": "Enter the code from your authenticator app (Google Authenticator, Aegis, …).",
  "connections.login.mfaSms": "The code was sent to your phone by SMS.",
  "connections.login.mfaSmsTo": "The code was sent to {destination}.",
  "connections.login.mfaEmail": "The code was sent to your email.",
  "connections.login.mfaEmailTo": "The code was sent to {destination}.",
  "connections.login.mfaBackup": "Enter a backup code.",
  "connections.login.mfaSecurityKey": "Confirm sign-in with your security key.",
  "connections.login.verify": "Verify",
  "connections.login.verifying": "Verifying…",
  "connections.login.password": "Enter the 2FA password:",
  "connections.login.passwordHint": "Two-step verification is on.",
  "connections.login.connected": "Signed in.",
  "connections.login.failed": "Sign-in failed.",
  "connections.login.codeInvalid": "Wrong code. Try again.",
  "connections.login.notSupported": "This source has no interactive code.",
  "connections.login.retry": "Send a new code",
  "connections.login.cancel": "Cancel",
  "connections.login.abandoned": "Account saved. Sign-in not finished.",

  "setup.lede": "Messages stay on your server.",
  "setup.server": "Server address",
  "setup.serverHint": "The address your phone can reach.",
  "setup.address": "Address",
  "setup.continue": "Continue",
  "setup.test": "Test",
  "setup.reachable": "Connected (v{version}).",
  "setup.switchWarning": "Saving another server signs you out of {username}.",
  "setup.advanced": "Advanced",
  "setup.hideAdvanced": "Hide advanced",
  "setup.advancedHint": "Home: LAN address. Away: Tailscale or VPN. Public: HTTPS.",
  "setup.emulatorHint": "Android emulator: http://10.0.2.2:8080",
  "setup.footer": "Stored on this device only.",
  "setup.invalid": "Invalid address.",
  "setup.saveFailed": "Address not saved.",
} as const;

export type TranslationKey = keyof typeof en;
