import { Dec, Hours, restProrationParameters } from '@tajwal/contracts'
import type { DecimalValue } from '@tajwal/contracts'
import type {
  ContractDayInput,
  RestEntitlementCalculator,
  RestEntitlementInput,
  RestEntitlementResult,
} from '../index.js'

/**
 * T07 — `rest_proration` (BR-6a, BR-7, BR-23; spec §2.5, §1.3; PRD §4.5/§5.5.2).
 * The PURE calculator: every value it needs is in `RestEntitlementInput`, every value
 * it returns is in `RestEntitlementResult`. It never queries, never writes, never
 * rounds money and never truncates.
 *
 * WHAT IT COMPUTES (BR-6a, spec §2.5):
 *
 *   nominal    = nominal_day_hours × 3600
 *   employed   = input.employedDays                     (the run's count — asserted)
 *   roster     = input.rosterSeconds                    (PH-INCLUSIVE — INV-22)
 *   unclamped  = nominal × employed − roster
 *   gap        = MAX(0, unclamped)
 *   ratio      = the template's proration over worked ÷ available days
 *   entitled   = FLOOR(gap × ratio)                     (integer seconds)
 *
 * THE TWO ASSERTIONS (a wrong count is a run bug, never a number to hide). The run
 * READS and hands `employedDays`/`rosterSeconds` in (PD-363); this calculator checks
 * that `employedDays` equals the count of `days[].employed`, and that `rosterSeconds`
 * equals Σ `patternSeconds` over the employed `work`/`public_holiday` days. A
 * disagreement throws `RestEntitlementInputViolation` naming both figures. It is a
 * local, non-domain error: the input is inconsistent, not the business rule.
 *
 * THE THREE v1.1 CORRECTIONS (spec §1.3):
 *   1. EMPLOYMENT SCOPING — `employedDays`, not the month's `calendarDays`. A hire on
 *      the 20th has 12 employed days, not 31.
 *   2. NEGATIVE GAP — the RAW `nominal × employed − roster` is `unclampedGapSeconds`.
 *      `gapSeconds` is `MAX(0, ·)`; a negative unclamped value raises
 *      `negative_rest_gap`. `roster > nominal × employed` also raises
 *      `roster_exceeds_nominal` (a HALT — the monthly model is wrong for the contract)
 *      with zero entitlement. Spec §2.5 queues BOTH when the roster is above the
 *      nominal: the un-clamped-gap test sits under the halt line and fires on the same
 *      arithmetic, so both flags are present. The `roster_exceeds_nominal` return
 *      STOPS the ratio computation (there is no completion to pay).
 *   3. PH-INCLUSIVE ROSTER, NEVER المطلوب — `rosterSeconds` is the projection's
 *      (PRD-INV-22); the two differ by exactly the public holidays.
 *
 * THE WEEK (IR-2, spec §2.5). A week STARTS on ISO weekday 6 (Saturday) and ends on
 * Thursday (4). Friday (5) is not one of its available days — but a WORKED Friday's
 * `worked` is assigned to the Sat–Thu week that contains it, the one that started the
 * PRECEDING Saturday (FR-FRI-6, reversing v1.0 FRI-005). Availability is the
 * EMPLOYEE'S OWN pattern work days (`work`/`public_holiday`, `patternSeconds > 0`,
 * employed), never the calendar; a week with zero available days enters NEITHER sum
 * and is omitted from `weeks[]` (PRD §4.5 — May 2026 is exactly `[6,6,6,6,2]`, five
 * weeks, never six). `min_qualifying_days` zeroes a short week's `worked` under
 * `partial_week_handling = 'weighted'` (it keeps its available days) or drops the week
 * wholesale under `'excluded'`.
 *
 * WORKED DAYS. `worked` = employed AND ((`hasRecord` AND `qualifiesAsWorkedDay`) OR an
 * approved leave whose type counts toward the rest week (FR-FRI-12)). A record on a
 * `rest`-kind day counts as worked (a worked Friday stacks, FR-FRI-6) but that day is
 * NEVER available. The leave verdict is resolved per `(scope × leave type)` upstream
 * and read here as a value (PD-363); DD-3's `qualifying_day = any_basic_hours` is
 * likewise read, never re-derived.
 *
 * THE RATIO AND THE ENTITLEMENT (INV-5, PD-366). The ratio is `Σworked ÷ Σavailable`
 * as a `Dec`, rendered at 12 dp with ROUND_DOWN for the stored `completion_ratio`
 * (NUMERIC(20,12)). `entitled_seconds` is `FLOOR(gap × Σworked ÷ Σavailable)` — computed
 * from the FULL-precision ratio (`Hours.scale` truncates toward zero), never from the
 * 12 dp display string and never from a rounded intermediate. `entitled_seconds` is an
 * integer for the 0505 row; the money is derived by the pricer from the ratio (PRD §4.5
 * — displaying 38.4615 and multiplying it gives 576.9229, a third number). A
 * completion above 1 is clamped to 1 because the column and the result contract are
 * `[0, 1]` (a worked Friday can push the raw numerator past the denominator).
 *
 * BR-23 — MONTHLY ONLY. `enabled = false` or a non-شهري attendance type returns zeros
 * (`prorationKind: 'none'`, `completionRatio: '1'`, no flags, `weeks: []`). The
 * descriptive fields (`employedDays`, `calendarDays`, `rosterSeconds` every 0505
 * CHECK admits) are carried through so a run that chooses to persist the row can.
 */

/** BR-6/BR-23: rest pay is an entitlement of monthly-attendance staff only. */
const MONTHLY_ATTENDANCE_TYPE = 'شهري'

/** The trace's fixed note — the two quantities are never interchangeable (INV-22). */
const ROSTER_HOURS_NOTE = 'PH-inclusive pattern hours; NOT المطلوب (PRD-INV-22)'

/** A run-side input defect: the count it handed does not agree with the days it handed. */
export class RestEntitlementInputViolation extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'RestEntitlementInputViolation'
  }
}

/** One day's "worked" verdict (spec §2.5, FR-FRI-6, FR-FRI-12, DD-3). */
function isWorked(day: ContractDayInput): boolean {
  if (!day.employed) return false
  if (day.approvedLeave?.countsTowardRestWeek === true) return true
  if (day.hasRecord && day.qualifiesAsWorkedDay) return true
  // A worked Friday stacks: a record on a rest-kind day is work, but never available. A
  // worked PH day is the same shape (PD-386): work in the numerator, never in the denominator.
  if (
    day.hasRecord &&
    (day.rosterDayKind === 'rest' || day.rosterDayKind === 'public_holiday') &&
    day.actualSeconds > 0
  ) {
    return true
  }
  return false
}

/**
 * One day's "available" verdict: the employee's OWN pattern WORK days (spec §2.5).
 *
 * PD-386: a public-holiday cover day LEAVES the week count (PRD §5.5.3, FR-FRI-8: «pays via
 * the holiday allowance and leaves the week count»). It is neither worked nor available, so
 * full attendance around a PH block keeps the ratio at 1 and `basic + rest + holiday` lands
 * on `N·C` exactly (E9's ten exact hits). Counting it as available-but-unworked would cut the
 * entitlement by the PH days on every month that has them.
 */
function isAvailable(day: ContractDayInput): boolean {
  return (
    day.employed &&
    day.rosterDayKind === 'work' &&
    day.patternSeconds !== null &&
    day.patternSeconds > 0
  )
}

/**
 * The Saturday that starts the Sat–Thu week containing `date`. ISO weekdays:
 * Sat 6 → itself; Sun–Thu (7,1,2,3,4) and Friday (5) → the preceding Saturday. So
 * Friday 8 May belongs to the week that started Saturday 2 May (FR-FRI-6).
 */
function weekStart(date: string, isoWeekday: number): string {
  const back = (isoWeekday + 1) % 7
  const at = new Date(`${date}T00:00:00.000Z`)
  at.setUTCDate(at.getUTCDate() - back)
  return at.toISOString().slice(0, 10)
}

/** The days grouped into Sat–Thu weeks, in calendar order (week-start ascending). */
function groupByWeek(days: readonly ContractDayInput[]): ContractDayInput[][] {
  const buckets = new Map<string, ContractDayInput[]>()
  for (const day of days) {
    const start = weekStart(day.date, day.isoWeekday)
    const bucket = buckets.get(start)
    if (bucket) bucket.push(day)
    else buckets.set(start, [day])
  }
  return [...buckets.entries()]
    .toSorted(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([, weekDays]) => weekDays)
}

/** Seconds → a decimal-hours string for the trace (`208`, `80`, `7.75`). */
function decimalHours(seconds: number): string {
  return new Dec(seconds).div(3600).toString()
}

/** A ratio rendered at 6 dp, ROUND_DOWN — the trace's display figure (PRD §4.5). */
function ratio6(ratio: DecimalValue): string {
  return ratio.toDecimalPlaces(6, Dec.ROUND_DOWN).toString()
}

/** The §4.5 `detail.proration` label. */
function prorationLabel(kind: 'weekly' | 'monthly' | 'none'): string {
  if (kind === 'weekly') return 'weekly (Sat–Thu), weighted by available days'
  if (kind === 'monthly') return 'monthly'
  return 'none'
}

/** The §4.5 `detail.from` string the evaluator carries onto the trace step. */
function restFrom(
  kind: 'weekly' | 'monthly' | 'none',
  gapHours: string,
  ratio: string,
  unprorated = false,
): string {
  // PD-673 R13: when the exempt caller asked for the full gap, say THAT — claiming a weekly or
  // monthly proration ran at ratio 1 would be a trace that lies about how the figure was reached.
  if (unprorated) {
    return `PD-673 R13 exempt rest: full gap ${gapHours}h, unprorated (rule weighting: ${kind})`
  }
  if (kind === 'weekly') return `BR-6a weekly proration: gap ${gapHours}h × ratio ${ratio}`
  if (kind === 'monthly') return `BR-6a monthly proration: gap ${gapHours}h × ratio ${ratio}`
  return `BR-6a rest entitlement: gap ${gapHours}h (no proration)`
}

export function createRestEntitlementCalculator(): RestEntitlementCalculator {
  return {
    compute(input: RestEntitlementInput): RestEntitlementResult {
      const parameters = restProrationParameters.parse(input.parameters)
      const nominalDaySeconds = parameters.nominal_day_hours * 3600
      const minQualifyingDays = parameters.min_qualifying_days
      const prorationKind = parameters.weighting

      // BR-23 — a disabled template or a non-monthly contract receives nothing. The
      // descriptive fields stay storable (0505's `calendar_days` CHECK is 28…31).
      if (!parameters.enabled || input.attendanceType !== MONTHLY_ATTENDANCE_TYPE) {
        const from = `BR-23: attendance type ${input.attendanceType} receives no rest entitlement`
        return {
          employedDays: input.employedDays,
          calendarDays: input.calendarDays,
          rosterSeconds: input.rosterSeconds,
          nominalDaySeconds,
          unclampedGapSeconds: 0,
          gapSeconds: 0,
          prorationKind: 'none',
          completionRatio: '1',
          entitledSeconds: 0,
          entitledRational: null,
          minQualifyingDays,
          weeks: [],
          flags: [],
          traceDetail: {
            employed_days: input.employedDays,
            roster_hours: decimalHours(input.rosterSeconds),
            roster_hours_note: ROSTER_HOURS_NOTE,
            gap: `MAX(0, ${parameters.nominal_day_hours} × ${input.employedDays} − ${decimalHours(
              input.rosterSeconds,
            )}) = 0`,
            proration: 'none',
            weeks: [],
            min_qualifying_days: minQualifyingDays,
            ratio: '1',
            from,
          },
        }
      }

      // The run computed both counts; a disagreement is a run defect, never a number
      // to hide (the brief). Fail loudly, naming both figures.
      const employedCount = input.days.filter((day) => day.employed).length
      if (employedCount !== input.employedDays) {
        throw new RestEntitlementInputViolation(
          `rest_proration: employedDays ${input.employedDays} disagrees with the ${employedCount} ` +
            `employed days handed in for contract ${input.employmentContractId} (${input.periodRef})`,
        )
      }
      const rosterFromDays = input.days
        .filter(
          (day) =>
            day.employed && (day.rosterDayKind === 'work' || day.rosterDayKind === 'public_holiday'),
        )
        .reduce((sum, day) => sum + (day.patternSeconds ?? 0), 0)
      if (rosterFromDays !== input.rosterSeconds) {
        throw new RestEntitlementInputViolation(
          `rest_proration: rosterSeconds ${input.rosterSeconds} disagrees with the ${rosterFromDays} ` +
            `pattern seconds over the employed work/PH days for contract ${input.employmentContractId} ` +
            `(${input.periodRef}) — roster_seconds is the PH-inclusive projection (INV-22)`,
        )
      }

      const nominalSeconds = nominalDaySeconds * input.employedDays
      const unclampedGapSeconds = nominalSeconds - input.rosterSeconds
      const gapSeconds = unclampedGapSeconds > 0 ? unclampedGapSeconds : 0
      const flags: Array<'roster_exceeds_nominal' | 'negative_rest_gap'> = []
      if (unclampedGapSeconds < 0) flags.push('negative_rest_gap')

      const nominalHours = String(parameters.nominal_day_hours)
      const rosterHours = decimalHours(input.rosterSeconds)
      const gapHours = decimalHours(gapSeconds)
      const gapDetail = `MAX(0, ${nominalHours} × ${input.employedDays} − ${rosterHours}) = ${gapHours}`

      // roster > nominal × employed: the monthly model is wrong for this contract (the
      // run halts the slip). Entitlement stops here — there is no completion to pay.
      if (input.rosterSeconds > nominalSeconds) {
        flags.push('roster_exceeds_nominal')
        const from =
          `BR-6a: roster ${rosterHours}h exceeds the nominal ` +
          `${decimalHours(nominalSeconds)}h — the monthly model is wrong for this contract`
        return {
          employedDays: input.employedDays,
          calendarDays: input.calendarDays,
          rosterSeconds: input.rosterSeconds,
          nominalDaySeconds,
          unclampedGapSeconds,
          gapSeconds: 0,
          prorationKind,
          completionRatio: '0',
          entitledSeconds: 0,
          entitledRational: null,
          minQualifyingDays,
          weeks: [],
          flags,
          traceDetail: {
            employed_days: input.employedDays,
            roster_hours: rosterHours,
            roster_hours_note: ROSTER_HOURS_NOTE,
            gap: gapDetail,
            proration: prorationLabel(prorationKind),
            weeks: [],
            min_qualifying_days: minQualifyingDays,
            ratio: '0',
            from,
          },
        }
      }

      // The completion ratio by proration kind (spec §2.5, PD-366). `weeks` stays
      // `[{worked, available}]` for weekly; the other kinds carry no weeks.
      let weeks: Array<{ worked: number; available: number }> = []
      let ratio = new Dec(0)
      let ratioTrace = '0'
      // PD-380: the ratio's integer numerator and denominator, handed to the pricer so its
      // one division stays exact (a decimal entitlement is low by 1e-38 and can cut an
      // exact 500.0000 to 499.9999). Clamped like the ratio below.
      let rationalWorked = 0
      let rationalAvailable = 0

      if (input.proration === 'unprorated') {
        // PD-673 R13/OD-7, owner ruling 3 Oct 2026 (study, last appendix item 4): a fixed-pay
        // EXEMPT contract priced hourly bills the rest entitlement IN FULL, as if the month
        // were fully worked. The rule's own `weighting` still decides nothing here because the
        // proration it names is attendance-relative, and R9 gives an exempt contract no
        // attendance — `Σworked` is structurally 0, so every weighting answers 0 for a contract
        // whose roster may be fully rested, and 0 is not a price. What the rule still owns is
        // everything upstream of the ratio: the gap, `nominal_day_hours`, `min_qualifying_days`,
        // `enabled`, the employment window and the leave, all computed unchanged above.
        //
        // The rational is 1 ÷ 1 rather than null so the pricer's ONE division stays exact
        // (PD-380): the entitlement is the gap, undivided, and must not decay through a decimal.
        ratio = new Dec(1)
        ratioTrace =
          'PD-673 R13 exempt: full rostered rest, unprorated — the month is billed as fully ' +
          'worked, so the rule\'s worked ÷ available proration is not applied'
        rationalWorked = 1
        rationalAvailable = 1
      } else if (prorationKind === 'weekly') {
        let workedSum = 0
        let availableSum = 0
        for (const week of groupByWeek(input.days)) {
          const available = week.filter(isAvailable).length
          if (available === 0) continue // enters neither sum (PRD §4.5)
          let worked = week.filter(isWorked).length
          if (worked < minQualifyingDays) {
            if (parameters.partial_week_handling === 'excluded') continue
            worked = 0
          }
          weeks.push({ worked, available })
          workedSum += worked
          availableSum += available
        }
        if (availableSum > 0) {
          ratio = new Dec(workedSum).div(availableSum)
          ratioTrace = `Σworked ÷ Σavailable = ${workedSum} ÷ ${availableSum} = ${ratio6(ratio)}`
          rationalWorked = workedSum
          rationalAvailable = availableSum
        }
      } else if (prorationKind === 'monthly') {
        const workedDays = input.days.filter(isWorked).length
        const patternDays = input.days.filter(isAvailable).length
        if (patternDays > 0) {
          ratio = new Dec(workedDays).div(patternDays)
          ratioTrace = `worked days ÷ pattern days = ${workedDays} ÷ ${patternDays} = ${ratio6(ratio)}`
          rationalWorked = workedDays
          rationalAvailable = patternDays
        }
      } else {
        ratio = new Dec(1)
        ratioTrace = '1'
        rationalWorked = 1
        rationalAvailable = 1
      }
      if (rationalAvailable > 0 && rationalWorked > rationalAvailable) rationalWorked = rationalAvailable

      // The stored ratio and the entitlement are in [0, 1]/[0, gap]: a worked Friday
      // can push the raw numerator past the denominator, so clamp the ratio.
      const clamped = ratio.greaterThan(1) ? new Dec(1) : ratio
      const completionRatio = clamped.toDecimalPlaces(12, Dec.ROUND_DOWN).toString()
      const entitledSeconds = Hours.fromSeconds(gapSeconds).scale(clamped).seconds
      const from = restFrom(
        prorationKind,
        gapHours,
        ratio6(clamped),
        input.proration === 'unprorated',
      )

      return {
        employedDays: input.employedDays,
        calendarDays: input.calendarDays,
        rosterSeconds: input.rosterSeconds,
        nominalDaySeconds,
        unclampedGapSeconds,
        gapSeconds,
        prorationKind,
        completionRatio,
        entitledSeconds,
        entitledRational:
          rationalAvailable > 0
            ? { gapSeconds, workedSum: rationalWorked, availableSum: rationalAvailable }
            : null,
        minQualifyingDays,
        weeks,
        flags,
        traceDetail: {
          employed_days: input.employedDays,
          roster_hours: rosterHours,
          roster_hours_note: ROSTER_HOURS_NOTE,
          gap: gapDetail,
          proration: prorationLabel(prorationKind),
          weeks,
          min_qualifying_days: minQualifyingDays,
          ratio: ratioTrace,
          from,
        },
      }
    },
  }
}
