//Co-created by ai DeepSeek V4.1 Flash 1017
package dev.ppipac.android

import dev.ppipac.android.data.api.Vault
import dev.ppipac.android.data.api.VaultKdf
import dev.ppipac.android.data.vault.VaultCrypto
import java.util.Base64
import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class VaultCryptoTest {

    private fun hex(value: String): ByteArray =
        value.chunked(2).map { it.toInt(16).toByte() }.toByteArray()

    @Test
    fun hchacha20MatchesTheXChaChaDraftVector() {
        val key = hex("000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f")
        val nonce = hex("000000090000004a0000000031415927")
        val expected = hex("82413b4227b27bfed30e42508a877d73a0f9e4d58a74a853c12ec41326d3ecdc")
        assertArrayEquals(expected, VaultCrypto.hchacha20(key, nonce))
    }

    @Test
    fun xchacha20Poly1305MatchesTheDraftAeadVector() {
        val plaintext = (
            "Ladies and Gentlemen of the class of '99: If I could offer you only " +
                "one tip for the future, sunscreen would be it."
            ).toByteArray(Charsets.US_ASCII)
        val aad = hex("50515253c0c1c2c3c4c5c6c7")
        val key = hex("808182838485868788898a8b8c8d8e8f909192939495969798999a9b9c9d9e9f")
        val nonce = hex("404142434445464748494a4b4c4d4e4f5051525354555657")
        val expected = hex(
            "bd6d179d3e83d43b9576579493c0e939572a1700252bfaccbed2902c21396cbb" +
                "731c7f1b0b4aa6440bf3a82f4eda7e39ae64c6708c54c216cb96b72e1213b452" +
                "2f8c9ba40db5d945b11b69b982c1bb9e3f3fac2bc369488f76b2383565d3fff9" +
                "21f9664c97637da9768812f615c68b13b52ec0875924c1c7987947deafd8780acf49",
        )
        assertArrayEquals(expected, VaultCrypto.xchachaEncrypt(key, nonce, aad, plaintext))
        assertArrayEquals(
            plaintext,
            VaultCrypto.xchachaDecrypt(key, nonce, aad, expected),
        )
    }

    @Test
    fun verifierIsHmacSha256OfTheDek() {
        val dek = ByteArray(32) { it.toByte() }
        val mac = Mac.getInstance("HmacSHA256")
        mac.init(SecretKeySpec(dek, "HmacSHA256"))
        val expected = mac.doFinal("ppipac:v1:verifier:alice".toByteArray())
        assertArrayEquals(expected, VaultCrypto.computeVerifier(dek, "alice"))
    }

    @Test
    fun unlockOpensAConstructedVaultAndRejectsTheWrongSecret() {
        val username = "alice"
        val secret = "correct horse battery staple"
        val salt = ByteArray(16) { (it * 3).toByte() }
        val nonce = ByteArray(VaultCrypto.NONCE_BYTES) { (it * 7).toByte() }
        val dek = ByteArray(VaultCrypto.DEK_BYTES) { (it + 1).toByte() }
        val kdf = VaultKdf(
            algo = "argon2id",
            kekSource = "password",
            saltB64 = Base64.getEncoder().encodeToString(salt),
            mCost = 16,
            tCost = 1,
            pCost = 1,
        )
        val kek = VaultCrypto.deriveKek(secret, salt, kdf)
        val wrapped = VaultCrypto.xchachaEncrypt(
            kek,
            nonce,
            VaultCrypto.vaultAad(username),
            dek,
        )
        val vault = Vault(
            version = 1,
            mode = "encrypted",
            kdf = kdf,
            wrappedDekB64 = Base64.getEncoder().encodeToString(nonce + wrapped),
            verifierB64 = Base64.getEncoder().encodeToString(
                VaultCrypto.computeVerifier(dek, username),
            ),
        )

        assertEquals("password", vault.secretKind)
        assertArrayEquals(dek, VaultCrypto.unlock(vault, secret, username))
        assertFalse(
            runCatching { VaultCrypto.unlock(vault, "wrong secret", username) }.isSuccess,
        )
        assertTrue(VaultCrypto.verifyDek(vault, dek, username))
    }
}
