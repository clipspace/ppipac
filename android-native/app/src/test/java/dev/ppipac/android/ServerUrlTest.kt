//Co-created by ai DeepSeek V4.1 Flash 1017
package dev.ppipac.android

import dev.ppipac.android.util.ServerUrl
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class ServerUrlTest {

    @Test
    fun publicHostWithoutSchemeGetsHttps() {
        assertEquals("https://ppipac.example.org", ServerUrl.normalize("ppipac.example.org"))
    }

    @Test
    fun lanHttpIsKept() {
        assertEquals("http://192.168.1.20:8080", ServerUrl.normalize("http://192.168.1.20:8080/"))
    }

    @Test
    fun explicitApiPathIsStripped() {
        assertEquals(
            "https://ppipac.example.org",
            ServerUrl.normalize("https://ppipac.example.org/api/v1"),
        )
    }

    @Test
    fun publicHttpWithoutPortIsUpgraded() {
        assertEquals(
            "https://ppipac.example.org",
            ServerUrl.normalize("http://ppipac.example.org"),
        )
    }

    @Test
    fun singleLabelHostWithPortIsAccepted() {
        assertEquals("https://myserver:8080", ServerUrl.normalize("myserver:8080"))
    }

    @Test
    fun singleLabelHostWithoutPortIsRejected() {
        val error = runCatching { ServerUrl.normalize("myserver") }.exceptionOrNull()
        assertTrue(error is IllegalArgumentException)
    }

    @Test
    fun localhostIsLocalPlainHttp() {
        assertEquals("http://localhost:8080", ServerUrl.normalize("localhost:8080"))
    }

    @Test
    fun queryAndFragmentAreDropped() {
        assertEquals(
            "https://ppipac.example.org",
            ServerUrl.normalize("https://ppipac.example.org/?x=1#frag"),
        )
    }
}
