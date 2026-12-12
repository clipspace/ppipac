//Co-created by ai DeepSeek V4.1 Flash 1017
package dev.ppipac.android

import android.content.Context
import dev.ppipac.android.data.ChatRepository
import dev.ppipac.android.data.api.PpipacApi
import dev.ppipac.android.data.auth.SessionManager
import dev.ppipac.android.data.auth.SessionStore
import dev.ppipac.android.data.realtime.RealtimeClient
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import okhttp3.OkHttpClient

/** Manual dependency graph; small enough that a DI framework would add noise. */
class AppContainer(context: Context) {
    val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    val httpClient: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(20, TimeUnit.SECONDS)
        .readTimeout(30, TimeUnit.SECONDS)
        .writeTimeout(30, TimeUnit.SECONDS)
        .retryOnConnectionFailure(true)
        .build()

    val api = PpipacApi(httpClient)
    val sessionStore = SessionStore(context)
    val session = SessionManager(api, sessionStore)
    val realtime = RealtimeClient(httpClient, scope)
    val repository = ChatRepository(api, realtime, scope)
}
