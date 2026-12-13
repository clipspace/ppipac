//Co-created by ai DeepSeek V4.1 Flash 1017
package dev.ppipac.spike.data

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
 * The ppipac vault, byte-for-byte compatible with
 * `packages/client-core/src/vault.ts`:
 *
 *   KEK = Argon2id(secret, salt, m/t/p from the vault)
 *   wrapped_dek = XChaCha20-Poly1305(KEK, nonce24, AAD "ppipac:v1:vault:<user>")
 *   verifier    = HMAC-SHA256(DEK, "ppipac:v1:verifier:<user>")
 *
 * The server needs the raw DEK once per session (`POST /auth/unlock`); after
 * that it serves plaintext, so the phone never re-decrypts message bodies.
 *
 * Android has neither Argon2id nor XChaCha20-Poly1305, hence BouncyCastle for
 * both. BC implements *IETF* ChaCha20-Poly1305 (12-byte nonce); the XChaCha
 * 24-byte nonce is reduced with HChaCha20 first, exactly as the draft says.
 */
object VaultCrypto {

    const val DEK_BYTES = 32
    const val NONCE_BYTES = 24
    const val TAG_BYTES = 16

    fun unlock(vault: Vault, secret: String, username: String): ByteArray {
        if (!vault.encrypted) {
            throw VaultException("plain_vault", "This account is not encrypted.")
        }
        val kdf = vault.kdfAlgo
        if (kdf != "argon2id") {
            throw VaultException("invalid_vault", "Unsupported vault KDF.")
        }
        if (vault.mCost < 8 || vault.tCost < 1 || vault.pCost < 1) {
            throw VaultException("invalid_vault", "Invalid vault KDF cost.")
        }

        val salt: ByteArray
        val wrapped: ByteArray
        try {
            salt = Base64.getDecoder().decode(vault.saltB64 ?: "")
            wrapped = Base64.getDecoder().decode(vault.wrappedDekB64 ?: "")
        } catch (_: IllegalArgumentException) {
            throw VaultException("invalid_vault", "The vault is not valid base64.")
        }
        if (salt.size < 8 || wrapped.size < NONCE_BYTES + DEK_BYTES + TAG_BYTES) {
            throw VaultException("invalid_vault", "The vault is incomplete.")
        }

        val kek = deriveKek(secret, salt, vault.mCost, vault.tCost, vault.pCost)
        val dek = try {
            xchachaDecrypt(
                key = kek,
                nonce = wrapped.copyOfRange(0, NONCE_BYTES),
                aad = vaultAad(username),
                ciphertext = wrapped.copyOfRange(NONCE_BYTES, wrapped.size),
            )
        } catch (_: Exception) {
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
            throw VaultException("verifier_mismatch", "That key does not belong to this vault.")
        }
        return dek
    }

    fun deriveKek(secret: String, salt: ByteArray, mCost: Int, tCost: Int, pCost: Int): ByteArray {
        val parameters = Argon2Parameters.Builder(Argon2Parameters.ARGON2_id)
            .withVersion(Argon2Parameters.ARGON2_VERSION_13)
            .withSalt(salt)
            .withMemoryAsKB(mCost)
            .withIterations(tCost)
            .withParallelism(pCost)
            .build()
        val generator = Argon2BytesGenerator()
        generator.init(parameters)
        val out = ByteArray(DEK_BYTES)
        generator.generateBytes(secret.toByteArray(Charsets.UTF_8), out)
        return out
    }

    fun verifyDek(vault: Vault, dek: ByteArray, username: String): Boolean {
        if (dek.size != DEK_BYTES) return false
        val expected = try {
            Base64.getDecoder().decode(vault.verifierB64 ?: "")
        } catch (_: IllegalArgumentException) {
            return false
        }
        val mac = Mac.getInstance("HmacSHA256")
        mac.init(SecretKeySpec(dek, "HmacSHA256"))
        val actual = mac.doFinal("ppipac:v1:verifier:$username".toByteArray(Charsets.UTF_8))
        return MessageDigest.isEqual(actual, expected)
    }

    fun vaultAad(username: String): ByteArray =
        "ppipac:v1:vault:$username".toByteArray(Charsets.UTF_8)

    /* -------------------------------------------- XChaCha20-Poly1305 (draft) */

    fun xchachaDecrypt(key: ByteArray, nonce: ByteArray, aad: ByteArray, ciphertext: ByteArray): ByteArray {
        require(key.size == 32) { "key must be 32 bytes" }
        require(nonce.size == NONCE_BYTES) { "nonce must be 24 bytes" }
        val subkey = hchacha20(key, nonce.copyOfRange(0, 16))
        val ietfNonce = ByteArray(12)
        nonce.copyInto(ietfNonce, destinationOffset = 4, startIndex = 16, endIndex = 24)
        val aead = ChaCha20Poly1305()
        aead.init(false, AEADParameters(KeyParameter(subkey), 128, ietfNonce, aad))
        val out = ByteArray(aead.getOutputSize(ciphertext.size))
        var written = aead.processBytes(ciphertext, 0, ciphertext.size, out, 0)
        written += aead.doFinal(out, written)
        return out.copyOf(written)
    }

    /** HChaCha20, draft-irtf-cfrg-xchacha §2.2. */
    fun hchacha20(key: ByteArray, nonce16: ByteArray): ByteArray {
        require(key.size == 32) { "key must be 32 bytes" }
        require(nonce16.size == 16) { "nonce must be 16 bytes" }
        val state = IntArray(16)
        state[0] = 0x61707865 // "expa"
        state[1] = 0x3320646e // "nd 3"
        state[2] = 0x79622d32 // "2-by"
        state[3] = 0x6b206574 // "te k"
        for (i in 0 until 8) state[4 + i] = leInt(key, i * 4)
        for (i in 0 until 4) state[12 + i] = leInt(nonce16, i * 4)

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

        val out = ByteArray(32)
        for (i in 0 until 4) putLeInt(state[i], out, i * 4)
        for (i in 0 until 4) putLeInt(state[12 + i], out, 16 + i * 4)
        return out
    }

    private fun quarterRound(s: IntArray, a: Int, b: Int, c: Int, d: Int) {
        s[a] += s[b]; s[d] = rotl(s[d] xor s[a], 16)
        s[c] += s[d]; s[b] = rotl(s[b] xor s[c], 12)
        s[a] += s[b]; s[d] = rotl(s[d] xor s[a], 8)
        s[c] += s[d]; s[b] = rotl(s[b] xor s[c], 7)
    }

    private fun rotl(value: Int, bits: Int): Int = (value shl bits) or (value ushr (32 - bits))

    private fun leInt(bytes: ByteArray, at: Int): Int =
        (bytes[at].toInt() and 0xff) or
            ((bytes[at + 1].toInt() and 0xff) shl 8) or
            ((bytes[at + 2].toInt() and 0xff) shl 16) or
            ((bytes[at + 3].toInt() and 0xff) shl 24)

    private fun putLeInt(value: Int, target: ByteArray, at: Int) {
        target[at] = (value and 0xff).toByte()
        target[at + 1] = ((value ushr 8) and 0xff).toByte()
        target[at + 2] = ((value ushr 16) and 0xff).toByte()
        target[at + 3] = ((value ushr 24) and 0xff).toByte()
    }
}
