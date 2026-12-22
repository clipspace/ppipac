package dev.ppipac.mobile.sms

import android.Manifest
import android.content.Context
import android.telephony.SubscriptionManager
import android.util.Log
import expo.modules.interfaces.permissions.Permissions
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors

private const val TAG = "ppipac-sms"

/**
 * Native Android SMS module ("Sms").
 *
 * The JS side is optional: the module can be absent on an older APK, and when
 * JS is dead the receivers/FCM service still use [SmsStore] and [SmsSync]
 * directly. All network and SMS-provider work runs here/executors, never on
 * the main thread.
 */
class SmsModule : Module() {
  private val executor: ExecutorService = Executors.newSingleThreadExecutor { runnable ->
    Thread(runnable, "ppipac-sms").apply { isDaemon = true }
  }

  private val context: Context
    get() = requireNotNull(appContext.reactContext) {
      "React application context is not available"
    }

  override fun definition() = ModuleDefinition {
    Name("Sms")

    Events("onSmsReceived")

    OnCreate {
      SmsEvents.emitter = { payload ->
        runCatching { sendEvent("onSmsReceived", payload) }
      }
    }

    OnDestroy {
      SmsEvents.emitter = null
      executor.shutdownNow()
    }

    AsyncFunction("requestPermissionsAsync") { promise: Promise ->
      val permissions = arrayOf(
        Manifest.permission.SEND_SMS,
        Manifest.permission.RECEIVE_SMS,
        Manifest.permission.READ_SMS,
        Manifest.permission.READ_PHONE_STATE,
      )
      val ctx = appContext.reactContext
      if (ctx == null) {
        promise.resolve(
          mapOf(
            "send" to false,
            "receive" to false,
            "read" to false,
            "phoneState" to false,
          ),
        )
        return@AsyncFunction
      }
      try {
        val manager = appContext.permissions
        if (manager == null) {
          promise.resolve(SmsUtil.permissionMap(ctx))
          return@AsyncFunction
        }
        val wrapped = object : Promise {
          override fun resolve(value: Any?) {
            promise.resolve(SmsUtil.permissionMap(ctx))
          }

          override fun reject(code: String?, message: String?, cause: Throwable?) {
            // The user can deny the dialog; that is a normal answer, not an
            // exception the JS UI has to catch.
            promise.resolve(SmsUtil.permissionMap(ctx))
          }
        }
        Permissions.askForPermissionsWithPermissionsManager(manager, wrapped, *permissions)
      } catch (error: Throwable) {
        Log.w(TAG, "could not request SMS permissions", error)
        promise.resolve(SmsUtil.permissionMap(ctx))
      }
    }

    AsyncFunction("getPermissionsAsync") { promise: Promise ->
      val ctx = appContext.reactContext
      if (ctx == null) {
        promise.resolve(
          mapOf(
            "send" to false,
            "receive" to false,
            "read" to false,
            "phoneState" to false,
          ),
        )
      } else {
        promise.resolve(SmsUtil.permissionMap(ctx))
      }
    }

    AsyncFunction("getSimsAsync") { promise: Promise ->
      val ctx = context.applicationContext
      executor.execute {
        try {
          promise.resolve(readSims(ctx))
        } catch (error: Throwable) {
          Log.w(TAG, "could not list SIM subscriptions", error)
          promise.resolve(emptyList<Map<String, Any?>>())
        }
      }
    }

    AsyncFunction("configureAsync") { options: Map<String, Any?>, promise: Promise ->
      val ctx = context.applicationContext
      val baseUrl = (options["baseUrl"] as? String)?.trim()?.trimEnd('/').orEmpty()
      val deviceToken = (options["deviceToken"] as? String)?.trim().orEmpty()
      val deviceId = (options["deviceId"] as? String)?.trim().orEmpty()
      if (baseUrl.isEmpty() || deviceToken.isEmpty() || deviceId.isEmpty()) {
        promise.reject(
          "E_SMS_CONFIG",
          "baseUrl, deviceToken and deviceId are required",
          null,
        )
        return@AsyncFunction
      }
      executor.execute {
        try {
          SmsStore.saveConfig(ctx, baseUrl, deviceToken, deviceId)
          SmsStore.resetRetryBackoff(ctx)
          SmsScheduler.scheduleIfPending(ctx)
          promise.resolve(null)
        } catch (error: Throwable) {
          promise.reject("E_SMS_CONFIG", error.message ?: "could not save SMS config", error)
        }
      }
    }

    AsyncFunction("clearConfigAsync") { promise: Promise ->
      val ctx = context.applicationContext
      executor.execute {
        try {
          // Unlink/logout wipes everything, not just the credentials: queued
          // SMS bodies and acks must not survive an account switch.
          SmsStore.clearAll(ctx)
          SmsScheduler.cancel(ctx)
          promise.resolve(null)
        } catch (error: Throwable) {
          promise.reject("E_SMS_CONFIG", error.message ?: "could not clear SMS config", error)
        }
      }
    }

    AsyncFunction("isConfiguredAsync") { promise: Promise ->
      val ctx = appContext.reactContext
      promise.resolve(ctx != null && SmsStore.readConfig(ctx) != null)
    }

    AsyncFunction("drainCommandsAsync") { promise: Promise ->
      val ctx = context.applicationContext
      executor.execute {
        try {
          promise.resolve(SmsSync.drainCommands(ctx))
        } catch (error: Throwable) {
          Log.w(TAG, "drainCommandsAsync failed", error)
          promise.resolve(mapOf("attempted" to 0, "sent" to 0, "failed" to 0))
        }
      }
    }

    AsyncFunction("drainPendingInboundAsync") { promise: Promise ->
      val ctx = context.applicationContext
      executor.execute {
        try {
          promise.resolve(SmsSync.drainPendingInbound(ctx))
        } catch (error: Throwable) {
          Log.w(TAG, "drainPendingInboundAsync failed", error)
          promise.resolve(
            mapOf(
              "uploaded" to 0,
              "remaining" to SmsStore.inboundQueueSize(ctx),
            ),
          )
        }
      }
    }

    AsyncFunction("importHistoryAsync") { options: Map<String, Any?>?, promise: Promise ->
      val ctx = context.applicationContext
      val sinceMs = SmsUtil.asLong(options?.get("sinceMs"))
      executor.execute {
        try {
          promise.resolve(SmsSync.importHistory(ctx, sinceMs))
        } catch (error: Throwable) {
          Log.w(TAG, "importHistoryAsync failed", error)
          promise.resolve(
            mapOf(
              "imported" to 0,
              "uploaded" to 0,
              "remaining" to SmsStore.inboundQueueSize(ctx),
            ),
          )
        }
      }
    }
  }

  /** Active SIMs with their slot and the system's default-SMS flag. */
  private fun readSims(context: Context): List<Map<String, Any?>> {
    if (!SmsUtil.granted(context, SmsUtil.PHONE_STATE)) return emptyList()
    return try {
      val manager = context.getSystemService(SubscriptionManager::class.java)
        ?: return emptyList()
      val defaultSmsId = try {
        SubscriptionManager.getDefaultSmsSubscriptionId()
      } catch (_: Throwable) {
        SubscriptionManager.INVALID_SUBSCRIPTION_ID
      }
      val infos = try {
        manager.activeSubscriptionInfoList
      } catch (_: SecurityException) {
        null
      } ?: return emptyList()
      infos.map { info ->
        val name = try {
          info.displayName?.toString()?.trim()?.takeIf { it.isNotEmpty() }
            ?: info.carrierName?.toString()?.trim()?.takeIf { it.isNotEmpty() }
        } catch (_: Throwable) {
          null
        }
        mapOf(
          "subscriptionId" to info.subscriptionId,
          "slotIndex" to info.simSlotIndex,
          "displayName" to name,
          "isDefault" to (info.subscriptionId == defaultSmsId),
        )
      }
    } catch (error: Throwable) {
      Log.w(TAG, "could not read SIM subscriptions", error)
      emptyList()
    }
  }
}
