package dev.ppipac.spike

import dev.ppipac.spike.data.Vault
import dev.ppipac.spike.data.VaultCrypto
import dev.ppipac.spike.data.VaultException
import java.util.Base64
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Assert.fail
import org.junit.Test

/**
 * Interop, not self-consistency: every expected value here was produced by the
 * real client (`@noble/ciphers` + `@noble/hashes`, the libraries
 * `packages/client-core/src/vault.ts` uses). If these pass, a Kotlin client can
 * open a vault the Expo app created.
 */
class VaultCryptoTest {

    private val hex = "0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f20"

    private val fixture = Vault(
        encrypted = true,
        kdfAlgo = "argon2id",
        kdfKekSource = "password",
        saltB64 = "MDEyMzQ1Njc4OWFiY2RlZg==",
        mCost = 19456,
        tCost = 2,
        pCost = 1,
        wrappedDekB64 = "QEFCQ0RFRkdISUpLTE1OT1BRUlNUVVZXx3rm445+DNldDdJBMmNvzT2QitmZrc+0qi3fWlmhIEeHoPaTbTSW72w70IIkKxuP",
        verifierB64 = "yjzaN75Ne4NtE3fQAx1KLYGkggb6/3GLmLMIFbd0cU0=",
    )

    @Test
    fun `unlocks a vault created by the React Native client`() {
        val dek = VaultCrypto.unlock(fixture, "spike-password", "alice")
        // The DEK the reference implementation wrapped. A wrong HChaCha20
        // subkey or a wrong AEAD nonce fails here first.
        assertArrayEquals(fromHex(hex), dek)
    }

    @Test
    fun `wrong password fails before the verifier`() {
        val error = assertThrows(VaultException::class.java) {
            VaultCrypto.unlock(fixture, "not-the-password", "alice")
        }
        assertEquals("wrong_secret", error.code)
    }

    @Test
    fun `argon2id matches the reference implementation`() {
        val kek = VaultCrypto.deriveKek(
            secret = "correct horse",
            salt = "0123456789abcdef".toByteArray(),
            mCost = 19456,
            tCost = 2,
            pCost = 1,
        )
        assertEquals(
            "ae4d8c8b713876044c8347c76986a9b5655944aaacfffe9bea4dff9e7b6a1899",
            toHex(kek),
        )
    }

    @Test
    fun `xchacha20poly1305 matches the reference implementation`() {
        val key = ByteArray(32) { it.toByte() }
        val nonce = ByteArray(24) { (0x40 + it).toByte() }
        val ciphertext = fromHex(
            "a0516050a1951075e4d4e5ccc0eb0bb2f4d5d5e4792c3eea191192336c7603e4" +
                "7e9c220234e8fd309bdd9368c21ee436072b0dfdbbd93d4cfad6c1",
        )
        val plain = VaultCrypto.xchachaDecrypt(
            key = key,
            nonce = nonce,
            aad = "ppipac:v1:vault:alice".toByteArray(),
            ciphertext = ciphertext,
        )
        assertEquals("the quick brown fox jumps over the lazy dog", String(plain))
    }

    @Test
    fun `a tampered ciphertext is rejected`() {
        val key = ByteArray(32) { it.toByte() }
        val nonce = ByteArray(24) { (0x40 + it).toByte() }
        val ciphertext = fromHex(
            "a0516050a1951075e4d4e5ccc0eb0bb2f4d5d5e4792c3eea191192336c7603e4" +
                "7e9c220234e8fd309bdd9368c21ee436072b0dfdbbd93d4cfad6c1",
        )
        ciphertext[0] = (ciphertext[0] + 1).toByte()
        try {
            VaultCrypto.xchachaDecrypt(key, nonce, "ppipac:v1:vault:alice".toByteArray(), ciphertext)
            fail("tampered ciphertext must not decrypt")
        } catch (_: Exception) {
            // Expected: the Poly1305 tag check fails.
        }
    }

    private fun fromHex(value: String): ByteArray =
        ByteArray(value.length / 2) { value.substring(it * 2, it * 2 + 2).toInt(16).toByte() }

    private fun toHex(bytes: ByteArray): String = bytes.joinToString("") { "%02x".format(it) }
}
