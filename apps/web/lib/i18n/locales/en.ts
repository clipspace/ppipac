//Co-created by ai DeepSeek V4.1 Flash 1017

/**
 * English is the source dictionary. Every other locale must provide the same
 * keys; `lib/i18n/i18n.test.ts` enforces that, so a missing translation is a
 * failing test rather than a raw key in the interface.
 */
export const en = {
  "common.appTagline": "A control room for conversations on your machine.",
  "common.noCloudAccount": "No cloud account.",
  "common.noTelemetry": "No telemetry.",
  "common.yourServer": "Your server.",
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
  "auth.signInLede": "Use the account password for this ppipac server.",
  "auth.username": "Username",
  "auth.password": "Password",
  "auth.confirmPassword": "Confirm password",
  "auth.signingIn": "Signing in…",
  "auth.createAccount": "Create an account",
  "auth.createAccountLede":
    "This account lives on your ppipac server, not in a cloud service.",
  "auth.newHere": "New here?",
  "auth.alreadyHaveAccount": "Already have an account?",
  "auth.registrationClosed": "Registration closed",
  "auth.registrationClosedLede":
    "This ppipac server is not accepting new accounts right now.",
  "auth.registrationClosedHint":
    "Existing accounts can still sign in. The owner can raise or remove the limit from Settings.",
  "auth.goToSignIn": "Go to sign in",
  "auth.unlock": "Unlock",
  "auth.unlocking": "Unlocking…",
  "auth.unlockLede":
    "The vault for {username} is locked. Unlock to read and send messages.",
  "auth.vaultPin": "Vault PIN",
  "auth.accountPassword": "Account password",
  "auth.pinHint":
    "Your PIN never leaves this device. It derives the key that protects your messages.",
  "auth.passwordHint":
    "Your account password never leaves this device. It derives the key that protects your messages.",
  "auth.notYou": "Not you? Sign out",
  "auth.signOut": "Sign out",
  "auth.signOutAndStartAgain": "Sign out and start again",
  "auth.noVault":
    "This tab has no encrypted vault to unlock. Sign in again to fetch it from the server.",
  "auth.lockNote":
    "The server keeps the vault key in memory only while unlocked and drops it after the idle timeout.",
  "auth.setupTitle": "Set up ppipac",
  "auth.setupLede":
    "This server has no accounts yet. Create the owner account to finish setting it up.",
  "auth.publicDomain": "Public domain",
  "auth.maxUsers": "Max users",
  "auth.maxUsersPlaceholder": "Unlimited",
  "auth.ownerAccount": "Owner account",
  "auth.setupCheckFailed":
    "The server could not be reached to check whether it is already set up. You can still try.",
  "auth.serverSection": "This server",
  "auth.serverSectionHint":
    "Where people reach it, and how many accounts it accepts.",
  "auth.publicDomainHint":
    "The address people use to reach this server. Usually the address in your browser.",
  "auth.maxUsersHint":
    "Optional. Leave empty or 0 for unlimited accounts; the first account is the owner and can change this later.",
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
  "auth.usernameTaken":
    "That username is already taken on this server. Sign in instead.",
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
  "auth.missingCredentials": "Enter your username and password.",
  "auth.accountUnavailable": "That account cannot be opened right now.",
  "auth.serverNoAnswer":
    "The server did not answer. Check the address and try again.",
  "auth.changeServer": "Change server address",
  "common.show": "Show",
  "common.hide": "Hide",
  "auth.badCredentials": "The username or password did not match.",
  "auth.genericError": "That did not work. Try again.",
  "auth.sessionEnded": "Your session ended. Sign in again.",
  "auth.vaultLockedNotice":
    "The vault is locked. Unlock to read and send messages.",
  "auth.serverUnreachable":
    "The server cannot be reached. Showing your last session; actions will retry when it is back.",
  "auth.checkingServer": "Checking this server…",
  "auth.alreadySetUp":
    "This server is already set up. Taking you to sign in…",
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
  "chat.directHint": "Enter the username of another account on this server. Messages stay on this instance and are text only.",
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
    "Connect WhatsApp, Telegram, Discord, Slack, Matrix, Instagram, or Facebook. Each source appears here with its own badge.",
  "chat.connectSource": "Connect a source",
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
  "composer.recordVoiceNote": "Record a voice note",
  "composer.recording": "Recording",
  "composer.recordingHint": "Speak now. Stop to attach it, then send.",
  "composer.stopRecording": "Stop",
  "composer.cancelRecording": "Discard the recording",
  "composer.recordingUnsupported": "This browser cannot record audio. Attach an audio file instead.",
  "composer.recordingEmpty": "Nothing was recorded. Try again.",
  "composer.micDenied": "Microphone access was denied. Allow it in the browser and try again.",
  "composer.recordingFailed": "The microphone could not be started.",
  "composer.sticker": "Sticker",
  "composer.poll": "Poll",
  "composer.messageNotScheduled": "The message was not scheduled. Try again.",
  "composer.attachVoice": "Attach a voice note",
  "composer.sendLater": "Send later",
  "composer.editNotSaved": "The edit was not saved.",
  "composer.attachFailed":
    "The attachment did not upload. It is still attached; try again.",
  "composer.messageNotSent": "The message was not sent. Try again.",

  "secret.title": "Password",
  "secret.pwRow": "Change password",
  "secret.pinRow": "Change vault PIN",
  "secret.curPw": "Current password",
  "secret.newPw": "New password",
  "secret.curPin": "Current PIN",
  "secret.newPin": "New PIN",
  "secret.repeat": "Repeat the new one",
  "secret.mismatch": "The two entries do not match.",
  "secret.tooShort": "Use at least {min} characters.",
  "secret.wrong": "The current one is wrong.",
  "secret.done": "Changed.",
  "secret.others": "Your other devices will be signed out.",
  "secret.forget": "If you forget it, your messages cannot be recovered.",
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

  "settings.preferences.title": "Preferences",
  "settings.preferences.lede":
    "Privacy, archive, media, messaging, and notification defaults for this account. Changes save to the server as you make them.",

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

  "prefs.group.privacy": "Privacy",
  "prefs.group.archive": "Archive",
  "prefs.group.media": "Media",
  "prefs.group.messaging": "Messaging",
  "prefs.group.notifications": "Notifications",
  "prefs.group.system": "System",

  "prefs.privacy.read_receipts": "Read receipts",
  "prefs.privacy.whatsapp_read_receipts": "Send read receipts to WhatsApp",
  "prefs.privacy.typing_indicators": "Typing indicators",
  "prefs.privacy.incognito": "Incognito mode",
  "prefs.archive.keep_deleted": "Keep deleted messages",
  "prefs.archive.keep_view_once": "Keep opened view-once",
  "prefs.archive.confirm_reveal": "Confirm before revealing",
  "prefs.media.auto_download": "Auto-download media",
  "prefs.media.save_to_device": "Save media to device",
  "prefs.messaging.send_voice_notes": "Send voice notes",
  "prefs.messaging.local_polls": "Local polls",
  "prefs.messaging.scheduler": "Message scheduler",
  "prefs.messaging.rules": "Message rules",
  "prefs.messaging.gen_z_mode": "Gen Z mode",
  "prefs.notifications.mode": "Notify me about",
  "prefs.notifications.sound": "Notification sound",
  "prefs.notifications.vibration": "Vibration",
  "prefs.system.auto_lock_minutes": "Auto-lock after",
  "prefs.system.auto_update": "Automatic updates",
  "prefs.system.update_channel": "Update channel",

  "prefs.privacy.incognito.hint":
    "Read receipts and typing indicators stay off for everyone until incognito is turned off.",
  "prefs.archive.keep_deleted.hint":
    "Deleted messages stay in the archive instead of disappearing.",
  "prefs.archive.keep_view_once.hint":
    "Keeps a copy of view-once media after it has been opened.",
  "prefs.archive.confirm_reveal.hint":
    "Asks before a deleted message or view-once media is revealed.",
  "prefs.media.auto_download.hint":
    "Whether media downloads automatically over Wi-Fi, mobile data, or never.",
  "prefs.system.auto_lock_minutes.hint":
    "Minutes without activity before the vault locks. 0 disables auto-lock.",

  "prefs.option.never": "Never",
  "prefs.option.wifi": "Wi-Fi only",
  "prefs.option.always": "Always",
  "prefs.option.all": "Everything",
  "prefs.option.mentions": "Mentions only",
  "prefs.option.none": "Nothing",
  "prefs.option.stable": "Stable",
  "prefs.option.beta": "Beta",

  "prefs.incognitoNote":
    "Incognito is on, so read receipts and typing indicators are paused.",
  "prefs.loading": "Loading preferences…",
  "prefs.loadFailed": "Preferences could not be loaded.",
  "prefs.pendingNote":
    "Greyed-out settings are already saved to your account; the app starts applying them in 0.5.0.",
  "prefs.saveFailed": "That change was not saved. Try again.",

  "feedback.title": "Suggest a better translation",
  "feedback.description":
    "The current text and your suggestion go into a GitHub issue. Nothing is sent until you submit it there.",
  "feedback.key": "Translation key",
  "feedback.suggestedPlaceholder": "Write a better wording (optional)",
  "feedback.open": "Open GitHub issue",
  "feedback.note": "No telemetry. The link only opens GitHub.",

  "connections.experimental": "Experimental",
  "connections.mode": "Sign-in mode",
  "connections.modeBot": "Bot / integration",
  "connections.modeUser": "Your own account",
  "connections.modeBotHint": "Acts as a bot. Only chats it is added to are visible.",
  "connections.modeUserHint": "Acts as you and sees what your account sees, like Beeper.",
  "connections.modeUnavailable": "Your own account is not available for this source yet. Use a bot or API token.",
  "connections.unofficialWarning": "This uses an unofficial API. It can break without notice, and the platform can limit or ban the account.",
  "connections.unofficialAcknowledge": "I understand this can break or get the account banned.",
  "connections.acknowledgeRequired": "Confirm that you understand the risk before connecting.",
  "connections.login.title": "Finish sign-in",
  "connections.login.pending": "The account is saved. Finish sign-in now, or cancel and reconnect later.",
  "connections.login.sendCode": "Send code",
  "connections.login.sendingCode": "Sending code…",
  "connections.login.code": "Login code",
  "connections.login.codeHint": "Enter the code Telegram sent to {phone}.",
  "connections.login.verify": "Verify",
  "connections.login.verifying": "Verifying…",
  "connections.login.password": "Two-step password",
  "connections.login.passwordHint": "Two-step verification is on. Enter this account's password.",
  "connections.login.connected": "Signed in. The bridge is starting.",
  "connections.login.failed": "Sign-in failed. Check the code and try again.",
  "connections.login.codeInvalid": "That code was not accepted. Try again.",
  "connections.login.notSupported": "This source does not use an interactive code. Connect it again with the right credentials.",
  "connections.login.retry": "Send a new code",
  "connections.login.cancel": "Cancel sign-in",
  "connections.login.abandoned": "Account saved. Sign-in was not finished; reconnect when you are ready.",
  "appearance.modeLabel": "Colour mode",
  "appearance.scheme": "Light or dark",
  "appearance.schemeLabel": "Colour scheme",
  "appearance.schemeSystem": "System",
  "appearance.schemeLight": "Light",
  "appearance.schemeDark": "Dark",
  "appearance.schemeFollows": "Follows the system theme (now {scheme}).",
  "appearance.dark": "Dark",
  "appearance.light": "Light",
  "appearance.disclaimer":
    "Colour studies of other desktop apps. ppipac is not affiliated with them and uses no logo, icon or wordmark of theirs.",
  "appearance.note.yord":
    "Black studio canvas, dark cards, hot pink accent. The YORD look.",
  "appearance.note.ppipac": "Racing green, cream and brass. The house look.",
  "appearance.note.whatsapp":
    "Deep teal canvas, green bubbles. From WhatsApp Desktop.",
  "appearance.note.beeper":
    "Neutral greys, one blue accent, compact rows. From Beeper Desktop.",
  "appearance.note.instagram":
    "White or black, grey and blue bubbles. From Instagram's desktop DMs.",
  "appearance.paletteLabel": "Colour palette",
  "appearance.paletteHint":
    "Repaints ppipac only; other looks keep their own colours.",
  "appearance.paletteOwnColours": "This look brings its own colours.",
  "appearance.paletteHouse": "Use house colours",
  "appearance.palette.graphite": "Graphite",
  "appearance.palette.moss": "Moss",
  "appearance.palette.cobalt": "Cobalt",
  "appearance.palette.violet": "Violet",
  "appearance.palette.clay": "Clay",
  "appearance.palette.custom": "Custom",
  "appearance.customPaletteTitle": "Custom palette",
  "appearance.customPaletteBody":
    "Start from one of the five, then pick four colours. Bubbles, links, timestamps and badges are derived so the text stays readable.",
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
  "appearance.wallpaperOwnBackground":
    "YORD paints its own background; wallpaper is paused while it is active.",
  "appearance.wallpaperChoose": "Choose image",
  "appearance.wallpaperChange": "Change image",
  "appearance.wallpaperRemove": "Remove wallpaper",
  "appearance.wallpaperTooLarge":
    "That image is too large to store in this browser (max 2 MB).",
  "appearance.wallpaperTypeError": "Choose an image file.",
  "appearance.wallpaperReadFailed": "The image could not be read.",
  "appearance.avatarShape": "Avatar shape",
  "appearance.avatarCircle": "Circle",
  "appearance.avatarRounded": "Rounded",
  "appearance.avatarSquare": "Square",
  "appearance.avatarShapeHint":
    "Every profile photo follows it; circles by default.",
  "appearance.emojiOnlyBackground": "Background for emoji-only messages",
  "appearance.emojiOnlyBackgroundHint":
    "Off keeps a bubble behind every emoji.",

  "settings.appearance.title": "Appearance",
  "settings.appearance.lede":
    "A colour mode for the whole shell — sidebar, lists, bubbles, composer. Saved in this browser before the first paint, so there is no flash.",
  "settings.sound.title": "Sound",
  "settings.sound.lede":
    "ppipac can play a short blip when a message arrives in another conversation while the app is open.",
  "settings.sound.toggle": "Play a sound for notifications",
  "settings.sound.hint":
    "Muted chats and “Notify me about” in Notifications still apply. Your own messages and the open conversation stay silent.",
  "settings.sound.preview": "Preview",

  "poll.multipleChoice": "Multiple choice",
  "poll.singleChoice": "One choice",
  "poll.votesOne": "{count} vote",
  "poll.votesMany": "{count} votes",
  "poll.anonymous": "Anonymous",
  "poll.closes": "Closes {time}",
  "poll.soon": "soon",
  "poll.statusClosed": "Closed",
  "poll.statusExpired": "Expired",
  "poll.statusNative": "Native poll",
  "poll.statusLocal": "Local poll",
  "poll.options": "Poll options",
  "poll.anonymousVotes": "Anonymous votes",
  "poll.andMore": "and {count} more",
  "poll.voted": "You voted. A second vote is not accepted.",
  "poll.yourVote": "Your vote",
  "poll.resultsOnly": "Results only",
  "poll.vote": "Vote",
  "poll.recording": "Recording vote…",
  "poll.close": "Close poll",
  "poll.closing": "Closing…",
  "poll.closed": "Voting is closed.",
  "poll.countsPartial": "counts from this device",
  "poll.hintClosed": "This poll is closed. Totals are kept in the conversation.",
  "poll.hintExpired": "This poll has expired. Totals are kept in the conversation.",
  "poll.hintNative":
    "This poll lives on {source}. Voting works from here and is sent as your paired account.",
  "poll.hintNativeReadOnly":
    "This poll lives on {source}. Voting happens there; ppipac shows the totals it receives.",
  "poll.hintLocal":
    "This is a local poll. ppipac counts the votes on your server and posts the result to the chat.",
  "poll.voteFailed": "The vote was not recorded. Try again.",
  "poll.closeFailed": "The poll was not closed. Try again.",
  "poll.closeTitle": "Close this poll?",
  "poll.closeDescription":
    "No further votes are accepted. Totals stay in the conversation.",
  "poll.closeNativeNote":
    "ppipac asks {source} to close the poll where the API allows it. If the network refuses, the poll stays open.",
  "poll.closeLocalNote":
    "The local poll closes and its result is posted to the chat as a normal message.",

  "pollComposer.title": "Create a poll",
  "pollComposer.create": "Create poll",
  "pollComposer.creating": "Creating poll…",
  "pollComposer.question": "Question",
  "pollComposer.questionHint":
    "One sentence. Everyone in the conversation sees it.",
  "pollComposer.questionPlaceholder": "Where should we meet?",
  "pollComposer.options": "Options ({count}/{max})",
  "pollComposer.option": "Option {number}",
  "pollComposer.removeOption": "Remove option {number}",
  "pollComposer.addOption": "Add option",
  "pollComposer.limits":
    "At least {min}, at most {max}. Duplicate options are rejected.",
  "pollComposer.multiple": "Allow more than one choice",
  "pollComposer.multipleHint": "Each voter can pick several options.",
  "pollComposer.anonymous": "Anonymous votes",
  "pollComposer.anonymousHint": "Totals are shown; voter names are not.",
  "pollComposer.closes": "Closes",
  "pollComposer.closesHint":
    "Leave blank to keep the poll open until someone closes it.",
  "pollComposer.nativeKindDetail":
    "The poll lives on {source}. Votes are cast through the network and counted there.",
  "pollComposer.localKindDetail":
    "This source has no poll API. ppipac stores the poll on your server and counts votes there.",
  "pollComposer.nativeNote":
    "This poll is created on {source}. Voting works from here, including after it is sent.",
  "pollComposer.localNote":
    "ppipac keeps the poll on your server and posts a readable summary to the chat.",
  "pollComposer.createFailed": "The poll was not created.",

  "notifications.title": "Notifications",
  "notifications.levelAll": "All messages",
  "notifications.levelMentions": "Mentions only",
  "notifications.levelNone": "No messages",
  "notifications.levelAllHint": "Every message notifies you",
  "notifications.levelMentionsHint": "Only mentions, @all and direct messages",
  "notifications.levelNoneHint": "Silenced — no notifications or sounds",
  "notifications.hint.mentionsOnlyLocal":
    "Saved in ppipac only — this platform can't do mentions-only.",
  "notifications.hint.durationUnsupported":
    "Saved in ppipac only — this platform doesn't support that mute duration.",
  "notifications.hint.unsupportedBotApi":
    "Saved in ppipac only — bot accounts can't change platform notifications.",
  "notifications.hint.unsupportedApi":
    "Saved in ppipac only — this platform doesn't allow changing notifications.",
  "notifications.hint.bridgeError":
    "Saved in ppipac, but the platform didn't apply it. Try again when the connection is back.",
  "notifications.hint.platformDiffers":
    "The platform applied a different setting: {mode}.",
  "notifications.hint.generic":
    "Saved in ppipac only — the platform didn't apply this notification level.",

  "newChat.title": "New chat",
  "newChat.placeholder": "Search people or type a number",
  "newChat.recent": "Recent chats",
  "newChat.resultsFor": "Results for “{query}”",
  "newChat.quickActions": "Start another way",
  "newChat.smsQuickAction": "New SMS by number",
  "newChat.ppipacQuickAction": "New ppipac chat",
  "newChat.ppipacRowTitle": "New ppipac chat with @{username}",
  "newChat.ppipacRowSubtitle": "Local room on this server",
  "newChat.smsRowTitle": "New SMS to {phone}",
  "newChat.smsRowSubtitle": "Text this number",
  "newChat.searching": "Searching…",
  "newChat.noResultsTitle": "No one found",
  "newChat.noResultsBody": "Nothing matches “{query}” in your connected accounts.",
  "newChat.emptyTitle": "No recent chats yet",
  "newChat.emptyBody":
    "Search for a name, @username or phone number to start a chat.",
  "newChat.partial": "Some accounts couldn't be searched. Results may be incomplete.",
  "newChat.actionOpen": "Open",
  "newChat.actionCreate": "New chat",
  "newChat.actionUnavailable": "Unavailable",
  "newChat.existingOnly": "Can only open existing chats on {source}.",
  "newChat.errOffline": "You're offline. Try again when you're connected.",
  "newChat.errInvalid":
    "That request isn't valid. Check the contact and try again.",
  "newChat.errUnsupportedSource": "This source can't start a new chat.",
  "newChat.errRateLimited":
    "Too many attempts. Wait a moment and try again.",
  "newChat.errNotFound": "We couldn't find that contact.",
  "newChat.errAccountNotFound": "That account is no longer connected.",
  "newChat.errAccountRequired": "Pick which account to use for this source.",
  "newChat.errBridgeUnavailable": "This source is not reachable right now.",
  "newChat.errUnauthorized": "Your session has ended. Sign in again.",
  "newChat.errLocked": "The vault is locked. Unlock to start a chat.",
  "newChat.errForbidden": "You don't have permission to start this chat.",
  "newChat.errConflict": "That contact changed. Refresh and try again.",
  "newChat.errGeneric": "Couldn't start the chat. Try again.",

  "chat.mentionsOnly": "Mentions only",

  "message.sendError.format":
    "This source needs a JPEG photo or MP4 video.",
  "message.sendError.upload": "The attachment couldn't be uploaded.",
  "message.sendError.tooLarge": "The file is too large to send.",
  "message.sendError.unsupported": "This source doesn't support that.",
  "message.sendError.bridgeDown":
    "The connection to this source is down.",
  "message.sendError.rateLimited":
    "Too many attempts. Wait a moment and try again.",
  "message.sendError.session": "This account needs to reconnect.",
  "message.sendError.network":
    "No connection. Try again when you're online.",
  "message.sendError.generic": "The message could not be sent.",

  "composer.pollsReadOnly":
    "Poll creation isn't available on this source; existing polls stay readable.",
  "composer.mentionAll": "Tag everyone",
  "composer.mentions": "Mention someone",

  "prefs.messaging.custom_emoji_palette": "Custom emoji palette",
  "prefs.messaging.custom_emoji_palette.hint":
    "Choose quick reaction emojis and extra emojis for the picker.",
  "prefs.customEmoji.enabled": "Use custom palette",
  "prefs.customEmoji.quick": "Quick reactions",
  "prefs.customEmoji.emojis": "Picker emojis",
  "prefs.customEmoji.inputHint": "Separate emojis with spaces or commas.",
  "prefs.customEmoji.save": "Save palette",

  "settings.backupDrive.title": "Google Drive backup",
  "settings.backupDrive.lede": "Encrypted copies of your vault in your own Google Drive. Backup contents are encrypted with your vault key; the server keeps no backup archives, but it stores the encrypted OAuth token and Google account, folder and backup metadata.",
  "settings.backupDrive.privacy": "Backups are written to the ppipac-backups folder in your own Google Drive. Their contents are encrypted with your vault key, so Google cannot read your messages. However, the filename, a small plaintext header (account name, KDF parameters and wrapped data key) and Drive file metadata include your account name and are visible to Google. The server keeps no backup archives; it stores the encrypted OAuth token and Google email, folder and backup metadata.",
  "settings.backupDrive.retentionNote": "Drive keeps the newest {count} backups; older ones are removed automatically. Restore is manual for now.",
  "settings.backupDrive.loading": "Checking Google Drive backup…",
  "settings.backupDrive.loadError": "Could not load Google Drive backup status.",
  "settings.backupDrive.notConfiguredTitle": "Google Drive backup isn't configured on the server yet",
  "settings.backupDrive.notConfiguredBody": "An administrator must register a Google OAuth app and set GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, and BACKUP_TOKEN_KEY on the server before you can connect Drive. GOOGLE_REDIRECT_URI is optional and defaults to the server's /api/v1/backup/drive/callback URL.",
  "settings.backupDrive.plainTitle": "Encrypted backups need an encrypted vault",
  "settings.backupDrive.plainBody": "This account uses plain storage, so Google Drive backup is unavailable. Encrypted backups require an account with an encrypted vault.",
  "settings.backupDrive.lockedNote": "Unlock the ppipac vault to run a backup now. Automatic backups also resume after unlock.",
  "settings.backupDrive.connect": "Connect Google Drive",
  "settings.backupDrive.connecting": "Opening Google…",
  "settings.backupDrive.reconnect": "Reconnect Google Drive",
  "settings.backupDrive.disconnect": "Disconnect",
  "settings.backupDrive.disconnected": "Google Drive disconnected.",
  "settings.backupDrive.connected": "Connected",
  "settings.backupDrive.notConnected": "Not connected",
  "settings.backupDrive.account": "Google account",
  "settings.backupDrive.lastBackup": "Last backup",
  "settings.backupDrive.never": "Never",
  "settings.backupDrive.lastAttempt": "Last attempt",
  "settings.backupDrive.lastError": "Last error",
  "settings.backupDrive.backupCount": "Backups on Drive",
  "settings.backupDrive.lastSize": "Last backup size",
  "settings.backupDrive.dirty": "Changes since last backup",
  "settings.backupDrive.dirtyPending": "Waiting for backup",
  "settings.backupDrive.dirtyClean": "Up to date",
  "settings.backupDrive.backUpNow": "Back up now",
  "settings.backupDrive.backingUp": "Backing up…",
  "settings.backupDrive.backupComplete": "Backup finished.",
  "settings.backupDrive.backupTimeout": "The backup is taking longer than expected. Check the status again in a moment.",
  "settings.backupDrive.connectFailed": "Could not start Google Drive connection.",
  "settings.backupDrive.disconnectTitle": "Disconnect Google Drive?",
  "settings.backupDrive.disconnectBody": "ppipac will forget the stored Google token and stop automatic backups. Existing backup files stay in your Google Drive; delete them there if you want them gone.",
  "settings.backupDrive.autoTitle": "Auto backup on changes",
  "settings.backupDrive.autoHint": "Automatically upload a new encrypted backup shortly after your vault changes.",
  "settings.backupDrive.mediaTitle": "Include media",
  "settings.backupDrive.mediaHint": "Embed photos and attachments in the backup. This makes backups much larger and slower.",
  "settings.backupDrive.retentionTitle": "Backups to keep",
  "settings.backupDrive.retentionHint": "Between 1 and 100. Older backups beyond this count are deleted from your Google Drive.",
  "settings.backupDrive.retentionInvalid": "Enter a whole number between 1 and 100.",
  "settings.backupDrive.save": "Save",
  "settings.backupDrive.saving": "Saving…",
  "settings.backupDrive.saved": "Settings saved.",
  "settings.backupDrive.settingsHintConnect": "Connect Google Drive to change backup settings.",
  "settings.backupDrive.backups": "Backups on Drive",
  "settings.backupDrive.refresh": "Refresh",
  "settings.backupDrive.loadingBackups": "Loading backups…",
  "settings.backupDrive.loadBackupsError": "Could not load backups from Google Drive.",
  "settings.backupDrive.noBackups": "No backups in your Google Drive yet.",
  "settings.backupDrive.error.notConfigured": "Google Drive backup is not configured on this server yet.",
  "settings.backupDrive.error.plainMode": "Google Drive backup is only available for encrypted vaults.",
  "settings.backupDrive.error.reconnect": "Google Drive needs to be reconnected. Connect Google Drive again.",
  "settings.backupDrive.error.locked": "Unlock the ppipac vault first, then try the backup again.",
  "settings.backupDrive.error.notConnected": "Connect Google Drive first.",
  "settings.backupDrive.error.unavailable": "Google Drive is not reachable right now. Try again in a moment.",
  "settings.backupDrive.error.rateLimited": "Google Drive rate-limited the request. Wait a moment and try again.",
  "settings.backupDrive.error.upload": "The encrypted backup could not be uploaded to Google Drive.",
  "settings.backupDrive.error.folder": "The ppipac-backups folder could not be created in Google Drive.",
  "settings.backupDrive.error.list": "The backup list could not be read from Google Drive.",
  "settings.backupDrive.error.delete": "An old backup could not be removed from Google Drive.",
  "settings.backupDrive.error.malformed": "Google Drive returned an unexpected response.",
  "settings.backupDrive.error.session": "Your session has ended. Sign in again.",
  "settings.backupDrive.error.generic": "Something went wrong with Google Drive backup. Try again.",
  "settings.backupDrive.callback.connected": "Google Drive connected. Encrypted backups are ready.",
  "settings.backupDrive.callback.oauth_denied": "Google sign-in was cancelled. Google Drive was not connected.",
  "settings.backupDrive.callback.missing_code": "Google did not return an authorization code. Try connecting again.",
  "settings.backupDrive.callback.oauth_failed": "Google sign-in failed while connecting Drive. Try again.",
  "settings.backupDrive.callback.no_refresh_token": "Google did not grant offline access. Remove ppipac from your Google account permissions and connect again.",
  "settings.backupDrive.callback.error": "Connecting Google Drive failed. Try again.",
} as const;

export type TranslationKey = keyof typeof en;
