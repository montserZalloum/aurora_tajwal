import { createHash } from 'node:crypto'

/**
 * P4-T09 — the classification input hash (spec §2.9 idempotency).
 *
 * `day_classification.input_hash` is the verdict on whether a re-run has anything to
 * do: «`input_hash` covers every §2.1 input plus the resolved rule ids. Equal hash ⇒
 * no write, no new trace, counted as `unchanged`» (spec §2.9). The hash is therefore
 * the exact set of facts classification actually reads — the record's own day facts,
 * the roster cover and its source row, the standard-day parameter and its application,
 * the resolved winners of all seven rule kinds, and the authorisation/midnight outcomes
 * the passes produced.
 *
 * CANONICAL BY CONSTRUCTION. The material is projected to a fixed key ORDER and every
 * numeric field is an integer number of seconds; the hash is SHA-256 over that JSON,
 * so two equal inputs always produce one digest regardless of object key insertion
 * order (CONVENTIONS §3: durations are integer seconds, and nothing here rounds).
 *
 * NO MONEY, NO CLOCK. The hash never includes `computed_at`, the trace id or the run
 * id: those are outputs of the write, not inputs to it, and folding them in would make
 * every re-run look changed. It carries ratio strings from `resolved_multipliers` only
 * as opaque values through the rule ids they name.
 */

/** The exact §2.1 inputs plus the resolved winning rule ids the hash is taken over. */
export type ClassificationInputHashMaterial = {
  attendanceRecordId: string
  entryDate: string
  /** `attendance_record.payable_seconds` — already rounded at station D (DD-16). */
  actualSeconds: number
  sourceFlag: string
  status: string
  /** `attendance_record.out_of_roster` (generated, 0301). */
  outOfRoster: boolean
  /** Punch/manual instants when the record has them; null on a totals-only site. */
  inAt: string | null
  outAt: string | null
  /** Every current pair interval, including gaps and an open pair's null OUT. */
  punchIntervals: readonly { inAt: string; outAt: string | null }[]
  /** The resolved roster cover (PD-349) and the phase-2 row it came from. */
  roster: { kind: string; seconds: number } | null
  rosterSource: { kind: string; id: string } | null
  standardDaySeconds: number | null
  standardDayApplied: boolean
  /** `client_holiday_recognition` already applied for THIS contract (FR-FRI-11, §2.1). */
  recognisedPublicHoliday: boolean
  /** The winning `classification_source` key (`roster_comparison` in this phase). */
  classificationSource: string
  midnightSplitApplied: boolean
  midnightSplitSource: string | null
  /** The winner of every one of the seven kinds the runner resolves (spec §2.1, §2.10). */
  resolvedRuleIds: Readonly<Record<string, string>>
  ruleSetId: string
  ruleSetVersion: number
  /** Version of the classifier implementation that produced these buckets. */
  classifierVersion: number
  /** The third pass's split, so a changed cover rewrites the day. */
  authorisedSeconds: number
  unauthorisedSeconds: number
  authorisationId: string | null
}

/** The seven rule kinds whose winners are part of the input (spec §2.10's order). */
const HASH_RULE_KINDS = [
  'classification_source',
  'midnight_ph',
  'ot_authorization',
  'ot_rule',
  'rest_day_multiplier',
  'ph_multiplier',
  'qualifying_day',
] as const

/**
 * The hash of one contract-day's classification input. Fixed key order, integers and
 * strings only — a value that changes the buckets (or the rule that produced them)
 * changes the digest; a value that only describes the write (run, trace, timestamp)
 * is deliberately absent.
 */
export function classificationInputHash(material: ClassificationInputHashMaterial): string {
  const rules = HASH_RULE_KINDS.map((kind) => {
    const id = material.resolvedRuleIds[kind]
    if (typeof id !== 'string' || id.length === 0) {
      throw new Error(
        `input-hash: no resolved ${kind} rule id — every §2.1 rule kind must have a ` +
          'winner before a hash can be taken (spec §2.9)',
      )
    }
    return [kind, id] as const
  })

  const canonical = JSON.stringify({
    attendance_record_id: material.attendanceRecordId,
    entry_date: material.entryDate,
    actual_seconds: integer(material.actualSeconds, 'actualSeconds'),
    source_flag: material.sourceFlag,
    status: material.status,
    out_of_roster: material.outOfRoster,
    in_at: material.inAt,
    out_at: material.outAt,
    punch_intervals: material.punchIntervals.map((interval) => ({
      in_at: interval.inAt,
      out_at: interval.outAt,
    })),
    roster:
      material.roster === null
        ? null
        : { kind: material.roster.kind, seconds: integer(material.roster.seconds, 'roster.seconds') },
    roster_source: material.rosterSource,
    standard_day_seconds:
      material.standardDaySeconds === null
        ? null
        : integer(material.standardDaySeconds, 'standardDaySeconds'),
    standard_day_applied: material.standardDayApplied,
    recognised_public_holiday: material.recognisedPublicHoliday,
    classification_source: material.classificationSource,
    midnight_split_applied: material.midnightSplitApplied,
    midnight_split_source: material.midnightSplitSource,
    rules: Object.fromEntries(rules),
    rule_set_id: material.ruleSetId,
    rule_set_version: integer(material.ruleSetVersion, 'ruleSetVersion'),
    classifier_version: integer(material.classifierVersion, 'classifierVersion'),
    authorised_seconds: integer(material.authorisedSeconds, 'authorisedSeconds'),
    unauthorised_seconds: integer(material.unauthorisedSeconds, 'unauthorisedSeconds'),
    authorisation_id: material.authorisationId,
  })

  return createHash('sha256').update(canonical).digest('hex')
}

/** Durations are non-negative safe integers (CONVENTIONS §3); a float is a defect. */
function integer(value: number, name: string): number {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new Error(
      `input-hash: ${name} is ${value} — every duration must be a non-negative safe ` +
        'integer number of seconds (CONVENTIONS §3)',
    )
  }
  return value
}
