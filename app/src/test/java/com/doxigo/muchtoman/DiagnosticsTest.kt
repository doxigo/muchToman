package com.doxigo.muchtoman

import android.app.Application
import androidx.test.core.app.ApplicationProvider
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * The crash report is the one thing the app sends that carries anything from the code path she was
 * on, so what is pinned here is what it must never carry: an exception's message. Run with:
 * ./gradlew testFullDebugUnitTest --tests '*DiagnosticsTest*'
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28])
class DiagnosticsTest {

    /** Myket's id is `mservices`, plural: myket.ir/app/ir.mservices.market. The Worker names it too. */
    @Test
    fun `a store's copy is known as the store's, and a downloaded one is not`() {
        val app: Application = ApplicationProvider.getApplicationContext()
        fun installedBy(installer: String?): Boolean {
            app.packageManager.setInstallerPackageName(app.packageName, installer)
            assertEquals("${BuildConfig.VERSION_NAME} ${installer ?: "none"}", dailyPing(app))
            return installedByStore(app)
        }
        assertTrue(installedBy("com.farsitel.bazaar"))
        assertTrue(installedBy("ir.mservices.market"))
        // The store edition is the store's whoever installed it: it reads other prices than GitHub's.
        assertEquals(BuildConfig.STORE, installedBy("com.google.android.packageinstaller"))
        assertEquals(BuildConfig.STORE, installedBy(null))
    }

    @Test
    fun `a feedback that did not go says whose side it failed on`() {
        assertTrue(feedbackFailureFa(java.net.UnknownHostException("rates.muchtoman.com")).contains("اینترنت رو نگاه کن"))
        assertTrue(feedbackFailureFa(WorkerRefused(429)).startsWith("پشت هم زیاد فرستادی"))
        assertTrue(feedbackFailureFa(WorkerRefused(502)).contains("مشکل از اینترنتت نیست"))
        // Her draft is kept on every failure, so every message says so.
        listOf(null, WorkerRefused(429), WorkerRefused(503)).forEach {
            assertTrue(feedbackFailureFa(it).endsWith("متنت سر جاشه."))
        }
    }

    @Test
    fun `a release failure line names the class and never the message`() {
        val e = NumberFormatException("For input string: \"4,666,251,136\"")
        val line = failureLine("categorise failed", e, debug = false)

        assertEquals("categorise failed: NumberFormatException", line)
        assertFalse(line.contains("4,666"))
    }

    @Test
    fun `a debug failure line keeps the message`() {
        val e = NumberFormatException("For input string: \"4,666,251,136\"")
        val line = failureLine("categorise failed", e, debug = true)

        assertTrue(line.contains("4,666,251,136"))
        assertTrue(line.startsWith("categorise failed: java.lang.NumberFormatException"))
    }

    @Test
    fun `a report is class names and frames, never a message`() {
        val e = IllegalStateException(
            "sms: بانک ملت برداشت 4,666,251,136",
            NumberFormatException("For input string: \"4,666,251,136\""),
        )
        val report = crashReport(e, "1.2.5 · Android 34 · Pixel 9")

        assertTrue(report.startsWith("1.2.5 · Android 34 · Pixel 9\n"))
        assertTrue(report.contains("java.lang.IllegalStateException\n\tat "))
        assertTrue(report.contains("Caused by: java.lang.NumberFormatException\n"))
        assertFalse(report.contains("4,666,251,136"))
        assertFalse(report.contains("ملت"))
    }

    @Test
    fun `a stack overflow keeps its cause and stays under the Worker's cap`() {
        val deep = RuntimeException("top", RuntimeException("root"))
        deep.stackTrace = Array(5_000) { StackTraceElement("a.b", "c", "SourceFile", it) }
        val report = crashReport(deep, "v")

        assertTrue(report.length <= 4_000)
        assertEquals(30, report.lines().count { it.startsWith("\tat a.b.c") })
        assertTrue(report.contains("Caused by: java.lang.RuntimeException"))
    }
}
