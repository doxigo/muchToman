/**
 * تنظیمات — an index of rooms, not a scroll of everything (Settings.kt). Her at the top, three
 * bands of doors, «درباره» with the site and the feedback form, the version line; every setting lives in the room it belongs to, beside the
 * sentences that qualify it.
 *
 * The rooms are the page's own `room` prop rather than more routes: each is only ever one level
 * behind the index, and opening one pushes the same page again, so the browser's back steps from a
 * room to the index exactly as the phone's BackHandler does.
 *
 * Two rooms change meaning in the browser. پیامک‌های بانک cannot switch an inbox on — the browser
 * has none — so its switch becomes the door to the paste sheet. The lock is WebAuthn's platform
 * authenticator (lock.tsx); the widget has no browser counterpart and its row is gone.
 */
import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import './settings.css';
import { applyRestore, backupFaultFa, backupPassphraseProblem, exportBackup, readBackupFile } from './backup';
import type { BrowserPayload } from './backup';
import { ActIcon, CategoryIcon } from './categoryIcon';
import type { CategoryGlyph } from './categoryIcon';
import { currentTotals, recordSnapshot, refreshAll, timeoutSignal } from './data';
import { csvImportFa, downloadLedgerCsv, readLedgerCsv } from './csv';
import { ledger, useLedger } from './derived';
import type { LedgerHealth } from './derived';
import { csvBalances, familyState, useFamily } from './family';
import { amountExampleFa, amountFormatFa, bidi, faAgo, faCompact, faDate, faNumber, moneyUnit, parseAmount, showRial, tomanOf, tomanOfShown } from './format';
import { CheckMark, Chevron, MinusMark, PersonMark, PlusMark } from './icons';
import { INSTALLMENT_REMINDER_DAYS, installmentReminderFa } from './installments';
import { tehranDay } from './jalali';
import { addCsvRows, setBankBalance, setLedgerStartsOn, toggleBankDisabled } from './ledger';
import { INSTALL_KEEPS_FA, installed } from './onboarding';
import { disableLock, enableLock, lockAvailable } from './lock';
import { BankLogo } from './logos';
import { TEXT_SIZES } from './model';
import type { QuipTone, ThemeMode } from './model';
import { closeSheet, openPage, openSheet, registerPage, registerSheet } from './nav';
import { QUIP_TONES, QUIP_TONE_CAPTION, QUIP_TONE_FA, quipToneOf } from './quips';
import { reportMonthOf } from './reports';
import type { ReportMonth } from './reports';
import { BANKS, PICKABLE_BANKS } from './sms';
import type { Bank } from './sms';
import { StepButton } from './report';
import { pref, setPref, textSize, useData } from './state';
import { DAILY_SUMMARY_CAPTION, DAILY_SUMMARY_HOURS, dailySummaryFa } from './summary';
import { AmountField, ArmedButton, Live, PillButton, Screen, SegmentedChoice, Sheet, SheetLabel, SheetTitle, TextField, useChangedSinceOpen } from './ui';

type Room = 'INDEX' | 'SMS' | 'SECURITY' | 'BACKUP' | 'CACHE' | 'HEALTH' | 'FEEDBACK';

const THEME_FA: Record<ThemeMode, string> = { SYSTEM: 'خودکار', LIGHT: 'روشن', DARK: 'تیره' };
const THEMES: ThemeMode[] = ['SYSTEM', 'LIGHT', 'DARK'];

// ---- the shared pieces (Settings.kt's internal ones, which خانواده wears too) -------------------

/** The frame every page behind the index wears: its name, «برگشت» in a pill, and the body. */
export function SettingsPage({ title, children }: { title: string; children: ComponentChildren }) {
  return <Screen title={title} back tabs={false}>{children}</Screen>;
}

export function SectionLabel({ children }: { children: ComponentChildren }) {
  return <h2 class="set-label">{children}</h2>;
}

/** A line in the room's small voice. One that comes and goes is wrapped in `Live`, which is what gets it said. */
export function Note({ children, tone }: { children: ComponentChildren; tone?: 'strong' | 'error' }) {
  return <p class={`set-note${tone ? ` ${tone}` : ''}`}>{children}</p>;
}

/** A band: rows of one kind grouped into one rounded object, hairline-divided. */
export function Band({ children, flat }: { children: ComponentChildren; flat?: boolean }) {
  return <div class={`set-band${flat ? ' flat' : ''}`}>{children}</div>;
}

const Chev = () => <span class="chev"><Chevron size={24} /></span>;
const Glyph = ({ glyph }: { glyph: CategoryGlyph }) => <CategoryIcon glyph={glyph} size={22} />;

/**
 * One door on the index: a mark on the green disc, a name, what it is set to, the chevron. With
 * `href` it is a real link instead, so the browser opens it the way it opens every other one.
 */
function IndexRow({ title, value, onClick, href, mark }: {
  title: string; value?: string | null; onClick?: () => void; href?: string; mark: ComponentChildren;
}) {
  const body = (
    <>
      <span class="set-disc door">{mark}</span>
      <span class="set-text"><span class="set-title" style={{ display: 'block' }}>{title}</span></span>
      {value != null && <span class="set-value">{value}</span>}
      <Chev />
    </>
  );
  return href
    ? <a class="set-row" href={href} target="_blank" rel="noopener">{body}</a>
    : <button type="button" class="set-row" onClick={onClick}>{body}</button>;
}

/**
 * One switched setting: its mark, what it does, and the switch. The whole row is the switch,
 * named by its title — a row of bare "switch, on" tells a screen reader nothing.
 */
export function SettingCard({ title, subtitle, checked, onChange, enabled = true, badge, mark }: {
  title: string; subtitle: string; checked: boolean; onChange: (on: boolean) => void; enabled?: boolean;
  /** Replaces the disc, for a row with a full mark of its own (a bank's logo). */
  badge?: ComponentChildren; mark?: ComponentChildren;
}) {
  return (
    <button type="button" class="set-row" role="switch" aria-checked={checked} disabled={!enabled} onClick={() => onChange(!checked)}>
      {badge ?? <span class="set-disc">{mark}</span>}
      <span class="set-text">
        <span class="set-title one" style={{ display: 'block' }}>{title}</span>
        {subtitle.trim() && <span class="set-sub" style={{ display: 'block' }}>{subtitle}</span>}
      </span>
      <span class="switch" aria-hidden="true" aria-checked={checked} />
    </button>
  );
}

/** A row that is a door, in the band the switches wear. `chevron` off for rows that act in place. */
export function DoorRow({ title, subtitle, glyph, enabled = true, onClick, chevron = true }: {
  title: string; subtitle: string; glyph: CategoryGlyph; enabled?: boolean; onClick: () => void; chevron?: boolean;
}) {
  return (
    <button type="button" class="set-row" disabled={!enabled} onClick={onClick}>
      <span class="set-disc"><Glyph glyph={glyph} /></span>
      <span class="set-text">
        <span class="set-title" style={{ display: 'block' }}>{title}</span>
        {/* Blank until there is something to say — خانواده's sync row before its first run. */}
        {subtitle.trim() && <span class="set-sub" style={{ display: 'block' }}>{subtitle}</span>}
      </span>
      {chevron && <Chev />}
    </button>
  );
}

/** Two taps, the consequence named on the second: the sheet's armed answer, full width. */
export function ArmedAction({ label, armedLabel, enabled = true, onConfirmed }: {
  label: string; armedLabel: string; enabled?: boolean; onConfirmed: () => void;
}) {
  return <ArmedButton label={label} armedLabel={armedLabel} onConfirmed={onConfirmed} disabled={!enabled} block />;
}

/** «بی‌خیال» and its kin: always present, always a real way out — and a pill, so it reads as one. */
export function QuietButton({ label, onClick, disabled }: { label: string; onClick: () => void; disabled?: boolean }) {
  return <div style={{ marginTop: 'var(--s)' }}><PillButton label={label} onClick={onClick} disabled={disabled} block /></div>;
}

// ---- the marks the page draws in its own pen ------------------------------------------------------

/** The lock, as a line mark: a shackle over a rounded body. */
function LockGlyph({ size = 22 }: { size?: number }) {
  const w = size;
  return (
    <svg width={w} height={w} viewBox={`0 0 ${w} ${w}`} aria-hidden="true" fill="none" stroke="currentColor" stroke-width={1.8} stroke-linecap="round" stroke-linejoin="round">
      <path d={`M${w * 0.29} ${w * 0.46} A${w * 0.21} ${w * 0.21} 0 0 1 ${w * 0.71} ${w * 0.46}`} />
      <rect x={w * 0.18} y={w * 0.44} width={w * 0.64} height={w * 0.4} rx={w * 0.1} />
    </svg>
  );
}

/** A ring with one half filled — light against dark, in the app's pen. */
function AppearanceGlyph({ size = 22 }: { size?: number }) {
  const c = size / 2; const r = size * 0.38;
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
      <circle cx={c} cy={c} r={r} fill="none" stroke="currentColor" stroke-width={1.8} />
      <path d={`M${c} ${c + r} A${r} ${r} 0 0 1 ${c} ${c - r} Z`} fill="currentColor" />
    </svg>
  );
}

/** The site's mark: a globe — its rim, one meridian and the equator. */
function GlobeGlyph({ size = 22 }: { size?: number }) {
  const c = size / 2; const r = size * 0.4;
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true" fill="none" stroke="currentColor" stroke-width={1.8} stroke-linecap="round">
      <circle cx={c} cy={c} r={r} />
      <ellipse cx={c} cy={c} rx={r * 0.45} ry={r} />
      <path d={`M${c - r} ${c}H${c + r}`} />
    </svg>
  );
}

// ---- the index ----------------------------------------------------------------------------------

/** "1.0" -> "۱٫۰" so the one latin run on a Persian page disappears. */
const faVersion = (v: string): string => v.replace(/[0-9]/g, (d) => String.fromCharCode(0x6f0 + Number(d))).replace(/\./g, '٫');
// The release tag, stamped at build time (vite.config.ts); the phone's own placeholder without one.
const VERSION = import.meta.env.VITE_VERSION || '1.0';

const openRoom = (room: Room): void => openPage('settings', { room });

function SettingsIndex() {
  useData();
  const family = useFamily();
  const name = pref('name').trim();
  const excluded = pref('reportExcluded');
  const excludedCount = ledger().categories.filter((c) => excluded.includes(c.id)).length;
  return (
    // «برگشت», not «ذخیره»: every setting here commits the moment it is touched.
    <Screen title="تنظیمات" back tabs={false}>
      <button type="button" class="identity" onClick={() => openSheet('name')}>
        <span class="disc" style={{ width: '56px', height: '56px', background: 'var(--primary-container)', color: 'var(--on-primary-container)' }}>
          <PersonMark size={28} />
        </span>
        <span class={`name${name ? '' : ' blank'}`}>{name || 'اسمت رو بنویس'}</span>
        <Chev />
      </button>

      <SectionLabel>دفترت</SectionLabel>
      <Band>
        <IndexRow title="پیامک‌های بانک" onClick={() => openRoom('SMS')} mark={<Glyph glyph="ENVELOPE" />} />
        <IndexRow title="دسته‌بندی‌ها" onClick={() => openPage('categories')} mark={<Glyph glyph="TAG" />} />
        {/* Beside the categories it is a choice about: which of them the reports, and خانه's month,
            leave out. It governs more than one screen and changes a few times a year, so it is a
            setting; the report still says, in a line of its own, what it leaves out (Settings.kt). */}
        <IndexRow title="کنار گذاشته از گزارش‌ها" value={excludedCount > 0 ? `${faNumber(excludedCount)} دسته` : 'هیچ‌کدوم'}
          onClick={() => openSheet('exclude')} mark={<Glyph glyph="CHART" />} />
        {/* No value until there is a household: an unpaired browser is simply somebody's own book. */}
        <IndexRow title="خانواده" value={family.paired ? `${faNumber(family.members.length)} عضو` : null}
          onClick={() => openPage('family')} mark={<Glyph glyph="HOUSE" />} />
      </Band>

      <SectionLabel>برنامه</SectionLabel>
      <Band>
        <IndexRow title="ظاهر برنامه" value={THEME_FA[pref('themeMode')]} onClick={() => openSheet('theme')} mark={<AppearanceGlyph />} />
        <IndexRow title="واحد پول" value={moneyUnit()} onClick={() => openSheet('moneyUnit')} mark={<Glyph glyph="PIGGY" />} />
        <IndexRow title="نمایش مبلغ‌ها" value={amountFormatFa(pref('fullAmounts'))} onClick={() => openSheet('amountFormat')} mark={<Glyph glyph="RECEIPT" />} />
        <IndexRow title="قفل و امنیت" value={pref('lockEnabled') ? 'روشن' : 'خاموش'} onClick={() => openRoom('SECURITY')} mark={<LockGlyph />} />
        <IndexRow title="یادآوری قسط و چک" value={installmentReminderFa(pref('installmentReminder'))} onClick={() => openSheet('installmentReminder')}
          mark={<Glyph glyph="INSTALMENT" />} />
        {/* Beside the reminders, whose window it lists (Settings.kt). */}
        <IndexRow title="خلاصهٔ روزانه" value={dailySummaryFa(pref('dailySummary'))} onClick={() => openSheet('dailySummary')}
          mark={<Glyph glyph="NOTE" />} />
        <IndexRow title="لحن اعلان‌ها" value={QUIP_TONE_FA[quipToneOf(pref('quipTone'))]} onClick={() => openSheet('quipTone')}
          mark={<Glyph glyph="MUSIC" />} />
      </Band>

      <SectionLabel>نگهداری</SectionLabel>
      <Band>
        <IndexRow title="پشتیبان‌گیری" onClick={() => openRoom('BACKUP')} mark={<Glyph glyph="STACK" />} />
        <IndexRow title="حافظهٔ موقت" onClick={() => openRoom('CACHE')} mark={<Glyph glyph="SWAP" />} />
        <IndexRow title="وضعیت دفتر" onClick={() => openRoom('HEALTH')} mark={<Glyph glyph="TRAY" />} />
      </Band>

      {/* The address on the row: a door out of the app says where it goes before it goes. */}
      <SectionLabel>درباره</SectionLabel>
      <Band>
        <IndexRow title="سایت" value="muchtoman.com" href="https://muchtoman.com/" mark={<GlobeGlyph />} />
        <IndexRow title="بازخورد" onClick={() => openRoom('FEEDBACK')} mark={<Glyph glyph="NOTE" />} />
      </Band>

      {/* The answer to "which version do you have?" over the phone. No build number: the browser has none. */}
      <p class="version">
        {`چقدر تومن • نسخهٔ ${faVersion(VERSION)}`}
        {import.meta.env.PROD ? '' : ` • ${bidi(import.meta.env.MODE)}`}
      </p>
    </Screen>
  );
}

/** The name, in the smallest room that fits it. The draft commits on every way out, back included. */
function NameSheet() {
  const [draft, setDraft] = useState(pref('name'));
  const latest = useRef(draft);
  latest.current = draft;
  useEffect(() => () => { if (latest.current !== pref('name')) setPref('name', latest.current); }, []);
  return (
    <Sheet label="اسمت">
      <SheetTitle>اسمت</SheetTitle>
      <div style={{ height: 'var(--l)' }} />
      <TextField label="اسمت" value={draft} onInput={(v) => setDraft(v.slice(0, 24))} placeholder="مثلاً مریم" maxLength={24} autoFocus onEnter={closeSheet} />
      <div style={{ height: 'var(--xl)' }} />
      <PillButton label="ذخیره" voice="primary" block onClick={closeSheet} />
    </Sheet>
  );
}

/**
 * Three choices; picking closes the sheet, because the whole app re-themes under it. A text-size
 * step does not close it: the app under the sheet, and the sheet itself, are its preview, and
 * «یکی دو سایز» is two taps.
 */
function ThemeSheet() {
  useData();
  const size = textSize();
  const step = TEXT_SIZES.indexOf(size);
  return (
    <Sheet label="ظاهر برنامه">
      <SheetTitle>ظاهر برنامه</SheetTitle>
      <p class="sheet-body">«خودکار» یعنی هرچی گوشی‌ات می‌گه.</p>
      <div style={{ height: 'var(--l)' }} />
      <SegmentedChoice options={THEMES} selected={pref('themeMode')} label={(t) => THEME_FA[t]} fontSize={16}
        onSelect={(t) => { setPref('themeMode', t); closeSheet(); }} />
      <div class="text-size">
        <span class="grow">اندازهٔ نوشته‌ها</span>
        <StepButton label="کوچیک‌تر" enabled={step > 0} mark={<MinusMark />} onClick={() => setPref('textSize', TEXT_SIZES[step - 1])} />
        <span class="value" aria-live="polite">{`${faNumber(size)}٪`}</span>
        <StepButton label="بزرگ‌تر" enabled={step < TEXT_SIZES.length - 1} mark={<PlusMark />} onClick={() => setPref('textSize', TEXT_SIZES[step + 1])} />
      </div>
    </Sheet>
  );
}

/** Toman or Rial (Settings.kt MoneyUnitSheet). What is stored never changes, so flipping it costs nothing. */
function MoneyUnitSheet() {
  useData();
  return (
    <Sheet label="واحد پول">
      <SheetTitle>واحد پول</SheetTitle>
      <p class="sheet-body">همهٔ مبلغ‌ها با همین واحد نشون داده می‌شن و با همین واحد وارد می‌شن.</p>
      <div style={{ height: 'var(--l)' }} />
      <SegmentedChoice options={[false, true]} selected={showRial()} label={(rial) => (rial ? 'ریال' : 'تومان')} fontSize={16}
        onSelect={(rial) => { setPref('showRial', rial); closeSheet(); }} />
    </Sheet>
  );
}

function AmountFormatSheet() {
  useData();
  return (
    <Sheet label="نمایش مبلغ‌ها">
      <SheetTitle>نمایش مبلغ‌ها</SheetTitle>
      <div style={{ height: 'var(--l)' }} />
      <div class="set-band flat" role="radiogroup" aria-label="نمایش مبلغ‌ها">
        {[false, true].map((full) => (
          <SettingChoice label={<span class="figure">{amountExampleFa(full)}</span>} detail={amountFormatFa(full)} selected={full === pref('fullAmounts')}
            onPick={() => { setPref('fullAmounts', full); closeSheet(); }} />
        ))}
      </div>
    </Sheet>
  );
}

function SettingChoice({ label, detail, selected, onPick }: {
  label: ComponentChildren; detail: string | null; selected: boolean; onPick: () => void;
}) {
  return (
    <button type="button" class="set-row" role="radio" aria-checked={selected} style={{ padding: 'var(--m) var(--l)' }} onClick={onPick}>
      <span class="grow">
        <span style={{ display: 'block', fontSize: 'calc(16px * var(--text))', fontWeight: selected ? 700 : 600 }}>{label}</span>
        {detail && <span class="set-sub" style={{ display: 'block', marginTop: 0 }}>{detail}</span>}
      </span>
      <span class="radio" aria-hidden="true" />
    </button>
  );
}

/** How far ahead an installment is reminded of. Turning it on is the moment to ask for notifications. */
function InstallmentReminderSheet() {
  useData();
  const pick = (days: number) => {
    setPref('installmentReminder', days);
    if (days >= 0 && typeof Notification !== 'undefined' && Notification.permission === 'default') void Notification.requestPermission().catch(() => {});
    closeSheet();
  };
  return (
    <Sheet label="یادآوری قسط و چک">
      <SheetTitle>یادآوری قسط و چک</SheetTitle>
      <p class="sheet-body">قسطی که پرداختش رو ثبت کرده باشی، یادآوری نمی‌شه. اگه موجودی حساب یه چک کم باشه، از همین روز روی کارتش می‌گیم.</p>
      <div style={{ height: 'var(--l)' }} />
      <SegmentedChoice options={INSTALLMENT_REMINDER_DAYS} selected={pref('installmentReminder')} label={installmentReminderFa} fontSize={15} onSelect={pick} />
    </Sheet>
  );
}

/**
 * A note per thing, or one a day at an hour (Settings.kt DailySummarySheet): «خاموش» is the separate
 * notes. Picking an hour is asking to be told, so the moment to ask for notifications.
 */
function DailySummarySheet() {
  useData();
  const pick = (hour: number) => {
    setPref('dailySummary', hour);
    if (hour >= 0 && typeof Notification !== 'undefined' && Notification.permission === 'default') void Notification.requestPermission().catch(() => {});
    closeSheet();
  };
  return (
    <Sheet label="خلاصهٔ روزانه">
      <SheetTitle>خلاصهٔ روزانه</SheetTitle>
      <p class="sheet-body">{DAILY_SUMMARY_CAPTION}</p>
      <div style={{ height: 'var(--l)' }} />
      <SegmentedChoice options={DAILY_SUMMARY_HOURS} selected={pref('dailySummary')} label={dailySummaryFa} fontSize={15} onSelect={pick} />
    </Sheet>
  );
}

/**
 * How the notes talk (Settings.kt QuipToneSheet). One choice, not a switch per kind of line; the
 * caption names the quiet note and says بی‌تعارف can sting. A voice is only heard in notifications,
 * so picking one is the moment to ask for them.
 */
function QuipToneSheet() {
  useData();
  const pick = (tone: QuipTone) => {
    setPref('quipTone', tone);
    if (tone !== 'PLAIN' && typeof Notification !== 'undefined' && Notification.permission === 'default') void Notification.requestPermission().catch(() => {});
    closeSheet();
  };
  return (
    <Sheet label="لحن اعلان‌ها">
      <SheetTitle>لحن اعلان‌ها</SheetTitle>
      <p class="sheet-body">{QUIP_TONE_CAPTION}</p>
      <div style={{ height: 'var(--l)' }} />
      <SegmentedChoice options={QUIP_TONES} selected={quipToneOf(pref('quipTone'))} label={(t) => QUIP_TONE_FA[t]} fontSize={15} onSelect={pick} />
    </Sheet>
  );
}

// ---- پیامک‌های بانک -------------------------------------------------------------------------------

/**
 * The one room that changes meaning. The phone reads the inbox behind a switch; the browser has no
 * inbox, so the switch is the door to the paste sheet. What still applies stays: which banks'
 * messages are understood, the bank-app-notification trap, and a switch per bank actually seen.
 */
function SmsPage() {
  const view = useLedger();
  // Naming the banks is not decoration: a bank missing from this line is the reason its balance never appears.
  const watched = BANKS.filter((b) => b.numbers.length).map((b) => b.fa).join('، ');
  // One switch per bank actually seen, not per bank we know how to read.
  const banks = [...new Set(view.bankAccounts.map((a) => a.bank))];
  return (
    <SettingsPage title="پیامک‌های بانک">
      <Band>
        <DoorRow title="چسباندن پیامک بانک" subtitle="مرورگر پیامک‌ها رو نمی‌خونه؛ متن پیامک بانک رو کپی کن و اینجا بچسبون."
          glyph="ENVELOPE" onClick={() => openSheet('pasteSms')} />
        <DoorRow title="شماره‌های بانک در میان‌بر" subtitle="اگه شماره‌ای رو نشناسیم، کافیه یه بار بانکش رو انتخاب کنی."
          glyph="TRAY" onClick={() => openSheet('pasteShortcut', { fromSettings: true })} />
      </Band>
      <Note>{`پیامک‌های ${watched} فقط روی همین گوشی خونده می‌شن و جایی فرستاده نمی‌شن.`}</Note>
      <p class="set-note" style={{ paddingTop: 'var(--xl)' }}>
        <span style={{ color: 'var(--on-surface)' }}>فقط پیامک‌های بانکی خونده می‌شن، نه اعلان‌های اپ بانک. </span>
        بعضی بانک‌ها مثل بلو بانک به جای پیامک اعلان می‌فرستن. این‌جوری چیزی برای خوندن نیست و موجودی به‌روز نمی‌شه. از تنظیمات اپ بانک، پیامک تراکنش رو روشن کن.
      </p>

      <SectionLabel>بانک‌ها</SectionLabel>
      {/* One band, the «+» closing it as every band's does. Always offered: the browser reads no inbox,
          which is the phone's messages-off room, where a bank she keeps by hand is the way in. */}
      <Band>
        {banks.map((bank) => {
          const accounts = view.bankAccounts.filter((a) => a.bank === bank);
          const rial = accounts.reduce((sum, a) => sum + a.balanceRial, 0);
          // «دستی», the word the asset sheet uses, because nothing will move this figure but her.
          const note = accounts.some((a) => !a.trusted) ? '  •  نیاز به بررسی' : accounts.every((a) => a.manual) ? '  •  دستی' : '';
          return (
            <SettingCard key={bank} title={accounts[0].bankFa} subtitle={`${faCompact(tomanOf(rial))} ${moneyUnit()}${note}`}
              checked={!accounts[0].disabled} onChange={() => toggleBankDisabled(bank)} badge={<BankLogo bank={bank} size={44} />} />
          );
        })}
        <button type="button" class="add-member" onClick={() => openSheet('addBank')}><PlusMark size={18} />اضافه کردن بانک</button>
      </Band>
      {/* Only until she has kept one: after that the row says «دستی» and the accounts sheet says where it is corrected. */}
      {!view.bankAccounts.some((a) => a.manual) && (
        <Note>بدون پیامک هم می‌شه: بانکت رو اضافه کن و موجودیش رو خودت بنویس. هر وقت عوض شد، از «حساب‌های بانکی» توی خانه اصلاحش کن.</Note>
      )}
    </SettingsPage>
  );
}

/**
 * A bank she keeps by hand (Settings.kt AddBankSheet): which one, then what is in it. Two steps in
 * one sheet, so the field is not a long scroll below the bank she tapped. The banks already on the
 * page are left out — a bank kept by hand is one account — and the rest run alphabetically without the «بانک»
 * or «مؤسسه اعتباری» each starts with, which is how she looks for one.
 */
function AddBankSheet() {
  const view = useLedger();
  const [picked, setPicked] = useState<string | null>(null);
  const dirty = useChangedSinceOpen(picked);
  const taken = new Set(view.bankAccounts.map((a) => a.bank));
  const bare = (b: Bank) => b.fa.replace(/^(بانک|مؤسسه اعتباری) /, '');
  const banks = PICKABLE_BANKS.filter((b) => !taken.has(b.name)).sort((a, b) => bare(a).localeCompare(bare(b), 'fa'));
  const bank = banks.find((b) => b.name === picked);
  return (
    <Sheet dirty={dirty} label="اضافه کردن بانک">
      <SheetTitle>اضافه کردن بانک</SheetTitle>
      {bank ? <BankBalanceStep bank={bank} onOther={() => setPicked(null)} /> : (
        <>
          <p class="sheet-body">موجودیش رو خودت می‌نویسی و هر وقت عوض شد، از «حساب‌های بانکی» توی خانه اصلاحش می‌کنی.</p>
          <div style={{ height: 'var(--l)' }} />
          <div class="set-band">
            {banks.map((b) => (
              <button key={b.name} type="button" class="set-row bank-choice" onClick={() => setPicked(b.name)}>
                <BankLogo bank={b.name} size={36} />
                <span class="set-text"><span class="set-title one" style={{ display: 'block' }}>{b.fa}</span></span>
                <Chev />
              </button>
            ))}
          </div>
        </>
      )}
    </Sheet>
  );
}

/**
 * The second step: the bank she picked, the way back to the list beside it, and what it holds — the
 * asset sheet's prompt and field, so typing a balance here and a holding there is one habit. The
 * words under the figure guard against an extra zero, which matters most here: a bank's own app
 * shows Rial, one zero more than the Toman this asks for, so the line above the field says so first.
 */
function BankBalanceStep({ bank, onOther }: { bank: Bank; onOther: () => void }) {
  const [text, setText] = useState('');
  // Raised by a save tap that could not save; the field's words speak only once it is asked.
  const [submitted, setSubmitted] = useState(false);
  const amount = parseAmount(text);
  const invalid = amount == null && (text.trim() !== '' || submitted);
  const prompt = `چقدر ${moneyUnit()} توی این حساب داری؟`;
  // Never greyed out — a dead button explains nothing — so a tap that cannot save says why.
  const save = () => {
    (document.activeElement as HTMLElement | null)?.blur();
    setSubmitted(true);
    if (amount == null) return;
    // Back switched on, since she added it to see it in her total; a rebase, not a step — the money
    // was in the bank before she told the app about it.
    const before = currentTotals();
    if (pref('disabledBanks').includes(bank.name)) toggleBankDisabled(bank.name);
    setBankBalance(bank.name, Math.round(tomanOfShown(amount) * 10));
    recordSnapshot(before);
    closeSheet();
  };
  return (
    <>
      <div class="bank-picked">
        <BankLogo bank={bank.name} size={44} />
        <span class="grow">{bank.fa}</span>
        <PillButton label="بانک دیگه" onClick={onOther} />
      </div>
      <SheetLabel>{prompt}</SheetLabel>
      {/* Only while she counts in Toman: in Rial the bank's own figure is already the one to type. */}
      {!showRial() && <p class="set-note" style={{ padding: '0 var(--xs) var(--s)' }}>اپ بانک‌ها معمولاً ریال نشون می‌دن؛ یه صفرش رو بردار تا تومان بشه.</p>}
      <div class="bare-label big-amount">
        <AmountField label={prompt} raw={text} decimals={9} autoFocus onEnter={save}
          onRaw={(v) => { setText(v); setSubmitted(false); }}
          error={invalid ? (text.trim() ? 'این عدد قابل خوندن نیست. فقط عدد وارد کن.' : 'مبلغش رو بنویس.') : null} />
      </div>
      <div style={{ height: 'var(--xl)' }} />
      <PillButton label="ذخیره" voice="primary" block onClick={save} />
    </>
  );
}

// ---- قفل و امنیت ----------------------------------------------------------------------------------

function SecurityPage() {
  useData();
  const [available, setAvailable] = useState<boolean | null>(null);
  const [asking, setAsking] = useState(false);
  useEffect(() => { void lockAvailable().then(setAvailable); }, []);
  const change = async (on: boolean) => {
    if (!on) { disableLock(); return; }
    // Proven before it is armed: the lock is never switched on by someone who could not then get back in.
    setAsking(true);
    try { await enableLock(); } finally { setAsking(false); }
  };
  return (
    <SettingsPage title="قفل و امنیت">
      <Band>
        <SettingCard mark={<LockGlyph />} title="قفل برنامه" subtitle="با همون قفل گوشی باز می‌شه"
          checked={pref('lockEnabled')} enabled={available === true && !asking} onChange={(on) => void change(on)} />
      </Band>
      {available === false && <Note>برای فعال کردن قفل، اول توی تنظیمات گوشی یه قفل صفحه بذار.</Note>}
    </SettingsPage>
  );
}

// ---- پشتیبان‌گیری ----------------------------------------------------------------------------------

/** AppVm's BackupUi, for the page and its sheets: the one line under the rows says how it went. */
const backupUi = { working: false, notice: null as string | null, failed: false };
let backupVersion = 0;
const backupListeners = new Set<() => void>();
function setBackupUi(patch: Partial<typeof backupUi>): void {
  Object.assign(backupUi, patch);
  backupVersion++;
  for (const l of backupListeners) l();
}
function useBackupUi(): typeof backupUi {
  const [, tick] = useState(backupVersion);
  useEffect(() => {
    const l = () => tick(backupVersion);
    backupListeners.add(l);
    return () => { backupListeners.delete(l); };
  }, []);
  return backupUi;
}

async function runExport(passphrase: string): Promise<void> {
  if (backupUi.working) return;
  setBackupUi({ working: true, notice: null, failed: false });
  try {
    await exportBackup(passphrase);
    setBackupUi({ working: false, notice: 'پشتیبان ساخته شد. فایل و رمزش رو جای امن نگه دار.' });
  } catch (error) {
    console.warn('backup export failed', error);
    setBackupUi({ working: false, failed: true, notice: 'پشتیبان ساخته نشد. دوباره امتحان کن.' });
  }
}

/** Safari before 16.4 has neither stream, and without them a backup can be neither made nor read. */
const canBackup = typeof CompressionStream === 'function' && typeof DecompressionStream === 'function';

/** The recovery path: without this file, a lost phone — or a cleared browser — loses everything. */
function BackupPage() {
  useData();
  const ui = useBackupUi();
  const picker = useRef<HTMLInputElement>(null);
  const verifyOnly = useRef(false);
  const last = pref('lastBackupAt');
  // null until the browser answers; a browser without the API cannot promise anything.
  const [kept, setKept] = useState<boolean | null>(typeof navigator.storage?.persisted === 'function' ? null : false);
  useEffect(() => { void navigator.storage?.persisted?.().then(setKept, () => {}); }, []);
  return (
    <SettingsPage title="پشتیبان‌گیری">
      <p style={{ color: 'var(--on-surface)', paddingBottom: 'var(--m)' }}>
        {last > 0 ? `آخرین پشتیبان: ${faDate(tehranDay(last))}` : 'روی این گوشی هنوز پشتیبانی ساخته نشده.'}
      </p>
      <Band>
        <DoorRow title="پشتیبان‌گیری از همه‌چیز" subtitle="پیامک‌ها، دسته‌بندی‌ها، موجودی‌ها و تنظیمات، توی یک فایل رمزدار"
          glyph="STACK" enabled={canBackup && !ui.working} onClick={() => openSheet('exportPass')} />
        {/* The file first, so the passphrase is only ever asked about a file that exists. */}
        <DoorRow title="بررسی پشتیبان" subtitle="رمز و محتوای فایل رو بدون تغییر دفترت بررسی کن"
          glyph="STACK" enabled={canBackup && !ui.working} onClick={() => { verifyOnly.current = true; picker.current?.click(); }} />
        <DoorRow title="بازگردانی از پشتیبان" subtitle="همه‌چیز از روی فایل پشتیبان برمی‌گرده"
          glyph="TRAY" enabled={canBackup && !ui.working} onClick={() => { verifyOnly.current = false; picker.current?.click(); }} />
      </Band>
      <input ref={picker} type="file" hidden onChange={(e) => {
        const input = e.currentTarget;
        const file = input.files?.[0];
        input.value = '';
        if (file) openSheet('restore', { file, verifyOnly: verifyOnly.current });
      }} />
      {kept === false && !installed() && <Note tone="strong">{INSTALL_KEEPS_FA}</Note>}
      {canBackup
        ? <Note>فایل پشتیبان رمز داره. فایل و رمزش رو جای مطمئن نگه دار. این تاریخ فقط زمان ساخت فایله؛ برنامه نمی‌تونه موندن فایل در محل ذخیره رو بررسی کنه.</Note>
        : <Note>این مرورگر پشتیبان‌گیری رو نداره. روی آیفون، iOS ۱۶٫۴ یا بالاتر لازمه.</Note>}
      <div style={{ height: 'var(--l)' }} />
      <Band>
        {/* The house, not a bell: the reminder lives on the home page, and no notification comes. */}
        <SettingCard mark={<Glyph glyph="HOUSE" />} title="یادآوری پشتیبان در برنامه" subtitle="بعد از ۳۰ روز، صفحهٔ خانه یادآوری می‌کنه. اعلانی فرستاده نمی‌شه."
          checked={pref('backupReminderEnabled')} onChange={(on) => setPref('backupReminderEnabled', on)} />
      </Band>
      <Live>{ui.notice && <p class="set-note" style={{ color: ui.failed ? 'var(--error)' : 'var(--on-surface)' }}>{ui.notice}</p>}</Live>
      {/* Apart from the backup, after everything that reports on it: a file in the clear. */}
      <LedgerCsvExport />
    </SettingsPage>
  );
}

/** A spreadsheet export runs ~150 bytes a row: this is a lifetime of rows (AppVm.kt MAX_CSV_FILE_BYTES). */
const MAX_CSV_FILE_BYTES = 32 * 1024 * 1024;

/**
 * The backup page's second act (Csv.kt LedgerCsvExport): «خروجی اکسل» and «ورود از اکسل» as doors
 * in their own band, the warning in words under it where the backup band keeps its own caption.
 */
function LedgerCsvExport() {
  const [notice, setNotice] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const bring = async (file: File) => {
    try {
      if (file.size > MAX_CSV_FILE_BYTES) throw new Error('file too large');
      const read = readLedgerCsv(await file.text(), ledger().allEntries, familyState().memberName, familyState().paired);
      if (read) addCsvRows(read.rows);
      setFailed(read == null);
      setNotice(read ? csvImportFa(read) : 'این فایل خروجی اکسلِ چقدر تومن نیست.');
    } catch (error) {
      console.warn('csv import failed', error);
      setFailed(true); setNotice('تراکنش‌ها وارد نشدن. دوباره امتحان کن.');
    }
  };
  const save = () => {
    try {
      downloadLedgerCsv(ledger().entries, csvBalances());
      setFailed(false); setNotice('فایل اکسل ساخته شد.');
    } catch (error) {
      console.warn('csv export failed', error);
      setFailed(true); setNotice('فایل اکسل ساخته نشد. دوباره امتحان کن.');
    }
  };
  return (
    <>
      {/* A section down from the backup's: one more of the page's acts, but not a sealed one. */}
      <div style={{ height: 'var(--xxl)' }} />
      <Band>
        <DoorRow title="خروجی اکسل" subtitle="تراکنش‌های دفتر و موجودی‌ها، توی یک فایل CSV" glyph="SHEET" onClick={save} />
        <DoorRow title="ورود از اکسل" subtitle="تراکنش‌های یه خروجی اکسل، به دفتر اضافه می‌شن" glyph="TRAY" onClick={() => picker.current?.click()} />
      </Band>
      {/* No accept filter, as the restore's picker has none: iOS greys out a file whose type it cannot
          map, and anything that is not an export is refused in words once read. */}
      <input ref={picker} type="file" hidden onChange={(e) => {
        const input = e.currentTarget;
        const file = input.files?.[0];
        input.value = '';
        if (file) void bring(file);
      }} />
      <Note>فایل اکسل رمز نداره؛ هر کی بهش برسه همهٔ تراکنش‌ها و موجودی‌هات رو می‌تونه بخونه. موقع ورود، تراکنش‌ها دستی ثبت می‌شن و موجودی‌ها دست نمی‌خورن؛ چیزی که از قبل توی دفتره دوباره اضافه نمی‌شه.</Note>
      <Live>{notice && <p class="set-note" style={{ color: failed ? 'var(--error)' : 'var(--on-surface)' }}>{notice}</p>}</Live>
    </>
  );
}

/** The passphrase, twice, before anything is written — and the one warning that matters: forgotten means gone. */
function ExportPassSheet() {
  const [pass, setPass] = useState('');
  const [again, setAgain] = useState('');
  const dirty = useChangedSinceOpen(pass, again);
  const [problem, setProblem] = useState<string | null>(null);
  const done = () => {
    // Focus lets go first: the keyboard was covering the line that says why not.
    (document.activeElement as HTMLElement | null)?.blur();
    const weak = backupPassphraseProblem(pass);
    if (weak) setProblem(weak);
    else if (again !== pass) setProblem('دوتا رمز یکی نیستن.');
    else { closeSheet(); void runExport(pass); }
  };
  return (
    <Sheet dirty={dirty} label="رمز فایل پشتیبان">
      <SheetTitle>رمز فایل پشتیبان</SheetTitle>
      <p class="sheet-body">فایل با همین رمز قفل می‌شه و بدون اون هیچ‌کس — حتی خود برنامه — نمی‌تونه بازش کنه. اگه یادت بره، هیچ راهی برای باز کردنش نیست.</p>
      <div style={{ height: 'var(--l)' }} />
      <div class="stack">
        <TextField type="password" label="رمز — دست‌کم ۸ حرف" value={pass} onInput={(v) => { setPass(v); setProblem(null); }} autoFocus />
        <TextField type="password" label="دوباره همون رمز" value={again} onInput={(v) => { setAgain(v); setProblem(null); }} onEnter={done} />
      </div>
      <Live>{problem && <p class="set-note error">{problem}</p>}</Live>
      <div style={{ height: 'var(--xl)' }} />
      <PillButton label="ساختن فایل پشتیبان" voice="primary" block onClick={done} />
    </Sheet>
  );
}

/**
 * The import sheet, in two moods: the passphrase and «خواندن فایل», then — once the file has
 * decrypted and proved itself — the armed two-tap that replaces everything. Nothing in the browser
 * changes before that second tap.
 */
function RestoreSheet({ file, verifyOnly }: { file: File; verifyOnly?: boolean }) {
  const title = verifyOnly ? 'بررسی پشتیبان' : 'بازگردانی از پشتیبان';
  const [pass, setPass] = useState('');
  const dirty = useChangedSinceOpen(pass);
  const [problem, setProblem] = useState<string | null>(null);
  const [working, setWorking] = useState(false);
  const [ready, setReady] = useState<{ payload: BrowserPayload; words: string } | null>(null);
  const read = async () => {
    // Enter reaches here too, and the dimmed pill only stops a tap: a second slow KDF run is a wait doubled.
    if (working) return;
    (document.activeElement as HTMLElement | null)?.blur();
    if (!pass) { setProblem('اول رمز فایل رو بزن.'); return; }
    setWorking(true); setProblem(null);
    try { setReady(await readBackupFile(file, pass)); } catch (error) {
      console.warn('backup open failed', error);
      setProblem(backupFaultFa(error));
    } finally { setWorking(false); }
  };
  const confirm = async () => {
    if (!ready) return;
    setWorking(true);
    try {
      await applyRestore(ready.payload);
      closeSheet();
      // A platform difference: the phone stages a restore for its next launch; here it lands at once.
      setBackupUi({ notice: 'همه‌چیز از روی فایل پشتیبان برگشت.', failed: false });
    } catch (error) {
      console.warn('restore failed', error);
      setWorking(false);
      setProblem('بازگردانی نشد. فایل رو بررسی کن و دوباره امتحان کن.');
    }
  };
  return (
    <Sheet dirty={dirty} label={title}>
      <SheetTitle>{title}</SheetTitle>
      {!ready ? (
        <>
          <p class="sheet-body">رمزی که موقع ساختن فایل گذاشتی رو بزن.</p>
          <div style={{ height: 'var(--l)' }} />
          <TextField type="password" label="رمز فایل" value={pass} onInput={(v) => { setPass(v); setProblem(null); }} autoFocus onEnter={() => void read()} />
          <Live>{problem && <p class="set-note error">{problem}</p>}</Live>
          <div style={{ height: 'var(--xl)' }} />
          {/* The KDF is deliberately slow, so the wait is named rather than mute — and dimmed only
              while it runs, as a second tap would start a second slow read under the first. */}
          <PillButton label={working ? 'در حال خواندن…' : 'خواندن فایل'} voice="primary" block disabled={working} onClick={() => void read()} />
        </>
      ) : (
        <>
          <p style={{ fontSize: 'calc(15px * var(--text))', lineHeight: 'calc(24px * var(--text))', marginTop: 'var(--xs)' }}>{`فایل باز شد و رمزش درسته. ${ready.words}`}</p>
          {verifyOnly ? <QuietButton label="بستن" onClick={closeSheet} /> : <>
          {familyState().paired && <p class="sheet-body">تنظیمات اشتراک خانواده می‌مونه. اگه اشتراک روشنه، اطلاعات فایل هم با خانواده به اشتراک گذاشته می‌شه.</p>}
          <p class="sheet-body" style={{ marginTop: 'var(--m)' }}>با بازگردانی، همه‌چیزِ الانِ برنامه — پیامک‌ها، دسته‌بندی‌ها، موجودی‌ها و تنظیمات — با نسخهٔ پشتیبان عوض می‌شه و برنمی‌گرده.</p>
          <Live>{problem && <p class="set-note error">{problem}</p>}</Live>
          <div style={{ height: 'var(--xl)' }} />
          <ArmedAction label="بازگردانی از این پشتیبان" armedLabel="مطمئنی؟ همه‌چیز با نسخهٔ پشتیبان عوض می‌شه — دوباره بزن"
            enabled={!working} onConfirmed={() => void confirm()} />
          <QuietButton label="بی‌خیال" onClick={closeSheet} />
          </>}
        </>
      )}
    </Sheet>
  );
}

// ---- حافظهٔ موقت ------------------------------------------------------------------------------------

/** Everything it drops is rebuilt, and nothing she typed is touched — so one tap, no confirm. */
function CachePage() {
  const [cleared, setCleared] = useState(false);
  return (
    <SettingsPage title="حافظهٔ موقت">
      <p class="muted" style={{ fontSize: 'calc(15px * var(--text))', lineHeight: 'calc(26px * var(--text))', padding: '0 var(--xs)' }}>
        نرخ‌های ذخیره‌شده، نشان کوین‌ها و جدول‌هایی که از روی پیامک‌ها ساخته شدن پاک و از نو ساخته می‌شن. پیامک‌ها، دسته‌بندی‌ها و هر چیزی که خودت وارد کردی دست نمی‌خوره.
      </p>
      <div style={{ height: 'var(--xl)' }} />
      <PillButton label={cleared ? 'پاک شد — در حال ساختن دوباره' : 'پاک کردن حافظهٔ موقت'} onClick={() => {
        if (cleared) return;
        setCleared(true);
        // The ledger is derived in memory on every change; the rates are the one stored cache.
        setPref('rates', null);
        refreshAll();
      }} />
    </SettingsPage>
  );
}

// ---- وضعیت دفتر -------------------------------------------------------------------------------------

/** «از اول», or the month the ledger starts at and what that leaves out. */
/** The rates Worker's own cap, in characters; the field stops taking more at the same count. */
const MAX_FEEDBACK_CHARS = 2_000;

/**
 * The phone, as far as the browser tells it — «iPhone · iOS 26.1» — for the feedback mail, where the
 * app sends its maker and model (Diagnostics.kt postFeedback). Safari's own version is the iOS one:
 * since iOS 26 the «OS 18_x» field is frozen on purpose, so it is only the fallback. Chrome on Android
 * reports a frozen «Android 10», so Android goes without a number.
 */
export function deviceOf(ua: string): string {
  const apple = /\((iPhone|iPad|iPod)\b/.exec(ua)?.[1];
  const ios = /Version\/(\d+(?:\.\d+)?)/.exec(ua)?.[1] ?? /OS (\d+)_(\d+)/.exec(ua)?.slice(1).join('.');
  if (apple) return ios ? `${apple} · iOS ${ios}` : apple;
  if (/Android/.test(ua)) return 'Android';
  return /Macintosh|Windows|Linux/.exec(ua)?.[0] ?? 'unknown';
}

/**
 * What «بازخورد» says when a message did not go, by whose side it failed on (Diagnostics.kt
 * feedbackFailureFa, same words): null is no answer at all, her connection; 429 is the rates
 * Worker's ten an hour; anything else, the proxy's 502 included, is ours.
 */
export function feedbackFailureFa(status: number | null): string {
  if (status == null) return 'فرستاده نشد. اینترنت رو نگاه کن و دوباره بزن؛ متنت سر جاشه.';
  if (status === 429) return 'پشت هم زیاد فرستادی. چند دقیقه دیگه دوباره بزن؛ متنت سر جاشه.';
  return 'فرستاده نشد، ولی مشکل از اینترنتت نیست. یه کم دیگه دوباره بزن؛ متنت سر جاشه.';
}

/**
 * «بازخورد» (Settings.kt FeedbackPage): a message to hey@muchtoman.com, carried to the rates
 * Worker that mails it by this origin's own proxy. Her words, the contact she chose to leave, the
 * version and the phone go, as the note says, and nothing else; only a sent draft clears.
 */
function FeedbackPage() {
  const [message, setMessage] = useState('');
  const [contact, setContact] = useState('');
  const [sending, setSending] = useState<'IDLE' | 'SENDING' | 'SENT' | 'FAILED'>('IDLE');
  const [failure, setFailure] = useState('');
  const writingAgain = useRef(false);
  // Raised by a send tap with nothing written: the pill stays live, so the refusal needs words.
  const [missingMessage, setMissingMessage] = useState(false);
  const send = async (): Promise<void> => {
    (document.activeElement as HTMLElement | null)?.blur();
    setMissingMessage(!message.trim());
    if (!message.trim()) return;
    setSending('SENDING');
    let status: number | null = null;
    try {
      const res = await fetch('/feedback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
        body: JSON.stringify({
          message: message.trim(), contact: contact.trim(), version: `${VERSION}-pwa`, device: deviceOf(navigator.userAgent),
        }),
        redirect: 'manual',
        cache: 'no-store',
        signal: timeoutSignal(20_000),
      });
      status = res.status;
    } catch { /* offline or timed out: no answer, so the connection is what she checks */ }
    const ok = status != null && status >= 200 && status < 300;
    if (ok) setMessage('');
    else setFailure(feedbackFailureFa(status));
    setSending(ok ? 'SENT' : 'FAILED');
  };
  const sent = sending === 'SENT';
  return (
    <SettingsPage title="بازخورد">
      {!sent && (
        <>
          <p class="set-lead">مشکلی که دیدی، چیزی که کم داری، یا بانکی که پیامکش خونده نمی‌شه — هر چی هست بنویس.</p>
          <div style={{ height: 'var(--l)' }} />
          <fieldset class="stack feedback" disabled={sending === 'SENDING'}>
            <TextField multiline label="" ariaLabel="پیامت" placeholder="پیامت" value={message} maxLength={MAX_FEEDBACK_CHARS}
              autoFocus={writingAgain.current} error={missingMessage && !message.trim() ? 'پیامت رو بنویس.' : null}
              onInput={(v) => { setMessage(v); setSending('IDLE'); }} />
            <TextField label="اگه جواب می‌خوای: ایمیل یا آیدی تلگرام" value={contact} maxLength={100} inputMode="email" onInput={setContact} />
          </fieldset>
          <Note>فقط همین‌ها، شمارهٔ نسخهٔ برنامه، مدل گوشی و نسخهٔ سیستم‌عاملت به <bdi>hey@muchtoman.com</bdi> فرستاده می‌شه.</Note>
          <div style={{ height: 'var(--xl)' }} />
          <PillButton label={sending === 'SENDING' ? 'در حال فرستادن…' : 'فرستادن'} voice="primary" block
            disabled={sending === 'SENDING'} onClick={() => void send()} />
        </>
      )}
      <div class={sent ? 'welcome feedback-sent' : undefined}>
        {sent && (
          <div class="feedback-mark" aria-hidden="true">
            <span class="disc"><CategoryIcon glyph="ENVELOPE" size={40} stroke={2.4} /></span>
            <span class="feedback-check"><CheckMark size={24} stroke={2} /></span>
          </div>
        )}
        <Live>
          {sent && <><h2>پیامت فرستاده شد</h2><p>ممنون که وقت گذاشتی.</p></>}
          {sending === 'FAILED' && <Note tone="error">{failure}</Note>}
        </Live>
        {sent && (
          <PillButton label="نوشتن پیام تازه" onClick={() => { writingAgain.current = true; setSending('IDLE'); }}>
            <ActIcon glyph="PENCIL" size={16} />
          </PillButton>
        )}
      </div>
    </SettingsPage>
  );
}

function ledgerStartFa(health: LedgerHealth): string {
  if (health.startsOn <= 0) return 'از اول';
  if (health.setAside > 0) return `از ${reportMonthOf(health.startsOn).fa} • ${faNumber(health.setAside)} تراکنش کنار رفته`;
  return `از ${reportMonthOf(health.startsOn).fa}`;
}

/** Facts, read-only, as one band: the name at the start of each row and the answer at its end. */
function Facts({ rows }: { rows: Array<[string, string]> }) {
  return (
    <Band flat>
      {rows.map(([label, value]) => (
        <div class="set-row fact" role="group" aria-label={`${label}، ${value}`}>
          <span class="grow">{label}</span>
          <span class="set-value">{value}</span>
        </div>
      ))}
    </Band>
  );
}

function LedgerHealthPage() {
  const health = useLedger().health;
  const now = Date.now();
  return (
    <SettingsPage title="وضعیت دفتر">
      <Band>
        <DoorRow title="شروع دفتر" subtitle={ledgerStartFa(health)} glyph="INSTALMENT" onClick={() => openSheet('ledgerStart')} />
      </Band>

      <SectionLabel>دفتر</SectionLabel>
      <Facts rows={[
        ['تراکنش‌ها', faNumber(health.transactionCount)],
        ['قدیمی‌ترین تراکنش', health.oldestDay != null ? faDate(health.oldestDay) : 'هنوز ثبت نشده'],
        ['آخرین آماده‌سازی', health.derivedAt != null ? faAgo(health.derivedAt, now) : 'هنوز آماده نشده'],
      ]} />
      <Note>روزهای بدون پیامک لزوماً روزهای بدون خرج نیستن.</Note>

      {/* No «مرز خواندن»: the browser scans no inbox, so there is no edge to report. */}
      <SectionLabel>پیامک‌ها</SectionLabel>
      <Facts rows={[
        ['نگه‌داشته‌شده', faNumber(health.sourceCount)],
        ['قدیمی‌ترین پیامک', health.oldestSourceAt != null ? faDate(tehranDay(health.oldestSourceAt)) : 'هنوز ثبت نشده'],
        ['آخرین پیامک واردشده', health.lastIngestAt != null ? faAgo(health.lastIngestAt, now) : 'هنوز وارد نشده'],
      ]} />
    </SettingsPage>
  );
}

/**
 * Where the ledger starts: «از اول», or the first of a month, newest first, each saying what it
 * would leave out. The months run from this one back to the oldest the ledger holds, gaps included.
 */
function LedgerStartSheet() {
  const health = useLedger().health;
  const thisMonth = reportMonthOf(tehranDay(Date.now()));
  const candidates: ReportMonth[] = [thisMonth];
  if (health.months.length) candidates.push(reportMonthOf(health.months[0][0]));
  if (health.startsOn > 0) candidates.push(reportMonthOf(health.startsOn));
  const oldest = candidates.reduce((a, b) => (b.compareTo(a) < 0 ? b : a));
  const months: ReportMonth[] = [];
  for (let m = thisMonth; ; m = m.previous()) { months.push(m); if (m.compareTo(oldest) <= 0) break; }
  const options: Array<[number, string]> = [[0, 'از اول'], ...months.map((m): [number, string] => [m.startDay, m.fa])];
  return (
    <Sheet label="شروع دفتر">
      <SheetTitle>شروع دفتر</SheetTitle>
      <p class="sheet-body">تراکنش‌های قبل از ماهی که انتخاب کنی، دیگه توی دفتر و گزارش‌ها و بودجه‌ها نمیان. چیزی پاک نمی‌شه؛ موجودی حساب‌ها و هدف‌ها دست نمی‌خورن و با «از اول» همه‌شون برمی‌گردن.</p>
      <div style={{ height: 'var(--l)' }} />
      <div class="set-band flat" role="radiogroup" aria-label="شروع دفتر">
        {options.map(([day, label]) => {
          const setAside = health.months.reduce((sum, [start, count]) => sum + (start < day ? count : 0), 0);
          const detail = day === 0 ? null : setAside > 0 ? `${faNumber(setAside)} تراکنش قبلش کنار می‌ره` : 'چیزی کنار نمی‌ره';
          return (
            <SettingChoice label={label} detail={detail} selected={day === health.startsOn}
              onPick={() => { setLedgerStartsOn(day); closeSheet(); }} />
          );
        })}
      </div>
    </Sheet>
  );
}

// ---- the page ------------------------------------------------------------------------------------

function Settings({ room = 'INDEX' }: { room?: Room }) {
  switch (room) {
    case 'SMS': return <SmsPage />;
    case 'SECURITY': return <SecurityPage />;
    case 'BACKUP': return <BackupPage />;
    case 'CACHE': return <CachePage />;
    case 'HEALTH': return <LedgerHealthPage />;
    case 'FEEDBACK': return <FeedbackPage />;
    default: return <SettingsIndex />;
  }
}

registerPage('settings', Settings);
registerSheet('name', NameSheet);
registerSheet('theme', ThemeSheet);
registerSheet('moneyUnit', MoneyUnitSheet);
registerSheet('amountFormat', AmountFormatSheet);
registerSheet('installmentReminder', InstallmentReminderSheet);
registerSheet('dailySummary', DailySummarySheet);
registerSheet('quipTone', QuipToneSheet);
registerSheet('exportPass', ExportPassSheet);
registerSheet('restore', RestoreSheet);
registerSheet('ledgerStart', LedgerStartSheet);
registerSheet('addBank', AddBankSheet);

