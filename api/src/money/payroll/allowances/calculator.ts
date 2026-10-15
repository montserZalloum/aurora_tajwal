import { Decimal } from 'decimal.js'
import {
  Dec,
  allowanceProrationParameters,
  type DecimalValue,
  type ResolutionTraceStep,
} from '@tajwal/contracts'
import { contractSubject } from '../../../kernel/identity/index.js'
import { createResolver } from '../../../kernel/rules/index.js'
import { fixedPayExemptVerdict } from '../../../operations/attendance/index.js'
import type { WriteContext } from '../../../platform/db/repository.js'
import type { AllowanceCalculator, EvaluatedLine } from '../index.js'
import { toPayslipLine } from '../templates/line-builder.js'
import { countPatternAndWorked, loadContract, periodBounds, queryable } from './support.js'

/**
 * P5-T09 — the allowance calculator (spec §2.8, PRD §5.5.5, FR-PAY-1, BR-11).
 *
 * WHAT IT PRICES. One `contract_allowance` row (0513, PD-371) per (contract, type)
 * window, by its `scope`:
 *
 *   general  amount × (days with a positive worked figure ÷ the contract's pattern work
 *                     days) — DD-14's shipped pair (denominator `pattern_days`, numerator
 *                     `worked_days`), `unconfirmed`, the corpus cell tagged `xfail`.
 *   personal amount — never prorated (PRD §5.5.5: «personal_allowance = amount»). The
 *            line's `quantity` is NULL: a flat grant carries no ratio, and the personal
 *            gate spec pins that (personal-allowance-never-prorated.spec.ts:89).
 *   purpose  amount — §2.8 «per definition». This phase treats a purpose-named allowance
 *            exactly as a personal one (a flat amount); the definition-driven proration
 *            is configuration the corpus does not evidence yet.
 *   bonus    amount — a reasoned grant; 0513's `contract_allowance_bonus_is_reasoned`
 *            makes the row's `reason_code_id` mandatory.
 *
 * THE RATIO (spec §2.8, DD-14). `rounding_dp` (2) is applied to the line's QUANTITY ratio
 * through truncation (`ROUND_DOWN`), never `round` and never the money function. The
 * MONEY is `amount × ratio` at full precision — the spec's own 150 × 25/26 = 144.2307
 * proves the ratio is NOT cut before multiplying; T06's line builder cuts the amount
 * once at 4 dp (INV-6's first site). No truncation call lives in this file (INV-6).
 *
 * SPLIT FIGURES (G-58). A window an amendment split is one figure priced in parts (PD-594);
 * the last part is the whole figure less what the earlier parts store, so the parts' stored
 * amounts sum to the figure cut once (`splitCarry`). Still no truncation call in this file:
 * the earlier parts' stored amounts are read through the line builder, INV-6's own site.
 *
 * DD-10 CAP. The general ratio is capped at the resolved `cap_percent` (100 %); an amount
 * above the cap needs a reasoned override, which is T16's path and not this calculator's.
 * A capped ratio is applied; `EvaluatedLine` carries no trace field, so — unlike the
 * §2.8 sketch — there is nowhere on the returned line to report `capped: true`. Recorded
 * as an open point in the handoff.
 *
 * DD-4. Allowances are NOT in the OT base. This calculator returns allowance/bonus lines
 * only and never reads or touches a premium line.
 *
 * RESOLUTION. `allowance_proration` is resolved against the contract's subject. When T05's
 * run is in play it owns a rule-set snapshot (`createSnapshotResolver`, PD-377) and the
 * run should hand this calculator the winner; the fixed `AllowanceCalculator` signature
 * carries no resolver, so until that seam is added the ACTIVE system set is resolved here
 * (`createResolver()`), exactly as a run without a snapshot would.
 */
export function createAllowanceCalculator(): AllowanceCalculator {
  return {
    async compute(
      input: {
        employmentContractId: string
        personId: string
        periodRef: string
        resolved?: { ruleId: string; parameters: Record<string, unknown> }
        dailyWage?: boolean
        /** PD-673 §12.2 item 4 — present only for a fixed-pay exempt contract. */
        fixedPayExempt?: boolean
        unpaidLeaveDates?: readonly string[]
      },
      _ctx: WriteContext,
    ): Promise<EvaluatedLine[]> {
      const q = queryable()
      const contract = await loadContract(q, input.employmentContractId)
      if (!contract) {
        throw new Error(
          `allowance calculator: employment_contract ${input.employmentContractId} does not exist`,
        )
      }

      const { from, to } = periodBounds(input.periodRef)
      // The shared runtime builder (`kernel/identity`'s `contractSubject`): client,
      // commercial contract and tags included, as the completeness check projects them.
      const subject = await contractSubject(q, { employmentContractId: input.employmentContractId, date: to })
      if (!subject) {
        throw new Error(`allowance calculator: no targeting subject for ${input.employmentContractId}`)
      }
      // PD-377: the run resolves through its snapshot and hands the winner in; the unit
      // form (the calculator specs, the P-7 preview) resolves against the active set.
      const resolution = input.resolved
        ? { rule: { id: input.resolved.ruleId }, parameters: input.resolved.parameters }
        : await createResolver().resolve('allowance_proration', subject, to)
      const parameters = allowanceProrationParameters.parse(resolution.parameters)
      if (parameters.enabled === false) return []

      const capRatio = new Dec(parameters.cap_percent).div(100)
      const { own: rows, all } = await liveWindows(q, contract.id, contract.personId, from, to)

      const lines: EvaluatedLine[] = []
      for (const row of rows) {
        const amount = new Dec(row.amount)
        // E2E-R02-021: a window the amendment (contract or allowance) SPLIT is one figure
        // priced in parts. `segments` is this row plus every contiguous same-scope window of
        // the chain that touches the month; a lone window is its own group and prices as
        // it always did.
        const segments = segmentsOf(row, all)
        const split = segments.length > 1
        if (row.scope === 'general') {
          const own = await countPatternAndWorked(
            q,
            row.contractId,
            row.windowFrom,
            row.windowTo,
            input.fixedPayExempt
              ? { unpaidLeaveDates: input.unpaidLeaveDates ?? [] }
              : undefined,
            input.dailyWage ?? false,
          )
          let patternDays = own.patternDays
          const workedBySegment = new Map<string, number>([[row.id, own.workedDays]])
          if (split) {
            patternDays = 0
            for (const segment of segments) {
              if (segment.id === row.id) {
                patternDays += own.patternDays
                continue
              }
              const counted = await countPatternAndWorked(
                q,
                segment.contractId,
                segment.windowFrom,
                segment.windowTo,
                undefined,
                input.dailyWage ?? false,
              )
              patternDays += counted.patternDays
              workedBySegment.set(segment.id, counted.workedDays)
            }
          }
          const ratioOf = (workedDays: number) => {
            const exact = patternDays === 0 ? new Dec(0) : new Dec(workedDays).div(patternDays)
            return exact.greaterThan(capRatio) ? capRatio : exact
          }
          const ratio = ratioOf(own.workedDays)
          const exactAmount = amount.mul(ratio)
          // G-58: the segment that closes a split is the whole figure less the earlier parts' stored amounts.
          const capDays = capRatio.mul(patternDays)
          const carry = split
            ? await splitCarry(row, segments, {
                ownExempt: input.fixedPayExempt === true,
                periodEnd: to,
                partExact: (segment) => new Dec(segment.amount).mul(ratioOf(workedBySegment.get(segment.id) ?? 0)),
                // ONE division over the whole split: Σ amount × min(worked, cap × pattern) ÷ pattern.
                total: () =>
                  patternDays === 0
                    ? new Dec(0)
                    : segments
                        .reduce((sum, segment) => {
                          const worked = new Dec(workedBySegment.get(segment.id) ?? 0)
                          return sum.add(new Dec(segment.amount).mul(Dec.min(worked, capDays)))
                        }, new Dec(0))
                        .div(patternDays),
              })
            : null
          lines.push({
            lineType: 'allowance_general',
            hourClass: null,
            quantitySeconds: null,
            quantity: ratio
              .toDecimalPlaces(parameters.rounding_dp, Decimal.ROUND_DOWN)
              .toString(),
            unitRate: amount.toString(),
            exactAmount: (carry?.exact ?? exactAmount).toString(),
            ruleId: resolution.rule.id,
            sequence: lines.length + 1,
            trace: [
              { kind: 'input', label: 'allowance_window', value: `${row.windowFrom}..${row.windowTo}`, from: `contract_allowance#${row.id}` },
              { kind: 'input', label: 'worked_days', value: String(own.workedDays), from: input.fixedPayExempt ? `entitled days from day state for ${row.windowFrom}..${row.windowTo} (PD-673 §12.2 item 4)` : `day_classification for ${row.windowFrom}..${row.windowTo}` },
              { kind: 'parameter', label: 'pattern_days', value: String(patternDays), from: 'allowance_proration: contiguous allowance windows' },
              { kind: 'parameter', label: 'cap_percent', value: parameters.cap_percent, from: `allowance_proration#${resolution.rule.id}` },
              { kind: 'formula', label: 'allowance_share', expr: patternDays === 0 ? `${amount} * 0 (no pattern days)` : `${amount} * min(${own.workedDays}/${patternDays}, ${parameters.cap_percent}/100)`, value: amount.mul(ratio).toString(), from: 'PD-594: general allowance uses worked days over combined pattern days with the resolved cap', unit: 'money' },
              ...carryTrace(carry),
            ],
          })
          continue
        }
        const lineType =
          row.scope === 'personal'
            ? 'allowance_personal'
            : row.scope === 'purpose'
              ? 'allowance_purpose'
              : 'bonus'
        // A flat allowance is never prorated by attendance — but the ONE figure a split
        // window carries is shared between its parts by the calendar days each covers.
        const segmentDays = segments.reduce((sum, segment) => sum + calendarDays(segment), 0)
        const share = split ? new Dec(calendarDays(row)).div(segmentDays) : null
        const flatExact = share === null ? amount : amount.mul(share)
        const carry = split
          ? await splitCarry(row, segments, {
              ownExempt: input.fixedPayExempt === true,
              periodEnd: to,
              partExact: (segment) => new Dec(segment.amount).mul(new Dec(calendarDays(segment)).div(segmentDays)),
              total: () =>
                segments
                  .reduce((sum, segment) => sum.add(new Dec(segment.amount).mul(calendarDays(segment))), new Dec(0))
                  .div(segmentDays),
            })
          : null
        lines.push({
          lineType,
          hourClass: null,
          quantitySeconds: null,
          quantity:
            share === null
              ? null
              : share.toDecimalPlaces(parameters.rounding_dp, Decimal.ROUND_DOWN).toString(),
          unitRate: amount.toString(),
          exactAmount: (carry?.exact ?? flatExact).toString(),
          ruleId: resolution.rule.id,
          sequence: lines.length + 1,
          trace: [
            { kind: 'input', label: 'allowance_window', value: `${row.windowFrom}..${row.windowTo}`, from: `contract_allowance#${row.id}` },
            { kind: 'input', label: 'allowance_amount', value: amount.toString(), from: `contract_allowance#${row.id}`, unit: 'money' },
            ...(share === null ? [] : [
              { kind: 'parameter' as const, label: 'calendar_days', value: String(calendarDays(row)), from: 'PD-594: days covered by this allowance segment' },
              { kind: 'parameter' as const, label: 'segment_days', value: String(segments.reduce((sum, segment) => sum + calendarDays(segment), 0)), from: 'PD-594: calendar days across contiguous allowance segments' },
            ]),
            { kind: 'formula', label: 'allowance_share', expr: share === null ? `${amount}` : `${amount} * ${calendarDays(row)}/${segments.reduce((sum, segment) => sum + calendarDays(segment), 0)}`, value: share === null ? amount.toString() : amount.mul(share).toString(), from: 'PD-594: flat allowance or calendar-day share', unit: 'money' },
            ...carryTrace(carry),
          ],
        })
      }
      return lines
    },
  }
}

/**
 * G-58 — ONE figure, ONE 4-dp cut. PD-594 prices a split allowance (an amendment, or an E-3
 * allowance amendment inside the month) as segments of one figure, but each segment is its
 * own `payslip_line`, and INV-6's first site cuts every line to 4 dp. Cut part by part, the
 * figure lost up to 0.0001 per part: 25 × 1/26 + 25 × 25/26 stored 0.9615 + 24.0384 =
 * 24.9999, and `TRUNC(net, 2)` then paid the person 0.01 short (Cementra Other C01: 486.24
 * against the workbook's 486.25). The same month unsplit stores 25.0000.
 *
 * The cut stays where INV-6 puts it — every line, through the line builder, and nowhere
 * else. What changes is the LAST segment of the split (by window start): its exact amount is
 * the split's whole figure, priced with ONE division as BR-7 prices a monthly salary (a sum
 * of per-part quotients, each cut toward zero at 40 digits, lands a hair under 25 and would
 * cut to 24.9999 again), less what the earlier segments' lines store. The stored parts then
 * sum to the whole figure cut once. An earlier segment prices exactly as before; a lone
 * window is not touched.
 *
 * A general (attendance-ratio) part on a fixed-pay exempt contract counts entitled days from
 * its own unpaid leave (PD-673 §12.2 item 4), which this calculator cannot see for another
 * contract; such a group keeps the per-part cut rather than guess.
 */
async function splitCarry(
  row: AllowanceWindow,
  segments: readonly AllowanceWindow[],
  pricing: {
    ownExempt: boolean
    periodEnd: string
    /** A segment's own line's exact amount, by the same expression its own line uses. */
    partExact: (segment: AllowanceWindow) => DecimalValue
    /** The whole split figure, at full precision, with one division. */
    total: () => DecimalValue
  },
): Promise<{ exact: DecimalValue; ownExact: DecimalValue; parts: number } | null> {
  const ordered = [...segments].sort(
    (a, b) => a.windowFrom.localeCompare(b.windowFrom) || a.validFrom.localeCompare(b.validFrom) || a.id.localeCompare(b.id),
  )
  if (ordered.at(-1)?.id !== row.id) return null
  const earlier = ordered.slice(0, -1)
  if (row.scope === 'general') {
    if (pricing.ownExempt) return null
    for (const segment of earlier) {
      if (segment.contractId === row.contractId) continue
      if ((await fixedPayExemptVerdict(segment.contractId, pricing.periodEnd)).exempt) return null
    }
  }
  let storedEarlier: DecimalValue = new Dec(0)
  for (const segment of earlier) {
    const stored = toPayslipLine({
      lineType: row.scope,
      hourClass: null,
      quantitySeconds: null,
      quantity: null,
      unitRate: null,
      exactAmount: pricing.partExact(segment).toString(),
      ruleId: null,
      sequence: 1,
    })
    storedEarlier = storedEarlier.add(stored.amount)
  }
  const ownExact = pricing.partExact(row)
  return { exact: pricing.total().sub(storedEarlier), ownExact, parts: earlier.length }
}

function carryTrace(
  carry: { exact: DecimalValue; ownExact: DecimalValue; parts: number } | null,
): ResolutionTraceStep[] {
  if (carry === null) return []
  return [
    {
      kind: 'formula',
      label: 'split_truncation_carry',
      expr: `${carry.ownExact.toString()} + ${carry.exact.sub(carry.ownExact).toString()}`,
      value: carry.exact.toString(),
      from: `G-58: the last of ${carry.parts + 1} split segments is the whole figure less the earlier segments' stored amounts, so the split is cut to 4 dp once`,
      unit: 'money',
    },
  ]
}

type AllowanceWindow = {
  id: string
  contractId: string
  supersedesContractId: string | null
  scope: 'general' | 'personal' | 'purpose' | 'bonus'
  amount: string
  validFrom: string
  validTo: string | null
  /** The window clipped to the month AND to the days its contract is live. */
  windowFrom: string
  windowTo: string
}

/**
 * The allowance windows that touch `[from, to]`, each clipped to the month and to the days
 * its contract is live. `own` is the priced contract's; `all` is every window of the same
 * PERSON, which `segmentsOf` walks to find the parts of a split window.
 */
async function liveWindows(
  q: ReturnType<typeof queryable>,
  contractId: string,
  personId: string,
  from: string,
  to: string,
): Promise<{ own: AllowanceWindow[]; all: AllowanceWindow[] }> {
  const { rows } = await q.query<{
    id: string
    contract_id: string
    supersedes_contract_id: string | null
    scope: AllowanceWindow['scope']
    amount: string
    valid_from: string
    valid_to: string | null
    window_from: string
    window_to: string
  }>(
    `SELECT a.id, a.employment_contract_id AS contract_id, c.supersedes_contract_id, a.scope,
            a.amount::text AS amount, a.valid_from::text AS valid_from, a.valid_to::text AS valid_to,
            GREATEST(a.valid_from, c.effective_from, $2::date)::text AS window_from,
            LEAST(COALESCE(a.valid_to - 1, $3::date),
                  COALESCE(c.effective_to - 1, $3::date), $3::date)::text AS window_to
       FROM contract_allowance a
       JOIN employment_contract c ON c.id = a.employment_contract_id
      WHERE c.person_id = $1
        AND a.voided_at IS NULL
        AND a.valid_from <= $3::date
        AND (a.valid_to IS NULL OR a.valid_to > $2::date)
      ORDER BY a.valid_from, a.id`,
    [personId, from, to],
  )
  const all = rows
    .map((row) => ({
      id: row.id,
      contractId: row.contract_id,
      supersedesContractId: row.supersedes_contract_id,
      scope: row.scope,
      amount: row.amount,
      validFrom: row.valid_from,
      validTo: row.valid_to,
      windowFrom: row.window_from,
      windowTo: row.window_to,
    }))
    .filter((row) => row.windowFrom <= row.windowTo)
  return { own: all.filter((row) => row.contractId === contractId), all }
}

function calendarDays(window: Pick<AllowanceWindow, 'windowFrom' | 'windowTo'>): number {
  // These database DATE strings are exact UTC midnights, so direct division is an integer day count.
  const from = Date.parse(`${window.windowFrom}T00:00:00Z`)
  const to = Date.parse(`${window.windowTo}T00:00:00Z`)
  return (to - from) / 86_400_000 + 1
}

/**
 * The segments of one split allowance: `row` plus every window that is contiguous with it
 * (`valid_to` of one = `valid_from` of the next — the shape both `amend()` and E-3's
 * allowance amendment write), of the SAME scope, on the same contract or on one linked by
 * `supersedes_contract_id`. Transitive, so a month with two amendments groups all three
 * parts. Two concurrent contracts (no supersedes link) never merge: each keeps its own
 * allowance in full.
 */
function segmentsOf(row: AllowanceWindow, all: readonly AllowanceWindow[]): AllowanceWindow[] {
  const linked = (a: AllowanceWindow, b: AllowanceWindow): boolean =>
    a.scope === b.scope &&
    (a.contractId === b.contractId ||
      a.supersedesContractId === b.contractId ||
      b.supersedesContractId === a.contractId) &&
    ((a.validTo !== null && a.validTo === b.validFrom) || (b.validTo !== null && b.validTo === a.validFrom))
  const group = new Map<string, AllowanceWindow>([[row.id, row]])
  for (let grew = true; grew; ) {
    grew = false
    for (const candidate of all) {
      if (group.has(candidate.id)) continue
      if ([...group.values()].some((member) => linked(member, candidate))) {
        group.set(candidate.id, candidate)
        grew = true
      }
    }
  }
  return [...group.values()]
}
