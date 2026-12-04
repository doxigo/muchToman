package com.doxigo.muchtoman

import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.SheetState
import androidx.compose.material3.SheetValue
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.cancel
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Every way out of a sheet, clean and holding unsaved input. The scrim, the swipe's settle and the
 * drag handle's dismiss action all reach the guard as `allows(Hidden)` — the state's
 * confirmValueChange; Back is [sheetAsks] in AppSheet's BackHandler; a save is [hideThen] with the
 * guard.
 */
@OptIn(ExperimentalMaterial3Api::class)
class SheetGuardTest {

    private fun state(guard: SheetGuard) = SheetState(false, { 0f }, { 0f }, SheetValue.Expanded, guard::allows)

    @Test
    fun aCleanSheetGoesEveryWayAsBefore() {
        val guard = SheetGuard()
        assertTrue("scrim / swipe", guard.allows(SheetValue.Hidden))
        assertFalse("back", sheetAsks(dirty = false, answered = false))
        assertFalse(guard.asking)
    }

    @Test
    fun unsavedInputAsksOnScrimSwipeAndBack() {
        val guard = SheetGuard().apply { dirty = true }
        assertFalse("scrim / swipe", guard.allows(SheetValue.Hidden))
        assertTrue(guard.asking)
        // A refused swipe springs back to where it was.
        assertTrue(guard.allows(SheetValue.Expanded))
        assertTrue("back", sheetAsks(dirty = true, answered = false))
    }

    @Test
    fun itsOwnSaveGoesThroughUnasked() {
        val guard = SheetGuard().apply { dirty = true }
        val scope = CoroutineScope(Job() + Dispatchers.Unconfined).apply { cancel() }
        var saved = false
        scope.hideThen(state(guard), guard) { saved = true }
        assertTrue(saved)
        assertTrue(guard.allows(SheetValue.Hidden))
        assertFalse(sheetAsks(dirty = true, answered = guard.leaving))
        assertFalse(guard.asking)
    }

    // Why a guarded sheet's save has to hand hideThen its guard: Material's hide() asks the same
    // veto, and refused, the save's slide never starts and the question opens over its own answer.
    @Test
    fun materialsOwnHideAsksTheGuard() = runBlocking {
        val guard = SheetGuard().apply { dirty = true }
        val sheet = state(guard)
        sheet.hide()
        assertEquals(SheetValue.Expanded, sheet.currentValue)
        assertTrue(guard.asking)
    }
}
