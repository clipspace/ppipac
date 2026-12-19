package dev.ppipac.spike.data

import java.util.Locale

/**
 * The staged-attachment upload state machine, from `lib/upload-preview.ts`.
 * A staged item starts `uploading` and settles into exactly one of `done` or
 * `failed`; progress events after a terminal state are ignored so a late
 * callback cannot restart a finished ring.
 */
enum class UploadPhase { Uploading, Done, Failed }

data class UploadState(
    val phase: UploadPhase = UploadPhase.Uploading,
    /** Fraction of the file the server has, 0..1. */
    val progress: Float = 0f,
    val error: String? = null,
)

/** The state a freshly staged attachment starts in. */
val UPLOAD_START = UploadState()

sealed interface UploadEvent {
    data class Progress(val percent: Int) : UploadEvent
    data object Done : UploadEvent
    data class Failed(val error: String? = null) : UploadEvent
}

private fun clamp01(value: Float): Float = when {
    !value.isFinite() || value <= 0f -> 0f
    value >= 1f -> 1f
    else -> value
}

/**
 * The one transition table: progress moves while uploading, done fills the
 * ring, failed freezes it where it stopped and keeps the reason. Both terminal
 * states ignore every later event.
 */
fun uploadReducer(state: UploadState, event: UploadEvent): UploadState = when (event) {
    is UploadEvent.Progress -> {
        if (state.phase != UploadPhase.Uploading) state
        else UploadState(UploadPhase.Uploading, clamp01(event.percent / 100f))
    }
    UploadEvent.Done -> UploadState(UploadPhase.Done, 1f)
    is UploadEvent.Failed -> UploadState(
        phase = UploadPhase.Failed,
        progress = clamp01(state.progress),
        error = event.error,
    )
}

/**
 * What the ring paints: real progress while running, a full circle once the
 * upload is done, and the frozen value on failure.
 */
fun ringFraction(state: UploadState): Float =
    if (state.phase == UploadPhase.Done) 1f else clamp01(state.progress)

/** Whether this item still holds an upload slot open. */
fun isUploading(state: UploadState): Boolean = state.phase == UploadPhase.Uploading

/**
 * Whether a picked file can be shown as a thumbnail: only photos have one. A
 * document, an audio clip or a shared file keeps its glyph chip.
 */
fun isPreviewable(type: String?): Boolean =
    !type.isNullOrEmpty() && type.lowercase(Locale.US).startsWith("image/")
