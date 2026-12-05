package com.doxigo.muchtoman

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** armed.test.ts holds the PWA to the same cases. */
class ArmedTest {
    @Test fun `the first tap only arms`() {
        assertFalse(armedConfirms(null, 1_000))
    }

    @Test fun `a second tap inside the window confirms`() {
        assertTrue(armedConfirms(1_000, 1_000))
        assertTrue(armedConfirms(1_000, 1_000 + ARMED_MS - 1))
    }

    @Test fun `once the window has passed a tap arms again and deletes nothing`() {
        assertFalse(armedConfirms(1_000, 1_000 + ARMED_MS))
        assertFalse(armedConfirms(1_000, 1_000 + 10 * ARMED_MS))
    }

    @Test fun `a clock gone backwards does not confirm`() {
        assertFalse(armedConfirms(1_000, 999))
    }
}
