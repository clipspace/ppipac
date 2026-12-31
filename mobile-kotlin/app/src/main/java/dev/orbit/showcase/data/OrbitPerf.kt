package dev.orbit.showcase.data

/**
 * Pure performance / slow-network policy helpers. Kept framework-free so they
 * are unit-tested; UI and the HTTP adapter consume the same numbers.
 */
object OrbitPerf {
    /** Data saver is on when the user toggled it OR Android's system Data Saver is active. */
    fun effectiveDataSaver(userSetting: Boolean, systemSaver: Boolean): Boolean = userSetting || systemSaver

    /**
     * Power-of-two subsampling for BitmapFactory so local WebP assets are decoded
     * near their display size instead of full resolution.
     */
    fun sampleSizeFor(srcW: Int, srcH: Int, reqW: Int, reqH: Int = reqW): Int {
        if (srcW <= 0 || srcH <= 0 || reqW <= 0 || reqH <= 0) return 1
        var sample = 1
        while (srcW / (sample * 2) >= reqW || srcH / (sample * 2) >= reqH) sample *= 2
        return sample
    }

    /** Requested decode width in px: screen width normally, a quarter of it (min 96px) in Data saver. */
    fun imageRequestWidth(viewportPx: Int, dataSaver: Boolean): Int =
        if (dataSaver) (viewportPx / 4).coerceAtLeast(96) else viewportPx.coerceAtLeast(96)

    /** Small API page sizes: 20 items normally, 10 in Data saver. */
    fun pageSize(dataSaver: Boolean): Int = if (dataSaver) 10 else 20

    /** Reel pager preloads only the adjacent page normally; none in Data saver. */
    fun reelPrefetch(dataSaver: Boolean): Int = if (dataSaver) 0 else 1

    /** Autoplay is allowed only when not in Data saver, not reduced-motion, online, and not paused. */
    fun shouldAutoplay(dataSaver: Boolean, reducedMotion: Boolean, offline: Boolean, paused: Boolean): Boolean =
        !dataSaver && !reducedMotion && !offline && !paused

    /** Data saver turns carousel/feed image requests down to thumbnails, otherwise full. */
    fun imageQuality(dataSaver: Boolean): String = if (dataSaver) "eco" else "full"

    /** Max in-memory decoded-bitmap cache: 1/8 of heap, clamped 4–24 MB. */
    fun bitmapCacheBytes(maxHeapBytes: Long): Int =
        (maxHeapBytes / 8).coerceIn(4L * 1024 * 1024, 24L * 1024 * 1024).toInt()

    private val retryDelays = listOf(300L, 800L, 2000L)

    /** Exponential-ish backoff placeholder: 300ms, 800ms, 2000ms. */
    fun retryDelayMs(attempt: Int): Long = retryDelays.getOrElse(attempt.coerceAtLeast(0)) { retryDelays.last() }

    /** Retry idempotent requests on network errors (null code), 429 and 5xx up to maxAttempts. */
    fun shouldRetry(httpCode: Int?, attempt: Int, maxAttempts: Int = 3, idempotent: Boolean = true): Boolean {
        if (!idempotent) return false
        if (attempt >= maxAttempts - 1) return false
        return httpCode == null || httpCode == 408 || httpCode == 429 || httpCode in 500..599
    }

    /** Conditional GET helper: send If-None-Match only when we hold a validator. */
    fun ifNoneMatch(etag: String?): String? = etag?.takeIf { it.isNotBlank() }

    fun isNotModified(httpCode: Int, etag: String?, cachedEtag: String?): Boolean =
        httpCode == 304 && etag != null && cachedEtag != null && etag == cachedEtag
}
