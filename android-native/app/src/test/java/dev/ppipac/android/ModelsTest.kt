//Co-created by ai DeepSeek V4.1 Flash 1017
package dev.ppipac.android

import dev.ppipac.android.data.api.ChatsResponse
import dev.ppipac.android.data.api.LoginResponse
import dev.ppipac.android.data.api.Message
import dev.ppipac.android.data.api.MessagePage
import dev.ppipac.android.data.api.PpipacJson
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ModelsTest {

    @Test
    fun loginResponseCarriesTheVaultAndStorageMode() {
        val json = """
            {
              "user": {
                "id": "u1",
                "username": "alice",
                "storage_mode": "encrypted",
                "role": "owner",
                "created_at": "2026-01-01T00:00:00Z"
              },
              "token": "opaque-token",
              "vault": {
                "version": 1,
                "mode": "encrypted",
                "kdf": {
                  "algo": "argon2id",
                  "kek_source": "password",
                  "salt_b64": "AAAA",
                  "m_cost": 19456,
                  "t_cost": 2,
                  "p_cost": 1
                },
                "wrapped_dek_b64": "d3JhcHBlZA==",
                "verifier_b64": "dmVyaWZpZXI="
              }
            }
        """.trimIndent()
        val response = PpipacJson.decodeFromString(LoginResponse.serializer(), json)
        assertEquals("alice", response.user.username)
        assertEquals("encrypted", response.user.storageMode)
        assertEquals("owner", response.user.role)
        assertEquals("password", response.vault?.secretKind)
        assertEquals(19456, response.vault?.kdf?.mCost)
    }

    @Test
    fun chatListKeepsTheServerOrderAndOptionalFields() {
        val json = """
            {"chats":[
              {"id":"c1","title":"Ops","kind":"group","avatar_url":null,
               "last_message_at":"2026-12-12T10:00:00Z","unread_count":3,
               "archived":false,"muted":false,"source":"whatsapp",
               "account_id":"a1","pinned":true,"labels":["work"],
               "last_message_preview":"deploy is green"},
              {"id":"c2","title":"ppipac lobby","kind":"group","source":"local"}
            ]}
        """.trimIndent()
        val response = PpipacJson.decodeFromString(ChatsResponse.serializer(), json)
        assertEquals(2, response.chats.size)
        assertEquals("Ops", response.chats[0].title)
        assertTrue(response.chats[0].isGroup)
        assertEquals("deploy is green", response.chats[0].lastMessagePreview)
        assertEquals(0, response.chats[1].unreadCount)
        assertNull(response.chats[1].avatarUrl)
    }

    @Test
    fun messagePageDecodesReactionsAndToleratesNewFields() {
        val json = """
            {
              "messages": [{
                "id": "m1",
                "chat_id": "c1",
                "sender_id": "u2",
                "sender_name": "Bob",
                "direction": "incoming",
                "kind": "text",
                "text": "hello",
                "media": null,
                "timestamp": "2026-12-12T10:00:00Z",
                "edited_at": null,
                "deleted": false,
                "deleted_at": null,
                "deleted_reason": null,
                "view_once": false,
                "viewed_at": null,
                "reply_to": null,
                "reactions": [
                  {"emoji":"❤️","sender_id":"u2","timestamp":"2026-12-12T10:01:00Z"}
                ],
                "status": "read",
                "raw_metadata": null,
                "future_field": {"ignored": true}
              }],
              "has_more": true,
              "next_cursor": "m1"
            }
        """.trimIndent()
        val page = PpipacJson.decodeFromString(MessagePage.serializer(), json)
        assertTrue(page.hasMore)
        assertEquals("m1", page.nextCursor)
        assertEquals("❤️", page.messages.single().reactions.single().emoji)
        assertEquals("Bob", page.messages.single().senderName)
    }

    @Test
    fun deletedMessageHasNoText() {
        val message = PpipacJson.decodeFromString(
            Message.serializer(),
            """{"id":"m1","chat_id":"c1","sender_id":"u1","deleted":true,
                "deleted_at":"2026-12-12T10:00:00Z","text":null,
                "timestamp":"2026-12-12T10:00:00Z"}""",
        )
        assertTrue(message.deleted)
        assertNull(message.text)
    }
}
