package com.doxigo.muchtoman

import android.net.Uri
import com.google.zxing.BarcodeFormat
import com.google.zxing.BinaryBitmap
import com.google.zxing.DecodeHintType
import com.google.zxing.EncodeHintType
import com.google.zxing.RGBLuminanceSource
import com.google.zxing.common.BitMatrix
import com.google.zxing.common.HybridBinarizer
import com.google.zxing.qrcode.QRCodeReader
import com.google.zxing.qrcode.QRCodeWriter
import com.google.zxing.qrcode.decoder.ErrorCorrectionLevel
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28])
class PairingLinkTest {
    private val allowed = "https://sync.muchtoman.com"

    /** Builds a link with the same shape [pairingUrl] emits. */
    private fun link(base: String, hid: String = "a".repeat(32), key: ByteArray = ByteArray(32)) =
        "$base/join#url=${Uri.encode(base)}&hid=$hid&pair=code123&scope=family:home" +
            "&k=${b64Url(key)}"

    @Test
    fun `legitimate link parses and round-trips`() {
        val invite = parsePairingLink(link(allowed), allowed)
        assertNotNull(invite)
        assertEquals(allowed, invite!!.base)
        assertEquals("a".repeat(32), invite.hid)
        assertEquals("family:home", invite.scope)
    }

    @Test
    fun `foreign origin is refused`() {
        assertNull(parsePairingLink(link("https://evil.example"), allowed))
    }

    @Test
    fun `same host different scheme is refused`() {
        assertNull(parsePairingLink(link("http://sync.muchtoman.com"), allowed))
    }

    @Test
    fun `explicit default port is the same origin`() {
        assertNotNull(parsePairingLink(link("https://sync.muchtoman.com:443"), allowed))
    }

    @Test
    fun `non-default port is refused`() {
        assertNull(parsePairingLink(link("https://sync.muchtoman.com:8443"), allowed))
    }

    @Test
    fun `host comparison ignores case`() {
        assertNotNull(parsePairingLink(link("https://SYNC.muchtoman.com"), allowed))
    }

    @Test
    fun `dev override allows a local server`() {
        assertNotNull(parsePairingLink(link("http://localhost:8788"), "http://localhost:8788"))
    }

    @Test
    fun `existing invariants still hold`() {
        // hid outside 16..64
        assertNull(parsePairingLink(link(allowed, hid = "a".repeat(8)), allowed))
        // key not 32 bytes
        assertNull(parsePairingLink(link(allowed, key = ByteArray(16)), allowed))
        // missing url=
        assertNull(
            parsePairingLink(
                "$allowed/join#hid=${"a".repeat(32)}&pair=code123&scope=family:home&k=${b64Url(ByteArray(32))}",
                allowed,
            )
        )
    }

    @Test
    fun `a new-phone code says whose phone it becomes, and nothing else may pose as one`() {
        val her = "e".repeat(32)
        val invite = parsePairingLink(link(allowed) + "&as=$her&name=${Uri.encode("فاطمه")}", allowed)!!
        assertEquals(her, invite.member)
        assertEquals("فاطمه", invite.name)
        assertNull(parsePairingLink(link(allowed), allowed)!!.member)
        assertNull(parsePairingLink(link(allowed) + "&as=not-an-id", allowed))

        // In her own household, a code for somebody else asks; one for this very phone does not.
        val token = "${"a".repeat(32)}.secret"
        assertEquals(PairingCase.REJOIN, pairingCase(token, "a".repeat(32), sessionMember = "f".repeat(32), linkMember = her))
        assertEquals(PairingCase.SAME_HOUSEHOLD, pairingCase(token, "a".repeat(32), sessionMember = her, linkMember = her))
        assertEquals(PairingCase.SAME_HOUSEHOLD, pairingCase(token, "a".repeat(32), sessionMember = her))
        assertEquals(PairingCase.JOIN, pairingCase(null, "a".repeat(32), linkMember = her))
    }

    @Test
    fun `an invite QR scans back to the link it was drawn from`() {
        val shown = link(allowed)
        // qrBitmap's settings, without the Bitmap: error correction M, a two-module quiet zone.
        val hints = mapOf(EncodeHintType.ERROR_CORRECTION to ErrorCorrectionLevel.M, EncodeHintType.MARGIN to 2)
        val matrix = QRCodeWriter().encode(shown, BarcodeFormat.QR_CODE, 480, 480, hints)
        val pixels = IntArray(matrix.width * matrix.height) {
            if (matrix.get(it % matrix.width, it / matrix.width)) 0xFF000000.toInt() else -1
        }
        val scanned = decodeQr(pixels, matrix.width, matrix.height)
        assertEquals(shown, scanned)
        assertNotNull(parsePairingLink(scanned!!, allowed))
        // A photo with no code in it reads as nothing, not as an error.
        assertNull(decodeQr(IntArray(400 * 300) { -1 }, 400, 300))
    }

    /**
     * A sharp photo of the invite on another phone's screen: every screen pixel is three colour
     * stripes over a dark gap, sampled by a sensor at 1.6 photo pixels to a screen pixel. The grid
     * aliases into moiré that one zxing pass cannot read through — the in-app scan's failure.
     */
    private fun screenPhoto(matrix: BitMatrix, screenPerModule: Double, photoPerScreen: Double, side: Int) =
        IntArray(side * side) { i ->
            val u = (i % side - side / 2.0) / photoPerScreen + matrix.width * screenPerModule / 2
            val v = (i / side - side / 2.0) / photoPerScreen + matrix.height * screenPerModule / 2
            val inside = u >= 0 && v >= 0 && u < matrix.width * screenPerModule && v < matrix.height * screenPerModule
            val dark = inside && matrix.get((u / screenPerModule).toInt(), (v / screenPerModule).toInt())
            val stripe = when {
                !inside -> 1.0
                v - Math.floor(v) > 0.7 -> 0.15
                else -> listOf(0.75, 1.0, 0.45)[Math.floorMod(Math.floor(u * 3).toInt(), 3)]
            }
            val g = if (dark) 20 else (255 * stripe).toInt()
            (0xff shl 24) or (g shl 16) or (g shl 8) or g
        }

    @Test
    fun `an invite photographed off a screen reads through the moire`() {
        val shown = "https://sync.muchtoman.com/join#url=https%3A%2F%2Fsync.muchtoman.com" +
            "&hid=0123456789abcdef0123456789abcdef&pair=fedcba9876543210fedcba9876543210" +
            "&scope=family%3A0123456789abcdef0123456789abcdef&k=AbCdEfGhIjKlMnOpQrStUvWxYz0123456789-_AbCdE"
        val hints = mapOf(EncodeHintType.ERROR_CORRECTION to ErrorCorrectionLevel.M, EncodeHintType.MARGIN to 2)
        val matrix = QRCodeWriter().encode(shown, BarcodeFormat.QR_CODE, 0, 0, hints)
        val side = 1040
        val photo = screenPhoto(matrix, screenPerModule = 8.0, photoPerScreen = 1.6, side = side)
        // The fixture is the failure: a single pass, as the scan used to make, finds nothing.
        val once = runCatching {
            QRCodeReader().decode(
                BinaryBitmap(HybridBinarizer(RGBLuminanceSource(side, side, photo))),
                mapOf(DecodeHintType.TRY_HARDER to true),
            )
        }
        assertTrue(once.isFailure)
        assertEquals(shown, decodeQr(photo, side, side))
    }
}
