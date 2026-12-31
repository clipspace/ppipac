package dev.orbit.showcase.ui.components

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.util.LruCache
import androidx.annotation.DrawableRes
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.graphics.ColorMatrix
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.dp
import dev.orbit.showcase.R
import dev.orbit.showcase.data.OrbitPerf
import dev.orbit.showcase.ui.theme.Orbit
import dev.orbit.showcase.ui.theme.OrbitShapes
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/** Local self-hosted photos bundled in res/drawable-nodpi (no network calls). */
object OrbitPhotos {
    private val map: Map<String, Int> = mapOf(
        "cafe" to R.drawable.cafe,
        "fjord" to R.drawable.fjord,
        "fjord_lg" to R.drawable.fjord_lg,
        "lake" to R.drawable.lake,
        "latte" to R.drawable.latte,
        "lighthouse" to R.drawable.lighthouse,
        "pourover" to R.drawable.pourover,
        "reel_concert" to R.drawable.reel_concert,
        "reel_falls" to R.drawable.reel_falls,
        "reel_golden" to R.drawable.reel_golden,
        "reel_paddle" to R.drawable.reel_paddle,
        "reel_paddle_sm" to R.drawable.reel_paddle_sm,
        "reel_waves" to R.drawable.reel_waves,
        "road" to R.drawable.road,
        "sq_camera" to R.drawable.sq_camera,
        "sq_deer" to R.drawable.sq_deer,
        "sq_falls" to R.drawable.sq_falls,
        "sq_fjord" to R.drawable.sq_fjord,
        "sq_golden" to R.drawable.sq_golden,
        "sq_latte" to R.drawable.sq_latte,
        "sq_lighthouse" to R.drawable.sq_lighthouse,
        "sq_pourover" to R.drawable.sq_pourover,
        "sq_waves" to R.drawable.sq_waves,
        "story_david" to R.drawable.story_david,
        "valley" to R.drawable.valley,
    )

    @DrawableRes
    fun res(key: String): Int? = map[key]

    /** All bundled local photo keys (for gallery pickers and catalogs). */
    val allKeys: List<String> get() = map.keys.toList()
}

/**
 * Lightweight in-memory LRU cache for decoded local photos. Bitmaps are decoded
 * on [Dispatchers.IO], subsampled to the display width with [OrbitPerf.sampleSizeFor]
 * and stored as RGB_565 (half the memory of ARGB_8888, photos carry no alpha).
 */
object OrbitBitmapCache {
    private val cache = object : LruCache<String, Bitmap>(OrbitPerf.bitmapCacheBytes(Runtime.getRuntime().maxMemory())) {
        override fun sizeOf(key: String, value: Bitmap): Int = value.byteCount
    }

    fun peek(photo: String, reqWidthPx: Int): Bitmap? =
        cache.get("$photo@$reqWidthPx")?.takeIf { !it.isRecycled }

    fun clear() {
        cache.evictAll()
    }

    /** Blocking decode; call from an IO dispatcher. Returns null when the key is unknown. */
    fun load(context: Context, photo: String, reqWidthPx: Int): Bitmap? {
        val resId = OrbitPhotos.res(photo) ?: return null
        val key = "$photo@$reqWidthPx"
        cache.get(key)?.let { if (!it.isRecycled) return it }
        return runCatching {
            val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            BitmapFactory.decodeResource(context.resources, resId, bounds)
            val sample = OrbitPerf.sampleSizeFor(bounds.outWidth, bounds.outHeight, reqWidthPx)
            val opts = BitmapFactory.Options().apply {
                inSampleSize = sample
                inPreferredConfig = Bitmap.Config.RGB_565
                inDither = false
            }
            BitmapFactory.decodeResource(context.resources, resId, opts)?.also { cache.put(key, it) }
        }.getOrNull()
    }

    /** Bounded prefetch for the next visible items (never called in Data saver). */
    fun preload(context: Context, photos: List<String>, reqWidthPx: Int) {
        photos.take(3).forEach { load(context, it, reqWidthPx) }
    }
}

val OrbitPhotoFilters = listOf("Original", "Warm", "Cool", "Mono", "Film")

/** CSS-like mock photo filters used by the create/cropper editor. */
fun orbitColorFilter(name: String): ColorFilter? = when (name) {
    "Warm" -> ColorFilter.colorMatrix(ColorMatrix(floatArrayOf(
        1.12f, 0.04f, 0f, 0f, 8f,
        0f, 1.02f, 0f, 0f, 2f,
        0f, 0f, 0.88f, 0f, -4f,
        0f, 0f, 0f, 1f, 0f,
    )))
    "Cool" -> ColorFilter.colorMatrix(ColorMatrix(floatArrayOf(
        0.9f, 0f, 0f, 0f, -4f,
        0f, 1.0f, 0.03f, 0f, 2f,
        0f, 0.05f, 1.14f, 0f, 6f,
        0f, 0f, 0f, 1f, 0f,
    )))
    "Mono" -> ColorFilter.colorMatrix(ColorMatrix(floatArrayOf(
        0.33f, 0.33f, 0.33f, 0f, 0f,
        0.33f, 0.33f, 0.33f, 0f, 0f,
        0.33f, 0.33f, 0.33f, 0f, 0f,
        0f, 0f, 0f, 1f, 0f,
    )))
    "Film" -> ColorFilter.colorMatrix(ColorMatrix(floatArrayOf(
        1.05f, 0.05f, 0f, 0f, 6f,
        0.02f, 0.98f, 0f, 0f, 2f,
        0f, 0.03f, 0.9f, 0f, -2f,
        0f, 0f, 0f, 1f, 0f,
    )))
    else -> null
}

/** Deterministic colour placeholder while decoding / when a photo key is unknown. */
@Composable
fun OrbitPhotoPlaceholder(modifier: Modifier = Modifier, shape: Shape = RoundedCornerShape(0.dp)) {
    val c = Orbit.colors
    Box(
        modifier.clip(shape).background(
            Brush.linearGradient(listOf(c.surface2, c.surface3, c.cobaltTint.copy(alpha = 0.35f))),
        ),
    )
}

/**
 * Async-only-in-IO bitmap loader with instant LRU hits. Under Data saver the
 * decode target is a quarter of the screen width (min 96px) so photos arrive
 * as small thumbnails instead of full-resolution bitmaps.
 */
@Composable
fun rememberOrbitBitmap(photo: String, reqWidthPx: Int): ImageBitmap? {
    val context = LocalContext.current
    var bitmap by remember(photo, reqWidthPx) {
        mutableStateOf(OrbitBitmapCache.peek(photo, reqWidthPx)?.asImageBitmap())
    }
    LaunchedEffect(photo, reqWidthPx) {
        if (bitmap == null) {
            val loaded = withContext(Dispatchers.IO) {
                OrbitBitmapCache.load(context.applicationContext, photo, reqWidthPx)
            }
            bitmap = loaded?.asImageBitmap()
        }
    }
    return bitmap
}

@Composable
fun OrbitImage(
    photo: String,
    contentDescription: String?,
    modifier: Modifier = Modifier,
    shape: Shape = OrbitShapes.media,
    contentScale: ContentScale = ContentScale.Crop,
    filter: String = "Original",
) {
    val c = Orbit.colors
    val dataSaver = Orbit.dataSaver
    val configuration = LocalConfiguration.current
    val density = LocalDensity.current
    val viewportPx = remember(configuration.screenWidthDp, density.density) {
        with(density) { configuration.screenWidthDp.dp.roundToPx() }
    }
    val reqWidth = remember(viewportPx, dataSaver) {
        OrbitPerf.imageRequestWidth(viewportPx, dataSaver).coerceAtMost(1280)
    }
    val bitmap = rememberOrbitBitmap(photo, reqWidth)
    val colorFilter = remember(filter) { orbitColorFilter(filter) }
    Box(
        modifier
            .clip(shape)
            .background(Brush.verticalGradient(listOf(c.surface2, c.surface3))),
    ) {
        if (bitmap != null) {
            Image(
                bitmap = bitmap,
                contentDescription = contentDescription,
                modifier = Modifier.fillMaxSize(),
                contentScale = contentScale,
                colorFilter = colorFilter,
            )
        } else {
            Box(
                Modifier
                    .fillMaxSize()
                    .background(Brush.linearGradient(listOf(c.surface2, c.surface3, c.cobaltTint.copy(alpha = 0.35f)))),
            )
        }
    }
}
