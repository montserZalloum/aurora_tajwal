import type {
  CoverageSubject,
  OtCoverageReason,
  OtPolicyMode,
  OvertimeCoverage,
  OvertimeCoverageReader,
} from '@tajwal/contracts'

/**
 * P4-T06 — the third pass: the authorised / unauthorised overtime split (FR-ATT-6,
 * PRD-INV-21, spec §2.4).
 *
 * THE SPLIT IS ARITHMETIC OVER THE READER'S COVERAGE. Classification NEVER reads
 * `overtime_authorization`, resolves the `ot_authorization` rule, or re-implements the
 * coverage search: phase 3's `OvertimeCoverageReader` owns all of that (the gate, the
 * per-department policy, the scope search and the DB-derived `remaining`), and this
 * pass consumes its `cover(subject, date)` response. The only facts this file owns are
 * the ones the reader deliberately does NOT: the threshold arithmetic of
 * `required_above_threshold` (PD-189, resolved by PD-350) and the ceiling consumed by
 * THIS classification run (spec §2.4's «per authorisation, in entry-date order,
 * idempotent»).
 *
 * ONE BOUNDED SECOND CALL, AND ONLY FOR THE CUMULATIVE-CROSSING CASE. The reader decides
 * `below_threshold` from ONE record's overtime against the FULL threshold, because
 * `CoverageSubject` carries one record and phase 3 has no period accumulator (PD-350).
 * But the free allowance is period-cumulative and phase 4 owns that arithmetic, so a
 * record can be individually at/below the threshold while the period's accumulated
 * overtime has already exhausted the free part. In that case the first response carries
 * no authorisation (the reader never searched), so this pass makes ONE additional,
 * READ-ONLY discovery call with a synthetic subject whose overtime is
 * `threshold + excess` — strictly above the threshold — which makes the unchanged reader
 * run its normal authorisation search. It IS a second reader call, though matching,
 * ordering and the gate remain reader-owned; only the one cumulative-crossing shape
 * triggers it. The discovery response is used for its authorisation id and remaining
 * capacity ONLY; its whole-record `covered.seconds` is never treated as consumption.
 *
 * IT NEVER IMPORTS THE BARREL — runtime OR type-only. `classification/index.ts ->
 * third-pass-authorisation.ts -> classification/index.ts` would be the structural
 * barrel cycle P4-T04 removed from the source registry and P4-T05 kept out of the
 * second pass, so the dependency types below are declared locally and the file imports
 * only the contract leaves. The barrel's unchanged
 * `createAuthorisationSplitService(): AuthorisationSplitService` is the compatibility
 * check.
 *
 * WHY THE READER DOES NOT MUTATE THE DATABASE AND NEITHER DOES THIS PASS. The reader
 * reports `remaining` from `hours_ceiling - consumed_seconds` and stops; spec §2.4
 * requires a re-run of the month to re-derive consumption from scratch so it can never
 * double-count a cover. So TWO accumulators live on the SERVICE INSTANCE: the seconds
 * each authorisation has already spent (`consumedByAuthorization`, keyed by id) and the
 * PRIOR PERIOD OVERTIME for the free threshold (`periodOvertimeByContractPeriod`, keyed
 * by employment contract + `YYYY-MM`). A fresh instance starts from the DB-derived
 * `remaining` and an empty period again; `overtime_authorization.consumed_seconds` is not
 * written here (T09's runner owns persistence). Both are mutated only after a verdict
 * completes, so a throw — including from the discovery call — leaves them untouched.
 *
 * SINGLE-FLIGHT. The accumulators are read-modify-write state, so two `split()` calls
 * that overlap across the reader await could both observe zero prior consumption and
 * over-authorise the same finite ceiling. The instance therefore rejects a concurrent /
 * re-entrant call with the same local `AuthorisationSplitViolation`; the flag is set
 * before the first await and cleared in `finally` on both paths. Sequential calls (the
 * contract: one instance, in entry-date order) are unchanged.
 *
 * ORDER IS PART OF THE CONTRACT. Ceilings and the period free-threshold are consumed in
 * entry-date order, so a caller that feeds records out of order would silently spend the
 * wrong authorisation's capacity. The instance tracks the last processed `entry_date` and
 * REFUSES a later call whose date is earlier (equality is allowed — two contracts on one
 * day are the ordinary case). The refusal is a local domain error, not a new public
 * error code.
 *
 * `required_above_threshold` (spec §2.4, PD-183, PD-350). The threshold is a
 * per-employment-contract, per-calendar-period FREE allowance, consumed in entry-date
 * order on the same instance. `free` is `remaining_of(threshold, subject, period)`,
 * computed from the PRIOR PERIOD OVERTIME (the sum of the period's already-processed
 * overtime), so it stays correct even if the threshold rule changes mid-period:
 *
 *   freeRemaining := MAX(threshold − priorPeriodOvertime, 0)
 *   freePart      := MIN(ot, freeRemaining)
 *   excess        := ot − freePart
 *   authorised    := freePart + MIN(excess, available_capacity)   # uncapped ⇒ all excess
 *
 * Only the excess consumes authorisation capacity, and the reader's per-record
 * `covered.seconds` is never added to the local consumption — doing that would charge
 * the free part against the ceiling (the exact defect PD-189 refused to fix inside
 * phase 3).
 */

/** Structurally identical to the barrel's public `AuthorisationPolicyNote` (spec §2.4). */
export type AuthorisationPolicyNote = OtCoverageReason | 'gate_off_before_effective_date'

/** Structurally identical to the barrel's public `AuthorisationSplit` (spec §2.4). */
export type AuthorisationSplitShape = {
  authorisedSeconds: number
  unauthorisedSeconds: number
  policy: OtPolicyMode
  policyNote: AuthorisationPolicyNote | null
  authorisationId: string | null
}

/**
 * The third pass's shape, declared locally to avoid the barrel cycle. Structurally
 * identical to the public `AuthorisationSplitService`, which is the compatibility check.
 */
export type AuthorisationSplitServiceShape = {
  split(
    subject: CoverageSubject,
    date: string,
    cover: OvertimeCoverageReader,
  ): Promise<AuthorisationSplitShape>
}

/**
 * A defect in the call or in the reader's response, never data (spec §2.4). The
 * out-of-order call, the concurrent/re-entrant call and the corrupt reader response are
 * all this class; it stays module-local, so no new public error code is invented.
 */
export class AuthorisationSplitViolation extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'AuthorisationSplitViolation'
  }
}

/** A civil date on the wire: `YYYY-MM-DD`, compared lexicographically like SQL's date. */
const CIVIL_DATE = /^\d{4}-\d{2}-\d{2}$/

export function buildAuthorisationSplitService(): AuthorisationSplitServiceShape {
  /** Seconds of each authorisation already spent by THIS service instance. */
  const consumedByAuthorization = new Map<string, number>()
  /**
   * PRIOR PERIOD OVERTIME, keyed by employment contract + `YYYY-MM` (spec §2.4's
   * `remaining_of(threshold, subject, period)`). It accumulates the whole overtime of
   * every threshold-policy record in the period, not just the free part, so a threshold
   * change mid-period still yields the right remaining allowance.
   */
  const periodOvertimeByContractPeriod = new Map<string, number>()
  /** The previous call's `entry_date`; the ordering guard against silent mis-allocation. */
  let lastEntryDate: string | null = null
  /** True while a `split()` is in flight; makes the read-modify-write state single-flight. */
  let inFlight = false

  async function splitOnce(
    subject: CoverageSubject,
    date: string,
    cover: OvertimeCoverageReader,
  ): Promise<AuthorisationSplitShape> {
    const overtimeSeconds = subject.overtime.seconds
    assertSeconds('subject.overtime.seconds', overtimeSeconds)
    assertCivilDate('subject.entry_date', subject.entry_date)
    assertCivilDate('date', date)

    if (lastEntryDate !== null && subject.entry_date < lastEntryDate) {
      throw new AuthorisationSplitViolation(
        `authorisation split: the subject's entry_date ${subject.entry_date} precedes the ` +
          `previous call's ${lastEntryDate}. Ceilings and the period free threshold are ` +
          `consumed in entry-date order (spec §2.4); a non-monotonic call would silently ` +
          `spend the wrong authorisation's capacity. Feed one service instance in order.`,
      )
    }

    const coverage = await cover.cover(subject, date)
    assertCoverage(coverage, overtimeSeconds)

    let split: AuthorisationSplitShape
    let consumedAuthorizationId: string | null = null
    let consumedAuthorizationSeconds = 0
    let thresholdPeriodKey: string | null = null

    if (coverage.reason === 'pre_gate_date') {
      // PD-13: the parallel-run months and everything before the gate are exempt — but
      // the exemption SAYS SO, so a reconciliation can tell it from a control skipped.
      split = {
        authorisedSeconds: overtimeSeconds,
        unauthorisedSeconds: 0,
        policy: coverage.policy,
        policyNote: 'gate_off_before_effective_date',
        authorisationId: null,
      }
    } else if (coverage.reason === 'department_not_required') {
      // Third meeting §1.2's per-department toggle — a reported configuration choice,
      // never a silent one (spec §2.4).
      split = {
        authorisedSeconds: overtimeSeconds,
        unauthorisedSeconds: 0,
        policy: coverage.policy,
        policyNote: 'department_not_required',
        authorisationId: null,
      }
    } else if (coverage.reason === 'contract_not_eligible') {
      // BR-21: the hours are recorded and grant NO premium. Continuity is preserved
      // as 0 / overtime so the runner can see the full amount and skip the queue item.
      split = {
        authorisedSeconds: 0,
        unauthorisedSeconds: overtimeSeconds,
        policy: coverage.policy,
        policyNote: 'contract_not_eligible',
        authorisationId: null,
      }
    } else if (coverage.policy === 'required_above_threshold') {
      const threshold = coverage.threshold
      if (threshold === null) {
        throw new AuthorisationSplitViolation(
          'authorisation split: policy required_above_threshold resolved without a threshold',
        )
      }

      // The free allowance is per EMPLOYMENT CONTRACT and per CALENDAR PERIOD; the
      // period is the entry date's own month, the unit the threshold rule names.
      thresholdPeriodKey = `${subject.employment_contract_id}|${periodOf(subject.entry_date)}`
      const priorPeriodOvertime = periodOvertimeByContractPeriod.get(thresholdPeriodKey) ?? 0
      const freeRemaining = Math.max(threshold.seconds - priorPeriodOvertime, 0)
      const freePart = Math.min(overtimeSeconds, freeRemaining)
      const excess = overtimeSeconds - freePart

      // The cumulative-crossing case: the record is individually at/below the
      // threshold (so the first call was `below_threshold` and never searched), but the
      // period has already spent the free allowance, leaving an excess that must be
      // tested against a live authorisation. One READ-ONLY discovery call, on a
      // synthetic subject strictly ABOVE the threshold, makes the unchanged reader run
      // its own search. Only its id + remaining are used.
      let authorisationId = coverage.authorization_id
      let remaining = coverage.remaining
      if (excess > 0 && authorisationId === null && coverage.reason === 'below_threshold') {
        const syntheticOvertimeSeconds = threshold.seconds + excess
        assertSeconds('threshold.seconds + excess', syntheticOvertimeSeconds)
        const discovery = await cover.cover(
          { ...subject, overtime: { seconds: syntheticOvertimeSeconds } },
          date,
        )
        assertDiscovery(discovery, threshold.seconds, syntheticOvertimeSeconds)
        authorisationId = discovery.authorization_id
        remaining = discovery.remaining
      }

      let coveredExcess = 0
      if (excess > 0 && authorisationId !== null) {
        if (remaining === null) {
          // Uncapped: the whole excess is covered and nothing finite is accumulated.
          coveredExcess = excess
        } else {
          const alreadyConsumed = consumedByAuthorization.get(authorisationId) ?? 0
          const available = Math.max(remaining.seconds - alreadyConsumed, 0)
          coveredExcess = Math.min(excess, available)
        }
      }

      const authorisedSeconds = freePart + coveredExcess
      const unauthorisedSeconds = overtimeSeconds - authorisedSeconds
      const note: AuthorisationPolicyNote =
        excess === 0
          ? 'below_threshold'
          : authorisationId === null
            ? 'no_authorisation'
            : coveredExcess < excess
              ? 'ceiling_exhausted'
              : 'authorised'

      split = {
        authorisedSeconds,
        unauthorisedSeconds,
        policy: coverage.policy,
        policyNote: note === 'authorised' ? null : note,
        authorisationId,
      }

      if (authorisationId !== null && remaining !== null && coveredExcess > 0) {
        consumedAuthorizationId = authorisationId
        consumedAuthorizationSeconds = coveredExcess
      }
    } else {
      // policy === 'required' (the default): a live cover authorises; no cover does not.
      const authorisationId = coverage.authorization_id
      if (authorisationId === null) {
        split = {
          authorisedSeconds: 0,
          unauthorisedSeconds: overtimeSeconds,
          policy: coverage.policy,
          policyNote: 'no_authorisation',
          authorisationId: null,
        }
      } else if (coverage.remaining === null) {
        split = {
          authorisedSeconds: overtimeSeconds,
          unauthorisedSeconds: 0,
          policy: coverage.policy,
          policyNote: null,
          authorisationId,
        }
      } else {
        const alreadyConsumed = consumedByAuthorization.get(authorisationId) ?? 0
        const available = Math.max(coverage.remaining.seconds - alreadyConsumed, 0)
        const authorisedSeconds = Math.min(overtimeSeconds, available)
        const unauthorisedSeconds = overtimeSeconds - authorisedSeconds

        split = {
          authorisedSeconds,
          unauthorisedSeconds,
          policy: coverage.policy,
          policyNote: authorisedSeconds === overtimeSeconds ? null : 'ceiling_exhausted',
          authorisationId,
        }

        if (authorisedSeconds > 0) {
          consumedAuthorizationId = authorisationId
          consumedAuthorizationSeconds = authorisedSeconds
        }
      }
    }

    // Validate every derived accumulator BEFORE writing either, so a failed call leaves
    // the instance's consumption state exactly as it was — and never stores a value past
    // the safe-integer range.
    let nextPeriodOvertime: number | null = null
    if (thresholdPeriodKey !== null) {
      nextPeriodOvertime = (periodOvertimeByContractPeriod.get(thresholdPeriodKey) ?? 0) + overtimeSeconds
      assertSeconds('accumulated period overtime', nextPeriodOvertime)
    }
    let nextAuthorizationConsumption: number | null = null
    if (consumedAuthorizationId !== null) {
      nextAuthorizationConsumption =
        (consumedByAuthorization.get(consumedAuthorizationId) ?? 0) + consumedAuthorizationSeconds
      assertSeconds('accumulated authorization consumption', nextAuthorizationConsumption)
    }

    if (thresholdPeriodKey !== null && nextPeriodOvertime !== null) {
      periodOvertimeByContractPeriod.set(thresholdPeriodKey, nextPeriodOvertime)
    }
    if (consumedAuthorizationId !== null && nextAuthorizationConsumption !== null) {
      consumedByAuthorization.set(consumedAuthorizationId, nextAuthorizationConsumption)
    }
    lastEntryDate = subject.entry_date

    return split
  }

  return {
    async split(
      subject: CoverageSubject,
      date: string,
      cover: OvertimeCoverageReader,
    ): Promise<AuthorisationSplitShape> {
      // Single-flight: the accumulators are read-modify-write across the reader awaits,
      // so an overlapping call could both observe zero prior consumption and spend the
      // same finite ceiling twice. Set BEFORE the first await, cleared in `finally`.
      if (inFlight) {
        throw new AuthorisationSplitViolation(
          'authorisation split: a split() call is already in flight on this service ' +
            'instance. Ceiling and period-threshold consumption are per-instance state, so ' +
            'concurrent or re-entrant calls could both observe zero prior consumption and ' +
            'over-authorise the same finite ceiling (spec §2.4). Await the previous call, ' +
            'then retry in entry-date order.',
        )
      }
      inFlight = true
      try {
        return await splitOnce(subject, date, cover)
      } finally {
        inFlight = false
      }
    },
  }
}

/** The calendar period a threshold allowance is keyed by: the entry date's `YYYY-MM`. */
function periodOf(entryDate: string): string {
  return entryDate.slice(0, 7)
}

/**
 * The reader's response must partition the overtime it was handed (spec §2.4's
 * continuity), every duration must be a non-negative integer of seconds, and a finite
 * ceiling must be a non-negative integer. A corrupt response is a defect and THROWS
 * rather than being normalised into a plausible number.
 */
function assertCoverage(coverage: OvertimeCoverage, overtimeSeconds: number): void {
  assertSeconds('coverage.covered.seconds', coverage.covered.seconds)
  assertSeconds('coverage.uncovered.seconds', coverage.uncovered.seconds)

  const sum = coverage.covered.seconds + coverage.uncovered.seconds
  if (sum !== overtimeSeconds) {
    throw new AuthorisationSplitViolation(
      `authorisation split: the reader reported covered ${coverage.covered.seconds} + ` +
        `uncovered ${coverage.uncovered.seconds} = ${sum} for an overtime of ${overtimeSeconds}s. ` +
        `The response must partition the subject it was passed (spec §2.4).`,
    )
  }

  if (coverage.remaining !== null) {
    assertSeconds('coverage.remaining.seconds', coverage.remaining.seconds)
  }

  if (coverage.policy === 'required_above_threshold') {
    if (coverage.threshold === null) {
      throw new AuthorisationSplitViolation(
        'authorisation split: policy required_above_threshold carried no threshold',
      )
    }
    assertSeconds('coverage.threshold.seconds', coverage.threshold.seconds)
  }
}

/**
 * The cumulative-crossing discovery response, validated against the SYNTHETIC overtime it
 * was handed (spec §2.4, PD-189). It must partition that overtime, resolve the SAME
 * `required_above_threshold` policy and the SAME threshold, and must not have short-
 * circuited the search (an exemption or a `below_threshold` for an overtime strictly
 * above the threshold is inconsistent). Anything else is a defect and throws, leaving the
 * instance's accumulators untouched because this runs before any mutation.
 */
function assertDiscovery(
  discovery: OvertimeCoverage,
  expectedThresholdSeconds: number,
  syntheticOvertimeSeconds: number,
): void {
  assertCoverage(discovery, syntheticOvertimeSeconds)

  if (discovery.policy !== 'required_above_threshold') {
    throw new AuthorisationSplitViolation(
      `authorisation split: the threshold discovery call resolved policy ${discovery.policy} ` +
        `instead of required_above_threshold for an overtime strictly above the threshold ` +
        `(spec §2.4).`,
    )
  }

  if (discovery.threshold === null || discovery.threshold.seconds !== expectedThresholdSeconds) {
    throw new AuthorisationSplitViolation(
      `authorisation split: the threshold discovery call resolved a different threshold ` +
        `(${discovery.threshold?.seconds ?? 'none'} vs ${expectedThresholdSeconds}s) for the ` +
        `same record and date (spec §2.4).`,
    )
  }

  if (
    discovery.reason === 'pre_gate_date' ||
    discovery.reason === 'department_not_required' ||
    discovery.reason === 'contract_not_eligible' ||
    discovery.reason === 'below_threshold'
  ) {
    throw new AuthorisationSplitViolation(
      `authorisation split: the threshold discovery call returned ${discovery.reason} for an ` +
        `overtime of ${syntheticOvertimeSeconds}s strictly above the threshold — an ` +
        `inconsistent response (spec §2.4).`,
    )
  }
}

/** Every duration is a non-negative integer number of seconds (CONVENTIONS §3). */
function assertSeconds(name: string, value: number): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new AuthorisationSplitViolation(
      `authorisation split: ${name} is ${value} — every duration must be a non-negative ` +
        `integer number of seconds (CONVENTIONS §3).`,
    )
  }
}

/** The gate and the reader's period comparison are lexicographic, so the shape matters. */
function assertCivilDate(name: string, value: string): void {
  if (typeof value !== 'string' || !CIVIL_DATE.test(value)) {
    throw new AuthorisationSplitViolation(
      `authorisation split: ${name} must be an ISO civil date (YYYY-MM-DD), got ${String(value)}.`,
    )
  }
}
