/**
 * The app's tables, as the phone keeps them — `durable.db` (Ledger.kt, Rules.kt, Links.kt,
 * Goals.kt) and the prefs blobs (Data.kt, Sms.kt) — with the Kotlin field names kept so a
 * reader can hold the two side by side. Money is whole Rial in a `number` (safe to 2^53, and
 * the app refuses anything past 1e14); holdings and rates are Toman doubles, exactly as there.
 *
 * What the phone derives (derived.db: `Txn`, `LedgerEntry`) lives here too, because every
 * screen reads it; it is rebuilt in memory from these tables, never stored.
 */
import type { LoanBook } from './loans';

// ---- durable.db ----------------------------------------------------------------------------

/** A pasted bank message: the browser's `sms_source`. `id` is the message's content hash. */
export interface Source {
  addrKey?: string;
  id: string;
  /** `Bank` enum name the message was read as (the paste sheet asks), or '' when unknown. */
  bank: string;
  body: string;
  /** When it happened: the printed time when the message carries one, else when pasted. */
  at: number;
  ingestedAt: number;
}

export interface ManualTxn {
  id: string; // uuid7, the ref is `m:<id>`
  at: number;
  day: number;
  /** Signed: negative is money out. */
  amountRial: number;
  accountId: string | null;
  categoryId: string | null;
  merchant: string;
  note: string;
  createdAt: number;
  updatedAt: number;
  deleted: boolean;
}

export type CategoryKindId = 'expense' | 'income' | 'transfer';

export interface Category {
  id: string;
  parentId: string | null;
  nameFa: string;
  kind: CategoryKindId;
  sort: number;
  builtin: boolean;
  archived: boolean;
  updatedAt: number;
  /** `CategoryGlyph` enum name; blank on a shipped category nobody re-marked. */
  glyph: string;
}

export interface Rule {
  id: string;
  priority: number;
  categoryId: string;
  pMerchantNorm: string | null;
  pMerchantLike: string | null;
  pAddrKey: string | null;
  pBank: string | null;
  pChannel: string | null;
  pDirection: string | null;
  pMinRial: number | null;
  pMaxRial: number | null;
  pInstrument: string | null;
  enabled: boolean;
  builtin: boolean;
  originRef: string | null;
  createdAt: number;
  updatedAt: number;
  deleted: boolean;
}

export type DecisionKind =
  | 'category' | 'note' | 'hide' | 'worth_it' | 'account' | 'installment' | 'loan'
  | 'amount' | 'day' | 'member' | 'split' | 'direction';

/** `txn_decision`: one per (ref, kind). `id` is `${kind}:${ref}` here, which is that key. */
export interface Decision {
  id: string;
  ref: string;
  kind: DecisionKind;
  value: string | null;
  createdAt: number;
  updatedAt: number;
  deleted: boolean;
  memberId: string;
  familyRef: string;
}

export interface LinkDecision {
  id: string;
  aRef: string; // aRef < bRef
  bRef: string;
  kind: 'transfer' | 'duplicate';
  verdict: 'confirmed' | 'rejected';
  createdAt: number;
  updatedAt: number;
  deleted: boolean;
}

export type GoalKindId = 'save' | 'cap' | 'installment' | 'cheque' | 'cheque_in';
export type GoalPeriodId = 'week' | 'jmonth' | 'jquarter' | 'jyear' | 'once';

/** Budgets (cap), savings goals (save) and installment plans (installment), one table. */
export interface Goal {
  id: string;
  nameFa: string;
  targetRial: number;
  kind: GoalKindId;
  /** Null on a cap is «کل خرج», the total. */
  categoryId: string | null;
  period: GoalPeriodId;
  startsOn: number; // Tehran day
  endsOn: number | null;
  createdAt: number;
  updatedAt: number;
  deleted: boolean;
  shared: boolean;
  ownerMemberId: string;
  editedByMemberId: string;
  /**
   * What a plan's payment is stated in — a catalog id («usd», «usdt», «gold18»…); absent or blank
   * for Toman, which is every row written before it (Goals.kt `unit_id`). On a plan in a unit,
   * `targetRial` is only what a payment cost the day it was saved: read it through
   * installmentPaymentRial.
   */
  unitId?: string;
  /** One payment in [unitId]'s unit — the «۲۰» of «۲۰ دلار». Absent or 0 on a Toman plan. */
  unitAmount?: number;
  /**
   * An installment's yearly interest in basis points — ۲۳٫۵٪ is 2350, 0 a قرض‌الحسنه (Goals.kt
   * `rate_bp`). Absent when she gave none: every row written before it, every bill, every other kind.
   */
  rateBp?: number;
}

export interface BalanceAnchor {
  id: string;
  accountId: string; // Bank enum name
  at: number;
  balanceRial: number;
  source: 'user' | 'migrated';
  createdAt: number;
  updatedAt: number;
  deleted: boolean;
}

// ---- the household, as sync has folded it (Ledger.kt FamilyMember … FamilyAsset) -----------

export interface FamilyMember {
  id: string;
  name: string;
  sharesSms: boolean;
  /** '' (the initial), 👨/👩, or `b64:` + a 128px JPEG. */
  avatar: string;
  updatedAt: number;
  deleted: boolean;
}

export interface FamilyTxn {
  id: string; // the wire id, `txn:<owner>:<hex>`
  ownerMemberId: string;
  sourceKind: 'sms' | 'manual';
  at: number;
  day: number;
  amountRial: number; // signed
  bank: string;
  merchant: string;
  updatedAt: number;
  deleted: boolean;
  transfer: boolean;
}

export interface FamilyAsset {
  id: string; // the member id
  items: Array<{ name: string; toman: number }>;
  totalToman: number;
  updatedAt: number;
  deleted: boolean;
}

/** What this browser last published under each wire id, so an unchanged row is not re-sent. */
export interface Publication {
  id: string;
  sourceKind: string;
  contentHash: string;
  updatedAt: number;
  deleted: boolean;
}

export interface Tables {
  sources: Source;
  manual: ManualTxn;
  categories: Category;
  rules: Rule;
  decisions: Decision;
  links: LinkDecision;
  goals: Goal;
  anchors: BalanceAnchor;
  familyMembers: FamilyMember;
  familyTxns: FamilyTxn;
  familyAssets: FamilyAsset;
  publications: Publication;
}
export type TableName = keyof Tables;
export const TABLES: TableName[] = [
  'sources', 'manual', 'categories', 'rules', 'decisions', 'links', 'goals', 'anchors',
  'familyMembers', 'familyTxns', 'familyAssets', 'publications',
];

// ---- prefs (Data.kt Store) -------------------------------------------------------------------

export interface WalletLink { network: string; networkFa: string; address: string; contract: string; updatedAt: number }
export interface Holding {
  typeId: string;
  amount: number;
  excluded: boolean;
  wallet: WalletLink | null;
  label: string;
  /** Blank on rows from before per-row ids; `key` falls back to the type. */
  id: string;
  /**
   * What she paid for it, all of it, in Rial; the Tehran day she bought it; and how much of the asset
   * that figure bought (Data.kt Holding). Read only by the holding's sheet (paid.ts) — never the total,
   * the history or the family share. Absent on everything saved before them, and when she left them empty.
   */
  paidRial?: number | null;
  boughtOn?: number | null;
  paidFor?: number | null;
  /**
   * Which car a «خودرو» is, when she picked it from the market's list (Data.kt Holding.car): `amount`
   * is then the market's price, rewritten by each refresh as a wallet's balance is (cars.ts). Absent
   * on everything saved before it and whenever she types the value herself.
   */
  car?: CarLink | null;
}
/** Cars.kt CarLink: `/cars` ids, the year as the source writes it, and when the price in the amount was read. */
export interface CarLink { brand: string; model: string; year: number; name: string; trim: string; pricedAt: number }
/** A brand or a model as the catalogue lists it. */
export interface CarOption { id: string; name: string }
/** `alt` is what else people call the brand («vw»), sent by the Worker with the list. */
export interface CarBrand extends CarOption { alt: string[]; models: CarOption[] }
/** Cars.kt CarCatalog: `/cars/catalog` as this browser last got it, and when. */
export interface CarCatalog { fetchedAt: number; brands: CarBrand[] }
export const holdingKey = (h: Holding): string => h.id || h.typeId;
/**
 * «می‌خوام بخرم» (Wishlist.kt Wanted): an asset and how much, with her own name for it. Its own list
 * (the `wanted` pref), never a flag on Holding, so nothing that counts her money can read it.
 */
export interface Wanted { typeId: string; amount: number; label: string; id: string; car?: CarLink | null }

export interface WalletOption { network: string; networkFa: string; contract: string }
export interface Coin { id: string; name: string; en: string; icon: string; wallets: WalletOption[] }
/** One notification line as the rates Worker sends it (quips.ts). Blank [category] is any. */
export interface Quip { tone: string; category: string; text: string }

/** [quips] is absent when the Worker sent none, so the lines already heard are kept. */
export interface Rates { staleIds?: string[]; updatedAt: number; toman: Record<string, number>; coins: Coin[]; quips?: Record<string, Quip[]> }

export type ThemeMode = 'SYSTEM' | 'LIGHT' | 'DARK';

/** How notes talk (Quips.kt QuipTone). */
export type QuipTone = 'PLAIN' | 'WITTY' | 'ROAST';

/**
 * Every prefs key the browser keeps, with its default. The names are the phone's, so a backup
 * or a reader moving between the two sees the same words.
 */
export interface Prefs {
  name: string;
  themeMode: ThemeMode;
  /** Percent of the browser's text size, one of TEXT_SIZES (Data.kt textSize). Hers, so backed up. */
  textSize: number;
  onboarded: boolean;
  holdings: Holding[];
  overrides: Record<string, number>;
  rates: Rates | null;
  /** UTC epoch day → Toman total, ≤ 400 days (Data.kt recordDay). */
  history: Record<string, number>;
  rateHistory: Record<string, number>;
  /** Asset id → UTC epoch day → Toman per unit, for each holding's chart (data.ts recordRates). Hers, so backed up. */
  assetRates: Record<string, Record<string, number>>;
  /** «می‌خوام بخرم» (wishlist.ts). Hers, so backed up; absent before it existed, which is an empty list. */
  wanted: Wanted[];
  lockEnabled: boolean;
  familyTotal: boolean;
  /** Whether گزارش‌ها states every figure in dollars (Data.kt reportUsd). */
  reportUsd: boolean;
  /** What خانه's «به دلار» card reads the total in: a LENS_UNITS id (Data.kt Store.lensUnit). */
  lensUnit: string;
  /** The car picker's brands and models (cars.ts wantCarCatalog) — a cache of a public list, kept out of backups. */
  carCatalog: CarCatalog | null;
  /** When /usd-history was last asked (data.ts fillRateGaps) — this browser's, kept out of backups. */
  usdHistoryAt: number;
  reportExcluded: string[];
  /** The household's copy of the same choice, last-write-wins across members (Sync.kt ReportExclusionsState). */
  reportExclusions: { ids: string[]; updatedAt: number; editedByMemberId: string } | null;
  ledgerStartsOn: number;
  installmentReminder: number;
  /** The daily summary's Tehran hour, -1 for a note per thing (summary.ts). Hers, so backed up. */
  dailySummary: number;
  /** The Tehran day this browser last said its summary on — a mark, kept out of backups. */
  summaryDay: number;
  budgetMarks: Array<{ goalId: string; windowStart: number; level: number }>;
  installmentMarks: Record<string, number>;
  /** The voice notes speak in. Hers, so backed up. Unset — every browser before it existed — is شوخ. */
  quipTone: QuipTone;
  /** Figures shown and typed in Rial rather than Toman (format.ts showRial). Hers, so backed up. */
  showRial: boolean;
  fullAmounts: boolean;
  /** Which lines this browser already said (quips.ts pickQuip) — a mark, kept out of backups. */
  quipsSeen: string[];
  /** The spend the quiet note last asked about (quips.ts quietDays) — a mark too. */
  quietMark: number;
  lastBackupAt: number;
  backupReminderEnabled: boolean;
  /** Banks whose accounts are switched out of the total. */
  disabledBanks: string[];
  /** The last bank the paste sheet read a message as. */
  lastPasteBank: string;
  /** A Shortcut's sender no table knows (a contact's name), and the bank she said it is. */
  senderBanks: Record<string, string>;
  /** The key a Shortcut's link carries to be filed unseen (pasteUi.tsx) — this browser's, kept out of backups. */
  pasteKey: string;
  /** طلب و بدهی: the people and what she wrote down about them (loans.ts). Backed up, never synced. */
  loans: LoanBook;
  /** WebAuthn credential id (base64url) the lock unlocks with. */
  lockCredential: string;
  /** The user handle (base64url) every enrolment of this browser's lock reuses, so a new passkey replaces the old one. */
  lockUser: string;
  // Household sync state (sync.ts SyncPrefs; durable_meta on the phone). A backup strips the
  // cursor and the SMS-sharing flag, as the phone's BACKUP_STRIPPED_META does.
  syncSeq: number;
  syncRead: number;
  syncShareSms: boolean;
  syncShareAssets: boolean;
  syncExcludedBanks: string[];
  syncPrimaryMember: string;
  syncPullFirst: boolean;
}

/** «اندازهٔ نوشته‌ها», in percent (Theme.kt TEXT_SIZES). */
export const TEXT_SIZES = [80, 90, 100, 110, 120, 130];

export const PREF_DEFAULTS: Prefs = {
  name: '',
  themeMode: 'SYSTEM',
  textSize: 100,
  onboarded: false,
  holdings: [],
  overrides: {},
  rates: null,
  history: {},
  rateHistory: {},
  assetRates: {},
  wanted: [],
  lockEnabled: false,
  familyTotal: false,
  reportUsd: false,
  lensUnit: 'usd',
  carCatalog: null,
  usdHistoryAt: 0,
  // The pass-through categories — قرض and همسر — sit outside the totals until she says
  // otherwise (Rules.kt PASS_THROUGH_CATEGORIES, Data.kt reportExcluded).
  reportExcluded: ['cat_loan', 'cat_loan_back', 'cat_spouse'],
  reportExclusions: null,
  ledgerStartsOn: 0,
  installmentReminder: 1,
  dailySummary: -1,
  summaryDay: 0,
  budgetMarks: [],
  installmentMarks: {},
  quipTone: 'WITTY',
  showRial: false,
  fullAmounts: false,
  quipsSeen: [],
  quietMark: 0,
  lastBackupAt: 0,
  backupReminderEnabled: false,
  disabledBanks: [],
  lastPasteBank: '',
  senderBanks: {},
  pasteKey: '',
  loans: { people: [], moves: [] },
  lockCredential: '',
  lockUser: '',
  syncSeq: 0,
  syncRead: 0,
  syncShareSms: false,
  syncShareAssets: false,
  syncExcludedBanks: [],
  syncPrimaryMember: '',
  syncPullFirst: false,
};

// ---- derived (derived.db, Derived.kt) --------------------------------------------------------

/** A row of the ledger as the phone derives it (Derived.kt Txn). */
export interface Txn {
  ref: string; // `s:<hash>:<seq>`, `m:<uuid7>`, `f:<sha256(familyRef)>`
  srcHash: string;
  seq: number;
  at: number;
  day: number;
  bank: string;
  accountId: string;
  direction: 'in' | 'out' | null;
  amountRial: number | null;
  signedRial: number | null;
  balanceRial: number | null;
  feeRial: number | null;
  mask: string;
  instrument: string;
  merchant: string;
  merchantNorm: string;
  refNo: string;
  printedAt: string;
  channel: string;
  unitPrinted: string;
  inferred: boolean;
  /** The four digits a message labels «حساب» (paste.ts `accountNoIn`), else its card (`cardNoIn`); absent or blank for none. */
  accountNo?: string;
  /** The whole number `accountNo` is the end of (paste.ts `accountWhole`); absent or blank where the message printed no more. */
  accountFull?: string;
  familyRef: string;
  ownerMemberId: string;
  sourceKind: 'sms' | 'manual';
}

export interface LedgerEntry {
  txn: Txn;
  categoryId: string;
  categoryFa: string;
  confidence: number;
  needsReview: boolean;
  duplicate: boolean;
  transfer: boolean;
  ownerMemberId: string;
  ownerName: string;
  ownerAvatar: string;
  categoryEditorName: string;
  note: string;
  noteAuthorName: string;
  sharedWithFamily: boolean;
  /** Her figure or day laid over the row — see edits.ts. The balance still reads the bank's. */
  edited?: boolean;
  /** The parts the row is split into, absent or empty when it is one — see `splitParts`. */
  split?: SplitPart[];
}

/** One part of a split row: what it was filed as, and how much of the row it was. */
export interface SplitPart { categoryId: string; categoryFa: string; rial: number }
