package dev.ppipac.spike

import dev.ppipac.spike.data.Chat
import dev.ppipac.spike.data.ChatParticipant
import dev.ppipac.spike.data.ChatTitleLike
import dev.ppipac.spike.data.Contact
import dev.ppipac.spike.data.ContactSearchOptions
import dev.ppipac.spike.data.ContactSearchPrefs
import dev.ppipac.spike.data.DeviceName
import dev.ppipac.spike.data.buildContactDirectory
import dev.ppipac.spike.data.chatMatchesQuery
import dev.ppipac.spike.data.contactDisplayName
import dev.ppipac.spike.data.contactForChat
import dev.ppipac.spike.data.contactMatchesQuery
import dev.ppipac.spike.data.foldSearchText
import dev.ppipac.spike.data.identityLookupKeys
import dev.ppipac.spike.data.isBareLidPhone
import dev.ppipac.spike.data.isMaskedPlaceholder
import dev.ppipac.spike.data.isPlaceholderName
import dev.ppipac.spike.data.lookupIdentityMap
import dev.ppipac.spike.data.participantDisplayName
import dev.ppipac.spike.data.phoneFromIdentity
import dev.ppipac.spike.data.phoneQueryDigits
import dev.ppipac.spike.data.resolveChatTitle
import dev.ppipac.spike.data.senderDisplayName
import dev.ppipac.spike.data.validDisplayName
import dev.ppipac.spike.data.validPhoneNumber
import dev.ppipac.spike.data.validPhoneNumberForIdentity
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** `lib/contact-names.ts`, `search-fold.ts` and `contact-search.ts`. */
class ContactNamesTest {

    private val lid = "247570538430587@lid"
    private val pn = "420602051566@s.whatsapp.net"
    private val phone = "+420 602 051 566"
    private val digits = "420602051566"

    private fun chat(
        id: String,
        title: String,
        kind: String = "direct",
        source: String = "whatsapp",
        remoteId: String? = null,
        preview: String? = null,
        lastText: String? = null,
        labels: List<String> = emptyList(),
        muted: Boolean = false,
        accountId: String? = null,
    ) = Chat(
        id = id,
        title = title,
        kind = kind,
        unreadCount = 0,
        muted = muted,
        lastMessageAt = null,
        preview = preview,
        lastMessageId = null,
        lastDirection = null,
        source = source,
        remoteId = remoteId,
        labels = labels,
        lastMessageText = lastText,
        accountId = accountId,
    )

    @Test
    fun validDisplayNameRejectsPlaceholdersAndKeepsRealNames() {
        for (bad in listOf(
            "",
            "   ",
            "+420∙∙∙∙∙∙∙66",
            "+420•••••••66",
            "+420******66",
            "+420●●●●●●●66",
            "+420▪▪▪▪▪▪▪66",
            "+420………66",
            "***",
            "+420 602 051 566",
            "420602051566",
            "+420602051566",
            "247570538430587@lid",
            "420602051566@s.whatsapp.net",
            "120363041208266147@g.us",
            "123@newsletter",
            "status@broadcast",
            "12345678-1234-1234-1234-123456789012",
            "anna@example.com",
            "Unknown",
            "Unknown member",
            "Someone",
            "Neznámý člen",
            "Někdo",
            "User",
            "Contact",
            "Contact Name",
            "WhatsApp",
            "WhatsApp User",
            "No Name",
            "null",
            "undefined",
            "None",
            "N/A",
            "NA",
            "Pending",
            "Deleted",
            "💀💀",
            "a".repeat(201),
        )) {
            assertNull(bad, validDisplayName(bad))
        }
        assertEquals("Jakub Sixta", validDisplayName("Jakub Sixta"))
        assertEquals("Jana Maršálová", validDisplayName("Jana Maršálová"))
        assertEquals("Blbýsek 💀", validDisplayName("Blbýsek 💀"))
        assertEquals("Anna 2", validDisplayName("  Anna 2  "))
        assertEquals("anna_123", validDisplayName("anna_123"))
        assertEquals("Contact Support", validDisplayName("Contact Support"))
        assertEquals("WhatsApp Support", validDisplayName("WhatsApp Support"))
        assertTrue(isMaskedPlaceholder("+420●●●●66"))
        assertTrue(isMaskedPlaceholder("+420▪▪▪▪66"))
        assertTrue(isMaskedPlaceholder("+420……66"))
        assertFalse(isMaskedPlaceholder("Jana"))
        assertTrue(isPlaceholderName("+420∙∙∙∙∙∙∙66"))
        assertFalse(isPlaceholderName("Jana"))
    }

    @Test
    fun phoneValidationRejectsBareLidsAndIdentityEchoes() {
        val lidDigits = "125413296730353"
        assertEquals(phone, validPhoneNumber("+420 602 051 566"))
        assertEquals(phone, validPhoneNumber("420602051566"))
        assertNull(validPhoneNumber("+420∙∙∙∙∙∙∙66"))
        assertNull(validPhoneNumber(lidDigits))
        assertNull(validPhoneNumber("28183659290703"))
        assertNull(validPhoneNumber("+420●▪…66"))
        assertTrue(isBareLidPhone(lidDigits))
        assertFalse(isBareLidPhone("420602051566"))
        assertFalse(isBareLidPhone("+420602051566"))
        assertNull(validPhoneNumberForIdentity("$lidDigits@lid", lidDigits))
        assertNull(validPhoneNumberForIdentity(lid, "247570538430587"))
        assertEquals(phone, validPhoneNumberForIdentity(lid, phone))
        assertNull(validPhoneNumber("12345"))
        assertNull(validPhoneNumber("call me"))
        assertEquals(phone, phoneFromIdentity(pn))
        assertNull(phoneFromIdentity(lid))
        assertNull(phoneFromIdentity(lidDigits))
        assertEquals(phone, phoneFromIdentity("420602051566"))
    }

    @Test
    fun senderDisplayNameAndIdentityKeys() {
        val directory = buildContactDirectory(
            listOf(
                Contact(id = lid, name = "Jana Maršálová"),
                Contact(id = pn, name = "+420∙∙∙∙∙∙∙66", phoneNumber = phone),
            ),
        )
        assertEquals("Jana Maršálová", senderDisplayName(lid, "Blbýsek 💀", directory))
        assertEquals(phone, senderDisplayName(pn, "+420∙∙∙∙∙66"))
        assertNull(senderDisplayName(lid, "125413296730353"))
        assertTrue(identityLookupKeys(pn).contains(digits))
        assertTrue(identityLookupKeys(lid).contains("247570538430587"))
        assertFalse(identityLookupKeys("anna123456@lid").contains("123456"))
        assertEquals("Jana", lookupIdentityMap(mapOf(digits to "Jana"), phone))
        assertNull(lookupIdentityMap(mapOf(digits to "Jana"), "anna123456@lid"))
    }

    @Test
    fun contactDirectoryMergesAliasesAndPrefersSavedNames() {
        val directory = buildContactDirectory(
            listOf(
                Contact(id = pn, name = "+420∙∙∙∙∙∙∙66", phoneNumber = digits),
                Contact(id = lid, name = "Jana Maršálová", phoneNumber = "247570538430587"),
            ),
            listOf(ChatParticipant(id = lid, name = "Blbýsek 💀", phoneNumber = phone)),
        )
        assertEquals("Jana Maršálová", directory.nameFor(pn))
        assertEquals("Jana Maršálová", directory.nameFor(lid))
        assertEquals("Jana Maršálová", directory.nameFor(phone))
        assertEquals("Jana Maršálová", directory.nameFor(digits))
        assertEquals(phone, directory.phoneFor(lid))
        assertEquals(phone, directory.phoneFor(pn))

        val saved = buildContactDirectory(
            listOf(
                Contact(id = lid, name = "LID Alias", phoneNumber = phone),
                Contact(id = pn, name = "Saved Contact", phoneNumber = phone),
            ),
        )
        assertEquals("Saved Contact", saved.nameFor(lid))
        assertEquals("Saved Contact", saved.nameFor(pn))

        val aliased = buildContactDirectory(
            listOf(
                Contact(id = lid, name = "LID Alias"),
                Contact(id = pn, name = "+420∙∙∙∙∙∙∙66", aliases = listOf(lid)),
            ),
        )
        assertEquals("LID Alias", aliased.nameFor(pn))
        assertEquals("LID Alias", aliased.nameFor("420602051566"))

        val nicknameOnly = buildContactDirectory(
            listOf(Contact(id = "1@lid", name = "+420∙∙∙∙∙∙∙66", nickname = "Miki")),
        )
        assertEquals("Miki", nicknameOnly.nameFor("1@lid"))
        assertEquals("Miki", contactDisplayName(Contact(id = "1@lid", nickname = "Miki")))
        assertNull(contactDisplayName(Contact(id = "1@lid", nickname = "+420•••••••66")))
    }

    @Test
    fun resolveChatTitleUsesContactSavedNameThenPhoneThenNeutralNull() {
        val directory = buildContactDirectory(
            listOf(
                Contact(id = pn, name = "+420∙∙∙∙∙∙∙66", phoneNumber = digits),
                Contact(id = lid, name = "Jana Maršálová"),
            ),
            listOf(ChatParticipant(id = lid, name = "Blbýsek 💀", phoneNumber = phone)),
        )
        assertEquals(
            "Jana Maršálová",
            resolveChatTitle(
                ChatTitleLike(id = "c1", kind = "direct", source = "whatsapp", title = "+420∙∙∙∙∙∙∙66", remoteId = lid),
                directory,
            ),
        )
        assertEquals(
            "Jana Maršálová",
            resolveChatTitle(
                ChatTitleLike(id = "c2", kind = "direct", source = "whatsapp", title = "247570538430587"),
                directory,
            ),
        )
        assertEquals(
            phone,
            resolveChatTitle(
                ChatTitleLike(id = "c1", kind = "direct", source = "whatsapp", title = "+420∙∙∙∙∙∙∙66", remoteId = pn),
                buildContactDirectory(),
            ),
        )
        assertNull(
            resolveChatTitle(
                ChatTitleLike(id = "c1", kind = "direct", source = "whatsapp", title = "247570538430587", remoteId = lid),
                buildContactDirectory(),
            ),
        )
        assertEquals(
            "Blbýsek 💀",
            resolveChatTitle(
                ChatTitleLike(id = "c1", kind = "direct", source = "whatsapp", title = "Blbýsek 💀"),
                buildContactDirectory(),
            ),
        )
        assertEquals(
            "Rodina",
            resolveChatTitle(
                ChatTitleLike(id = "g1", kind = "group", source = "whatsapp", title = "Rodina"),
                directory,
            ),
        )
        assertNull(
            resolveChatTitle(
                ChatTitleLike(id = "g2", kind = "group", source = "whatsapp", title = "+420∙∙∙∙∙∙∙66"),
                directory,
            ),
        )
        assertEquals(
            "Anna",
            resolveChatTitle(
                ChatTitleLike(id = "s1", kind = "direct", source = "sms", title = "+420 777 123 456", remoteId = "+420777123456"),
                buildContactDirectory(),
                listOf(DeviceName("Anna", "420777123456")),
            ),
        )
    }

    @Test
    fun contactForChatParticipantAndSearchRules() {
        val contacts = listOf(
            Contact(id = "420111111111@s.whatsapp.net", name = "Anna", phoneNumber = "420111111111"),
            Contact(id = "420222222222@s.whatsapp.net", name = "Anna", phoneNumber = "420222222222"),
        )
        val directory = buildContactDirectory(contacts)
        assertEquals(
            "420222222222@s.whatsapp.net",
            contactForChat(
                ChatTitleLike(id = "chat-1", kind = "direct", source = "whatsapp", title = "Anna", remoteId = "420222222222@s.whatsapp.net"),
                directory,
            )?.id,
        )
        assertEquals(
            "420222222222@s.whatsapp.net",
            contactForChat(
                ChatTitleLike(id = "chat-2", kind = "direct", source = "whatsapp", title = "+420222222222"),
                directory,
            )?.id,
        )
        assertEquals(
            "Jana Maršálová",
            participantDisplayName(
                ChatParticipant(id = lid, name = "Blbýsek 💀", phoneNumber = phone),
                buildContactDirectory(listOf(Contact(id = lid, name = "Jana Maršálová"))),
            ),
        )
        assertEquals(
            phone,
            participantDisplayName(
                ChatParticipant(id = "x@lid", name = "+420∙∙∙∙∙∙∙66", phoneNumber = phone),
            ),
        )
    }

    @Test
    fun foldSearchTextFoldsCaseAndDiacritics() {
        assertEquals("jachym solta", foldSearchText("Jáchym Šolta"))
        assertEquals("marie novakova", foldSearchText("Marie Nováková"))
        assertEquals("cesky krumlov", foldSearchText("Český Krumlov"))
        assertEquals("rericha, zlutoucky kun", foldSearchText("Řeřicha, Žluťoučký kůň"))
        assertEquals("lodz", foldSearchText("Łódź"))
        assertEquals("dorde", foldSearchText("Đorđe"))
        assertEquals("strasse", foldSearchText("Straße"))
        assertEquals("aegir oyvind", foldSearchText("Ægir Øyvind"))
        assertEquals("oeuvre", foldSearchText("Œuvre"))
        assertEquals("", foldSearchText(""))
    }

    @Test
    fun contactSearchMatchesTitlesContactsPrefsPhonesAndNeverSourceOrAccount() {
        val marie = Contact(
            id = "marie@lid",
            name = "Marie Nováková",
            nickname = "Mamka",
            phoneNumber = "+420 777 123 456",
        )
        val target = chat("chat-1", "Project Alpha", remoteId = "marie@lid")
        val options = ContactSearchOptions(contacts = listOf(marie))
        assertTrue(chatMatchesQuery(target, "Project", options))
        assertTrue(chatMatchesQuery(target, "NOV", options))
        assertTrue(chatMatchesQuery(target, "nováková", options))
        assertTrue(chatMatchesQuery(target, "mamka", options))
        assertTrue(chatMatchesQuery(target, "+420 777", options))
        assertTrue(chatMatchesQuery(target, "marie@lid", options))
        assertTrue(chatMatchesQuery(chat("d", "Jáchym Šolta"), "Jachym Solta"))
        assertTrue(chatMatchesQuery(chat("pl", "Łódź"), "lodz"))
        assertTrue(chatMatchesQuery(chat("de", "Straße"), "strasse"))
        assertTrue(chatMatchesQuery(chat("p", "Quiet", preview = "Zítra na Černém mostě"), "cernem moste"))

        val igChat = chat(
            "ig",
            "Some Person",
            source = "instagram",
            accountId = "account-ig",
            preview = "hello",
        )
        assertFalse(chatMatchesQuery(igChat, "instagram"))
        assertFalse(chatMatchesQuery(igChat, "account-ig"))
        assertFalse(chatMatchesQuery(igChat, "Jáchym Šolta"))
        assertTrue(chatMatchesQuery(igChat, "some person"))

        assertTrue(chatMatchesQuery(chat("l", "Project Alpha", labels = listOf("Bridge Labels")), "bridge"))
        assertTrue(
            chatMatchesQuery(
                target,
                "vip",
                ContactSearchOptions(prefs = mapOf("chat-1" to ContactSearchPrefs(nickname = "Inner", labels = listOf("VIP")))),
            ),
        )
        assertTrue(
            chatMatchesQuery(
                target,
                "saved phone",
                options.copy(deviceContacts = listOf(DeviceName("Saved Phone Marie", "420777123456"))),
            ),
        )
        assertTrue(
            chatMatchesQuery(
                target,
                "address book",
                options.copy(lookupDeviceContactName = { digits, _ -> if (digits == "420777123456") "Address Book Marie" else null }),
            ),
        )
        val muted = chat("m", "Quiet Chat", preview = "Secret lunch", lastText = "Secret dinner", muted = true)
        assertFalse(chatMatchesQuery(muted, "lunch"))
        assertFalse(chatMatchesQuery(muted, "secret"))
        assertFalse(chatMatchesQuery(muted, "muted"))
        val open = chat("o", "Quiet Chat", preview = "Secret lunch", lastText = "Secret dinner")
        assertTrue(chatMatchesQuery(open, "lunch"))
        assertFalse(chatMatchesQuery(open, "lunch", ContactSearchOptions(includePreview = false)))

        val jid = chat("uid-2", "Project Alpha", remoteId = "420777123456@s.whatsapp.net")
        assertTrue(chatMatchesQuery(jid, "420777123456@"))
        assertTrue(chatMatchesQuery(jid, "777123"))
        assertTrue(chatMatchesQuery(jid, "777 123"))
        assertTrue(chatMatchesQuery(jid, "123456@s.whatsapp"))
        assertFalse(chatMatchesQuery(jid, "lid"))
        assertEquals("", phoneQueryDigits("Marie 777"))
        assertEquals("777123", phoneQueryDigits("777 123"))
        assertTrue(contactMatchesQuery(marie, "NOVÁK"))
        assertTrue(contactMatchesQuery(marie, "777 123"))
        assertFalse(contactMatchesQuery(marie, "123"))
    }
}
