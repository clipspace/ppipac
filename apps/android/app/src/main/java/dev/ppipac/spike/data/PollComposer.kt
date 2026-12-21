package dev.ppipac.spike.data

import java.time.Instant

/**
 * Poll composer rules, the Kotlin half of `lib/poll-composer.ts` and of the
 * poll draft section of `lib/beta.ts` (`POLL_EXPIRY_CHOICES`, `expiryIso`,
 * `PollDraft`, `validatePollDraft`).
 *
 * Pure so the sheet's validation and the native/local presentation are tested
 * without a device, and so the sheet shows exactly what the server will do.
 */

/* ----------------------------------------------------------------- expiry */

/** `POLL_EXPIRY_CHOICES`: the chip labels and the span each one means. */
enum class PollExpiryChoice(val label: String, val ms: Long) {
    None("No expiry", 0L),
    Hour1("1 hour", 60L * 60 * 1000),
    Day1("1 day", 24L * 60 * 60 * 1000),
    Day3("3 days", 3L * 24 * 60 * 60 * 1000),
    Week1("1 week", 7L * 24 * 60 * 60 * 1000),
}

/** The chip order the sheet draws, `POLL_EXPIRY_CHOICES` in `lib/beta.ts`. */
val pollExpiryChoices: List<PollExpiryChoice> = PollExpiryChoice.entries

/**
 * `expiryIso()`: the wire stamp for a chip, null for no expiry. ISO 8601 UTC,
 * the instant `new Date(now + ms).toISOString()` names (Java leaves out a
 * zero millisecond fraction, which every ISO parser accepts).
 */
fun expiryIso(choice: PollExpiryChoice, now: Long = System.currentTimeMillis()): String? {
    if (choice.ms == 0L) return null
    return Instant.ofEpochMilli(now + choice.ms).toString()
}

/* ------------------------------------------------------------------ draft */

/** What the sheet collects, `PollDraft` in `lib/beta.ts`. */
data class PollDraft(
    val question: String,
    val options: List<String>,
    val multiple: Boolean = false,
    val anonymous: Boolean = false,
    val expires: PollExpiryChoice = PollExpiryChoice.None,
)

/** The request body of `POST /chats/{id}/polls` (`PollCreateRequest`). */
data class PollCreate(
    val question: String,
    val options: List<String>,
    val multiple: Boolean = false,
    val anonymous: Boolean = false,
    val expiresAt: String? = null,
)

/** `validatePollDraft()`: the cleaned draft, or the first rule it breaks. */
sealed interface PollDraftCheck {
    data class Valid(val question: String, val options: List<String>) : PollDraftCheck
    data class Invalid(val error: String) : PollDraftCheck
}

fun validatePollDraft(draft: PollDraft): PollDraftCheck {
    val question = draft.question.trim()
    if (question.isEmpty()) return PollDraftCheck.Invalid("A poll needs a question.")
    if (question.length > 500) {
        return PollDraftCheck.Invalid("Keep the question under 500 characters.")
    }
    val options = draft.options.map { it.trim() }.filter { it.isNotEmpty() }
    if (options.size < 2) return PollDraftCheck.Invalid("Add at least two options.")
    if (options.size > 10) {
        return PollDraftCheck.Invalid("A poll can have at most ten options.")
    }
    val seen = HashSet<String>()
    options.forEach { option ->
        if (!seen.add(option.lowercase())) {
            return PollDraftCheck.Invalid("Each option must be different.")
        }
        if (option.length > 200) {
            return PollDraftCheck.Invalid("Keep each option under 200 characters.")
        }
    }
    return PollDraftCheck.Valid(question, options)
}

/* ----------------------------------------------------------- presentation */

/**
 * What the sheet may show, `PollComposerView` in `lib/poll-composer.ts`.
 * [native] is the server's decision; [showAudienceOptions] is true for every
 * source; [showExpiryOptions] is false when the wire cannot carry an expiry
 * (native WhatsApp); new polls default to public votes.
 */
data class PollComposerView(
    val native: Boolean,
    val showAudienceOptions: Boolean,
    val showExpiryOptions: Boolean,
    val defaultAnonymous: Boolean,
    val subtitle: String,
    val note: String,
)

/**
 * `sourceLabel()` for the one source this port assumes (row 43 owns the
 * matrix): a WhatsApp chat names itself, a local room is "ppipac", and any
 * other id is shown as-is rather than guessed.
 */
fun pollSourceLabel(source: String?): String = when {
    source == null || source.isBlank() -> "ppipac"
    source == "local" -> "ppipac"
    source == "whatsapp" -> "WhatsApp"
    else -> source
}

/**
 * `pollComposerPresentation()`: the server decides native vs local (the sheet
 * only mirrors it). WhatsApp's wire has no expiry field, so the expiry chips
 * hide for a native WhatsApp poll; the audience chips are real everywhere.
 */
fun pollComposerPresentation(nativePolls: Boolean, source: String?): PollComposerView {
    val native = nativePolls
    val label = pollSourceLabel(source)
    return PollComposerView(
        native = native,
        showAudienceOptions = true,
        showExpiryOptions = !(native && source == "whatsapp"),
        defaultAnonymous = false,
        subtitle = if (native) "Native poll on $label" else "Local ppipac poll on $label",
        note = if (native) {
            "The poll is created on the network. Votes happen there; a bot cannot vote on your behalf."
        } else {
            "Votes are stored in ppipac. The bridge posts a readable summary to the chat, and results stay editable here."
        },
    )
}

/* ----------------------------------------------------------------- errors */

private const val POLL_CREATE_FALLBACK = "The poll was not created."
private const val POLL_CREATE_OFFLINE = "You're offline. Try again when you're connected."
private const val POLL_CREATE_TIMEOUT = "The server did not answer in time."
private const val POLL_CREATE_BRIDGE = "The WhatsApp connection is down. Try again in a moment."

/**
 * Map a rejected poll creation to human copy, the create-side twin of
 * `voteErrorMessage`: a server string is never printed blindly, an
 * [ApiException] is mapped by code and status, and a message the app itself
 * raised keeps its text.
 */
fun createPollErrorMessage(cause: Throwable): String {
    if (cause is ApiException) {
        if (cause.status == 0) {
            return if (cause.code == "timeout") POLL_CREATE_TIMEOUT else POLL_CREATE_OFFLINE
        }
        when (cause.code) {
            "unsupported_capability" -> return "Polls aren't available for this chat."
            "bridge_unavailable" -> return POLL_CREATE_BRIDGE
        }
        return when (cause.status) {
            401 -> "Your session has ended. Sign in again."
            423 -> "The vault is locked. Unlock to continue."
            502 -> POLL_CREATE_BRIDGE
            else -> cause.message?.trim().takeUnless { it.isNullOrEmpty() }
                ?: POLL_CREATE_FALLBACK
        }
    }
    val message = cause.message?.trim().orEmpty()
    return message.ifEmpty { POLL_CREATE_FALLBACK }
}
