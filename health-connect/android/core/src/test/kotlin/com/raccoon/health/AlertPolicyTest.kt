package com.raccoon.health

import org.junit.Assert.*
import org.junit.Test

class AlertPolicyTest {
    @Test fun onePerOutage() {
        assertFalse(AlertPolicy.due(12345678,0,0))
        assertFalse(AlertPolicy.due(10800009,10,0))
        assertTrue(AlertPolicy.due(10800010,10,0))
        assertFalse(AlertPolicy.due(20800010,10,10))
        assertTrue(AlertPolicy.due(20800010,10000000,10))
        assertFalse(AlertPolicy.due(1,100,0))
    }
    @Test fun confirmationIsNotUploadSuccess() {
        assertTrue(AlertPolicy.confirmed(200))
        assertTrue(AlertPolicy.confirmed(422))
        assertTrue(AlertPolicy.confirmed(409))
        assertFalse(AlertPolicy.confirmed(401))
        assertFalse(AlertPolicy.confirmed(502))
    }
}
