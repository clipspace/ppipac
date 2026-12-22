package dev.ppipac.mobile.sms

import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import android.util.Log
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

private const val TAG = "ppipac-sms"
private const val KEYSTORE = "AndroidKeyStore"
private const val ALIAS = "ppipac.sms.device_token"
private const val TRANSFORMATION = "AES/GCM/NoPadding"
private const val IV_BYTES = 12
private const val TAG_BITS = 128

/**
 * The SMS device token at rest, encrypted with a non-exportable Android
 * Keystore key.
 *
 * `ppipac.sms` is excluded from Auto Backup, but a rooted device or a leaked
 * data directory still exposes plain SharedPreferences. With this the stored
 * value is only ciphertext; the AES key never leaves the keystore.
 */
internal object SmsSecrets {
  @Volatile
  private var cached: String? = null

  fun encrypt(plaintext: String): String {
    val cipher = Cipher.getInstance(TRANSFORMATION)
    cipher.init(Cipher.ENCRYPT_MODE, key())
    val encrypted = cipher.doFinal(plaintext.toByteArray(Charsets.UTF_8))
    val combined = cipher.iv + encrypted
    cached = plaintext
    return Base64.encodeToString(combined, Base64.NO_WRAP)
  }

  /** Null when the keystore entry is gone (restore, reinstall, key reset). */
  fun decrypt(stored: String): String? {
    cached?.let { return it }
    if (stored.isEmpty()) return null
    return try {
      val combined = Base64.decode(stored, Base64.NO_WRAP)
      if (combined.size <= IV_BYTES) return null
      val cipher = Cipher.getInstance(TRANSFORMATION)
      cipher.init(
        Cipher.DECRYPT_MODE,
        key(),
        GCMParameterSpec(TAG_BITS, combined, 0, IV_BYTES),
      )
      val plaintext = String(
        cipher.doFinal(combined, IV_BYTES, combined.size - IV_BYTES),
        Charsets.UTF_8,
      )
      cached = plaintext
      plaintext
    } catch (error: Exception) {
      Log.w(TAG, "stored SMS device token cannot be decrypted", error)
      null
    }
  }

  fun clear() {
    cached = null
  }

  @Synchronized
  private fun key(): SecretKey {
    val keyStore = KeyStore.getInstance(KEYSTORE).apply { load(null) }
    (keyStore.getEntry(ALIAS, null) as? KeyStore.SecretKeyEntry)?.let {
      return it.secretKey
    }
    val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE)
    generator.init(
      KeyGenParameterSpec.Builder(
        ALIAS,
        KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT,
      )
        .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
        .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
        .setKeySize(256)
        .build(),
    )
    return generator.generateKey()
  }
}
