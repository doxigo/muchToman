package com.doxigo.muchtoman

import android.net.Uri
import android.util.Base64
import androidx.room.withTransaction
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.withContext
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.decodeFromJsonElement
import java.net.HttpURLConnection
import java.net.URL
import java.security.SecureRandom
import javax.crypto.Cipher
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec
import kotlin.math.abs

private const val GCM_TAG_BITS = 128
private const val NONCE_BYTES = 12
private val SYNC_RANDOM by lazy { SecureRandom() }
private val SYNC_IDENTITY = Regex("[a-f0-9]{16,64}")

private val SYNC_JSON = Json { ignoreUnknownKeys = true }

const val META_SYNC_BASE = "sync_base"
const val META_SYNC_TOKEN = "sync_token"
const val META_SYNC_TOKEN_AT = "sync_token_at"
const val META_SYNC_ROTATION = "sync_rotation"
const val META_SYNC_PAIRING = "sync_pairing"
const val META_SYNC_DERIVE_REVISION = "sync_derive_revision"
const val META_SYNC_DEVICE = "sync_device"
const val META_SYNC_MEMBER = "sync_member"
const val META_SYNC_SCOPE = "sync_scope"
const val META_SYNC_KEY = "sync_key"
const val META_SYNC_SEQ = "sync_seq"
/** The [SYNC_READ_VERSION] this phone last pulled the household from the start with. */
const val META_SYNC_READ = "sync_read"
const val META_SYNC_SHARE_SMS = "sync_share_sms"
const val META_SYNC_SHARE_ASSETS = "sync_share_assets"
/** Comma-joined bank names kept out of sharing — transactions and balances both. */
const val META_SYNC_EXCLUDED_BANKS = "sync_excluded_banks"
/** The household founder, as the server names them on every pull. */
const val META_SYNC_PRIMARY = "sync_primary_member"
const val META_SYNC_IDENTITY_OK = "sync_identity_ok"

/**
 * What this build can read off the wire. Bump it in the release that teaches a phone to open a
 * record its predecessors could not — a new seal, a new kind, a payload an older parse refused —
 * and every phone that updates pulls the household from the start once, the PWA too.
 *
 * A record that will not open or parse is dropped alone and the cursor moves past it, because one
 * bad row must not hold every device for ever. The price is that whatever an older build dropped
 * stays dropped after the update: those seqs are behind the cursor, and nothing asks for them
 * again unless it is sent back. Applying is last-write-wins on every kind, so pulling a record
 * this phone already holds changes nothing.
 *
 * 1: records bound to their scope, kind and id (v1.3.2). A phone still on an older build dropped
 * every record the household wrote until it updated, and its shared budgets and reports read
 * lower than everyone else's from then on.
 *
 * 2: a shared savings goal or cap in another unit ([SyncGoalPayload.unitId]). An older build does
 * not drop such a record — it reads the Toman figure the record keeps for it and stores the goal
 * without its unit — so the pull from the start has to land it again over the row it already
 * holds, which is why [applyGoal] re-applies a record with the very stamp and editor it has.
 *
 * ponytail: bumped by hand, like [PARSER_VERSION]. Remember the cursor of the first record a
 * pull could not read, and go back to it after an update, if a release ever forgets the bump.
 */
const val SYNC_READ_VERSION = 2

fun parseExcludedBanks(raw: String?): Set<String> =
    raw?.split(',')?.map(String::trim)?.filter(String::isNotEmpty)?.toSet() ?: emptySet()

@Serializable
data class SyncSession(
    val base: String,
    val token: String,
    val device: String,
    val member: String,
    val scope: String,
    val key: ByteArray,
) {
    override fun equals(other: Any?) = other is SyncSession && token == other.token && member == other.member
    override fun hashCode() = 31 * token.hashCode() + member.hashCode()
}

private val familySyncMutex = Mutex()

internal suspend fun <T> withFamilySync(block: suspend () -> T): T =
    withContext(Dispatchers.IO) { familySyncMutex.withLock { block() } }

internal fun sameHouseholdSession(expected: SyncSession, actual: SyncSession): Boolean =
    expected.base == actual.base && expected.token.substringBefore('.') == actual.token.substringBefore('.') &&
        expected.member == actual.member && expected.device == actual.device && expected.scope == actual.scope &&
        expected.key.contentEquals(actual.key)

private fun b64(bytes: ByteArray): String = Base64.encodeToString(bytes, Base64.NO_WRAP)
private fun unb64(value: String): ByteArray = Base64.decode(value, Base64.NO_WRAP)

fun b64Url(bytes: ByteArray): String =
    Base64.encodeToString(bytes, Base64.NO_WRAP or Base64.URL_SAFE or Base64.NO_PADDING)

private fun unb64Url(value: String): ByteArray =
    Base64.decode(value, Base64.NO_WRAP or Base64.URL_SAFE or Base64.NO_PADDING)

fun newScopeKey(): ByteArray = ByteArray(32).also { SYNC_RANDOM.nextBytes(it) }

fun seal(key: ByteArray, plaintext: String, aad: String? = null): Pair<String, String> {
    val nonce = ByteArray(NONCE_BYTES).also { SYNC_RANDOM.nextBytes(it) }
    val cipher = Cipher.getInstance("AES/GCM/NoPadding")
    cipher.init(Cipher.ENCRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(GCM_TAG_BITS, nonce))
    aad?.let { cipher.updateAAD(it.toByteArray(Charsets.UTF_8)) }
    return b64(nonce) to b64(cipher.doFinal(plaintext.toByteArray(Charsets.UTF_8)))
}

fun openSealed(key: ByteArray, nonce: String, body: String, aad: String? = null): String? = runCatching {
    val cipher = Cipher.getInstance("AES/GCM/NoPadding")
    cipher.init(
        Cipher.DECRYPT_MODE,
        SecretKeySpec(key, "AES"),
        GCMParameterSpec(GCM_TAG_BITS, unb64(nonce)),
    )
    aad?.let { cipher.updateAAD(it.toByteArray(Charsets.UTF_8)) }
    String(cipher.doFinal(unb64(body)), Charsets.UTF_8)
}.getOrNull()

/**
 * What a record's ciphertext is bound to, sealed in as AES-GCM additional data: the scope, kind
 * and id it travels under. Without it a server could serve one sealed transaction under a fresh
 * `txn:<same owner>:<x>` id — every owner check passes, every phone's totals grow — or move a
 * body from one kind to another. Versioned and byte for byte the PWA's `recordAad`; the id goes
 * last, so a `|` inside one cannot shift a field. Never the stamp: the server clamps that.
 */
internal fun recordAad(scope: String, kind: String, id: String): String = "mt1|$scope|$kind|$id"

/**
 * A pulled record opened under the name it arrived with, falling back to the unbound seal every
 * record before [recordAad] wore.
 *
 * ponytail: the fallback keeps those legacy ciphertexts clonable under any id until their owner
 * rewrites them — an unchanged record is never resent — and with the stamp outside the seal a
 * stale body replayed under its own id at a higher envelope stamp still opens. The upgrade is a
 * release that re-seals everything (forgetting the publication hashes resends every record),
 * then one that drops the fallback once every household has run it.
 */
private fun openRecord(session: SyncSession, record: WireRecord): String? =
    openSealed(session.key, record.nonce, record.body, recordAad(session.scope, record.kind, record.id))
        ?: openSealed(session.key, record.nonce, record.body)

@Serializable
data class SyncEntry(
    val kind: String = "transaction",
    val ownerMemberId: String = "",
    val sourceKind: String = "manual",
    val at: Long,
    val amountRial: Long,
    val direction: String,
    val bank: String = "MANUAL",
    val categoryId: String = "",
    val categoryName: String = "",
    val categoryKind: String = CategoryKind.EXPENSE,
    val transfer: Boolean = false,
    /** The mark, for a category she made. Blank on shipped ones, which every build looks up. */
    val categoryGlyph: String = "",
    val categoryEditorId: String = "",
    val categoryUpdatedAt: Long = 0L,
    /** When the category's name and mark were last set — see [syncedCategory]. */
    val categoryEditedAt: Long = 0L,
    /** Compatibility with records written before category ids were synchronized. */
    val category: String = "",
    val merchant: String = "",
    /**
     * Whose spending the owner says this was, when not their own — a [DecisionKind.MEMBER]. Blank
     * on every row nobody moved, so the payload of an untouched row is byte for byte what it was.
     */
    val member: String = "",
)

@Serializable
private data class SyncMemberPayload(
    val kind: String = "member",
    val memberId: String,
    val name: String,
    val sharesSms: Boolean,
    /** The face they picked — see [FamilyMember.avatar]. Defaulted, so old builds' records parse. */
    val avatar: String = "",
)

/**
 * One line of a member's shared دارایی: their own name for it and its value in Toman, priced on
 * their phone with their rates. Nothing here is re-derived on arrival — the owner's figure is
 * the figure, exactly as the owner's parse of a message is the transaction.
 */
@Serializable
data class AssetShareItem(val name: String, val toman: Double)

@Serializable
private data class SyncAssetPayload(
    val kind: String = "asset",
    val memberId: String,
    val totalToman: Double,
    val items: List<AssetShareItem> = emptyList(),
)

/**
 * A member's shared دارایی as the screens read it: who, what, and their own total — then their
 * face and when they sent it, for the section's head.
 */
data class FamilyAssetView(
    val memberId: String,
    val name: String,
    val items: List<AssetShareItem>,
    val totalToman: Double,
    val avatar: String = "",
    val updatedAt: Long = 0,
)

fun decodeAssetItems(json: String): List<AssetShareItem> =
    runCatching { SYNC_JSON.decodeFromString<List<AssetShareItem>>(json) }.getOrDefault(emptyList())
        .map { it.copy(name = undoubledBankName(it.name)) }

/**
 * One shared budget or savings goal, whole — the row itself, not a diff against it.
 *
 * Replaced wholesale like a دارایی record and for the same reason: there are a handful of these
 * per household and they are edited a handful of times a year, so a merge protocol would be more
 * machinery than the thing it protects. What settles a collision is the envelope stamp with
 * [editedByMemberId] breaking the draw, exactly as a filed category does.
 *
 * Every field a [Goal] needs to be rebuilt is here **except** `updatedAt` and `deleted`, which ride
 * on the envelope, and `shared`, which is true by definition of the record existing. That absence
 * is what makes the payload a fixed point: a phone that receives this and later republishes it
 * builds a byte-identical string, so its content hash matches and it stays quiet. Two phones
 * echoing one budget at each other for ever is the failure this shape is chosen to rule out.
 *
 * A goal or cap in another unit adds [unitId] and [unitAmount] and keeps [targetRial] — its Toman the
 * day it was saved — beside them, so a build from before units, which ignores the two keys it does
 * not know, still shows a figure in Toman rather than nothing. Both are left out of a Toman goal's
 * payload (defaults are not encoded), which is therefore byte for byte what it always was: no
 * shared goal is republished because this build learnt to read units.
 *
 * ponytail: an older build that edits a goal in dollars publishes it without the unit, and the later
 * stamp wins on every phone — it reads as Toman from then on. Gone once the household has updated.
 */
@Serializable
internal data class SyncGoalPayload(
    val kind: String = "goal",
    /** The record's own goal id, sealed in — the same check a tombstone gets. */
    val goalId: String,
    val nameFa: String,
    val targetRial: Long,
    /** [GoalKind.SAVE] or [GoalKind.CAP]. */
    val goalKind: String,
    /** Blank on a savings goal and on a total — see [Goal.total]. */
    val categoryId: String = "",
    val period: String,
    val startsOn: Long,
    val endsOn: Long? = null,
    val createdAt: Long,
    val ownerMemberId: String,
    val editedByMemberId: String,
    /** The catalog id the figure is in — see [Goal.unitId]. Blank, and not encoded, for Toman. */
    val unitId: String = "",
    /** The figure in that unit. Zero, and not encoded, for Toman. */
    val unitAmount: Double = 0.0,
)

@Serializable
private data class SyncCategoryPayload(
    val kind: String = "category",
    val target: String,
    val categoryId: String,
    val categoryName: String,
    val categoryKind: String,
    val categoryGlyph: String = "",
    val editedByMemberId: String,
    val categoryEditedAt: Long = 0L,
    /**
     * The row in parts, as a [DecisionKind.SPLIT] value — blank when it is one. Filing, so it rides
     * the record any member may write, and [categoryId] stays the biggest part: a build from before
     * splits files the row whole under it, and one from after reads the parts. Blank arriving on a
     * newer stamp takes a split back, which is also what an old build refiling the row says.
     */
    val split: String = "",
    /** The parts' categories that only she has, so another phone can name them. */
    val splitCategories: List<SyncSplitCategory> = emptyList(),
)

@Serializable
private data class SyncSplitCategory(
    val id: String,
    val name: String,
    val kind: String,
    val glyph: String = "",
    val editedAt: Long = 0L,
)

/**
 * The categories the household's reports leave out — one record for the whole family, replaced
 * wholesale like a shared budget and settled the same way: any member may move it, the stamp
 * decides whose edit stands, and the editor id breaks a same-millisecond draw.
 *
 * One shared set rather than one per member, because that is the question it answers: «what does
 * this household's report count?» has one answer or the two phones print two different months.
 * There is no tombstone — an empty list is not a deletion, it is the household saying «count
 * everything», and it must land on the other phones exactly as a longer list would.
 */
@Serializable
internal data class SyncExclusionPayload(
    val kind: String = "exclusion",
    val categoryIds: List<String>,
    val editedByMemberId: String,
)

/**
 * Somebody's words about one transaction, on its own record rather than inside the
 * transaction's.
 *
 * A note is written by whoever is looking at the row — «کادوی تولد مامان» on her husband's
 * grocery run is hers to add, exactly as the category on it is hers to change — so it cannot
 * ride inside the owner's transaction record, which only the owner may write. This is the same
 * shape [SyncCategoryPayload] takes and for the same reason, down to the target naming the
 * family reference rather than either phone's local one.
 *
 * A blank [note] is a note taken back. There is no tombstone: the record id is a hash of its
 * target, so a contentless delete would name a row the receiver cannot resolve — an empty note
 * says the same thing and says it somewhere the receiver can act on.
 */
@Serializable
private data class SyncNotePayload(
    val kind: String = "note",
    val target: String,
    val note: String,
    val editedByMemberId: String,
)

/**
 * A delete, said inside the ciphertext.
 *
 * `deleted`, `updatedAt` and `ownerMemberId` ride outside the seal, so an honoured contentless
 * tombstone would let a compromised server erase anything by flipping a bit on a stored row. A
 * delete is believed only when this payload authenticates under the scope key *and* names the
 * record it arrived on. No field has a default: the old contentless shape must fail to parse,
 * and it may — the protocol has never shipped in a tagged release, so there is nothing to keep
 * reading.
 */
@Serializable
internal data class SyncTombstonePayload(val v: Int, val id: String, val deleted: Boolean)

internal fun parseTombstone(plain: String): SyncTombstonePayload? =
    runCatching { SYNC_JSON.decodeFromString<SyncTombstonePayload>(plain) }
        .getOrNull()?.takeIf { it.deleted && it.id.isNotBlank() }

/**
 * The client half of the server's 24-hour stamp clamp, wider so an honest offline device that
 * pushed through a skewed peer still converges: a record claiming to be written more than two
 * days in the future is treated as written at the horizon, so one wrong clock — or one device
 * that dodges the server clamp — cannot pin a record against every later honest edit.
 */
internal const val MAX_SYNC_STAMP_SKEW_MS = 48L * 60 * 60 * 1000

internal fun clampSyncStamp(stamp: Long, now: Long): Long = minOf(stamp, now + MAX_SYNC_STAMP_SKEW_MS)

@Serializable
private data class WireRecord(
    val id: String,
    val scope: String,
    val updatedAt: Long,
    val device: String,
    val kind: String = "legacy",
    val ownerMemberId: String = "",
    val authorMemberId: String = "",
    val deleted: Boolean = false,
    val nonce: String,
    val body: String,
)

@Serializable
private data class PushBody(val records: List<WireRecord>)

@Serializable
private data class PullBody(
    val seq: Long = 0,
    /** Read one at a time in [syncNow], so one envelope that will not decode is dropped alone. */
    val records: List<JsonElement> = emptyList(),
    val primaryMemberId: String = "",
    val hasMore: Boolean? = null,
    val rotationClientSecret: Boolean = false,
)

@Serializable
private data class ClaimBody(
    val scopes: List<String>,
    val memberId: String,
    val deviceId: String,
)

@Serializable
private data class InviteBody(val scopes: List<String>, val member: String? = null)

@Serializable
private data class PairBody(val code: String, val memberId: String, val deviceId: String, val secret: String? = null)

@Serializable
private data class PendingPair(val session: SyncSession, val name: String)

@Serializable
private data class IdentityBody(val memberId: String, val deviceId: String)

@Serializable
private data class SecretBody(
    val secret: String = "",
    val memberId: String = "",
    val deviceId: String = "",
)

@Serializable
private data class CodeBody(val code: String = "")

@Serializable
private data class RemoveMemberBody(val member: String, val record: WireRecord)

@Serializable
private data class LeaveBody(val record: WireRecord)

@Serializable
private data class ClampedStamp(val id: String = "", val updatedAt: Long = 0)

@Serializable
private data class PushAck(val seq: Long = 0, val clamped: List<ClampedStamp> = emptyList())

internal class SyncHttpException(val status: Int, detail: String = "") :
    IllegalStateException("sync $status: $detail") {
    val code: String = runCatching {
        val value = SYNC_JSON.parseToJsonElement(detail) as? kotlinx.serialization.json.JsonObject
        (value?.get("code") as? kotlinx.serialization.json.JsonPrimitive)?.content
    }.getOrNull().orEmpty()
}

internal fun syncErrorFa(error: Throwable): String = when {
    error is SyncHttpException && error.code == "invalid_kind" ->
        "سرویس همگام‌سازی به به‌روزرسانی نیاز داره. تغییرات روی گوشی محفوظ موند."
    error is SyncHttpException && error.status in setOf(401, 403) ->
        "دسترسی به خانواده تأیید نشد. تغییرات روی گوشی محفوظ موند."
    error is SyncHttpException && error.status == 429 ->
        "درخواست‌ها زیاد شده. کمی بعد دوباره امتحان کن."
    error is SyncHttpException ->
        "سرویس همگام‌سازی خطا داد (${error.status}). تغییرات روی گوشی محفوظ موند."
    error is java.io.IOException -> "متصل نشد. اینترنتت رو چک کن. تغییرات روی گوشی محفوظ موند."
    else -> "همگام‌سازی کامل نشد. تغییرات روی گوشی محفوظ موند."
}

private fun request(
    url: String,
    method: String,
    token: String?,
    payload: String?,
    timeout: Int = 15_000,
): String {
    val connection = (URL(url).openConnection() as HttpURLConnection).apply {
        requestMethod = method
        connectTimeout = minOf(10_000, timeout)
        readTimeout = timeout
        token?.let { setRequestProperty("Authorization", "Bearer $it") }
        if (payload != null) {
            doOutput = true
            setRequestProperty("Content-Type", "application/json")
        }
    }
    return connection.use { conn ->
        payload?.let { conn.outputStream.use { out -> out.write(it.toByteArray(Charsets.UTF_8)) } }
        if (conn.responseCode !in 200..299) {
            val detail = conn.errorStream?.readUtf8Limited(4096).orEmpty()
            throw SyncHttpException(conn.responseCode, detail.take(120))
        }
        conn.inputStream.readUtf8Limited(1 shl 20)
    }
}

private inline fun <T> HttpURLConnection.use(block: (HttpURLConnection) -> T): T =
    try { block(this) } finally { disconnect() }

private fun newIdentity(): String = uuid7().replace("-", "")

internal fun isValidSyncIdentity(value: String?): Boolean =
    value != null && SYNC_IDENTITY.matches(value)

private fun cleanMemberName(value: String): String =
    value.filterNot(Char::isISOControl).trim().take(32).ifBlank { "عضو خانواده" }

private fun bytesHex(value: String): String = hexOf(value.toByteArray(Charsets.UTF_8))

private fun hexText(value: String): String? {
    if (value.length % 2 != 0 || value.any { it !in "0123456789abcdef" }) return null
    return runCatching {
        val bytes = ByteArray(value.length / 2)
        for (i in bytes.indices) bytes[i] = value.substring(i * 2, i * 2 + 2).toInt(16).toByte()
        String(bytes, Charsets.UTF_8)
    }.getOrNull()
}

fun familyTxnId(memberId: String, localRef: String): String = "txn:$memberId:${bytesHex(localRef)}"

fun ownerOfFamilyTxnId(familyRef: String): String? =
    familyRef.takeIf { it.startsWith("txn:") }?.split(':', limit = 3)?.getOrNull(1)?.takeIf(String::isNotBlank)

fun localRefOfFamilyTxn(familyRef: String, memberId: String): String? {
    val parts = familyRef.split(':', limit = 3)
    if (parts.size != 3 || parts[0] != "txn" || parts[1] != memberId) return null
    return hexText(parts[2])
}

private fun memberRecordId(memberId: String): String = "member:$memberId"
private fun assetRecordId(memberId: String): String = "asset:$memberId"
private fun categoryRecordId(familyRef: String): String = "category:${sha256Hex(familyRef)}"

/**
 * A shared budget or goal's record, keyed by the goal and **not by who made it**.
 *
 * `goal:<memberId>:<goalId>` is the shape a transaction uses, and it is the wrong one here: it
 * would name an owner in the id, and the server would then have to refuse a write from anybody
 * else. A household budget one of them cannot adjust is a budget they cannot keep, so the id says
 * only which figure is meant and ownership is a fact on the record rather than a lock on it.
 */
internal fun goalRecordId(goalId: String): String = "goal:$goalId"

/**
 * One goal as it goes on the wire, built here and nowhere else.
 *
 * The single constructor is the fixed point: a phone that receives a record, stores it and then
 * asks this function what it would send gets the same bytes back, so the content hash matches and
 * nothing is republished. Every field is put through the same cap the receiving side applies, so
 * a name one byte too long cannot make the two sides disagree for ever.
 */
internal fun goalPayload(goal: Goal): String = SYNC_JSON.encodeToString(
    SyncGoalPayload(
        goalId = goal.id,
        nameFa = safeSyncedText(goal.nameFa, 40, "بی‌نام"),
        targetRial = goal.targetRial,
        goalKind = goal.kind,
        categoryId = safeSyncedText(goal.categoryId.orEmpty(), 80),
        period = goal.period,
        startsOn = goal.startsOn,
        endsOn = goal.endsOn,
        createdAt = goal.createdAt,
        ownerMemberId = goal.ownerMemberId,
        editedByMemberId = goal.editedByMemberId,
        unitId = goal.unitId,
        unitAmount = if (goal.inUnit) goal.unitAmount else 0.0,
    )
)
private fun noteRecordId(familyRef: String): String = "note:${sha256Hex(familyRef)}"

/**
 * The one report-exclusion record a household keeps — fixed, because the set is the household's
 * single answer to «what does the report count?». See [SyncExclusionPayload].
 */
internal const val REPORT_EXCLUSIONS_RECORD_ID = "exclusion:report"

/**
 * The local half of that record: the set itself, when it was last moved, and by whom — the LWW
 * state an arriving record is judged against, kept in `durable_meta` the way a pending token
 * rotation is. [Store.reportExcluded] stays the copy every screen reads; this row is what the
 * sync compares stamps on, and the two are kept in step by whoever writes either.
 *
 * `updatedAt == 0` never leaves this phone: it is the state of a set nobody here has touched —
 * the shipped default, or a household this phone just joined and should adopt rather than talk
 * over.
 */
const val META_REPORT_EXCLUSIONS = "report_exclusions"

@Serializable
data class ReportExclusionsState(
    val ids: List<String> = emptyList(),
    val updatedAt: Long = 0L,
    val editedByMemberId: String = "",
)

suspend fun readReportExclusions(durable: DurableDb): ReportExclusionsState? =
    durable.meta().get(META_REPORT_EXCLUSIONS)?.let {
        runCatching { SYNC_JSON.decodeFromString<ReportExclusionsState>(it) }.getOrNull()
    }

suspend fun writeReportExclusions(durable: DurableDb, state: ReportExclusionsState) =
    durable.meta().put(DurableMeta(META_REPORT_EXCLUSIONS, SYNC_JSON.encodeToString(state)))

/**
 * Category ids in the one shape both sides store and send: control characters out, each id held
 * to the length every synced category id is held to, duplicates folded, sorted so the payload is
 * a canonical form — two phones holding one set must build one byte string, or they would trade
 * the record for ever — and capped, because an unbounded list is a payload that can outgrow the
 * server's body cap and wedge the push.
 */
internal fun safeExcludedCategoryIds(ids: Collection<String>): List<String> = ids
    .asSequence()
    // Truncate before trimming, so the function is idempotent: trimming after a cut can expose
    // a new edge to trim, and a receiver that stores f(x) while hashing f(f(x)) would hold
    // different canonical bytes from the phone that sent x.
    .map { it.filterNot(Char::isISOControl).take(80).trim() }
    .filter(String::isNotBlank)
    .distinct()
    .sorted()
    .take(400)
    .toList()

/**
 * The record as it goes on the wire, built here and nowhere else — [goalPayload]'s fixed point,
 * for the same reason: what a phone would send after storing an arrival must be byte-identical
 * to what arrived, or the two phones echo the set at each other for ever.
 */
internal fun reportExclusionsPayload(ids: Collection<String>, editor: String): String =
    SYNC_JSON.encodeToString(
        SyncExclusionPayload(
            categoryIds = safeExcludedCategoryIds(ids),
            editedByMemberId = editor,
        )
    )

/** One fresh household on the server: a random id, claimed for this member and device. */
private fun claimFreshHousehold(base: String, member: String, device: String): SyncSession {
    val hid = hexOf(ByteArray(16).also { SYNC_RANDOM.nextBytes(it) })
    val scope = "family:$hid"
    val response = request(
        "${base.trimEnd('/')}/v1/claim?hid=$hid",
        "POST",
        null,
        SYNC_JSON.encodeToString(ClaimBody(listOf(scope), member, device)),
    )
    val secret = SYNC_JSON.decodeFromString<SecretBody>(response).secret
    return SyncSession(
        base = base.trimEnd('/'),
        token = "$hid.$secret",
        device = device,
        member = member,
        scope = scope,
        key = newScopeKey(),
    )
}

suspend fun claimHousehold(base: String, durable: DurableDb, memberName: String): SyncSession =
    withFamilySync {
        val session = claimFreshHousehold(base, newIdentity(), newIdentity())
        commitSession(durable, session, memberName)
        session
    }

/**
 * The local half of every new membership, claimed or joined: whatever a previous household left
 * here is buried in the same transaction that writes the new session. «No session» does not mean
 * «no household» — a restored backup has its session stripped but keeps the old household's
 * members, rows and publication marks, and left standing they would show her twice beside people
 * who are not in this household, and sweep her old `txn:` ids as tombstones the server refuses
 * under the new token, failing every push after.
 */
private suspend fun commitSession(
    durable: DurableDb,
    session: SyncSession,
    memberName: String,
    stamp: Long = System.currentTimeMillis(),
) =
    durable.withTransaction {
        buryHousehold(durable, keepMember = null)
        saveSession(durable, session)
        durable.familyMembers().put(
            FamilyMember(session.member, cleanMemberName(memberName), sharesSms = false, updatedAt = stamp)
        )
    }

suspend fun saveSession(durable: DurableDb, session: SyncSession) = durable.withTransaction {
    durable.meta().delete(META_SYNC_ROTATION)
    durable.meta().put(DurableMeta(META_SYNC_BASE, session.base))
    durable.meta().put(DurableMeta(META_SYNC_TOKEN, session.token))
    // Every caller of this is a moment a token was minted, so the issue date rides along; it is
    // what lets a later sync notice the token has been in one place for a month and rotate it.
    durable.meta().put(DurableMeta(META_SYNC_TOKEN_AT, System.currentTimeMillis().toString()))
    durable.meta().put(DurableMeta(META_SYNC_DEVICE, session.device))
    durable.meta().put(DurableMeta(META_SYNC_MEMBER, session.member))
    durable.meta().put(DurableMeta(META_SYNC_SCOPE, session.scope))
    durable.meta().put(DurableMeta(META_SYNC_KEY, b64(session.key)))
}

suspend fun loadSession(durable: DurableDb): SyncSession? {
    val base = durable.meta().get(META_SYNC_BASE) ?: return null
    val token = durable.meta().get(META_SYNC_TOKEN) ?: return null
    val storedDevice = durable.meta().get(META_SYNC_DEVICE) ?: return null
    val device = storedDevice.takeIf(::isValidSyncIdentity) ?: newIdentity().also {
        durable.meta().put(DurableMeta(META_SYNC_DEVICE, it))
    }
    val member = durable.meta().get(META_SYNC_MEMBER)?.takeIf(::isValidSyncIdentity) ?: newIdentity().also {
        durable.meta().put(DurableMeta(META_SYNC_MEMBER, it))
    }
    val scope = durable.meta().get(META_SYNC_SCOPE) ?: return null
    val key = durable.meta().get(META_SYNC_KEY)?.let(::unb64) ?: return null
    return SyncSession(base, token, device, member, scope, key)
}

private suspend fun registerIdentity(session: SyncSession, durable: DurableDb) {
    if (durable.meta().get(META_SYNC_IDENTITY_OK) == "true") return
    request(
        "${session.base}/v1/identity",
        "POST",
        session.token,
        SYNC_JSON.encodeToString(IdentityBody(session.member, session.device)),
    )
    durable.meta().put(DurableMeta(META_SYNC_IDENTITY_OK, "true"))
}

/**
 * A one-time code for a new member — or, given [forMember], for a member's new phone: it redeems
 * as them, and their old phone stops syncing. The server lets only them or the founder make one.
 */
suspend fun invite(session: SyncSession, durable: DurableDb, forMember: String? = null): String = withFamilySync {
    val active = activeSession(durable, session)
    registerIdentity(active, durable)
    val response = request(
        "${active.base}/v1/invite",
        "POST",
        active.token,
        SYNC_JSON.encodeToString(InviteBody(listOf(active.scope), forMember)),
    )
    SYNC_JSON.decodeFromString<CodeBody>(response).code
}

/** [forMember] is who a new-phone code is for: their id, and the name the new phone greets them by. */
fun pairingUrl(session: SyncSession, code: String, forMember: FamilyMember? = null): String {
    val hid = session.token.substringBefore('.')
    val takeover = forMember?.let { "&as=${it.id}&name=${Uri.encode(cleanMemberName(it.name))}" }.orEmpty()
    return "${session.base}/join#url=${Uri.encode(session.base)}&hid=$hid&pair=$code" +
        "&scope=${Uri.encode(session.scope)}&k=${b64Url(session.key)}$takeover"
}

data class PairingInvite(
    val base: String,
    val hid: String,
    val code: String,
    val scope: String,
    val key: ByteArray,
    /** Set on a code for a member's new phone: the phone joins as them rather than as somebody new. */
    val member: String? = null,
    /** That member's name, for the join to say whose phone this becomes; never blank for one. Blank otherwise. */
    val name: String = "",
)

/**
 * A pairing link's `url=` names the server the join request is sent to — and the app has
 * exactly one sync service, so any other origin is someone else's server dressed up as a
 * family invite. Refuse it here, before anything is shown or sent.
 */
fun parsePairingLink(
    value: String,
    allowedBase: String = BuildConfig.SYNC_URL,
): PairingInvite? = runCatching {
    val uri = Uri.parse(value)
    val fragment = uri.encodedFragment ?: return null
    val params = Uri.parse("https://pairing.local/?$fragment")
    val base = params.getQueryParameter("url")?.trimEnd('/') ?: return null
    val hid = params.getQueryParameter("hid") ?: return null
    val code = params.getQueryParameter("pair") ?: return null
    val scope = params.getQueryParameter("scope") ?: return null
    val key = params.getQueryParameter("k")?.let(::unb64Url) ?: return null
    val baseUrl = URL(base)
    if (!sameOrigin(baseUrl, URL(allowedBase.trimEnd('/'))) || hid.length !in 16..64 || key.size != 32) return null
    val member = params.getQueryParameter("as")
    if (member != null && !isValidSyncIdentity(member)) return null
    val name = if (member != null) cleanMemberName(params.getQueryParameter("name").orEmpty()) else ""
    PairingInvite(base, hid, code, scope, key, member, name)
}.getOrNull()

/** Origin equality with default ports made explicit, so `https://x` == `https://x:443`. */
private fun sameOrigin(a: URL, b: URL): Boolean {
    fun port(u: URL) = if (u.port == -1) u.defaultPort else u.port
    return a.protocol == b.protocol &&
        a.host.equals(b.host, ignoreCase = true) &&
        port(a) == port(b)
}

private suspend fun pendingPair(durable: DurableDb): PendingPair? =
    durable.meta().get(META_SYNC_PAIRING)?.let { SYNC_JSON.decodeFromString<PendingPair>(it) }

private suspend fun confirmedPair(durable: DurableDb, session: SyncSession): SyncSession? {
    val identity = IdentityBody(session.member, session.device)
    val response = try {
        request("${session.base}/v1/identity", "POST", session.token, SYNC_JSON.encodeToString(identity), timeout = 3000)
    } catch (error: SyncHttpException) {
        if (error.status != 401) throw error
        durable.meta().delete(META_SYNC_PAIRING)
        return null
    }
    check(SYNC_JSON.decodeFromString<IdentityBody>(response) == identity) { "pairing identity mismatch" }
    return session
}

/** Resume a confirmed takeover after a lost response. No code is kept or redeemed on startup. */
suspend fun recoverPendingPairing(durable: DurableDb): SyncSession? = withFamilySync {
    val pending = pendingPair(durable) ?: return@withFamilySync null
    val session = confirmedPair(durable, pending.session) ?: return@withFamilySync null
    finishRejoin(durable, loadSession(durable), session, pending.name, takeover = true)
    session
}

private suspend fun pairHousehold(durable: DurableDb, pairing: PairingInvite): SyncSession {
    val member = pairing.member ?: newIdentity()
    val pending = pendingPair(durable)?.session
    if (pending != null && pending.member == member && pending.key.contentEquals(pairing.key) &&
        pending.base == pairing.base && pending.scope == pairing.scope && pending.token.substringBefore('.') == pairing.hid
    ) {
        confirmedPair(durable, pending)?.let { return it }
    }
    val device = newIdentity()
    val secret = pairing.member?.let { hexOf(ByteArray(32).also { SYNC_RANDOM.nextBytes(it) }) }
    fun session(value: String) = SyncSession(pairing.base, "${pairing.hid}.$value", device, member, pairing.scope, pairing.key)
    suspend fun remember(value: String) {
        val saved = PendingPair(session(value), cleanMemberName(pairing.name))
        durable.meta().put(DurableMeta(META_SYNC_PAIRING, SYNC_JSON.encodeToString(saved)))
    }
    // The old phone loses its only token when the server accepts the takeover.
    if (secret != null) remember(secret)
    val response = request(
        "${pairing.base}/v1/pair",
        "POST",
        "${pairing.hid}.${"0".repeat(64)}",
        SYNC_JSON.encodeToString(PairBody(pairing.code, member, device, secret)),
    )
    val accepted = SYNC_JSON.decodeFromString<SecretBody>(response).secret
    check(accepted.isNotBlank()) { "missing pairing credential" }
    if (secret != null && secret != accepted) remember(accepted)
    return session(accepted)
}

/**
 * The local half: the session becomes this phone's household, private until she says otherwise.
 * A new phone for someone already here writes her row with the oldest stamp there is, so the
 * household's copy of her — the face she picked, the name she settled on — wins the first sync.
 */
private suspend fun commitJoin(
    durable: DurableDb,
    session: SyncSession,
    memberName: String,
    takeover: Boolean,
) = durable.withTransaction {
    commitSession(durable, session, memberName, stamp = if (takeover) 1L else System.currentTimeMillis())
    // She is walking into a household that already has an answer to «what does the report
    // count?», so her own stamp is put down rather than carried in: kept, it would win the
    // first sync against a set the family settled on months ago, and her join would silently
    // rewrite everyone's report. Her local reading stands until the household's record lands —
    // or until she edits it here, which is then a real edit and speaks with a real stamp.
    durable.meta().delete(META_REPORT_EXCLUSIONS)
}

private suspend fun resetFamilySharing(durable: DurableDb) {
    durable.meta().put(DurableMeta(META_SYNC_SHARE_SMS, "false"))
    durable.meta().put(DurableMeta(META_SYNC_SHARE_ASSETS, "false"))
    durable.meta().put(DurableMeta(META_SYNC_EXCLUDED_BANKS, ""))
}

suspend fun joinHousehold(
    link: String,
    durable: DurableDb,
    memberName: String,
    allowedBase: String = BuildConfig.SYNC_URL,
): SyncSession =
    withFamilySync {
        val pairing = parsePairingLink(link, allowedBase) ?: error("invalid pairing link")
        val session = pairHousehold(durable, pairing)
        commitJoin(durable, session, pairing.name.ifBlank { memberName }, takeover = pairing.member != null)
        session
    }

/**
 * What a scanned pairing link means on this phone. Decided from the stored token rather than
 * any on-screen flag, because at a cold start through the link the state has not been read
 * yet — and the hid *is* the household: the same one names her own family's QR (nothing to do),
 * a different one asks to replace the household this phone is in. A code for somebody's new phone
 * in her own household asks too, unless that somebody is already this phone: taken, this phone
 * stops being who it was here and becomes them.
 */
enum class PairingCase { JOIN, SAME_HOUSEHOLD, REJOIN }

fun pairingCase(
    sessionToken: String?,
    linkHid: String,
    sessionMember: String? = null,
    linkMember: String? = null,
): PairingCase = when {
    sessionToken == null -> PairingCase.JOIN
    sessionToken.substringBefore('.') != linkHid -> PairingCase.REJOIN
    linkMember != null && linkMember != sessionMember -> PairingCase.REJOIN
    else -> PairingCase.SAME_HOUSEHOLD
}

/**
 * Whether the server has stopped answering to this phone's token: it was removed, or its leave
 * went through and the answer was lost. Then her own household's QR is the way back in rather
 * than nothing to do. Only a 401 or 403 says so — a failed connection says nothing either way.
 */
suspend fun sessionRejected(session: SyncSession, durable: DurableDb): Boolean = withFamilySync {
    val failure = runCatching {
        val active = activeSession(durable, session)
        // Asked past every record there is, so the answer is empty whatever the household holds.
        request("${active.base}/v1/sync?since=${Long.MAX_VALUE}&limit=1", "GET", active.token, null)
    }.exceptionOrNull()
    failure is SyncHttpException && failure.status in setOf(401, 403)
}

/** A phone holding a key to the household, as the server lists it: whose it is, and when it joined. */
@Serializable
data class SyncDevice(val memberId: String, val addedAt: Long)

@Serializable
private data class DevicesBody(val devices: List<SyncDevice>)

/**
 * Every phone in the household, from the server's own list rather than the profiles. Read when
 * the family screen asks, never by the background sync: nothing else needs it.
 */
suspend fun listDevices(session: SyncSession, durable: DurableDb): List<SyncDevice> = withFamilySync {
    val active = activeSession(durable, session)
    SYNC_JSON.decodeFromString<DevicesBody>(request("${active.base}/v1/devices", "GET", active.token, null)).devices
}

/**
 * The phones no profile speaks for: paired, and never sent a name — or kept after their profile was
 * buried. They read the household like anyone, and the member list is drawn from profiles, so
 * without this they would be in it invisibly. Ids the server could not have issued are left out:
 * removal writes a record named after the id.
 */
internal fun unnamedDevices(devices: List<SyncDevice>, members: List<FamilyMember>, self: String): List<SyncDevice> {
    val named = members.filterNot { it.deleted }.mapTo(HashSet()) { it.id } + self
    return devices.filter { it.memberId !in named && isValidSyncIdentity(it.memberId) }.distinctBy { it.memberId }
}

/**
 * A confirmed replace: the same join, from a phone that already belongs somewhere. The network
 * pair runs first so a dead code costs nothing — the old household is untouched until the new
 * one has said yes — and then [commitJoin] buries the old household exactly as [renewHousehold]
 * buries it, in the transaction that writes the new session. Nobody is kept: unlike a renewal,
 * the pair minted a fresh member id, so the old own row belongs to a household this phone left.
 */
suspend fun rejoinHousehold(
    link: String,
    durable: DurableDb,
    memberName: String,
    allowedBase: String = BuildConfig.SYNC_URL,
): SyncSession =
    withFamilySync {
        val pairing = parsePairingLink(link, allowedBase) ?: error("invalid pairing link")
        val old = loadSession(durable)
        val session = pairHousehold(durable, pairing)
        finishRejoin(durable, old, session, pairing.name.ifBlank { memberName }, takeover = pairing.member != null)
        session
    }

private suspend fun finishRejoin(durable: DurableDb, old: SyncSession?, session: SyncSession, name: String, takeover: Boolean) {
    // Retire the other identity on this phone only when it belonged to this same household.
    if (old != null && old.token.substringBefore('.') == session.token.substringBefore('.') && old.member != session.member) {
        runCatching { sayGoodbye(durable, old) }.onFailure { logFailure("old identity did not leave", it) }
    }
    commitJoin(durable, session, name, takeover)
}

/**
 * Cuts a member's devices off the household, effective on their very next request.
 *
 * The server publishes the sealed tombstone and revokes every device in one transaction. Only
 * after that succeeds does this phone bury its local member row and drop their rows, as every
 * other phone does when the tombstone reaches it ([dropMemberRows]). This phone has to do it
 * here: the tombstone carries its own device id, so its pull skips it.
 *
 * What this does not do: take back what they have already seen, and re-key — an ex-member who
 * somehow keeps reading ciphertext still holds the scope key. [renewHousehold] is the answer to that.
 */
suspend fun removeFamilyMember(session: SyncSession, durable: DurableDb, memberId: String): Unit =
    withFamilySync {
        val active = activeSession(durable, session)
        require(memberId != active.member) { "not for leaving" }
        val member = durable.familyMembers().get(memberId)
        val stamp = nextStamp(member?.updatedAt, System.currentTimeMillis())
        val recordId = memberRecordId(memberId)
        val tombstone = wireRecord(
            active,
            recordId,
            "member",
            memberId,
            stamp,
            SYNC_JSON.encodeToString(SyncTombstonePayload(v = 1, id = recordId, deleted = true)),
            deleted = true,
        )
        // Once the server is asked, the local half is not optional. Cancelled in between — the
        // sheet closed, the screen left — the tombstone would stand on the server while this
        // phone, whose pull skips it, kept the member for ever.
        withContext(NonCancellable) {
            request(
                "${active.base}/v1/remove",
                "POST",
                active.token,
                SYNC_JSON.encodeToString(RemoveMemberBody(memberId, tombstone)),
            )
            durable.withTransaction {
                durable.familyMembers().put(
                    (member ?: FamilyMember(memberId, "عضو خانواده", updatedAt = stamp))
                        .copy(updatedAt = stamp, deleted = true)
                )
                dropMemberRows(durable, memberId)
                // The re-derive a pulled tombstone would have asked for, since this one is never pulled.
                val revision = durable.meta().get(META_SYNC_DERIVE_REVISION)?.toLongOrNull() ?: 0L
                durable.meta().put(DurableMeta(META_SYNC_DERIVE_REVISION, (revision + 1).toString()))
            }
        }
    }

/**
 * A member who is gone takes their rows with them — on every phone, the same way.
 *
 * Their transactions and دارایی are erased: this phone only ever held a copy of somebody else's,
 * nobody will publish them again, and kept they would double the day the same person pairs again,
 * because a pairing mints a fresh member id and everything they own is re-published under it.
 * Shared budgets stay: a goal's record is keyed by the goal rather than by who made it, so a
 * re-pair cannot double it, and the household that is left keeps that figure.
 */
private suspend fun dropMemberRows(durable: DurableDb, memberId: String) {
    durable.familyTxns().eraseOwnedBy(memberId)
    durable.familyAssets().erase(memberId)
}

/**
 * This phone walks out on its own feet — the other side of [removeFamilyMember].
 *
 * The goodbye and token revocation are one server operation. Only after it succeeds is the local
 * household buried and the session erased in one Room transaction. A token the server no longer
 * knows counts as that success: the phone is already out — removed, or a leave whose answer was
 * lost — and refusing to forget the session would leave every sync and every «خروج» failing.
 *
 * The same as removal: the other phones drop her rows when the tombstone reaches them, but
 * nothing they have already seen is taken back, and the key this phone holds is not un-held.
 * «نو کردن خانواده» on a remaining phone is the answer to that.
 */
suspend fun leaveFamily(session: SyncSession, durable: DurableDb): Unit = withFamilySync {
    try {
        sayGoodbye(durable, activeSession(durable, session))
    } catch (error: SyncHttpException) {
        if (error.status != 401 && error.status != 403) throw error
    }
    durable.withTransaction {
        buryHousehold(durable, keepMember = null)
        // loadSession treats any stored base as a session to resume, so the keys must go, not blank.
        durable.meta().delete(META_SYNC_BASE)
        durable.meta().delete(META_SYNC_TOKEN)
        durable.meta().delete(META_SYNC_SCOPE)
        durable.meta().delete(META_SYNC_KEY)
        durable.meta().delete(META_SYNC_PRIMARY)
    }
}

/** The server half of leaving: her tombstone and the end of her token, in one request. */
private suspend fun sayGoodbye(durable: DurableDb, active: SyncSession) {
    val recordId = memberRecordId(active.member)
    val stamp = nextStamp(durable.familyMembers().get(active.member)?.updatedAt, System.currentTimeMillis())
    val tombstone = wireRecord(
        active,
        recordId,
        "member",
        active.member,
        stamp,
        SYNC_JSON.encodeToString(SyncTombstonePayload(v = 1, id = recordId, deleted = true)),
        deleted = true,
    )
    request(
        "${active.base}/v1/leave",
        "POST",
        active.token,
        SYNC_JSON.encodeToString(LeaveBody(tombstone)),
    )
}

/**
 * Cryptographic eviction: a fresh household under a fresh key, because [removeFamilyMember]
 * alone leaves the ex-member holding the scope key — able to read any future ciphertext they
 * ever get their hands on.
 *
 * This device keeps its identity and walks alone into a new household: new id, new token, new
 * key, same person, sharing what she shared. The publication marks are buried so the next
 * ordinary sync re-pushes every record this device owns, and the old household's copy of
 * everyone else is erased locally — that ledger stops updating, and the shared one starts over.
 * Everyone remaining has to scan a fresh QR; the copy on the screen says so in as many words.
 */
suspend fun renewHousehold(durable: DurableDb): SyncSession = withFamilySync {
    val old = loadSession(durable) ?: error("no household to renew")
    val session = claimFreshHousehold(old.base, old.member, old.device)
    durable.withTransaction {
        saveSession(durable, session)
        // The device keeps its identity here, so its own member row rides into the new
        // household; everything else about the old one is buried.
        buryHousehold(durable, keepMember = session.member)
    }
    session
}

/**
 * Every local trace of the household this phone is leaving, buried in place — shared by
 * [commitSession], [leaveFamily] and [renewHousehold], whose only difference is whether the
 * member walks into the next household under the same identity. Callers run this inside the
 * transaction that writes the replacement session, before it is written, so a crash can never
 * leave half a household and the session being replaced can still say who she was.
 */
private suspend fun buryHousehold(durable: DurableDb, keepMember: String?) {
    durable.meta().delete(META_SYNC_PAIRING)
    val publications = durable.syncPublications().all()
    val formerMembers = formerMemberIds(durable, publications)
    // The cursor and the identity registration belong to a server this device will never
    // speak to again; the publications are buried rather than deleted so the same rows keep
    // their monotonic stamps when they are re-published under the new key.
    durable.meta().delete(META_SYNC_ROTATION)
    durable.meta().put(DurableMeta(META_SYNC_SEQ, "0"))
    durable.meta().put(DurableMeta(META_SYNC_IDENTITY_OK, "false"))
    // A renewal is the same person in a fresh household, and its copy promises her rows are
    // sent again — so what she shares stays as she set it. Anybody else starts private.
    if (keepMember == null) resetFamilySharing(durable)
    if (publications.isNotEmpty()) {
        durable.syncPublications().putAll(publications.map { it.copy(deleted = true) })
    }
    val now = System.currentTimeMillis()
    // Everybody else's rows here are a mirror of the server, and the cursor reset above pulls them
    // again from the start — so they are erased, not buried. A tombstone stamped now outranks
    // every record older than this moment, and a rejoin, or the household a renewal leads to,
    // could then never land the same people's rows again until each of them was edited.
    // Her own former ids are the exception: buried, so no copy of who she was lands back here
    // as somebody else.
    val formerSelves = formerMembers - setOfNotNull(keepMember)
    durable.familyMembers().eraseAllBut(listOfNotNull(keepMember) + formerSelves)
    for (id in formerSelves) {
        val former = durable.familyMembers().get(id) ?: continue
        durable.familyMembers().put(former.copy(updatedAt = nextStamp(former.updatedAt, now), deleted = true))
    }
    durable.familyTxns().eraseAll()
    durable.familyAssets().eraseAll()
    // Her answers about her own rows name the id she is leaving, and only her own answers are
    // pushed: left so, a note or a split she wrote before a re-pair would never reach the next
    // household.
    durable.decisions().reown(formerSelves.toList())
    // Budgets and goals split by who made them, which is the only place this cleanup is not a
    // sweep. Somebody else's shared cap goes the way their transactions go — it was the
    // household's figure and there is no household. Hers stay, because they are hers, and land
    // back on «مال خودم»: the phone has nobody to share with until it pairs again, and a row
    // still marked shared would start publishing to the next household the day she joined it.
    for (goal in durable.goals().all()) {
        if (goal.deleted) continue
        // Her own goals carry the member id she had in the household being left — every one she
        // made while paired, private caps and instalment plans included — so that id is hers too,
        // or leaving would delete everything she ever planned while she had a family. When nothing
        // here can say who she was, no goal can be told apart as somebody else's, and a plan of
        // hers deleted is worse than a partner's old cap kept private.
        val hers = goal.ownerMemberId.isBlank() || goal.ownerMemberId == keepMember ||
            goal.ownerMemberId in formerMembers || formerMembers.isEmpty()
        if (hers) {
            durable.goals().put(
                goal.copy(shared = false, ownerMemberId = keepMember.orEmpty(), updatedAt = nextStamp(goal.updatedAt, now))
            )
        } else {
            // Erased like their transactions, so the same figure can land again.
            durable.goals().erase(goal.id)
        }
    }
}

/**
 * The member ids she answered to in the household being buried: the stored session's, and the
 * ones her own live publications name — which is all a restored backup has left, since it strips
 * the session. Only transaction and دارایی marks, the two kinds never written for somebody
 * else's record, and only live ones: every burial leaves its marks deleted, so a live mark
 * belongs to the latest household and never names an id from an older one.
 */
private suspend fun formerMemberIds(durable: DurableDb, publications: List<SyncPublication>): Set<String> = buildSet {
    durable.meta().get(META_SYNC_MEMBER)?.let(::add)
    for (publication in publications) {
        if (publication.deleted) continue
        when (publication.sourceKind) {
            "sms", "manual" -> ownerOfFamilyTxnId(publication.id)?.let(::add)
            "asset" -> add(publication.id.removePrefix("asset:"))
        }
    }
}

data class SyncResult(
    val sent: Int,
    val received: Int,
    val unsupportedKinds: Set<String> = emptySet(),
    /**
     * Another member's transactions this phone held for the first time, by local ref — what the
     * household's notes are about, see [familyNews]. By arrival rather than by stamp: a row lands
     * whenever its owner's phone and this one next sync, hours late and out of order, so «newer
     * than the last one said» would skip exactly the late ones. Empty on a household's first pull,
     * which is its whole history.
     */
    val arrived: Set<String> = emptySet(),
)

private data class PreparedRecord(
    val wire: WireRecord,
    val publication: SyncPublication? = null,
    /**
     * The local row taking the stamp the server clamped this record to. Left ahead — a clock
     * running days fast — it would be republished at a fresh clamp every sync, talking over every
     * later edit the household makes, and would refuse their newer copies on arrival.
     */
    val settle: (suspend (serverAt: Long) -> Unit)? = null,
)

/** [PreparedRecord.settle] for her answers about one row: never raised, only brought back to the server's stamp. */
private suspend fun settleAnswers(durable: DurableDb, ref: String, serverAt: Long, vararg kinds: String) {
    for (kind in kinds) {
        val answer = durable.decisions().answerFor(ref, kind) ?: continue
        if (answer.updatedAt > serverAt) durable.decisions().put(answer.copy(updatedAt = serverAt))
    }
}

private suspend fun settleGoal(durable: DurableDb, id: String, serverAt: Long) {
    val goal = durable.goals().anyById(id) ?: return
    if (goal.updatedAt > serverAt) durable.goals().put(goal.copy(updatedAt = serverAt))
}

private fun nextStamp(previous: Long?, now: Long): Long = maxOf(now, (previous ?: 0L) + 1L)

private fun wireRecord(
    session: SyncSession,
    id: String,
    kind: String,
    ownerMemberId: String,
    updatedAt: Long,
    payload: String,
    deleted: Boolean = false,
): WireRecord {
    val (nonce, body) = seal(session.key, payload, recordAad(session.scope, kind, id))
    return WireRecord(
        id = id,
        scope = session.scope,
        updatedAt = updatedAt,
        device = session.device,
        kind = kind,
        ownerMemberId = ownerMemberId,
        nonce = nonce,
        body = body,
        deleted = deleted,
    )
}

internal fun shareableTransaction(entry: LedgerEntry, shareSms: Boolean, excludedBanks: Set<String>): Boolean {
    val txn = entry.txn
    return !entry.duplicate && txn.familyRef.isBlank() && txn.ownerMemberId.isBlank() &&
        txn.signedRial != null && (shareSms || txn.sourceKind != "sms") && bankOfRow(txn) !in excludedBanks
}

internal fun smsSharingPreview(entries: List<LedgerEntry>, excludedBanks: Set<String>): List<LedgerEntry> =
    entries.filter { it.txn.sourceKind == "sms" && shareableTransaction(it, true, excludedBanks) }

private suspend fun outgoingRecords(
    durable: DurableDb,
    derived: DerivedDb,
    session: SyncSession,
    now: Long,
    /** This member's دارایی as they share it, or null when sharing is off. */
    assets: List<AssetShareItem>?,
    send: suspend (List<PreparedRecord>, Map<String, SyncPublication>) -> Unit,
) {
    val shareSms = durable.meta().get(META_SYNC_SHARE_SMS).toBoolean()
    val excludedBanks = parseExcludedBanks(durable.meta().get(META_SYNC_EXCLUDED_BANKS))
    val ownMember = durable.familyMembers().get(session.member) ?: FamilyMember(
        id = session.member,
        name = "عضو خانواده",
        sharesSms = shareSms,
        updatedAt = now,
    ).also { durable.familyMembers().put(it) }
    val member = if (ownMember.sharesSms == shareSms) ownMember else ownMember.copy(
        sharesSms = shareSms,
        updatedAt = nextStamp(ownMember.updatedAt, now),
    ).also { durable.familyMembers().put(it) }

    val profilePayload = SYNC_JSON.encodeToString(
        SyncMemberPayload(
            memberId = member.id,
            name = member.name,
            sharesSms = member.sharesSms,
            avatar = member.avatar,
        )
    )
    val publications = durable.syncPublications().all().associateBy { it.id }
    val batch = mutableListOf<PreparedRecord>()
    suspend fun flush() {
        if (batch.isEmpty()) return
        send(batch, publications)
        batch.clear()
    }
    suspend fun prepare(
        wire: WireRecord,
        publication: SyncPublication,
        settle: (suspend (Long) -> Unit)? = null,
    ) {
        if (batch.firstOrNull()?.wire?.kind != wire.kind) flush()
        batch += PreparedRecord(wire, publication, settle)
        if (batch.size == 200) flush()
    }

    // The profile goes when it is new to this household or its content moved. It used to ride
    // every sync for the server to drop on an equal stamp — an avatar's worth of upload each time.
    val profileId = memberRecordId(member.id)
    val profileHash = sha256Hex(profilePayload)
    val profileMark = publications[profileId]
    if (profileMark == null || profileMark.deleted || profileMark.contentHash != profileHash) {
        prepare(
            wireRecord(session, profileId, "member", member.id, member.updatedAt, profilePayload),
            SyncPublication(profileId, "member", profileHash, member.updatedAt, deleted = false),
        )
    }

    // Every row, not the newest so many: the sweep below tombstones whatever of hers is missing
    // here, and a window counted over the family's rows as well pushed her oldest ones out —
    // gone from every other phone while still on hers. derive already holds every row at once.
    val ledger = ledgerEntries(derived, durable, limit = Int.MAX_VALUE)
    val categoryById = ledger.categories.associateBy { it.id }
    val categoryDecisions = ledger.categoryDecisions.values.toList()
    val categoryDecisionByRef = ledger.categoryDecisions
    val activeIds = mutableSetOf<String>()

    for (entry in ledger.entries) {
        if (!shareableTransaction(entry, shareSms, excludedBanks)) continue
        val txn = entry.txn
        val signed = txn.signedRial ?: continue
        val sourceKind = txn.sourceKind
        val id = familyTxnId(session.member, txn.ref)
        activeIds += id
        val category = categoryById[entry.categoryId]
        val categoryDecision = categoryDecisionByRef[txn.ref]
        val payload = SYNC_JSON.encodeToString(
            SyncEntry(
                ownerMemberId = session.member,
                sourceKind = sourceKind,
                at = txn.at,
                amountRial = abs(signed),
                direction = if (signed > 0) "in" else "out",
                bank = txn.bank,
                categoryId = entry.categoryId,
                categoryName = entry.categoryFa,
                categoryKind = category?.kind ?: CategoryKind.EXPENSE,
                transfer = entry.transfer,
                categoryGlyph = category?.glyph.orEmpty(),
                categoryEditorId = categoryDecision?.memberId.orEmpty().ifBlank { session.member },
                categoryUpdatedAt = categoryDecision?.updatedAt ?: 0L,
                categoryEditedAt = category?.editedAt ?: 0L,
                merchant = txn.merchant,
                member = entry.ownerMemberId.takeIf { it != session.member }.orEmpty(),
            )
        )
        val contentHash = sha256Hex(payload)
        val previous = publications[id]
        if (previous != null && !previous.deleted && previous.contentHash == contentHash) continue
        val updatedAt = nextStamp(previous?.updatedAt, now)
        val publication = SyncPublication(id, sourceKind, contentHash, updatedAt, deleted = false)
        prepare(
            wireRecord(session, id, "transaction", session.member, updatedAt, payload),
            publication,
        )
    }

    // derived.db is the truth for what she shares only while it is current. After a derived-schema
    // bump — destructive by design — or a derive that threw, it is empty or behind, and sweeping
    // against it would tombstone every shared row on the family's phones. The sweep waits a sync.
    val sweep = !needsDerive(derived, durable)
    for (publication in publications.values) {
        // Only transaction publications sweep here — their sourceKind is the transaction's own
        // "sms" or "manual". Everything else answers for itself: category and note records to
        // their decisions, asset and goal records to their own unshare below, the exclusion
        // record never retracted at all. Opt-in rather than a list of exemptions, so the next
        // record kind cannot forget to exempt itself and be swept as a "transaction" tombstone
        // the server would refuse as a kind mismatch — killing the whole transaction chunk.
        if (publication.sourceKind !in setOf("sms", "manual")) continue
        if (!sweep || publication.deleted || publication.id in activeIds) continue
        val updatedAt = nextStamp(publication.updatedAt, now)
        val deleted = publication.copy(contentHash = "", updatedAt = updatedAt, deleted = true)
        prepare(
            wireRecord(
                session,
                publication.id,
                "transaction",
                session.member,
                updatedAt,
                // The record's own id, sealed in: a delete another phone will only believe when
                // the ciphertext authenticates and names the record it arrived on.
                SYNC_JSON.encodeToString(SyncTombstonePayload(v = 1, id = publication.id, deleted = true)),
                deleted = true,
            ),
            deleted,
        )
    }

    // دارایی is one record per person, replaced wholesale: prices move every day, so it is
    // republished whenever its content hash moves and tombstoned the sync after sharing stops.
    val assetId = assetRecordId(session.member)
    val assetPublication = publications[assetId]
    val shareAssets = durable.meta().get(META_SYNC_SHARE_ASSETS).toBoolean()
    if (assets != null && shareAssets) {
        // The same 64-item ceiling the receivers hold; past it the payload is a parse gone
        // wrong, and a record that outgrows the server's body cap would wedge the whole push.
        val shared = safeAssetShareItems(assets)
        val payload = SYNC_JSON.encodeToString(
            SyncAssetPayload(
                memberId = session.member,
                totalToman = shared.sumOf { it.toman },
                items = shared,
            )
        )
        val contentHash = sha256Hex(payload)
        if (assetPublication == null || assetPublication.deleted || assetPublication.contentHash != contentHash) {
            val updatedAt = nextStamp(assetPublication?.updatedAt, now)
            prepare(
                wireRecord(session, assetId, "asset", session.member, updatedAt, payload),
                SyncPublication(assetId, "asset", contentHash, updatedAt, deleted = false),
            )
        }
    } else if (
        assetPublication != null && !assetPublication.deleted &&
        !shareAssets
    ) {
        // Only her switch unshares. A null with the switch still on is a caller that cannot
        // price her دارایی right now — the background worker while a fold rebuild is pending —
        // and must leave the shared record standing, not tombstone it and let the next app open
        // flap it back.
        val updatedAt = nextStamp(assetPublication.updatedAt, now)
        prepare(
            wireRecord(
                session,
                assetId,
                "asset",
                session.member,
                updatedAt,
                SYNC_JSON.encodeToString(SyncTombstonePayload(v = 1, id = assetId, deleted = true)),
                deleted = true,
            ),
            assetPublication.copy(contentHash = "", updatedAt = updatedAt, deleted = true),
        )
    }

    // Budgets and goals she keeps with the household, one record each, replaced wholesale.
    //
    // Every phone that knows a shared goal holds a publication row for it — [applyGoal] writes one
    // on arrival, not only the phone that first published it. That is what makes this loop the
    // same three lines on both sides: the hash it compares against is «what the household record
    // currently says», so a phone that has only ever received a goal computes a matching hash and
    // stays quiet, and a phone that has just edited one does not. Without it the two would echo
    // one budget at each other for ever, and neither could retract a goal the other had shared.
    //
    // A row that stops being shared is retracted exactly as a deleted one is, because to the other
    // phones the two are the same event: the figure they were shown is not theirs any more. The
    // sheet says so before she flips it.
    for (goal in durable.goals().all()) {
        val goalId = goalRecordId(goal.id)
        val previous = publications[goalId]
        if (goal.shared && !goal.deleted) {
            val payload = goalPayload(goal)
            val contentHash = sha256Hex(payload)
            if (previous != null && !previous.deleted && previous.contentHash == contentHash &&
                previous.updatedAt >= goal.updatedAt) continue
            // Stamped from the edit rather than from this moment, as a filed category is: the
            // sync may run hours after she moved the figure, and the stamp is what decides whose
            // edit won.
            val updatedAt = nextStamp(previous?.updatedAt, goal.updatedAt)
            prepare(
                wireRecord(session, goalId, "goal", goal.ownerMemberId.ifBlank { session.member }, updatedAt, payload),
                SyncPublication(goalId, "goal", contentHash, updatedAt, deleted = false),
            ) { serverAt -> settleGoal(durable, goal.id, serverAt) }
        } else {
            // Never shared, or already retracted: there is nothing out there to take back, and a
            // tombstone for a record the household has never seen is a row on the server for ever.
            if (previous == null || previous.deleted) continue
            val updatedAt = nextStamp(previous.updatedAt, goal.updatedAt)
            prepare(
                wireRecord(
                    session,
                    goalId,
                    "goal",
                    goal.ownerMemberId.ifBlank { session.member },
                    updatedAt,
                    SYNC_JSON.encodeToString(SyncTombstonePayload(v = 1, id = goalId, deleted = true)),
                    deleted = true,
                ),
                previous.copy(contentHash = "", updatedAt = updatedAt, deleted = true),
            ) { serverAt -> settleGoal(durable, goal.id, serverAt) }
        }
    }

    // The report's excluded categories, one record for the household, replaced wholesale the way
    // a goal is. Only a set somebody here has actually touched goes out — a zero stamp is the
    // shipped default or a fresh join, and publishing either would talk over the family with a
    // set nobody chose. Never tombstoned: «count everything» is an empty list, not a delete.
    val exclusions = readReportExclusions(durable)
    if (exclusions != null && exclusions.updatedAt > 0) {
        val payload = reportExclusionsPayload(
            exclusions.ids,
            exclusions.editedByMemberId.ifBlank { session.member },
        )
        val contentHash = sha256Hex(payload)
        val previous = publications[REPORT_EXCLUSIONS_RECORD_ID]
        if (previous == null || previous.deleted || previous.contentHash != contentHash ||
            previous.updatedAt < exclusions.updatedAt
        ) {
            val updatedAt = nextStamp(previous?.updatedAt, exclusions.updatedAt)
            prepare(
                wireRecord(
                    session,
                    REPORT_EXCLUSIONS_RECORD_ID,
                    "exclusion",
                    exclusions.editedByMemberId.ifBlank { session.member },
                    updatedAt,
                    payload,
                ),
                SyncPublication(REPORT_EXCLUSIONS_RECORD_ID, "exclusion", contentHash, updatedAt, deleted = false),
            ) { serverAt ->
                val state = readReportExclusions(durable)
                if (state != null && state.updatedAt > serverAt) writeReportExclusions(durable, state.copy(updatedAt = serverAt))
            }
        }
    }

    val entriesByRef = ledger.entries.asSequence()
        .filter { it.txn.familyRef.isNotBlank() || shareableTransaction(it, shareSms, excludedBanks) }
        .associateBy { it.txn.ref }
    val splits = durable.decisions().ofKind(DecisionKind.SPLIT).associate { it.ref to parseSplit(it.value) }
    for (decision in categoryDecisions) {
        if (decision.deleted) continue
        val categoryId = decision.value ?: continue
        val transaction = entriesByRef[decision.ref]?.txn
        if (!decisionMayLeave(decision, transaction, shareSms, session.member, excludedBanks)) continue
        val target = familyTargetOf(decision, transaction, session.member) ?: continue
        val category = categoryById[categoryId] ?: continue
        val editor = decision.memberId.ifBlank { session.member }
        val split = splits[decision.ref].orEmpty()
        val payload = SYNC_JSON.encodeToString(
            SyncCategoryPayload(
                target = target,
                categoryId = category.id,
                categoryName = category.nameFa,
                categoryKind = category.kind,
                categoryGlyph = category.glyph,
                editedByMemberId = editor,
                categoryEditedAt = category.editedAt,
                split = splitValue(split),
                splitCategories = split.mapNotNull { (id, _) ->
                    categoryById[id]?.takeIf { !it.builtin && it.id != category.id }
                        ?.let { SyncSplitCategory(it.id, it.nameFa, it.kind, it.glyph, it.editedAt) }
                },
            )
        )
        val id = categoryRecordId(target)
        val contentHash = sha256Hex(payload)
        val previous = publications[id]
        if (previous != null && !previous.deleted && previous.contentHash == contentHash) continue
        val updatedAt = nextStamp(previous?.updatedAt, decision.updatedAt)
        val publication = SyncPublication(id, "category", contentHash, updatedAt, deleted = false)
        prepare(
            wireRecord(
                session,
                id,
                "category",
                ownerOfFamilyTxnId(target) ?: session.member,
                updatedAt,
                payload,
            ),
            publication,
        ) { serverAt -> settleAnswers(durable, decision.ref, serverAt, DecisionKind.CATEGORY, DecisionKind.SPLIT) }
    }

    // Notes go out the way categories do, on records of their own, because whoever is reading a
    // row is who writes one — see [SyncNotePayload]. Retracted decisions are walked too: a note
    // she has taken back must be published as gone, or her words stay on every other phone.
    for (decision in durable.decisions().ofKindWithRetracted(DecisionKind.NOTE)) {
        val transaction = entriesByRef[decision.ref]?.txn
        if (!decisionMayLeave(decision, transaction, shareSms, session.member, excludedBanks)) continue
        val target = familyTargetOf(decision, transaction, session.member) ?: continue
        val id = noteRecordId(target)
        val previous = publications[id]
        val note = if (decision.deleted) "" else decision.value.orEmpty()
        // A note nobody was ever told about and that is blank now has nothing to say. Only one
        // the household has already read is worth the record that takes it back.
        if (note.isBlank() && (previous == null || previous.deleted)) continue
        val payload = SYNC_JSON.encodeToString(
            SyncNotePayload(
                target = target,
                note = note,
                editedByMemberId = decision.memberId.ifBlank { session.member },
            )
        )
        val contentHash = sha256Hex(payload)
        if (previous != null && !previous.deleted && previous.contentHash == contentHash) continue
        val updatedAt = nextStamp(previous?.updatedAt, decision.updatedAt)
        prepare(
            wireRecord(
                session,
                id,
                "note",
                ownerOfFamilyTxnId(target) ?: session.member,
                updatedAt,
                payload,
            ),
            SyncPublication(id, "note", contentHash, updatedAt, deleted = false),
        ) { serverAt -> settleAnswers(durable, decision.ref, serverAt, DecisionKind.NOTE) }
    }
    flush()
}

/**
 * Which shared transaction an answer is about, in the household's own naming.
 *
 * The decision carries it once its row has been in a family; failing that the transaction does;
 * failing both it is one of her own rows and the reference is hers to build. A row that came
 * *from* the family carrying neither cannot be named to anybody — `f:` is a local hash of a
 * reference the others would have to already know — so it is left alone rather than published
 * under a guess at somebody's transaction id.
 */
private fun familyTargetOf(decision: TxnDecision, txn: Txn?, member: String): String? =
    decision.familyRef.takeIf(String::isNotBlank)
        ?: txn?.familyRef?.takeIf(String::isNotBlank)
        ?: familyTxnId(member, decision.ref).takeUnless { decision.ref.startsWith("f:") }

/**
 * Whether an answer about one row may leave this phone.
 *
 * A decision names a transaction, so it inherits every gate the transaction itself rides: while
 * SMS sharing is off a parsed message stays home, and a bank she has set aside keeps its rows
 * home whatever anybody writes about them — a record naming a transaction the family cannot see
 * is a leak dressed as bookkeeping. A row that came *from* the family is already shared by its
 * owner, and her answer about one is hers to send.
 *
 * Only her *own* answers, though. Somebody else's category or note arrived as their record and
 * stays theirs: the server keeps it, so nobody needs it echoed, and echoing it would rewrite the
 * record under this device's authorship — which is the line that says who wrote the words. A
 * blank author is a decision from before the household existed, and that one is hers.
 *
 * And only about a row this phone can still find. One it cannot — hidden, deleted, or a buried
 * household's — is a row nobody is shown, and without it there is no bank for the veto to read
 * and no transaction for the record to name.
 */
internal fun decisionMayLeave(
    decision: TxnDecision,
    txn: Txn?,
    shareSms: Boolean,
    member: String,
    excludedBanks: Set<String>,
): Boolean {
    if (decision.memberId.isNotBlank() && decision.memberId != member) return false
    if (txn == null) return false
    if (txn.familyRef.isNotBlank()) return true
    if (!shareSms && (txn.sourceKind == "sms" || decision.ref.startsWith("s:"))) return false
    return bankOfRow(txn) !in excludedBanks
}

private fun safeSyncedText(value: String, max: Int, fallback: String = ""): String =
    value.filterNot(Char::isISOControl).trim().take(max).ifBlank { fallback }

/**
 * Somebody else's words, held to the shape this app writes them in.
 *
 * The newline survives, unlike in every other synced string: a note is prose and the field she
 * types it into is two lines tall, so flattening it would make her paragraph read as one line on
 * her husband's phone and nowhere else. Everything else a control character can be is dropped,
 * because nothing else in a note is text.
 */
internal fun safeSyncedNote(value: String): String =
    value.filterNot { it.isISOControl() && it != '\n' }.trim().take(MAX_NOTE_CHARS)

/**
 * A face another phone chose, held to the two shapes this build renders: a short emoji, or a
 * photo small enough that it was made by [avatarThumbnail]'s own cap. Anything else — a novel
 * prefix, a photo blown past the cap — lands blank, and blank is the initial, which is never
 * wrong. The bytes themselves are not decoded here; [MemberFace] decodes lazily and falls back
 * to the initial itself if they turn out not to be an image.
 */
internal fun safeSyncedAvatar(value: String): String = when {
    value.startsWith(AVATAR_PHOTO_PREFIX) -> value.takeIf { it.length <= AVATAR_B64_MAX }.orEmpty()
    else -> value.filterNot(Char::isISOControl).trim().take(16)
}

/**
 * A mark another phone chose, kept only if this build draws it.
 *
 * Storing the name as sent would put a glyph from a newer edition in the database and leave the
 * lookup returning null for ever after. Blank is the honest answer instead — the category falls
 * back to the table by name, and an unknown name there already draws three dots.
 */
private fun safeSyncedGlyph(value: String): String =
    glyphNamed(value.filterNot(Char::isISOControl).trim())?.name.orEmpty()

/** When her name and mark for this category were set; 0 for a shipped one nobody has edited. */
private val Category.editedAt: Long get() = if (glyph.isBlank()) 0L else updatedAt

/**
 * The category row a synced record asks for, or null when this phone's row already says it.
 *
 * Categories have no record of their own: they ride on every transaction and category record that
 * names one. Writing the row only when it was missing meant a mark picked after the first arrival,
 * or on a shipped category every phone already has, never reached anyone else in the household.
 *
 * So a newer edit replaces the row, and "newer" is the editor's own stamp ([Category.editedAt]),
 * never when the record went out: a phone that has not caught up yet still sends the old mark on
 * its own rows, and the stamp is what makes that lose on both phones instead of flapping.
 *
 * A blank mark is never an edit. It is a shipped category nobody touched, or a sender from before
 * marks were synced. A row with no mark of its own takes any mark offered, stamped or not, since
 * this phone never edited it. The kind and the archived flag stay local.
 */
internal fun syncedCategory(
    existing: Category?,
    id: String,
    name: String,
    kind: String,
    glyph: String,
    editedAt: Long,
    arrivedAt: Long,
): Category? {
    val stamp = editedAt.takeIf { it > 0L } ?: arrivedAt
    if (existing == null) {
        return Category(
            id = id,
            nameFa = name.ifBlank { "دسته‌بندی نشده" },
            kind = kind,
            sort = 500,
            updatedAt = stamp,
            glyph = glyph,
        )
    }
    if (glyph.isBlank()) return null
    if (existing.glyph.isNotBlank() && editedAt <= existing.updatedAt) return null
    val next = existing.copy(nameFa = name.ifBlank { existing.nameFa }, glyph = glyph, updatedAt = stamp)
    return next.takeIf { it.nameFa != existing.nameFa || it.glyph != existing.glyph }
}

private suspend fun putSyncedCategory(
    durable: DurableDb,
    id: String,
    name: String,
    kind: String,
    glyph: String,
    editedAt: Long,
    arrivedAt: Long,
    now: Long,
): Boolean {
    val row = syncedCategory(
        durable.categories().get(id),
        id,
        safeSyncedText(name, 60),
        kind.takeIf { it in setOf(CategoryKind.EXPENSE, CategoryKind.INCOME, CategoryKind.TRANSFER) }
            ?: CategoryKind.EXPENSE,
        safeSyncedGlyph(glyph),
        // Clamped like every other stamp that rides inside a payload, or one skewed clock pins
        // its mark on every phone for ever.
        clampSyncStamp(editedAt.coerceAtLeast(0L), now),
        arrivedAt,
    ) ?: return false
    durable.categories().putAll(listOf(row))
    return true
}

/**
 * Whether an answer arriving from another phone replaces the one this phone already holds.
 *
 * Last write wins, with the editor's id breaking a same-millisecond tie so two people who
 * disagree in the same instant converge on one answer instead of overwriting each other for
 * ever. The same rule the server applies to the record, one level down — to the decision inside
 * it — and shared by the category and the note because «who wrote this last» is one question.
 */
internal fun syncedEditWins(
    existingAt: Long?,
    existingEditor: String,
    incomingAt: Long,
    incomingEditor: String,
): Boolean = existingAt == null ||
    existingAt < incomingAt ||
    (existingAt == incomingAt && existingEditor < incomingEditor)

/**
 * Who wrote a filing or a note: the server's word for who pushed it, else the sealed name. Null
 * when both are there and disagree — a member sealing somebody else's name, or a server naming
 * somebody else as the pusher — because either one would let a forged edit win a draw it should
 * lose. Only its editor ever publishes one of these ([decisionMayLeave]). Not for goals or the
 * exclusion set: after a renewal every phone holding one sends it again, sealed with the last
 * editor's name and pushed under its own, and that is no forgery.
 */
private fun syncedEditor(record: WireRecord, sealed: String): String? = when {
    record.authorMemberId.isBlank() -> sealed
    sealed.isBlank() || sealed == record.authorMemberId -> record.authorMemberId
    else -> null
}

/**
 * Whether a synced goal's days are ones the Jalali arithmetic can place. They reach every member's
 * آینده tab, and [jalCal] throws past its table: one far-off day would crash the screen on every
 * phone in the household. A century ahead is further than any plan anybody writes.
 */
internal fun syncedGoalDaysSane(startsOn: Long, endsOn: Long?, now: Long): Boolean {
    val last = tehranDay(now) + 36_500
    return startsOn in 0..last && (endsOn == null || endsOn in startsOn..last)
}

fun categoryUpdateWins(
    existingAt: Long?,
    existingEditor: String,
    incomingAt: Long,
    incomingEditor: String,
): Boolean = existingAt == null ||
    incomingAt > existingAt ||
    (incomingAt == existingAt && incomingEditor > existingEditor) ||
    (incomingAt == 0L && existingAt == 0L && incomingEditor == existingEditor)

fun resolvedTransactionOwner(
    wireKind: String,
    wireOwner: String,
    authenticatedAuthor: String,
): String = if (wireKind == "legacy") authenticatedAuthor else wireOwner.ifBlank { authenticatedAuthor }

private suspend fun ensureMemberPlaceholder(durable: DurableDb, id: String) {
    if (durable.familyMembers().get(id) == null) {
        durable.familyMembers().put(FamilyMember(id, "عضو خانواده", updatedAt = 0L))
    }
}

private suspend fun applyMember(
    durable: DurableDb,
    record: WireRecord,
    payload: SyncMemberPayload,
): Boolean {
    val memberId = payload.memberId.takeIf(String::isNotBlank) ?: return false
    // The sealed id has to name the record it arrived on, or one member's record — served under
    // another's id, or with the envelope owner blanked — would rewrite somebody else's name and face.
    if (record.id != memberRecordId(memberId)) return false
    if (record.ownerMemberId.isNotBlank() && record.ownerMemberId != memberId) return false
    val previous = durable.familyMembers().get(memberId)
    if (previous != null && previous.updatedAt > record.updatedAt) return false
    durable.familyMembers().put(
        FamilyMember(
            id = memberId,
            name = safeSyncedText(payload.name, 32, "عضو خانواده"),
            sharesSms = payload.sharesSms,
            avatar = safeSyncedAvatar(payload.avatar),
            updatedAt = record.updatedAt,
            deleted = record.deleted,
        )
    )
    return true
}

private suspend fun applyTransaction(
    durable: DurableDb,
    session: SyncSession,
    record: WireRecord,
    payload: SyncEntry,
    now: Long,
    arrived: MutableSet<String>,
): Boolean {
    val owner = resolvedTransactionOwner(record.kind, record.ownerMemberId, record.authorMemberId)
    if (owner.isBlank() || owner == session.member) return false
    if (payload.ownerMemberId.isNotBlank() && payload.ownerMemberId != owner) return false
    val familyRef = if (record.id.startsWith("txn:")) record.id else familyTxnId(owner, record.id)
    if (ownerOfFamilyTxnId(familyRef) != owner) return false
    val existing = durable.familyTxns().get(familyRef)
    if (payload.direction !in setOf("in", "out")) return false
    if (payload.amountRial !in 0..MAX_PLAUSIBLE_RIAL) return false
    if (existing != null && existing.updatedAt > record.updatedAt) return false
    // Somebody who has left or been removed: their rows went with them, and an older copy
    // arriving behind the tombstone must not bring them back.
    if (durable.familyMembers().get(owner)?.deleted == true) return false
    ensureMemberPlaceholder(durable, owner)
    val sourceKind = payload.sourceKind.takeIf { it == "sms" || it == "manual" }
        ?: if (record.id.startsWith("s:")) "sms" else "manual"
    // Clamped as a message's stamp is ([clampAt]): a poison `at` derives a day the Jalali
    // arithmetic throws on, and the ledger would stop publishing on every member's phone.
    val at = clampAt(payload.at, now)
    durable.familyTxns().put(
        FamilyTxn(
            id = familyRef,
            ownerMemberId = owner,
            sourceKind = sourceKind,
            at = at,
            day = tehranDay(at),
            amountRial = if (payload.direction == "in") payload.amountRial else -payload.amountRial,
            bank = safeSyncedText(payload.bank, 40, "MANUAL"),
            merchant = safeSyncedText(payload.merchant, 120),
            transfer = payload.transfer,
            updatedAt = record.updatedAt,
        )
    )
    // The first time this phone holds it. An edit of a row already here is not a transaction, and
    // neither is one coming back from a tombstone — the table keeps those rows, so they are not null.
    if (existing == null) arrived += familyLocalRef(familyRef)

    // Whose spending the owner says it was. Only the owner writes this record, so the record's own
    // stamp settles it: a blank one takes an earlier attribution back.
    val attributedTo = payload.member.takeIf { isValidSyncIdentity(it) && it != owner }.orEmpty()
    val attributed = durable.decisions().answerFor(familyLocalRef(familyRef), DecisionKind.MEMBER)
    if (attributedTo.isNotEmpty() || (attributed != null && !attributed.deleted)) {
        durable.decisions().put(
            TxnDecision(
                id = attributed?.id ?: "member:${familyLocalRef(familyRef)}",
                ref = familyLocalRef(familyRef),
                kind = DecisionKind.MEMBER,
                value = attributedTo,
                createdAt = attributed?.createdAt ?: record.updatedAt,
                updatedAt = record.updatedAt,
                deleted = attributedTo.isEmpty(),
                memberId = owner,
                familyRef = familyRef,
            )
        )
    }

    val categoryId = safeSyncedText(payload.categoryId, 80)
    if (categoryId.isNotBlank()) {
        putSyncedCategory(
            durable,
            categoryId,
            payload.categoryName.ifBlank { payload.category },
            payload.categoryKind,
            payload.categoryGlyph,
            payload.categoryEditedAt,
            record.updatedAt,
            now,
        )
        val localRef = familyLocalRef(familyRef)
        val existingDecision = durable.decisions().forRef(localRef)
            .firstOrNull { it.kind == DecisionKind.CATEGORY }
        // Same skew bound as the envelope stamp: this one rides inside the payload, so it needs
        // its own clamp or a skewed editor pins the category for ever.
        val categoryUpdatedAt = clampSyncStamp(payload.categoryUpdatedAt.coerceAtLeast(0L), now)
        val categoryEditorId = payload.categoryEditorId.ifBlank { owner }
        val incomingWins = categoryUpdateWins(
            existingDecision?.updatedAt,
            existingDecision?.memberId.orEmpty(),
            categoryUpdatedAt,
            categoryEditorId,
        )
        if (incomingWins) {
            durable.decisions().put(
                TxnDecision(
                    id = existingDecision?.id ?: categoryRecordId(familyRef),
                    ref = localRef,
                    kind = DecisionKind.CATEGORY,
                    value = categoryId,
                    createdAt = existingDecision?.createdAt ?: categoryUpdatedAt,
                    updatedAt = categoryUpdatedAt,
                    memberId = categoryEditorId,
                    familyRef = familyRef,
                )
            )
        }
    }
    return true
}

private suspend fun applyCategory(
    durable: DurableDb,
    session: SyncSession,
    record: WireRecord,
    payload: SyncCategoryPayload,
    now: Long,
): Boolean {
    // The id is the hash of its target: a filing served under another row's record is not that row's.
    if (record.id != categoryRecordId(payload.target)) return false
    val targetOwner = ownerOfFamilyTxnId(payload.target) ?: return false
    val localRef = if (targetOwner == session.member) {
        localRefOfFamilyTxn(payload.target, session.member) ?: return false
    } else {
        familyLocalRef(payload.target)
    }
    val categoryId = safeSyncedText(payload.categoryId, 80)
    if (categoryId.isBlank()) return false
    // A new mark is news even when the filing it rides on is not.
    val remarked = putSyncedCategory(
        durable,
        categoryId,
        payload.categoryName,
        payload.categoryKind,
        payload.categoryGlyph,
        payload.categoryEditedAt,
        record.updatedAt,
        now,
    )
    val existing = durable.decisions().forRef(localRef).firstOrNull { it.kind == DecisionKind.CATEGORY }
    val editor = syncedEditor(record, payload.editedByMemberId) ?: return false
    // Its own stamp, not the category's: the transaction record can land the same filing first
    // at the same millisecond, and the split must not lose to its own lead part.
    val resplit = applySplit(durable, localRef, record, payload, editor, now)
    if (!syncedEditWins(existing?.updatedAt, existing?.memberId.orEmpty(), record.updatedAt, editor)) return remarked || resplit
    durable.decisions().put(
        TxnDecision(
            id = existing?.id ?: categoryRecordId(payload.target),
            ref = localRef,
            kind = DecisionKind.CATEGORY,
            value = categoryId,
            createdAt = existing?.createdAt ?: record.updatedAt,
            updatedAt = record.updatedAt,
            deleted = record.deleted,
            memberId = editor,
            familyRef = payload.target,
        )
    )
    return true
}

/** A split arriving on a category record — see [SyncCategoryPayload.split]. Later write wins. */
private suspend fun applySplit(
    durable: DurableDb,
    localRef: String,
    record: WireRecord,
    payload: SyncCategoryPayload,
    editor: String,
    now: Long,
): Boolean {
    val split = splitValue(parseSplit(payload.split))
    val existing = durable.decisions().answerFor(localRef, DecisionKind.SPLIT)
    if (split.isEmpty() && (existing == null || existing.deleted)) return false
    if (!syncedEditWins(existing?.updatedAt, existing?.memberId.orEmpty(), record.updatedAt, editor)) return false
    for (c in payload.splitCategories.take(MAX_SPLIT_PARTS)) {
        val id = safeSyncedText(c.id, 80)
        if (id.isNotBlank()) putSyncedCategory(durable, id, c.name, c.kind, c.glyph, c.editedAt, record.updatedAt, now)
    }
    durable.decisions().put(
        TxnDecision(
            id = existing?.id ?: "split:$localRef",
            ref = localRef,
            kind = DecisionKind.SPLIT,
            value = split,
            createdAt = existing?.createdAt ?: record.updatedAt,
            updatedAt = record.updatedAt,
            deleted = split.isEmpty(),
            memberId = editor,
            familyRef = payload.target,
        )
    )
    return true
}

/**
 * Somebody's words about a row, arriving from their phone.
 *
 * Held to the rules the category is held to: the target has to name a transaction inside this
 * household, the local reference follows from whose row it is, and the later write wins with the
 * editor breaking a same-millisecond tie so two phones converge instead of flapping. The guard
 * reads the retracted row too — a note taken back here must not be resurrected by an older copy
 * of itself coming back round the household.
 *
 * A blank note is a note taken back, and lands as a retracted decision rather than an empty
 * one, which is the same row [setNote] would have written had she deleted it on this phone.
 */
private suspend fun applyNote(
    durable: DurableDb,
    session: SyncSession,
    record: WireRecord,
    payload: SyncNotePayload,
): Boolean {
    // Bound to its target the way a filing is — see [applyCategory].
    if (record.id != noteRecordId(payload.target)) return false
    val targetOwner = ownerOfFamilyTxnId(payload.target) ?: return false
    val localRef = if (targetOwner == session.member) {
        localRefOfFamilyTxn(payload.target, session.member) ?: return false
    } else {
        familyLocalRef(payload.target)
    }
    val note = safeSyncedNote(payload.note)
    val existing = durable.decisions().answerFor(localRef, DecisionKind.NOTE)
    val editor = syncedEditor(record, payload.editedByMemberId) ?: return false
    if (!syncedEditWins(existing?.updatedAt, existing?.memberId.orEmpty(), record.updatedAt, editor)) return false
    durable.decisions().put(
        TxnDecision(
            id = existing?.id ?: noteRecordId(payload.target),
            ref = localRef,
            kind = DecisionKind.NOTE,
            value = note,
            createdAt = existing?.createdAt ?: record.updatedAt,
            updatedAt = record.updatedAt,
            deleted = note.isEmpty(),
            memberId = editor,
            familyRef = payload.target,
        )
    )
    return true
}

/**
 * Somebody's shared دارایی, kept as sent: their names, their prices. Validated the way every
 * other record is — the id, the envelope owner and the sealed payload must all name the same
 * person, and that person must not be this phone's own member.
 */
private suspend fun applyAsset(
    durable: DurableDb,
    session: SyncSession,
    record: WireRecord,
    payload: SyncAssetPayload,
): Boolean {
    val memberId = record.id.removePrefix("asset:")
    if (!isValidSyncIdentity(memberId) || memberId == session.member) return false
    if (record.ownerMemberId != memberId || payload.memberId != memberId) return false
    val existing = durable.familyAssets().get(memberId)
    if (existing != null && existing.updatedAt > record.updatedAt) return false
    // Gone from the household, gone from here — see [applyTransaction].
    if (durable.familyMembers().get(memberId)?.deleted == true) return false
    val items = payload.items.take(64)
        .map { AssetShareItem(safeSyncedText(it.name, 60, "دارایی"), it.toman) }
        .filter { it.toman.isFinite() && it.toman in 0.0..MAX_PLAUSIBLE_RIAL.toDouble() }
    ensureMemberPlaceholder(durable, memberId)
    durable.familyAssets().put(
        FamilyAsset(
            memberId = memberId,
            itemsJson = SYNC_JSON.encodeToString(items),
            // Their figure where it is sane, the sum of what survived where it is not — a total
            // out past ten trillion Toman is a corruption, not a fortune.
            totalToman = payload.totalToman
                .takeIf { it.isFinite() && it in 0.0..MAX_PLAUSIBLE_RIAL.toDouble() }
                ?: items.sumOf { it.toman },
            updatedAt = record.updatedAt,
        )
    )
    return true
}

/**
 * A budget or a goal somebody in the household shares, stored as a row of the same table her own
 * live in — because it is one. `Budget.kt` reads the table and neither knows nor needs to know
 * which phone a row arrived on; a `family_goal` table beside it would have been a second
 * definition of «what a cap is» kept in step by hand.
 *
 * Validated the way every other record is: the id, the envelope owner and the sealed payload must
 * agree about which goal this is. What it deliberately does **not** check is that the sender owns
 * it — a household budget only one of them may adjust is a budget they cannot keep, so any member
 * may move the figure and the stamp settles who did. See [goalRecordId].
 *
 * The publication row written at the end is not bookkeeping about a push; it is this phone's copy
 * of what the household record says, and it is what keeps [outgoingRecords] from echoing the goal
 * straight back. Hashed from the payload this phone would *send*, not from the bytes that arrived:
 * if the two ever disagree, this phone republishes its canonical form once and both sides settle
 * on it, instead of trading records for ever.
 */
private suspend fun applyGoal(
    durable: DurableDb,
    session: SyncSession,
    record: WireRecord,
    payload: SyncGoalPayload,
    now: Long,
): Boolean {
    val goalId = payload.goalId.takeIf(String::isNotBlank) ?: return false
    if (record.id != goalRecordId(goalId)) return false
    val kind = payload.goalKind.takeIf { it == GoalKind.SAVE || it == GoalKind.CAP } ?: return false
    if (payload.targetRial !in 0..MAX_PLAUSIBLE_RIAL) return false
    if (!syncedGoalUnitSane(payload.unitId, payload.unitAmount)) return false
    if (!syncedGoalDaysSane(payload.startsOn, payload.endsOn, now)) return false
    val existing = durable.goals().anyById(goalId)
    if (existing != null && existing.updatedAt > record.updatedAt) return false
    // The same draw-breaker a filed category uses, and it has to be here as well as on the server:
    // two edits landing on the same millisecond arrive in whichever order the pull happened to
    // return them, and only a rule both phones apply makes them agree afterwards.
    //
    // The same stamp from the same editor is the same edit, and lands again: an older build kept it
    // without the fields it could not read (see [SYNC_READ_VERSION]), and its re-pull must be able to
    // fill them in. On a row that already holds it, it rewrites what is there.
    val editor = record.authorMemberId.ifBlank { payload.editedByMemberId }
    if (
        existing != null &&
        existing.updatedAt == record.updatedAt &&
        existing.editedByMemberId > editor
    ) return false
    val owner = payload.ownerMemberId.takeIf(::isValidSyncIdentity) ?: record.ownerMemberId
    val goal = syncedGoal(payload, kind, record.updatedAt, owner, editor)
    ensureMemberPlaceholder(durable, owner)
    durable.goals().put(goal)
    durable.syncPublications().putAll(
        listOf(
            SyncPublication(
                id = record.id,
                sourceKind = "goal",
                contentHash = sha256Hex(goalPayload(goal)),
                updatedAt = record.updatedAt,
                deleted = false,
            )
        )
    )
    return true
}

/**
 * One arriving goal record as a row — the half of [applyGoal] that touches no database.
 *
 * Pure, and separated for the reason [prefBackupValue] is: a mistake in here is not a wrong figure
 * on one screen, it is two phones trading one budget back and forth for ever. What must hold is
 * that [goalPayload] of what this returns is byte-identical to the payload it was given — the
 * fixed point the whole publish loop rests on — and that is a property a test can state.
 */
internal fun syncedGoal(
    payload: SyncGoalPayload,
    kind: String,
    updatedAt: Long,
    owner: String,
    editor: String,
): Goal = Goal(
    id = payload.goalId,
    nameFa = safeSyncedText(payload.nameFa, 40, "بی‌نام"),
    targetRial = payload.targetRial,
    kind = kind,
    // Blank is the total — a cap on everything — and on a savings goal it is the absence the
    // column has always meant. Neither is a category id, and storing one would be inventing a
    // category out of an empty string.
    categoryId = safeSyncedText(payload.categoryId, 80).takeIf(String::isNotBlank),
    period = payload.period.takeIf { it.length <= 16 } ?: GoalPeriod.MONTH,
    startsOn = payload.startsOn,
    endsOn = payload.endsOn,
    createdAt = payload.createdAt,
    updatedAt = updatedAt,
    deleted = false,
    shared = true,
    ownerMemberId = owner,
    editedByMemberId = editor,
    unitId = payload.unitId,
    unitAmount = if (payload.unitId.isBlank()) 0.0 else payload.unitAmount,
)

/**
 * A unit a shared goal can honestly carry: none, or a catalog-shaped id with an amount of it. Any other
 * reaches every member's آینده tab as a figure nothing can price, so the record is dropped.
 */
internal fun syncedGoalUnitSane(unitId: String, unitAmount: Double): Boolean =
    unitId.isEmpty() || (unitId.length <= 40 && unitId.isNotBlank() && unitAmount > 0.0 && unitAmount.isFinite() &&
        unitAmount <= MAX_PLAUSIBLE_RIAL)

/**
 * The household's excluded categories, arriving from another phone.
 *
 * Judged against this phone's own [ReportExclusionsState] by the shared-edit rule every category
 * and note answers to — the later stamp wins, the editor id breaks a draw — and stored two ways
 * at once: the state, which is what the report reads through its mirror, and a publication row
 * hashed from the payload *this phone would send*, which is what keeps [outgoingRecords] from
 * echoing the household's own set straight back at it — the same fixed point [applyGoal] rests
 * on.
 */
private suspend fun applyReportExclusions(
    durable: DurableDb,
    session: SyncSession,
    record: WireRecord,
    payload: SyncExclusionPayload,
): Boolean {
    if (record.id != REPORT_EXCLUSIONS_RECORD_ID) return false
    val existing = readReportExclusions(durable)
    val editor = record.authorMemberId.ifBlank { payload.editedByMemberId }
    if (editor.isBlank()) return false
    // A blank stored editor is an edit from before this phone had a member id — published, it
    // wears this member's name (see [outgoingRecords]) — so the draw is broken against the
    // same name the server recorded, or the two sides would break the same draw two ways.
    if (existing != null &&
        !syncedEditWins(
            existing.updatedAt,
            existing.editedByMemberId.ifBlank { session.member },
            record.updatedAt,
            editor,
        )
    ) return false
    val ids = safeExcludedCategoryIds(payload.categoryIds)
    writeReportExclusions(durable, ReportExclusionsState(ids, record.updatedAt, editor))
    durable.syncPublications().putAll(
        listOf(
            SyncPublication(
                id = record.id,
                sourceKind = "exclusion",
                contentHash = sha256Hex(reportExclusionsPayload(ids, editor)),
                updatedAt = record.updatedAt,
                deleted = false,
            )
        )
    )
    return true
}

/**
 * A verified retraction of a shared goal: somebody deleted it, or took it back to being their own.
 *
 * Both arrive as the same record and mean the same thing here — the figure on this screen is not
 * this household's any more — so the local row is buried rather than un-shared. Un-sharing it
 * would leave a copy of somebody else's private budget sitting on her آینده tab, measuring her
 * spending against a number she never chose.
 */
private suspend fun applyGoalTombstone(
    durable: DurableDb,
    session: SyncSession,
    record: WireRecord,
): Boolean {
    val goalId = record.id.removePrefix("goal:").takeIf(String::isNotBlank) ?: return false
    val existing = durable.goals().anyById(goalId) ?: return false
    val editor = record.authorMemberId
    if (existing.updatedAt > record.updatedAt ||
        (existing.updatedAt == record.updatedAt && existing.editedByMemberId >= editor)) return false
    // Her own row, retracted by a record naming her as the editor, is this phone hearing its own
    // unshare back through a peer. Burying it would delete the private budget she just kept.
    if (!existing.shared && existing.editedByMemberId == session.member) return false
    durable.goals().put(existing.copy(updatedAt = record.updatedAt, editedByMemberId = editor, deleted = true))
    durable.syncPublications().putAll(
        listOf(
            SyncPublication(
                id = record.id,
                sourceKind = "goal",
                contentHash = "",
                updatedAt = record.updatedAt,
                deleted = true,
            )
        )
    )
    return true
}

private suspend fun applyAssetTombstone(
    durable: DurableDb,
    session: SyncSession,
    record: WireRecord,
): Boolean {
    val memberId = record.id.removePrefix("asset:")
    if (!isValidSyncIdentity(memberId) || memberId == session.member) return false
    val existing = durable.familyAssets().get(memberId) ?: return false
    if (existing.updatedAt > record.updatedAt) return false
    durable.familyAssets().put(existing.copy(updatedAt = record.updatedAt, deleted = true))
    return true
}

/** A verified tombstone for someone else's transaction: mark the local copy gone. */
private suspend fun applyTransactionTombstone(
    durable: DurableDb,
    session: SyncSession,
    record: WireRecord,
): Boolean {
    val owner = record.ownerMemberId
    if (owner.isBlank() || owner == session.member) return false
    val existing = durable.familyTxns().get(record.id) ?: return false
    if (existing.updatedAt > record.updatedAt) return false
    durable.familyTxns().put(existing.copy(updatedAt = record.updatedAt, deleted = true))
    return true
}

/**
 * A verified tombstone for a member record: this is how the rest of the household learns someone
 * left or was removed, since their own device can no longer say anything — and their rows go with
 * them ([dropMemberRows]). Never applied to this device's own member — if that ever arrives, the
 * next request will be a 401 and honest about it, and a phone should not erase its owner from her
 * own screen on a server's word.
 */
private suspend fun applyMemberTombstone(
    durable: DurableDb,
    session: SyncSession,
    record: WireRecord,
): Boolean {
    val memberId = record.id.removePrefix("member:")
    if (!isValidSyncIdentity(memberId) || memberId == session.member) return false
    val existing = durable.familyMembers().get(memberId)
    if (existing != null && existing.updatedAt > record.updatedAt) return false
    durable.familyMembers().put(
        (existing ?: FamilyMember(memberId, "عضو خانواده", updatedAt = record.updatedAt))
            .copy(updatedAt = record.updatedAt, deleted = true)
    )
    dropMemberRows(durable, memberId)
    return true
}

private suspend fun applyRecord(
    durable: DurableDb,
    session: SyncSession,
    record: WireRecord,
    now: Long,
    arrived: MutableSet<String>,
): Boolean {
    if (record.device == session.device) return false
    val plain = openRecord(session, record) ?: return false
    if (record.deleted) {
        // A delete is only a delete when the sealed body says so and names this very record.
        // The flag, the stamp and the owner all ride in plaintext, so honouring them alone would
        // let a compromised server forge a tombstone out of any stored row — or move a real one
        // onto a different record. Old contentless tombstones fail [parseTombstone] and are
        // rejected outright; the protocol never shipped in a tagged release, so nothing is owed
        // to that shape.
        val tombstone = parseTombstone(plain) ?: return false
        if (tombstone.id != record.id) return false
        return when (record.kind) {
            "transaction" -> applyTransactionTombstone(durable, session, record)
            "member" -> applyMemberTombstone(durable, session, record)
            "asset" -> applyAssetTombstone(durable, session, record)
            "goal" -> applyGoalTombstone(durable, session, record)
            else -> false
        }
    }
    return when (record.kind) {
        "member" -> runCatching { SYNC_JSON.decodeFromString<SyncMemberPayload>(plain) }
            .getOrNull()?.let { applyMember(durable, record, it) } ?: false
        "category" -> runCatching { SYNC_JSON.decodeFromString<SyncCategoryPayload>(plain) }
            .getOrNull()?.let { applyCategory(durable, session, record, it, now) } ?: false
        "note" -> runCatching { SYNC_JSON.decodeFromString<SyncNotePayload>(plain) }
            .getOrNull()?.let { applyNote(durable, session, record, it) } ?: false
        "asset" -> runCatching { SYNC_JSON.decodeFromString<SyncAssetPayload>(plain) }
            .getOrNull()?.let { applyAsset(durable, session, record, it) } ?: false
        "goal" -> runCatching { SYNC_JSON.decodeFromString<SyncGoalPayload>(plain) }
            .getOrNull()?.let { applyGoal(durable, session, record, it, now) } ?: false
        // No tombstone branch above: an exclusion record is never deleted, only replaced — see
        // [SyncExclusionPayload] — so a deleted envelope under this kind falls through to nothing.
        "exclusion" -> runCatching { SYNC_JSON.decodeFromString<SyncExclusionPayload>(plain) }
            .getOrNull()?.let { applyReportExclusions(durable, session, record, it) } ?: false
        "transaction", "legacy" -> runCatching { SYNC_JSON.decodeFromString<SyncEntry>(plain) }
            .getOrNull()?.let { applyTransaction(durable, session, record, it, now, arrived) } ?: false
        else -> false
    }
}

private const val TOKEN_ROTATE_AFTER_MS = 30L * 24 * 60 * 60 * 1000

@Serializable
internal data class PendingSyncRotation(val oldToken: String, val newToken: String, val startedAt: Long)

internal suspend fun finishSyncRotation(
    pending: PendingSyncRotation,
    send: suspend (token: String, secret: String) -> Unit,
) {
    val secret = pending.newToken.substringAfter('.')
    try {
        send(pending.oldToken, secret)
    } catch (error: SyncHttpException) {
        if (error.status != 401) throw error
        send(pending.newToken, secret)
    }
}

private suspend fun recoverTokenRotation(durable: DurableDb, session: SyncSession): SyncSession {
    val raw = durable.meta().get(META_SYNC_ROTATION) ?: return session
    val pending = SYNC_JSON.decodeFromString<PendingSyncRotation>(raw)
    if (session.token != pending.oldToken && session.token != pending.newToken) {
        durable.meta().delete(META_SYNC_ROTATION)
        return session
    }
    finishSyncRotation(pending) { token, secret ->
        val response = request(
            "${session.base}/v1/rotate", "POST", token,
            SYNC_JSON.encodeToString(SecretBody(secret = secret)),
        )
        check(SYNC_JSON.decodeFromString<SecretBody>(response).secret == secret) { "rotation mismatch" }
    }
    durable.withTransaction {
        durable.meta().put(DurableMeta(META_SYNC_TOKEN, pending.newToken))
        durable.meta().put(DurableMeta(META_SYNC_TOKEN_AT, pending.startedAt.toString()))
        durable.meta().delete(META_SYNC_ROTATION)
    }
    return session.copy(token = pending.newToken)
}

private suspend fun activeSession(durable: DurableDb, expected: SyncSession): SyncSession {
    val actual = loadSession(durable) ?: error("no household")
    check(sameHouseholdSession(expected, actual)) { "household changed" }
    return recoverTokenRotation(durable, actual)
}

private suspend fun rotateTokenIfStale(durable: DurableDb, session: SyncSession, now: Long) {
    val issuedAt = durable.meta().get(META_SYNC_TOKEN_AT)?.toLongOrNull()
    if (issuedAt == null) {
        durable.meta().put(DurableMeta(META_SYNC_TOKEN_AT, now.toString()))
        return
    }
    if (now - issuedAt < TOKEN_ROTATE_AFTER_MS) return
    val secret = hexOf(ByteArray(32).also { SYNC_RANDOM.nextBytes(it) })
    val pending = PendingSyncRotation(session.token, "${session.token.substringBefore('.')}.$secret", now)
    durable.meta().put(DurableMeta(META_SYNC_ROTATION, SYNC_JSON.encodeToString(pending)))
    recoverTokenRotation(durable, session)
}

suspend fun syncNow(
    durable: DurableDb,
    derived: DerivedDb,
    session: SyncSession,
    now: Long = System.currentTimeMillis(),
    /** This member's دارایی to share, or null when sharing is off. */
    assets: List<AssetShareItem>? = null,
): SyncResult = withFamilySync {
    val stored = loadSession(durable) ?: return@withFamilySync SyncResult(0, 0)
    if (!sameHouseholdSession(session, stored)) return@withFamilySync SyncResult(0, 0)
    val active = recoverTokenRotation(durable, stored)
    registerIdentity(active, durable)
    var sent = 0
    val unsupportedKinds = mutableSetOf<String>()
    var refused: SyncHttpException? = null
    outgoingRecords(durable, derived, active, now, assets) { chunk, previous ->
        val kind = chunk.first().wire.kind
        if (kind in unsupportedKinds) return@outgoingRecords
        // A server can commit a prefix or lose its reply. An empty hash keeps each uncertain
        // row eligible for both a resend and a withdrawal, even across a restart.
        val pending = if (kind == "transaction" || kind == "asset") {
            chunk.mapNotNull { it.publication?.copy(contentHash = "", deleted = false) }
        } else emptyList()
        if (pending.isNotEmpty()) durable.syncPublications().putAll(pending)
        val response = try { request(
            "${active.base}/v1/sync",
            "POST",
            active.token,
            SYNC_JSON.encodeToString(PushBody(chunk.map { it.wire })),
        ) } catch (error: SyncHttpException) {
            if (error.status == 400 && error.code == "invalid_kind") {
                if (pending.isNotEmpty()) durable.withTransaction {
                    durable.syncPublications().erase(pending.map { it.id })
                    durable.syncPublications().putAll(pending.mapNotNull { previous[it.id] })
                }
                unsupportedKinds += kind
                return@outgoingRecords
            }
            // A 401 or 403 is the session's to answer, and a pull would only hear it again.
            if (error.status == 401 || error.status == 403) throw error
            // Anything else the server refuses — a full household, a body too big — is still no
            // reason to stop hearing the household: the rest go, the pull runs, then it surfaces.
            // Pending marks force a retry on the next sync.
            refused = refused ?: error
            return@outgoingRecords
        }
        // The server clamps far-future stamps and answers with what it stored; the publication
        // marks take the server's word so the next nextStamp builds on a stamp that can win.
        val clamped = runCatching { SYNC_JSON.decodeFromString<PushAck>(response) }
            .getOrNull()?.clamped?.associate { it.id to it.updatedAt }.orEmpty()
        val publications = chunk.mapNotNull { prepared ->
            prepared.publication?.let { pub -> clamped[pub.id]?.let { pub.copy(updatedAt = it) } ?: pub }
        }
        if (publications.isNotEmpty()) durable.syncPublications().putAll(publications)
        // The rows that carry their own stamp — a goal, a filing or note, the exclusion state —
        // take the server's word too, or outgoingRecords reads «row newer than publication» as an
        // unsent edit for as long as this clock stays ahead. An edit landing meanwhile is not
        // lost by it: its content no longer matches the publication's hash, so it still goes.
        for (prepared in chunk) clamped[prepared.wire.id]?.let { prepared.settle?.invoke(it) }
        sent += chunk.size
    }

    // A build that reads what an older one dropped goes back for it — see [SYNC_READ_VERSION].
    val reread = durable.meta().get(META_SYNC_READ) != SYNC_READ_VERSION.toString()
    var cursor = if (reread) 0L else durable.meta().get(META_SYNC_SEQ)?.toLongOrNull() ?: 0L
    // From the start — a join, a rejoin, a renewal, a re-read — the pull is the household's
    // history: every row of it is new to this phone, and none of it is news.
    val history = cursor == 0L
    // ponytail: in memory only, so a sync that throws after its pull (a refused push, a later page
    // failing) keeps the rows and loses their notes. Persist it beside the cursor if that matters.
    val arrived = mutableSetOf<String>()
    var received = 0
    var canRotate = false
    do {
        val pulled = SYNC_JSON.decodeFromString<PullBody>(
            request("${active.base}/v1/sync?since=$cursor&limit=1000", "GET", active.token, null)
        )
        val previous = cursor
        canRotate = pulled.rotationClientSecret
        val nextCursor = maxOf(cursor, pulled.seq)
        received += durable.withTransaction {
            var applied = 0
            for (element in pulled.records) {
                // Dropped alone, never the page: one bad row failing the whole pull would hold
                // every device's cursor on it for ever.
                val record = runCatching { SYNC_JSON.decodeFromJsonElement<WireRecord>(element) }
                    .onFailure { logFailure("skipped a malformed pulled record", it) }
                    .getOrNull() ?: continue
                // The client half of the skew bound, in one choke point: everything downstream
                // compares and stores the clamped stamp.
                val bounded = record.copy(updatedAt = clampSyncStamp(record.updatedAt, now))
                if (applyRecord(durable, active, bounded, now, arrived)) applied++
            }
            durable.meta().put(DurableMeta(META_SYNC_SEQ, nextCursor.toString()))
            if (applied > 0) {
                val revision = durable.meta().get(META_SYNC_DERIVE_REVISION)?.toLongOrNull() ?: 0L
                durable.meta().put(DurableMeta(META_SYNC_DERIVE_REVISION, (revision + 1).toString()))
            }
            if (pulled.primaryMemberId.isNotBlank()) {
                durable.meta().put(DurableMeta(META_SYNC_PRIMARY, pulled.primaryMemberId))
            }
            applied
        }
        cursor = nextCursor
        val more = (pulled.hasMore ?: (pulled.records.size >= 1000)) && cursor > previous
    } while (more)
    // Only once the whole pull is in: one cut short starts over from the beginning next time.
    if (reread) durable.meta().put(DurableMeta(META_SYNC_READ, SYNC_READ_VERSION.toString()))
    if (canRotate) rotateTokenIfStale(durable, active, now)
    settleDepartedMembers(durable, active)
    refused?.let { throw it }
    SyncResult(sent, received, unsupportedKinds, if (history) emptySet() else arrived)
}

/**
 * [dropMemberRows] for every member already gone, on every sync. A tombstone drops its member's
 * rows the moment it lands, but builds before that rule pulled their tombstones and kept the rows
 * — and that pull is never repeated. Nothing to do once they are erased, so this costs one query.
 * Her own former ids count too: a copy of her old self is exactly the double this prevents.
 */
private suspend fun settleDepartedMembers(durable: DurableDb, session: SyncSession) {
    durable.withTransaction {
        val dropped = durable.familyTxns().eraseDeparted(session.member) +
            durable.familyAssets().eraseDeparted(session.member)
        if (dropped > 0) {
            val revision = durable.meta().get(META_SYNC_DERIVE_REVISION)?.toLongOrNull() ?: 0L
            durable.meta().put(DurableMeta(META_SYNC_DERIVE_REVISION, (revision + 1).toString()))
        }
    }
}
