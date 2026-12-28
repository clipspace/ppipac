package dev.ppipac.spike

import dev.ppipac.spike.data.LinkPartKind
import dev.ppipac.spike.data.buildMentionIndex
import dev.ppipac.spike.data.extractUrls
import dev.ppipac.spike.data.findLinks
import dev.ppipac.spike.data.linkify
import dev.ppipac.spike.data.MentionSource
import dev.ppipac.spike.data.normalizeUrl
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** `lib/link-preview.ts` detection/normalization and `lib/format.ts` linkify. */
class LinkTextTest {

    @Test
    fun linkifySeparatesLinksMentionsAndWords() {
        val parts = linkify("hey @Anna see https://example.com/photo now")
        assertEquals(
            listOf(
                LinkPartKind.Text,
                LinkPartKind.Mention,
                LinkPartKind.Text,
                LinkPartKind.Link,
                LinkPartKind.Text,
            ),
            parts.map { it.kind },
        )
        assertEquals("@Anna", parts[1].value)
        assertEquals("https://example.com/photo", parts[3].href)
        assertEquals("https://example.com/photo", parts[3].value)
    }

    @Test
    fun linkifyResolvesRawJidMentionsAndWholeDisplayNames() {
        val names = mapOf("420776123456" to "Anna")
        val parts = linkify("hey @420776123456 thanks", names)
        assertEquals(listOf("hey ", "@Anna", " thanks"), parts.map { it.value })
        assertEquals(LinkPartKind.Mention, parts[1].kind)

        val full = mapOf("125413296730353" to "Jakub Sixta")
        assertEquals(
            listOf("@Jakub Sixta", " ty des taky"),
            linkify("@Jakub Sixta ty des taky", full).map { it.value },
        )
        assertEquals(
            listOf("@Jakub Sixta", " ty des taky"),
            linkify("@125413296730353 ty des taky", full).map { it.value },
        )
        assertEquals(
            listOf("@Jakub Sixta"),
            linkify("@Jakub Sixta", full).map { it.value },
        )
    }

    @Test
    fun linkifyRejectsAddressesAsMentionsAndLinkifiesBareDomains() {
        assertTrue(linkify("mail me@example.com or a@b").all { it.kind == LinkPartKind.Text })
        val bare = linkify("kdyžtak clipspace.djt-group.com")
        assertEquals(LinkPartKind.Text, bare[0].kind)
        assertEquals("kdyžtak ", bare[0].value)
        assertEquals(LinkPartKind.Link, bare[1].kind)
        assertEquals("clipspace.djt-group.com", bare[1].value)
        assertEquals("https://clipspace.djt-group.com/", bare[1].href)

        val withPath = linkify("www.example.com/a, dík")
        assertEquals("www.example.com/a", withPath[0].value)
        assertEquals("https://www.example.com/a", withPath[0].href)
        assertEquals(", dík", withPath[1].value)

        val explicit = linkify("http://example.com/Path")[0]
        assertEquals(LinkPartKind.Link, explicit.kind)
        assertEquals("http://example.com/Path", explicit.value)
        assertEquals("http://example.com/Path", explicit.href)
    }

    @Test
    fun emailsLocalhostIpsAndFilenamesStayPlainText() {
        for (text in listOf(
            "mail jakub@example.com",
            "foo.bar@example.com",
            "foo@gmail.com",
            "localhost:3000",
            "127.0.0.1",
            "report.pdf",
            "file:///etc/passwd",
        )) {
            assertTrue(text, linkify(text).all { it.kind == LinkPartKind.Text })
        }
    }

    @Test
    fun fullUnicodeDomainsLinkEntirely() {
        for (domain in listOf("münich.com", "české.cz", "žluťoučký.cz")) {
            val links = linkify("mrkni $domain dík").filter { it.kind == LinkPartKind.Link }
            assertEquals(domain, 1, links.size)
            assertEquals(domain, links[0].value)
            assertTrue(links[0].href!!.startsWith("https://"))
        }
        assertTrue(linkify("foo@gmail.com").all { it.kind == LinkPartKind.Text })
        assertEquals(
            listOf(LinkPartKind.Text),
            linkify("já ho znám ze školy").map { it.kind },
        )
    }

    @Test
    fun normalizeUrlMatchesHttpBareIdnAndRejectsBadInput() {
        assertEquals("https://example.com/Path/?a=1", normalizeUrl("https://Example.COM/Path/?a=1#frag"))
        assertEquals("http://example.com/", normalizeUrl("http://example.com"))
        assertNull(normalizeUrl("file:///etc/passwd"))
        assertNull(normalizeUrl("data:text/html,hi"))
        assertNull(normalizeUrl("gopher://example.com/"))
        assertNull(normalizeUrl("mailto:someone@example.com"))
        assertNull(normalizeUrl("https://user:pass@example.com/"))
        assertNull(normalizeUrl("   "))
        assertNull(normalizeUrl("https://example.com/" + "a".repeat(2050)))

        assertEquals("https://example.com/", normalizeUrl("example.com"))
        assertEquals("https://example.com/path", normalizeUrl("example.com/path"))
        assertEquals("https://www.example.com/path", normalizeUrl("www.example.com/path"))
        assertEquals("https://clipspace.djt-group.com/", normalizeUrl("clipspace.djt-group.com"))
        assertEquals("https://sub.domain.co.uk:8080/x?y=1", normalizeUrl("sub.domain.co.uk:8080/x?y=1#z"))
        assertEquals("https://example.xn--p1ai/a", normalizeUrl("example.xn--p1ai/a"))
        assertEquals("http://example.com/Path?a=1", normalizeUrl("http://example.com/Path?a=1"))

        assertNull(normalizeUrl("user@example.com"))
        assertNull(normalizeUrl("localhost"))
        assertNull(normalizeUrl("localhost:3000"))
        assertNull(normalizeUrl("foo.localhost/x"))
        assertNull(normalizeUrl("127.0.0.1"))
        assertNull(normalizeUrl("192.168.1.10:8080"))
        assertNull(normalizeUrl("example.com:99999/x"))
        assertNull(normalizeUrl("example.com:0"))
        assertNull(normalizeUrl("report.pdf"))
        assertNull(normalizeUrl("photo.jpg"))
        assertNull(normalizeUrl("foo.123"))
        assertEquals("https://xn--mnich-kva.com/", normalizeUrl("münich.com"))
        assertEquals("https://xn--esk-dma0p.cz/", normalizeUrl("české.cz"))
        assertEquals("https://xn--luouk-uva4it5a4g.cz/", normalizeUrl("žluťoučký.cz"))
        assertEquals("https://xn--ber-goa.example.com/a", normalizeUrl("über.example.com/a"))
        assertNull(normalizeUrl("foo@gmail.com"))
    }

    @Test
    fun extractUrlsTrimsPunctuationDedupesCapsAndExtractsBareDomains() {
        assertEquals(listOf("https://example.com/post"), extractUrls("See https://example.com/post."))
        assertEquals(
            listOf("https://example.com/a/b", "https://example.org/x"),
            extractUrls("Read \"https://example.com/a/b,\" and (https://example.org/x)"),
        )
        assertEquals(
            listOf("https://en.wikipedia.org/wiki/Foo_(bar)"),
            extractUrls("(https://en.wikipedia.org/wiki/Foo_(bar))"),
        )
        assertEquals(
            listOf("https://example.com/contact"),
            extractUrls("Mail jakub@example.com or https://example.com/contact"),
        )
        assertEquals(emptyList<String>(), extractUrls("user@https://example.com and wordhttps://example.com"))
        assertEquals(emptyList<String>(), extractUrls("mailto:someone@example.com"))
        val text = "https://example.com/a#one https://example.com/a#two https://example.com/b https://example.com/c https://example.com/d"
        assertEquals(
            listOf("https://example.com/a", "https://example.com/b", "https://example.com/c"),
            extractUrls(text),
        )
        assertEquals(listOf("https://example.com/a"), extractUrls(text, 1))
        assertEquals(emptyList<String>(), extractUrls(null))
        assertEquals(emptyList<String>(), extractUrls(""))
        assertEquals(emptyList<String>(), extractUrls("no links here, just email a@b.co"))
        assertEquals(listOf("https://clipspace.djt-group.com/"), extractUrls("kdyžtak clipspace.djt-group.com"))
        assertEquals(
            listOf(
                "https://www.example.com/a",
                "https://sub.domain.co.uk:8080/x?y=1",
                "https://example.org/",
            ),
            extractUrls("mrkni www.example.com/a, sub.domain.co.uk:8080/x?y=1#z a (example.org) dík"),
        )
        assertEquals(listOf("https://example.com/story"), extractUrls("example.com/story."))
        assertEquals(listOf("https://example.com/"), extractUrls("napiš na jakub@example.com nebo example.com"))
        assertEquals(
            emptyList<String>(),
            extractUrls("foo.bar@example.com /etc/example.com localhost:3000 127.0.0.1 report.pdf"),
        )
        assertEquals(
            listOf("http://example.com/x", "https://a.example.com/"),
            extractUrls("http://example.com/x a.example.com"),
        )
        assertEquals(listOf("https://xn--mnich-kva.com/"), extractUrls("münich.com"))
        assertEquals(
            listOf("https://xn--esk-dma0p.cz/", "https://xn--luouk-uva4it5a4g.cz/"),
            extractUrls("mrkni české.cz a žluťoučký.cz"),
        )
        assertEquals(listOf("https://xn--mnich-kva.com/", "https://nich.com/"), extractUrls("napiš na münich.com, ne na nich.com"))
    }

    @Test
    fun findLinksReportsOffsetsAndHrefs() {
        val links = findLinks("mrkni example.com teď")
        assertEquals(1, links.size)
        assertEquals(6, links[0].start)
        assertEquals(17, links[0].end)
        assertEquals("https://example.com/", links[0].href)
        assertEquals("https://example.com/", links[0].url)
        assertFalse(links.any { it.text.contains(" ") })
        assertEquals(1, findLinks("see https://example.com/x#frag and more").size)
        assertEquals("https://example.com/x#frag", findLinks("see https://example.com/x#frag")[0].href)
        assertEquals("https://example.com/x", findLinks("see https://example.com/x#frag")[0].url)
    }

    @Test
    fun mentionIndexValidatesNamesAndMergesPhoneTwins() {
        val index = buildMentionIndex(
            listOf(
                MentionSource(id = "420602051566@s.whatsapp.net", phone = "420602051566", name = "Anna"),
                MentionSource(id = "247570538430587@lid", phone = "+420 602 051 566", name = null),
                MentionSource(id = "420602051566@s.whatsapp.net", name = "+420∙∙∙∙∙∙∙66"),
                MentionSource(id = "999@lid", name = "+420∙∙∙∙∙∙∙66"),
            ),
        )
        assertEquals("Anna", index["420602051566"])
        assertEquals("Anna", index["247570538430587"])
        assertNull(index["999"])
        assertFalse(index.values.any { it.contains("∙") })
    }
}
