//Co-created by ai DeepSeek V4.1 Flash 1017
package dev.ppipac.android

import android.app.Application
import coil3.ImageLoader
import coil3.PlatformContext
import coil3.SingletonImageLoader
import coil3.request.crossfade
import dev.ppipac.android.data.api.PpipacJson
import kotlinx.serialization.json.Json

class PpipacApplication : Application() {
    val container: AppContainer by lazy { AppContainer(this) }

    override fun onCreate() {
        super.onCreate()
        // Coil's defaults are fine for the slice; the hook exists so a later
        // batch can add the Authorization header for authenticated media.
        SingletonImageLoader.setSafe { context: PlatformContext ->
            ImageLoader.Builder(context)
                .crossfade(true)
                .build()
        }
        // Touch the JSON singleton early so a broken serializer fails at
        // launch rather than in the middle of a chat.
        @Suppress("UNUSED_VARIABLE")
        val json: Json = PpipacJson
    }
}
