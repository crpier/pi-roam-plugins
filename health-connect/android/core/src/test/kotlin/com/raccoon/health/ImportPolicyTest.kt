package com.raccoon.health

import org.junit.Assert.*
import org.junit.Test

class ImportPolicyTest {
    @Test fun boundedTransfers() {
        assertFalse(ImportPolicy.yieldNow(false,49,179999))
        assertTrue(ImportPolicy.yieldNow(false,50,1000))
        assertTrue(ImportPolicy.yieldNow(false,1,180000))
        assertFalse(ImportPolicy.yieldNow(true,500,180001))
        assertTrue(ImportPolicy.yieldNow(true,501,2700000))
    }
}
