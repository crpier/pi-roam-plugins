package com.raccoon.health

object ImportPolicy {
    fun yieldNow(visible: Boolean, pages: Int, elapsedMs: Long): Boolean =
        if (visible) elapsedMs >= 45 * 60_000L else pages >= 50 || elapsedMs >= 180_000L
}
