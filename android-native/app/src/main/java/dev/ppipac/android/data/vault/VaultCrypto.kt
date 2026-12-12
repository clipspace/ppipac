//Co-created by ai DeepSeek V4.1 Flash 1017
package dev.ppipac.android.data.vault

import dev.ppipac.android.data.api.Vault
import dev.ppipac.android.data.api.VaultKdf
import java.security.MessageDigest
import java.util.Base64
import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec
import org.bouncycastle.crypto.generators.Argon2BytesGenerator
import org.bouncycastle.crypto.modes.ChaCha20Poly1305
import org.bouncycastle.crypto.params.AEADParameters
import org.bouncycastle.crypto.params.Argon2Parameters
import org.bouncycastle.crypto.params.KeyParameter

class VaultException(val code: String, override val message: String) : Exception(message)

/**
 * The ppipac vault format, shared with packages/client-core/src/vault.ts.
 *
 *   KEK = Argon2id(secret, salt, m/t/p from the vault)
 *   plaintext DEK is wrapped with XChaCha20-Poly1305 under
 *   AAD "ppipac:v1:vault:<username>" and stored as nonce(24) || ciphertext+tag.
 *   The server verifies HMAC-SHA256(DEK, "ppipac:v1:verifier:<username>").
 *
 * Android has Argon2id neither in the OS nor in the JDK, hence BouncyCastle.
 * BouncyCastle has IETF ChaCha20-Poly1305 but not the XChaCha variant; the
 * 24-byte nonce is reduced with HChaCha20 first, exactly as the XChaCha draft
 * prescribes.
 */
object VaultCrypto {

    const val DEK_BYTES = 32
    const val NONCE_BYTES = 24
    const val TAG_BYTES = 16

    fun unlock(vault: Vault, secret: String, username: String): ByteArray {
        if (!vault.isEncrypted) {
            throw VaultException("plain_vault", "This account is not encrypted.")
        }
        val kdf = vault.kdf ?: throw VaultException("invalid_vault", "The vault has no KDF.")
        if (kdf.algo != "argon2id") {
            throw VaultException("invalid_vault", "Unsupported vault KDF.")
        }

        val salt: ByteArray
        val wrapped: ByteArray
        try {
            salt = Base64.getDecoder().decode(kdf.saltB64)
            wrapped = Base64.getDecoder().decode(vault.wrappedDekB64 ?: "")
        } catch (error: IllegalArgumentException) {
            throw VaultException("invalid_vault", "The vault is not valid base64.")
        }

        if (salt.size < 8 || wrapped.size < NONCE_BYTES + DEK_BYTES + TAG_BYTES) {
            throw VaultException("invalid_vault", "The vault is incomplete.")
        }

        val kek = deriveKek(secret, salt, kdf)
        val dek = try {
            val nonce = wrapped.copyOfRange(0, NONCE_BYTES)
            val ciphertext = wrapped.copyOfRange(NONCE_BYTES, wrapped.size)
            xchachaDecrypt(kek, nonce, vaultAad(username), ciphertext)
        } catch (error: Exception) {
            throw VaultException("wrong_secret", "Could not unwrap the vault.")
        } finally {
            kek.fill(0)
        }

        if (dek.size != DEK_BYTES) {
            dek.fill(0)
            throw VaultException("invalid_vault", "Unexpected key length.")
        }
        if (!verifyDek(vault, dek, username)) {
            dek.fill(0)
            throw VaultException("verifier_mismatch", "The key does not match the vault verifier.")
        }
        return dek
    }

    fun deriveKek(secret: String, salt: ByteArray, kdf: VaultKdf): ByteArray {
        if (kdf.mCost < 8 || kdf.tCost < 1 || kdf.pCost < 1) {
            throw VaultException("invalid_vault", "The vault KDF cost is invalid.")
        }
        val parameters = Argon2Parameters.Builder(Argon2Parameters.ARGON2_id)
            .withVersion(Argon2Parameters.ARGON2_VERSION_13)
            .withSalt(salt)
            .withMemoryAsKB(kdf.mCost)
            .withIterations(kdf.tCost)
            .withParallelism(kdf.pCost)
            .build()
        val generator = Argon2BytesGenerator()
        generator.init(parameters)
        val output = ByteArray(DEK_BYTES)
        generator.generateBytes(secret.toByteArray(Charsets.UTF_8), output)
        return output
    }

    fun computeVerifier(dek: ByteArray, username: String): ByteArray {
        val mac = Mac.getInstance("HmacSHA256")
        mac.init(SecretKeySpec(dek, "HmacSHA256"))
        return mac.doFinal("ppipac:v1:verifier:$username".toByteArray(Charsets.UTF_8))
    }

    fun verifyDek(vault: Vault, dek: ByteArray, username: String): Boolean {
        if (dek.size != DEK_BYTES) return false
        val expected = try {
            Base64.getDecoder().decode(vault.verifierB64 ?: "")
        } catch (error: IllegalArgumentException) {
            return false
        }
        return MessageDigest.isEqual(computeVerifier(dek, username), expected)
    }

    fun vaultAad(username: String): ByteArray =
        "ppipac:v1:vault:$username".toByteArray(Charsets.UTF_8)

    fun base64(bytes: ByteArray): String = Base64.getEncoder().encodeToString(bytes)

    /* ------------------------------------------------- XChaCha20-Poly1305 */

    fun xchachaDecrypt(key: ByteArray, nonce: ByteArray, aad: ByteArray, ciphertext: ByteArray): ByteArray {
        require(key.size == 32) { "key must be 32 bytes" }
        require(nonce.size == NONCE_BYTES) { "nonce must be 24 bytes" }
        val subkey = hchacha20(key, nonce.copyOfRange(0, 16))
        val ietfNonce = ByteArray(12).also { target ->
            nonce.copyInto(target, destinationOffset = 4, startIndex = 16, endIndex = 24)
        }
        val aead = ChaCha20Poly1305()
        aead.init(false, AEADParameters(KeyParameter(subkey), 128, ietfNonce, aad))
        val output = ByteArray(ciphertext.size)
        var written = aead.processBytes(ciphertext, 0, ciphertext.size, output, 0)
        written += aead.doFinal(output, written)
        return output.copyOf(written)
    }

    fun xchachaEncrypt(key: ByteArray, nonce: ByteArray, aad: ByteArray, plaintext: ByteArray): ByteArray {
        require(key.size == 32) { "key must be 32 bytes" }
        require(nonce.size == NONCE_BYTES) { "nonce must be 24 bytes" }
        val subkey = hchacha20(key, nonce.copyOfRange(0, 16))
        val ietfNonce = ByteArray(12).also { target ->
            nonce.copyInto(target, destinationOffset = 4, startIndex = 16, endIndex = 24)
        }
        val aead = ChaCha20Poly1305()
        aead.init(true, AEADParameters(KeyParameter(subkey), 128, ietfNonce, aad))
        val output = ByteArray(plaintext.size + TAG_BYTES)
        var written = aead.processBytes(plaintext, 0, plaintext.size, output, 0)
        written += aead.doFinal(output, written)
        return output.copyOf(written)
    }

    /** HChaCha20 (draft-irtf-cfrg-xchacha, section 2.2). */
    fun hchacha20(key: ByteArray, nonce16: ByteArray): ByteArray {
        require(key.size == 32) { "key must be 32 bytes" }
        require(nonce16.size == 16) { "nonce must be 16 bytes" }
        val state = IntArray(16)
        state[0] = 0x61707865
        state[1] = 0x3320646e
        state[2] = 0x79622d32
        state[3] = 0x6b206574
        for (index in 0 until 8) state[4 + index] = littleEndianInt(key, index * 4)
        for (index in 0 until 4) state[12 + index] = littleEndianInt(nonce16, index * 4)

        repeat(10) {
            quarterRound(state, 0, 4, 8, 12)
            quarterRound(state, 1, 5, 9, 13)
            quarterRound(state, 2, 6, 10, 14)
            quarterRound(state, 3, 7, 11, 15)
            quarterRound(state, 0, 5, 10, 15)
            quarterRound(state, 1, 6, 11, 12)
            quarterRound(state, 2, 7, 8, 13)
            quarterRound(state, 3, 4, 9, 14)
        }

        val output = ByteArray(32)
        for (index in 0 until 4) writeLittleEndian(state[index], output, index * 4)
        for (index in 0 until 4) writeLittleEndian(state[12 + index], output, 16 + index * 4)
        return output
    }

    private fun quarterRound(state: IntArray, a: Int, b: Int, c: Int, d: Int) {
        state[a] += state[b]; state[d] = rotateLeft(state[d] xor state[a], 16)
        state[c] += state[d]; state[b] = rotateLeft(state[b] xor state[c], 12)
        state[a] += state[b]; state[d] = rotateLeft(state[d] xor state[a], 8)
        state[c] += state[d]; state[b] = rotateLeft(state[b] xor state[c], 7)
    }

    private fun rotateLeft(value: Int, bits: Int): Int = (value shl bits) or (value ushr (32 - bits))

    private fun littleEndianInt(bytes: ByteArray, offset: Int): Int =
        (bytes[offset].toInt() and 0xff) or
            ((bytes[offset + 1].toInt() and 0xff) shl 8) or
            ((bytes[offset + 2].toInt() and 0xff) shl 16) or
            ((bytes[offset + 3].toInt() and 0xff) shl 24)

    private fun writeLittleEndian(value: Int, target: ByteArray, offset: Int) {
        target[offset] = (value and 0xff).toByte()
        target[offset + 1] = ((value ushr 8) and 0xff).toByte()
        target[offset + 2] = ((value ushr 16) and 0xff).toByte()
        target[offset + 3] = ((value ushr 24) and 0xff).toByte()
    }
}
