import { createHash } from 'node:crypto'
import {
  COVERAGE_EXCEPTION_MAX_WINDOW_DAYS,
  type CoverageBaselineDay,
  type CoverageExceptionDayInput,
  type CoverageExceptionDayPreview,
  type CoverageExceptionIssue,
  type CoverageExceptionPreview,
  type CoverageProposedDay,
  type CoverageWindow,
} from '@tajwal/contracts'
import type { Tx } from '../../../platform/db/tx.js'
import { today } from '../../../platform/time.js'
import { ensureCycleCoverage } from '../generator/cycle-cache.js'

/**
 * The coverage exception's arithmetic (0745) — everything the preview, the request and the
 * approval compute, in one place so the three cannot disagree.
 *
 * THE BASELINE IS THE WALK. Every before-value comes from `rostering_day()` — the projection
 * walk unrolled, the same function classification and payroll read — for BOTH faces, and the
 * baseline shift windows from `rostering_shift_windows()`, the same function pairing reads.
 * Nothing here re-derives a roster day.
 */

type Queryable = Pick<Tx, 'query'>

/** Default for `COVERAGE_EXCEPTION_MAX_BACKDATE_DAYS`: a coverage entered up to ~a month late. */
export const DEFAULT_MAX_BACKDATE_DAYS = 35

/** How far back a coverage exception may start, in days before today (Asia/Amman). */
export function maxBackdateDays(): number {
  const raw = process.env['COVERAGE_EXCEPTION_MAX_BACKDATE_DAYS']
  const parsed = raw === undefined || raw.trim() === '' ? Number.NaN : Number(raw)
  return Number.isInteger(parsed) && parsed >= 0 ? parsed : DEFAULT_MAX_BACKDATE_DAYS
}

export function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00.000Z`) + days * 86_400_000).toISOString().slice(0, 10)
}

export function earliestAllowedDate(asOf: string = today()): string {
  return addDays(asOf, -maxBackdateDays())
}

function datesBetween(from: string, to: string): string[] {
  const out: string[] = []
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d)
  return out
}

/** One baseline day, both faces, as `rostering_day()` answers it. */
export type BaselineDay = {
  date: string
  source: 'override' | 'segment' | 'none' | 'coverage_exception'
  day_kind: 'work' | 'rest' | 'public_holiday' | null
  pattern_code: string | null
  payroll_required_seconds: number
  payroll_roster_seconds: number
  billing_required_seconds: number
  billing_roster_seconds: number
  window: CoverageWindow | null
}

export type ContractIdentity = {
  employment_contract_id: string
  person_id: string
  person_name_ar: string | null
  master_job_number: string | null
  legal_entity_id: string
  department_id: string | null
}

export async function contractIdentity(
  q: Queryable,
  contractId: string,
  legalEntityId?: string,
): Promise<ContractIdentity> {
  const { rows } = await q.query<ContractIdentity>(
    `SELECT ec.id AS employment_contract_id, ec.person_id, p.name_ar AS person_name_ar,
            p.master_job_number, ec.legal_entity_id, ec.department_id
       FROM employment_contract ec
       JOIN person p ON p.id = ec.person_id
      WHERE ec.id = $1 AND ($2::text IS NULL OR ec.legal_entity_id = $2)`,
    [contractId, legalEntityId ?? null],
  )
  const row = rows[0]
  if (!row) throw new Error(`employment contract ${contractId} does not exist`)
  return row
}

function hhmm(value: string | null): string | null {
  return value === null ? null : value.slice(0, 5)
}

/** The roster WITHOUT any exception still pending, for every date of `[from, to]`. */
export async function readBaseline(
  q: Queryable,
  contract: ContractIdentity,
  from: string,
  to: string,
): Promise<BaselineDay[]> {
  const { rows } = await q.query<{
    date: string
    source: BaselineDay['source']
    day_kind: BaselineDay['day_kind']
    pattern_code: string | null
    p_required: number | null
    p_roster: number | null
    b_required: number | null
    b_roster: number | null
    window_start: string | null
    window_end: string | null
    crosses_midnight: boolean | null
  }>(
    `WITH p AS (SELECT * FROM rostering_day(ARRAY[$1]::text[], $3::date, $4::date, 'payroll')),
          b AS (SELECT * FROM rostering_day(ARRAY[$1]::text[], $3::date, $4::date, 'billing')),
          w AS (SELECT * FROM rostering_shift_windows(ARRAY[$2]::text[], $3::date, $4::date)
                 WHERE employment_contract_id = $1)
     SELECT to_char(d.d, 'YYYY-MM-DD') AS date,
            COALESCE(p.source, 'none') AS source, p.day_kind, p.pattern_code,
            p.required_seconds AS p_required, p.roster_seconds AS p_roster,
            b.required_seconds AS b_required, b.roster_seconds AS b_roster,
            w.window_start::text AS window_start, w.window_end::text AS window_end,
            w.crosses_midnight
       FROM generate_series($3::date, $4::date, INTERVAL '1 day') AS d(d)
       LEFT JOIN p ON p.date = d.d::date
       LEFT JOIN b ON b.date = d.d::date
       LEFT JOIN LATERAL (SELECT * FROM w WHERE w.date = d.d::date LIMIT 1) w ON true
      ORDER BY d.d`,
    [contract.employment_contract_id, contract.person_id, from, to],
  )
  return rows.map((row) => ({
    date: row.date,
    source: row.source,
    day_kind: row.day_kind,
    pattern_code: row.pattern_code,
    payroll_required_seconds: row.p_required ?? 0,
    payroll_roster_seconds: row.p_roster ?? 0,
    billing_required_seconds: row.b_required ?? 0,
    billing_roster_seconds: row.b_roster ?? 0,
    window:
      row.window_start && row.window_end && row.crosses_midnight !== null
        ? {
            window_start: hhmm(row.window_start)!,
            window_end: hhmm(row.window_end)!,
            crosses_midnight: row.crosses_midnight,
          }
        : null,
  }))
}

/**
 * 0735 fills a cycle-backed roster's `pattern_day` cache on demand; the classification runner
 * fills its own window before it reads, and so does every coverage-exception baseline read on
 * a write path (propose, preview, request, approve) — otherwise an uncached date would read
 * «no roster» here while the runner, a moment later, reads the cycle's real day.
 */
export async function ensureWindowCached(tx: Tx, contractId: string, from: string, to: string): Promise<void> {
  await ensureCycleCoverage(tx, { contractIds: [contractId], from, to })
}

/** What the approval compares against: the per-day baseline, hashed. */
export function baselineHash(baseline: readonly BaselineDay[]): string {
  const material = baseline.map((d) => [
    d.date,
    d.source,
    d.day_kind,
    d.payroll_required_seconds,
    d.payroll_roster_seconds,
    d.billing_required_seconds,
    d.billing_roster_seconds,
  ])
  return createHash('sha256').update(JSON.stringify(material)).digest('hex')
}

function secondsOfTime(value: string): number {
  const [h, m] = value.split(':').map(Number)
  return h! * 3600 + m! * 60
}

function timeOfSeconds(total: number): string {
  const s = ((total % 86_400) + 86_400) % 86_400
  return `${String(Math.floor(s / 3600)).padStart(2, '0')}:${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}`
}

/**
 * A work day's window from its start and its seconds — the arithmetic 0745's
 * `roster_coverage_exception_day_window_matches_seconds` CHECK holds: 24 h is start = end
 * crossing midnight, and `crosses_midnight` is `end <= start`.
 */
export function windowFrom(windowStart: string, seconds: number): CoverageWindow {
  const start = secondsOfTime(windowStart)
  const end = timeOfSeconds(start + seconds)
  return {
    window_start: timeOfSeconds(start),
    window_end: end,
    crosses_midnight: secondsOfTime(end) <= start,
  }
}

const AR = {
  unbalanced: (diff: number) =>
    `مجموع الساعات المطلوبة بعد التعديل يختلف عن الروستر الأصلي بمقدار ${formatHours(diff)} — الاستثناء يعيد توزيع الساعات ولا يضيف أو ينقص منها`,
  no_roster: 'لا يوجد روستر لهذا اليوم',
  public_holiday:
    'هذا اليوم عطلة رسمية — لا يمكن حالياً أن تشمل نافذة استثناء التغطية يوم عطلة رسمية (لها أجرها وبدلها الخاصان)؛ اختر أيام التغطية والراحة التعويضية خارج العطلة',
  face_mismatch:
    'هذا اليوم ضمن فترة خاصة (مثل رمضان) تختلف فيها الساعات المطلوبة للرواتب عن ساعات الفوترة — لا يمكن حالياً أن تشمل نافذة استثناء التغطية فترة كهذه؛ اختر أياماً خارجها',
  not_contiguous: 'يجب أن تكون أيام الاستثناء متتالية دون فجوات',
  duplicate_date: 'التاريخ مكرر',
  window_too_long: `مدة الاستثناء لا تتجاوز ${COVERAGE_EXCEPTION_MAX_WINDOW_DAYS} يوماً`,
  window_required: 'يجب تحديد بداية الوردية لهذا اليوم (لا توجد وردية في الروستر الأصلي)',
  unchanged: 'التوزيع المقترح مطابق للروستر الأصلي — لا يوجد ما يُعتمد',
  too_old: (earliest: string) => `لا يمكن تسجيل استثناء يبدأ قبل ${earliest} (الحد المسموح للتسجيل بأثر رجعي)`,
  period_closed: (month: string) => `الفترة المحاسبية ${month} مقفلة أو قيد الإقفال — يلزم إعادة فتحها أولاً`,
  overlap: 'يوجد استثناء تغطية آخر (قيد الاعتماد أو معتمد) على أحد هذه الأيام',
}

export function formatHours(seconds: number): string {
  const sign = seconds < 0 ? '-' : ''
  const abs = Math.abs(seconds)
  const h = Math.floor(abs / 3600)
  const m = Math.round((abs % 3600) / 60)
  return m === 0 ? `${sign}${h} س` : `${sign}${h} س ${m} د`
}

export type ExternalChecks = {
  closedMonths: readonly string[]
  overlappingExceptionId: string | null
  earliestAllowed: string
}

/**
 * The preview itself — pure over the baseline, the draft days and the external checks.
 * `issues` empty ⇔ the request may be filed; `difference_seconds = 0` ⇔ balanced.
 */
export function computePreview(args: {
  contract: ContractIdentity
  draftDays: readonly CoverageExceptionDayInput[]
  baseline: readonly BaselineDay[]
  checks: ExternalChecks
  context: {
    absent_employment_contract_id: string | null
    absent_person_name_ar: string | null
    covered_shift_type_id: string | null
    covered_position: string | null
  }
  compensatingRestDate?: string | null
}): CoverageExceptionPreview {
  const { contract, draftDays, baseline, checks } = args
  const issues: CoverageExceptionIssue[] = []
  const issue = (code: CoverageExceptionIssue['code'], date: string | null, ar: string, en: string): void => {
    issues.push({ code, date, message_ar: ar, message_en: en })
  }

  const sorted = [...draftDays].toSorted((a, b) => a.date.localeCompare(b.date))
  const from = sorted[0]!.date
  const to = sorted[sorted.length - 1]!.date
  const seen = new Set<string>()
  for (const day of sorted) {
    if (seen.has(day.date)) issue('duplicate_date', day.date, AR.duplicate_date, `${day.date} appears twice`)
    seen.add(day.date)
  }
  const span = datesBetween(from, to)
  if (span.length > COVERAGE_EXCEPTION_MAX_WINDOW_DAYS) {
    issue('window_too_long', null, AR.window_too_long, `a coverage exception spans at most ${COVERAGE_EXCEPTION_MAX_WINDOW_DAYS} days`)
  } else if (span.some((date) => !seen.has(date))) {
    issue('not_contiguous', null, AR.not_contiguous, `the days must be every date of ${from}..${to}`)
  }

  const baselineByDate = new Map(baseline.map((d) => [d.date, d]))
  const days: CoverageExceptionDayPreview[] = []
  let baselineTotal = 0
  let proposedTotal = 0
  let anyChanged = false

  for (const day of sorted) {
    const base = baselineByDate.get(day.date)
    if (!base || base.source === 'none' || base.day_kind === null) {
      issue('no_roster', day.date, AR.no_roster, `${day.date} has no roster for this contract`)
    } else if (base.day_kind === 'public_holiday') {
      issue(
        'public_holiday',
        day.date,
        AR.public_holiday,
        `${day.date} is a public holiday — a coverage exception window cannot include one yet; choose dates outside it`,
      )
    } else if (
      base.payroll_required_seconds !== base.payroll_roster_seconds ||
      base.billing_required_seconds !== base.payroll_required_seconds ||
      base.billing_roster_seconds !== base.payroll_required_seconds
    ) {
      issue(
        'face_mismatch',
        day.date,
        AR.face_mismatch,
        `${day.date} is in a special period whose payroll and billing hours differ — a coverage exception window cannot include it yet`,
      )
    }

    const baseSeconds = base?.payroll_required_seconds ?? 0
    const baseKind = base?.day_kind ?? null
    const baselineDay: CoverageBaselineDay = {
      source: (base?.source === 'coverage_exception' ? 'override' : base?.source) ?? 'none',
      day_kind: baseKind,
      seconds: baseSeconds,
      pattern_code: base?.pattern_code ?? null,
      window: base?.window ?? null,
    }

    let proposed: CoverageProposedDay
    if (day.day_kind === 'rest') {
      proposed = { day_kind: 'rest', seconds: 0, window: null }
    } else {
      const start = day.window_start ?? base?.window?.window_start ?? null
      if (start === null) {
        issue('window_required', day.date, AR.window_required, `${day.date}: window_start is required`)
      }
      proposed = {
        day_kind: 'work',
        seconds: day.seconds,
        window: start === null ? null : windowFrom(start, day.seconds),
      }
    }
    const changed = proposed.day_kind !== baseKind || proposed.seconds !== baseSeconds
    anyChanged ||= changed
    baselineTotal += baseSeconds
    proposedTotal += proposed.seconds
    days.push({ date: day.date, baseline: baselineDay, proposed, changed })
  }

  if (!anyChanged) issue('unchanged', null, AR.unchanged, 'the proposed distribution is the roster itself')

  const difference = proposedTotal - baselineTotal
  if (difference !== 0) {
    issue(
      'unbalanced',
      null,
      AR.unbalanced(difference),
      `required hours after (${proposedTotal} s) differ from before (${baselineTotal} s) by ${difference} s — ` +
        'a coverage exception redistributes hours, it never adds or removes them',
    )
  }
  if (from < checks.earliestAllowed) {
    issue('too_old', from, AR.too_old(checks.earliestAllowed), `${from} is before the past-dated limit ${checks.earliestAllowed}`)
  }
  for (const month of checks.closedMonths) {
    issue('period_closed', null, AR.period_closed(month), `accounting period ${month} is closed or proposed for close`)
  }
  if (checks.overlappingExceptionId) {
    issue('overlap', null, AR.overlap, `coverage exception ${checks.overlappingExceptionId} already covers one of these days`)
  }

  return {
    employment_contract_id: contract.employment_contract_id,
    person_id: contract.person_id,
    person_name_ar: contract.person_name_ar,
    master_job_number: contract.master_job_number,
    department_id: contract.department_id,
    from_date: from,
    to_date: to,
    days,
    baseline_seconds: baselineTotal,
    proposed_seconds: proposedTotal,
    difference_seconds: difference,
    balanced: difference === 0,
    issues,
    can_submit: issues.length === 0,
    baseline_hash: baselineHash(baseline),
    ...(args.compensatingRestDate !== undefined ? { compensating_rest_date: args.compensatingRestDate } : {}),
    absent_employment_contract_id: args.context.absent_employment_contract_id,
    absent_person_name_ar: args.context.absent_person_name_ar,
    covered_shift_type_id: args.context.covered_shift_type_id,
    covered_position: args.context.covered_position,
  }
}

/**
 * The months of `[from, to]` whose accounting period for this department is `closed` or
 * `proposed` — the payroll lock (`money/payroll/close/lock.ts` reads `closed`), widened to
 * `proposed` because a month proposed for close already has a completed payment run
 * (E2E-009) that a roster change would silently disagree with. `reopened` is open again.
 */
export async function lockedMonths(
  q: Queryable,
  departmentId: string | null,
  from: string,
  to: string,
): Promise<{ yearMonth: string; periodId: string; status: string }[]> {
  if (!departmentId) return []
  const { rows } = await q.query<{ year_month: string; id: string; status: string }>(
    `SELECT trim(year_month) AS year_month, id, status
       FROM accounting_period
      WHERE department_id = $1
        AND status IN ('closed', 'proposed')
        AND year_month >= to_char($2::date, 'YYYY-MM')
        AND year_month <= to_char($3::date, 'YYYY-MM')
      ORDER BY year_month`,
    [departmentId, from, to],
  )
  return rows.map((row) => ({ yearMonth: row.year_month, periodId: row.id, status: row.status }))
}

export async function overlappingException(
  q: Queryable,
  contractId: string,
  from: string,
  to: string,
  excludeId?: string,
): Promise<string | null> {
  const { rows } = await q.query<{ id: string }>(
    `SELECT id FROM roster_coverage_exception
      WHERE employment_contract_id = $1
        AND status IN ('pending', 'approved')
        AND daterange(from_date, to_date, '[]') && daterange($2::date, $3::date, '[]')
        AND ($4::text IS NULL OR id <> $4)
      ORDER BY from_date
      LIMIT 1`,
    [contractId, from, to, excludeId ?? null],
  )
  return rows[0]?.id ?? null
}

/**
 * The default compensating rest: the worker's NEXT scheduled work day after the cover day,
 * read from the same baseline walk, within the exception's longest window.
 */
export async function nextScheduledWorkDay(
  q: Tx,
  contract: ContractIdentity,
  coverDate: string,
): Promise<string | null> {
  const horizon = addDays(coverDate, COVERAGE_EXCEPTION_MAX_WINDOW_DAYS - 1)
  await ensureWindowCached(q, contract.employment_contract_id, addDays(coverDate, 1), horizon)
  const baseline = await readBaseline(q, contract, addDays(coverDate, 1), horizon)
  return baseline.find((d) => d.day_kind === 'work' && d.payroll_required_seconds > 0)?.date ?? null
}
