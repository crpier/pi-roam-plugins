package com.raccoon.health

/** Local confirmation, not evidence that the full sync succeeded. */
object AlertPolicy {
    const val SILENCE_MS = 3 * 60 * 60 * 1000L
    fun confirmed(code: Int) = code in 200..299 || code == 409 || code == 422
    fun due(now: Long, last: Long, notified: Long) =
        last > 0 && last != notified && now - last >= SILENCE_MS
}
