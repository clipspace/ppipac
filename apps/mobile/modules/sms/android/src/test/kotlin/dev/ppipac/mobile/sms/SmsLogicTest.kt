package dev.ppipac.mobile.sms

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class SmsLogicTest {
  @Test
  fun receivedProviderIdIsStableAndTimeSensitive() {
    val first = SmsLogic.receivedProviderId(1_000L, "+420777123456", "hello")
    assertEquals(first, SmsLogic.receivedProviderId(1_000L, "+420777123456", "hello"))
    // The same text at a different time is a different message.
    assertNotEquals(first, SmsLogic.receivedProviderId(2_000L, "+420777123456", "hello"))
    assertNotEquals(first, SmsLogic.receivedProviderId(1_000L, "+420777123456", "bye"))
    assertTrue(first.startsWith("rcv:"))
    assertEquals("sms:42", SmsLogic.importProviderId(42L))
  }

  @Test
  fun fallbackAddressNeverInventsACountryCode() {
    assertEquals("+420777123456", SmsLogic.fallbackAddress("+420 777 123 456"))
    assertEquals("+420777123456", SmsLogic.fallbackAddress("00420 777 123 456"))
    // A bare national number has no country context here.
    assertEquals("777123456", SmsLogic.fallbackAddress("777 123 456"))
    assertEquals("1234", SmsLogic.fallbackAddress("1234"))
    assertEquals("Google", SmsLogic.fallbackAddress("Google"))
    assertEquals("", SmsLogic.fallbackAddress(null))
  }

  @Test
  fun ackPriorityOnlyMovesForward() {
    assertEquals("delivered", SmsLogic.mergeAckOutcome("sent", "delivered"))
    assertEquals("delivered", SmsLogic.mergeAckOutcome("delivered", "sent"))
    assertEquals("failed", SmsLogic.mergeAckOutcome("sent", "failed"))
    // A late failed must not downgrade a delivery report.
    assertEquals("delivered", SmsLogic.mergeAckOutcome("delivered", "failed"))
    assertEquals("delivered", SmsLogic.mergeAckOutcome("failed", "delivered"))
    // A late sent never hides a failure either.
    assertEquals("failed", SmsLogic.mergeAckOutcome("failed", "sent"))
  }

  @Test
  fun watermarkAdvancesByDateThenId() {
    assertTrue(SmsLogic.watermarkAdvances(100L, 5L, 101L, 0L))
    assertTrue(SmsLogic.watermarkAdvances(100L, 5L, 100L, 6L))
    assertFalse(SmsLogic.watermarkAdvances(100L, 5L, 100L, 5L))
    assertFalse(SmsLogic.watermarkAdvances(100L, 5L, 99L, 999L))
  }

  @Test
  fun alphanumericSendersAreNotReplyable() {
    assertTrue(SmsLogic.isReplyableAddress("+420777123456"))
    assertTrue(SmsLogic.isReplyableAddress("1234"))
    assertFalse(SmsLogic.isReplyableAddress("Google"))
    assertFalse(SmsLogic.isReplyableAddress(""))
  }
}
