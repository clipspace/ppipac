package dev.ppipac.spike.data

import java.time.Instant
import java.time.ZoneId

/**
 * Offline rules, translated from `apps/mobile/lib/offline.ts`: what a failed
 * request means, and what the interface says about it.
 *
 * There is no NetInfo in the RN client and none here: connectivity is derived
 * from request outcomes plus the explicit probe the banner's Retry performs.
 * The blind spot is the same one the RN client documents — an idle app on a
 * plane shows the last known state until something is attempted.
 */

enum class ConnectivityState { Online, Offline }

data class ConnectivitySnapshot(
    val state: ConnectivityState = ConnectivityState.Online,
    /**
     * Epoch ms of the last contact the app can stand behind: a successful
     * request, or the last sync the cache recorded. `null` until either exists.
     */
    val lastContactAt: Long? = null,
)

enum class FailureKind {
    /** No route, DNS, timeout, refused connection. */
    Network,

    /** The server answered, but with an error. The connection works. */
    Server,

    /** Neither; a local bug or an explicit abort. */
    Unknown,
}

/**
 * `status >= 100` means the server answered. `status == 0` is also how a
 * missing configuration and an abort are reported, so only the two transport
 * codes may claim the network is gone.
 */
fun classifyFailure(error: Throwable?): FailureKind {
    val api = error as? ApiException ?: return FailureKind.Unknown
    if (api.status >= 100) return FailureKind.Server
    if (api.status != 0) return FailureKind.Unknown
    return when (api.code) {
        "network_error", "timeout" -> FailureKind.Network
        else -> FailureKind.Unknown
    }
}

fun isNetworkFailure(error: Throwable?): Boolean = classifyFailure(error) == FailureKind.Network

/**
 * What to do with a vault key after asking the server to unlock the session,
 * from `decideUnlockKey` in `lib/offline.ts`.
 *
 * - [Unlock]: the server accepted the key (or there was nothing to send).
 * - [Keep]: the request never reached the server (no route, DNS, timeout). The
 *   key is locally verified, so the device may use it now and confirm later.
 * - [Zeroize]: the server answered and rejected the key (401/423) or gave any
 *   other non-transport error. Key material must never be kept in that case.
 */
enum class UnlockKeyDecision { Unlock, Keep, Zeroize }

fun decideUnlockKey(error: Throwable?): UnlockKeyDecision = when {
    error == null -> UnlockKeyDecision.Unlock
    isNetworkFailure(error) -> UnlockKeyDecision.Keep
    else -> UnlockKeyDecision.Zeroize
}

sealed interface ConnectivityChange {
    data class Contact(val at: Long) : ConnectivityChange
    data class Failure(val at: Long, val error: Throwable?) : ConnectivityChange
}

/**
 * A request either proves contact or failed. Only a network-class failure
 * flips the app offline; a 401 or a 500 leaves the state alone, because it
 * says nothing about the connection.
 */
fun applyOutcome(
    snapshot: ConnectivitySnapshot,
    change: ConnectivityChange,
): ConnectivitySnapshot = when (change) {
    is ConnectivityChange.Contact ->
        snapshot.copy(state = ConnectivityState.Online, lastContactAt = change.at)

    is ConnectivityChange.Failure ->
        if (isNetworkFailure(change.error)) snapshot.copy(state = ConnectivityState.Offline) else snapshot
}

/** Fill the "last synced" hint from the cache; a live request is always better. */
fun seedLastContact(snapshot: ConnectivitySnapshot, at: Long?): ConnectivitySnapshot =
    if (at == null || at <= 0L || snapshot.lastContactAt != null) snapshot
    else snapshot.copy(lastContactAt = at)

/* -------------------------------------------------------------------- copy */

/**
 * Everything a person can attempt that the server has to do for them. One
 * short sentence per action, said in the surface where it was attempted. An
 * empty string means "stay quiet": marking a chat read is a background nicety.
 */
enum class OfflineAction(val copy: String) {
    SendMessage("You're offline. Sending needs a connection."),
    SendMedia("You're offline. Sending media needs a connection."),
    Vote("You're offline. Voting needs a connection."),
    Mute("You're offline. Changing notifications needs a connection."),
    Delete("You're offline. Deleting needs a connection."),
    Pin("You're offline. Pinning needs a connection."),
    Clear("You're offline. Clearing needs a connection."),
    React("You're offline. Reacting needs a connection."),
    CreateChat("You're offline. Starting a conversation needs a connection."),
    UpdateCheck("You're offline. Checking for updates needs a connection."),
    EditMessage("You're offline. Editing needs a connection."),
    Unlock("You're offline. Unlocking needs a connection."),
    MarkRead(""),
}

fun offlineCopy(action: OfflineAction): String = action.copy

fun isQuietOfflineAction(action: OfflineAction): Boolean = action.copy.isEmpty()

/** Whether a message already on screen is one of these lines. */
fun isOfflineNotice(text: String?): Boolean =
    OfflineAction.entries.any { it.copy.isNotEmpty() && it.copy == text }

data class OfflineEmpty(val title: String, val body: String)

/**
 * Why the inbox has nothing to draw while offline. It must not say the account
 * is empty: the device simply has no cache from the last sync.
 */
fun offlineEmptyCopy(): OfflineEmpty = OfflineEmpty(
    title = "Offline. Nothing cached on this device.",
    body = "No conversations are cached from the last sync yet. They load as soon as the connection is back.",
)

/* ------------------------------------------------------------------ banner */

private val MONTHS = listOf("Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec")

private fun pad2(value: Int): String = if (value < 10) "0$value" else value.toString()

private val zone: ZoneId get() = ZoneId.systemDefault()

/**
 * `14:32` for today, `12 Dec 14:32` for anything older. `null` when the cache
 * has no usable timestamp, so the caller can say "no sync yet" instead of
 * inventing a time.
 */
fun formatLastSync(lastContactAt: Long?, now: Long): String? {
    if (lastContactAt == null) return null
    val then = try {
        Instant.ofEpochMilli(lastContactAt).atZone(zone)
    } catch (_: Exception) {
        return null
    }
    val reference = Instant.ofEpochMilli(now).atZone(zone)
    val clock = "${pad2(then.hour)}:${pad2(then.minute)}"
    if (then.toLocalDate() == reference.toLocalDate()) return clock
    return "${then.dayOfMonth} ${MONTHS[then.monthValue - 1]} $clock"
}

/** The one line the offline banner shows. */
fun offlineBanner(lastContactAt: Long?, now: Long = System.currentTimeMillis()): String {
    val stamp = formatLastSync(lastContactAt, now)
    return if (stamp != null) "Offline · last synced $stamp" else "Offline · no sync yet"
}
