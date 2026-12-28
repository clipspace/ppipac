package dev.ppipac.spike.data

import kotlinx.coroutines.CompletableDeferred

/**
 * The bridge between the composer and the full-screen in-app camera, from
 * `apps/mobile/lib/camera-route.ts`.
 *
 * `open` resolves with the same `UploadAsset[]` the gallery picker returns
 * (empty on cancel). Only one camera modal can be pending: a second call joins
 * the open one instead of pushing a stacked screen. Native only; the route
 * callback stands in for expo-router's `router.push("/camera", { limit })`,
 * and a synchronous navigation failure settles as a cancel and clears the
 * slot so a later open still works.
 */
class CameraRouteBridge {
    private var pending: CompletableDeferred<List<UploadAsset>>? = null

    fun open(limit: Number, navigate: (Int) -> Unit): CompletableDeferred<List<UploadAsset>> {
        pending?.let { return it }
        val room = maxOf(1, kotlin.math.floor(limit.toDouble()).toInt())
        val result = CompletableDeferred<List<UploadAsset>>()
        pending = result
        try {
            navigate(room)
        } catch (_: Exception) {
            pending = null
            result.complete(emptyList())
        }
        return result
    }

    /** Called by the camera screen when it finishes; `null` behaves like cancel. */
    fun takeResult(assets: List<UploadAsset>?) {
        val current = pending
        pending = null
        current?.complete(assets ?: emptyList())
    }

    /** True while a camera modal is waiting for a result. */
    val hasPending: Boolean get() = pending != null
}
