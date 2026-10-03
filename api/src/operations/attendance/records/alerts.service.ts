import type {
  GeographicCheckOutcome,
  GeographicEvidenceRecord,
  PersonDayAlert,
  PersonDayAlertKind,
  PersonDayContribution,
  QueueSeverity,
  SourceFlag,
} from '@tajwal/contracts'
import type { AlertsService } from '../index.js'
import { inTransaction, type Tx } from '../../../platform/db/tx.js'
import { raiseQueueItems } from '../cleaning/review-queue-writer.js'
import { legalEntityCodeById, openQueueItemId, queryable, queueItemSlaFor } from './records-support.js'
import { effectiveSegmentPredicateForDay } from '../segments/effective-segments.js'
import { hasFullDayWindowFor } from '../segments/entry-date.js'

/** spec.md:351 — thresholds in seconds, never hard-coded by the client (they ride the
 *  response too, as `threshold_seconds`). */
const OVER_16H_SECONDS = 16 * 3_600
const OVER_24H_SECONDS = 24 * 3_600

type ContributionRow = {
  attendance_record_id: string
  employment_contract_id: string
  department_id: string | null
  department_name_ar: string | null
  site_id: string
  site_name_ar: string
  payable_seconds: number
  in_at: Date | null
  out_at: Date | null
  times_unknown: boolean
}

/**
 * §2.9 — every record of the person on the entry date, every status included (PD-197's
 * `rejected` clause), across every contract — scoped by the CALLER's own `legalEntityId`
 * (M5/F14/F16/PD-231): `person_id` is global (`0103:32`) and `employment_contract` carries
 * its OWN independent `legal_entity_id` with no composite FK to the person's, so one
 * person's records can span entities and an unscoped read would let `rows[0]` decide the
 * ticket's entity — and its SLA — by physical row order. `ORDER BY employment_contract_id`
 * makes the returned set deterministic across re-runs (the conflict key is `(person_id,
 * employment_contract_id, entry_date)`, so this orders one row per contract uniquely) — the
 * `contributions[]` array persisted into `evidence` is read by a human and must not shuffle
 * from one detection to the next. The `LEFT JOIN LATERAL` (M1(a)/F2) and the bare
 * `timestamptz` columns (M1(c)/F17, converted to ISO in JS below) mirror `payable.service.ts`'s
 * own `loadRecord`.
 */
async function contributionsFor(
  tx: Tx,
  personId: string,
  entryDate: string,
  legalEntityId: string,
): Promise<ContributionRow[]> {
  const { rows } = await tx.query<ContributionRow>(
    `SELECT ar.id AS attendance_record_id, ar.employment_contract_id, ar.department_id,
            d.name_ar AS department_name_ar, ar.site_id, s.name_ar AS site_name_ar,
            ar.payable_seconds,
            COALESCE(pp.in_at, ar.manual_in_at) AS in_at,
            COALESCE(pp.out_at, ar.manual_out_at) AS out_at,
            ar.times_unknown
       FROM attendance_record ar
       JOIN site s ON s.id = ar.site_id
       LEFT JOIN department d ON d.id = ar.department_id
       LEFT JOIN LATERAL (
         SELECT MIN(p.in_at) AS in_at, MAX(p.out_at) AS out_at
           FROM punch_pair p
          WHERE p.person_id = ar.person_id AND p.employment_contract_id = ar.employment_contract_id
            AND p.entry_date = ar.entry_date AND ${effectiveSegmentPredicateForDay('p')}
       ) pp ON TRUE
      WHERE ar.person_id = $1 AND ar.entry_date = $2::date AND ar.legal_entity_id = $3
      ORDER BY ar.employment_contract_id`,
    [personId, entryDate, legalEntityId],
  )
  return rows
}

type PersonDayKindSpec = { kind: PersonDayAlertKind; thresholdSeconds: number; severity: QueueSeverity }

async function raiseAndBuild(
  tx: Tx,
  personId: string,
  entryDate: string,
  totalSeconds: number,
  degraded: boolean,
  contributions: readonly PersonDayContribution[],
  legalEntityId: string,
  spec: PersonDayKindSpec,
): Promise<PersonDayAlert> {
  const legalEntityCode = await legalEntityCodeById(tx, legalEntityId)
  const sla = await queueItemSlaFor(tx, legalEntityCode, spec.kind)

  // PD-199's evidence shape, exactly — no type in packages/contracts pins it
  // (`QueueEvidence` is an open bag, `queue.ts:241`).
  const evidence = {
    total_payable_seconds: totalSeconds,
    threshold_seconds: spec.thresholdSeconds,
    degraded_to_day_sum: degraded,
    contributions: contributions.map((c) => ({
      attendance_record_id: c.attendance_record_id,
      employment_contract_id: c.employment_contract_id,
      site_id: c.site_id,
      payable_seconds: c.payable_seconds.seconds,
      in_at: c.in_at,
      out_at: c.out_at,
      times_unknown: c.times_unknown,
    })),
  }

  await raiseQueueItems(
    tx,
    [
      {
        kind: spec.kind,
        subjectRef: { person_id: personId, entry_date: entryDate },
        evidence,
        personId,
        period: entryDate.slice(0, 7),
        legalEntityId,
        severity: spec.severity,
      },
    ],
    () => sla,
  )

  // M6/S20/PD-199's id trap: raiseQueueItems is ON CONFLICT ... DO NOTHING with no
  // RETURNING, so a second call for an already-open item gets no id back from the INSERT —
  // SELECT it, scoped by `legalEntityId` (0302:130-133's partial UNIQUE carries no entity
  // column, so an unscoped re-read can return a FOREIGN entity's row — P3-FIX-08 is the
  // suppression half, a schema change filed separately).
  const itemId = await openQueueItemId(
    tx,
    spec.kind,
    { person_id: personId, entry_date: entryDate },
    legalEntityId,
  )
  if (!itemId) {
    throw new Error(`AlertsService.personDay: raiseQueueItems reported no ${spec.kind} item`)
  }

  return {
    person_id: personId,
    entry_date: entryDate,
    kind: spec.kind,
    severity: spec.severity,
    total_seconds: { seconds: totalSeconds },
    threshold_seconds: { seconds: spec.thresholdSeconds },
    blocks_close: sla.blocksClose,
    degraded_to_day_sum: degraded,
    contributions,
    review_queue_item_id: itemId,
  }
}

async function personDay(
  personId: string,
  entryDate: string,
  legalEntityId: string,
): Promise<readonly PersonDayAlert[]> {
  return inTransaction(async (tx) => {
    const rows = await contributionsFor(tx, personId, entryDate, legalEntityId)
    if (rows.length === 0) return []

    const totalSeconds = rows.reduce((sum, row) => sum + row.payable_seconds, 0)
    // PD-198: degraded when ANY contributing record has no resolvable in_at/out_at —
    // times_unknown, OR both punch_pair_id and manual_in_at are null (which is exactly when
    // the COALESCE above reads NULL) — never merely `times_unknown` alone.
    // PD-240: `false` only when EVERY contributor supplies BOTH instants — an open pair (out_at
    // NULL) degrades the check exactly as a missing in_at does.
    //
    // PD-673 R10 — VERDICT: NO CHANGE. `contributionsFor` already reads its instants through
    // `effectiveSegmentPredicateForDay`, so post-cut-over they come from real IN/OUT segments
    // and `times_unknown` is `false` on every row: the `times_unknown ||` arm is the
    // pre-cut-over shape of what `in_at === null || out_at === null` already says, and both
    // arms now agree. The `rows.length === 0` early return is also right after the cut-over: a
    // day state (absent, leave, rest, holiday, exempt) has no record, so it contributes no
    // seconds and raises nothing — which is correct, because both thresholds here are about an
    // IMPOSSIBLE SPAN of attendance, and a span needs attendance. A day with no attendance is
    // not an over-16h day, and its undecidedness is spoken for by the PD-673 R10 day gap in
    // the payroll and billing gates, not by an alert.
    const degraded = rows.some((row) => row.times_unknown || row.in_at === null || row.out_at === null)

    const contributions: PersonDayContribution[] = rows.map((row) => ({
      attendance_record_id: row.attendance_record_id,
      employment_contract_id: row.employment_contract_id,
      department_id: row.department_id,
      department_name_ar: row.department_name_ar,
      site_id: row.site_id,
      site_name_ar: row.site_name_ar,
      payable_seconds: { seconds: row.payable_seconds },
      in_at: row.in_at ? row.in_at.toISOString() : null,
      out_at: row.out_at ? row.out_at.toISOString() : null,
      times_unknown: row.times_unknown,
    }))

    // PD-165: the two thresholds are INDEPENDENT — both raised at 25 h, never a ladder.
    //
    // §16 (item 4): `over_16h_person_day` is EVIDENCE-ONLY, so it is SUPPRESSED when the
    // roster itself explains the span — a 24-hour shift type or an approved 24-hour coverage
    // exception. Sixteen-plus hours is not an anomaly on a day the person was rostered to work
    // all night; the threshold is looking for an impossible total, and this one is expected.
    // `over_24h_person_day` is NOT suppressed and not relaxed: 24 h is the plan's hard ceiling
    // on a day's segments, whatever the roster says, so that alert is the one that still fires.
    const explainedByRoster = await hasFullDayWindowFor(personId, entryDate)
    const specs: PersonDayKindSpec[] = []
    if (totalSeconds > OVER_16H_SECONDS && !(explainedByRoster && explainedByRoster.hours >= 24)) {
      specs.push({ kind: 'over_16h_person_day', thresholdSeconds: OVER_16H_SECONDS, severity: 'normal' })
    }
    if (totalSeconds > OVER_24H_SECONDS) {
      specs.push({ kind: 'over_24h_person_day', thresholdSeconds: OVER_24H_SECONDS, severity: 'critical' })
    }

    const alerts: PersonDayAlert[] = []
    for (const spec of specs) {
      alerts.push(
        await raiseAndBuild(tx, personId, entryDate, totalSeconds, degraded, contributions, legalEntityId, spec),
      )
    }
    return alerts
  })
}

type GeoRow = {
  attendance_record_id: string
  employment_contract_id: string
  site_id: string
  site_name_ar: string
  in_at: Date | null
  out_at: Date | null
  source_flag: SourceFlag
}

/** Scoped by `legalEntityId`, the same reason `contributionsFor` is (M5/F16). The `LEFT JOIN
 *  LATERAL` and bare-`timestamptz` reads mirror `payable.service.ts`'s own `loadRecord`
 *  (M1(a)/M1(c), applied here per the review — F2/F17 are not unique to one file). */
async function geographicCandidates(
  personId: string,
  entryDate: string,
  legalEntityId: string,
): Promise<GeoRow[]> {
  const { rows } = await queryable().query<GeoRow>(
    `SELECT ar.id AS attendance_record_id, ar.employment_contract_id, ar.site_id,
            s.name_ar AS site_name_ar,
            COALESCE(pp.in_at, ar.manual_in_at) AS in_at,
            COALESCE(pp.out_at, ar.manual_out_at) AS out_at,
            ar.source_flag
       FROM attendance_record ar
       JOIN site s ON s.id = ar.site_id
       LEFT JOIN LATERAL (
         SELECT MIN(p.in_at) AS in_at, MAX(p.out_at) AS out_at
           FROM punch_pair p
          WHERE p.person_id = ar.person_id AND p.employment_contract_id = ar.employment_contract_id
            AND p.entry_date = ar.entry_date AND ${effectiveSegmentPredicateForDay('p')}
       ) pp ON TRUE
      WHERE ar.person_id = $1 AND ar.entry_date = $2::date AND ar.legal_entity_id = $3
      ORDER BY COALESCE(pp.in_at, ar.manual_in_at) ASC NULLS LAST, ar.employment_contract_id`,
    [personId, entryDate, legalEntityId],
  )
  return rows
}

function toEvidenceRecord(row: GeoRow): GeographicEvidenceRecord {
  return {
    attendance_record_id: row.attendance_record_id,
    employment_contract_id: row.employment_contract_id,
    site_id: row.site_id,
    site_name_ar: row.site_name_ar,
    in_at: row.in_at ? row.in_at.toISOString() : null,
    out_at: row.out_at ? row.out_at.toISOString() : null,
    source_flag: row.source_flag,
  }
}

type SiteGeoRow = { id: string; geo_lat: string | null; geo_lng: string | null }

type MatrixRow = {
  site_a_id: string
  site_b_id: string
  site_a_name_ar: string
  site_b_name_ar: string
  minimum_minutes: number
  source: 'computed' | 'edited'
  updated_by: string | null
  updated_at: Date
}

/** One consecutive pair's own verdict — M9/F7/F18's per-pair unit, called once per
 *  neighbouring pair of the day's rows in `in_at` order. Every read inside is scoped by
 *  `legalEntityId` (M5(b)/F16): the site-geo check and the matrix lookup both join `site`,
 *  and a foreign-entity site must never supply either answer. */
async function evaluateConsecutivePair(
  earlierRow: GeoRow,
  laterRow: GeoRow,
  personId: string,
  entryDate: string,
  legalEntityId: string,
): Promise<GeographicCheckOutcome> {
  if (earlierRow.in_at === null || laterRow.in_at === null) {
    return {
      verdict: 'not_evaluated',
      person_id: personId,
      entry_date: entryDate,
      reason: 'times_unknown',
      site_a_id: earlierRow.site_id,
      site_b_id: laterRow.site_id,
    }
  }

  if (earlierRow.site_id === laterRow.site_id) {
    return {
      verdict: 'not_evaluated',
      person_id: personId,
      entry_date: entryDate,
      reason: 'same_site',
      site_a_id: earlierRow.site_id,
      site_b_id: laterRow.site_id,
    }
  }

  const [siteAId, siteBId]: [string, string] =
    earlierRow.site_id < laterRow.site_id
      ? [earlierRow.site_id, laterRow.site_id]
      : [laterRow.site_id, earlierRow.site_id]

  const { rows: geoRows } = await queryable().query<SiteGeoRow>(
    `SELECT id, geo_lat::text AS geo_lat, geo_lng::text AS geo_lng
       FROM site
      WHERE id = ANY($1::text[]) AND legal_entity_id = $2`,
    [[siteAId, siteBId], legalEntityId],
  )
  const missingGeo = geoRows.some((row) => row.geo_lat === null || row.geo_lng === null)
  if (missingGeo || geoRows.length < 2) {
    return {
      verdict: 'not_evaluated',
      person_id: personId,
      entry_date: entryDate,
      reason: 'site_missing_geo',
      site_a_id: siteAId,
      site_b_id: siteBId,
    }
  }

  const { rows: matrixRows } = await queryable().query<MatrixRow>(
    `SELECT tm.site_a_id, tm.site_b_id, sa.name_ar AS site_a_name_ar, sb.name_ar AS site_b_name_ar,
            tm.minimum_minutes, tm.source, tm.updated_by, tm.updated_at
       FROM travel_time_matrix tm
       JOIN site sa ON sa.id = tm.site_a_id AND sa.legal_entity_id = $3
       JOIN site sb ON sb.id = tm.site_b_id AND sb.legal_entity_id = $3
      WHERE tm.site_a_id = $1 AND tm.site_b_id = $2`,
    [siteAId, siteBId, legalEntityId],
  )
  const matrixRow = matrixRows[0]
  if (!matrixRow) {
    return {
      verdict: 'not_evaluated',
      person_id: personId,
      entry_date: entryDate,
      reason: 'pair_not_in_matrix',
      site_a_id: siteAId,
      site_b_id: siteBId,
    }
  }

  const observedSeconds = Math.round((laterRow.in_at.getTime() - earlierRow.in_at.getTime()) / 1000)
  const requiredSeconds = matrixRow.minimum_minutes * 60
  const matrix = {
    site_a_id: matrixRow.site_a_id,
    site_b_id: matrixRow.site_b_id,
    site_a_name_ar: matrixRow.site_a_name_ar,
    site_b_name_ar: matrixRow.site_b_name_ar,
    minimum_minutes: matrixRow.minimum_minutes,
    source: matrixRow.source,
    updated_by: matrixRow.updated_by,
    updated_at: matrixRow.updated_at.toISOString(),
  }

  if (observedSeconds < requiredSeconds) {
    return {
      verdict: 'implausible',
      person_id: personId,
      entry_date: entryDate,
      earlier: toEvidenceRecord(earlierRow),
      later: toEvidenceRecord(laterRow),
      observed_separation: { seconds: observedSeconds },
      required_minimum: { seconds: requiredSeconds },
      shortfall: { seconds: requiredSeconds - observedSeconds },
      matrix,
    }
  }

  return {
    verdict: 'plausible',
    person_id: personId,
    entry_date: entryDate,
    observed_separation: { seconds: observedSeconds },
    required_minimum: { seconds: requiredSeconds },
    matrix,
  }
}

/**
 * M9/F7/F18. `geographic()` is declared TOTAL over "the answers that are not findings"
 * (`device.ts`'s own doc comment on `GeographicCheckOutcome`) — a day with fewer than two
 * records has no pair to measure at all, and now answers `not_evaluated/insufficient_records`
 * (the member the orchestrator added) rather than throwing, which no member of the union
 * could previously represent honestly.
 *
 * With two or more records, every CONSECUTIVE pair (in `in_at` order) is evaluated: the first
 * `implausible` verdict wins outright (the evidence names THAT pair). If none is implausible,
 * the first pair that could actually be evaluated — skipping `same_site`, which says nothing
 * about geography — is reported; only when EVERY consecutive pair is `same_site` does the
 * earliest pair's own `same_site` answer stand. This is deliberately still ONE verdict per
 * call: `GeographicCheckOutcome` carries exactly one `earlier`/`later` and one matrix row, and
 * reporting every hop on a day with more than two records would need an array the type does
 * not have — P3-T24's own caller can scan further if it needs to.
 */
async function geographic(
  personId: string,
  entryDate: string,
  legalEntityId: string,
): Promise<GeographicCheckOutcome> {
  const rows = await geographicCandidates(personId, entryDate, legalEntityId)
  if (rows.length < 2) {
    return {
      verdict: 'not_evaluated',
      person_id: personId,
      entry_date: entryDate,
      reason: 'insufficient_records',
      site_a_id: rows[0]?.site_id ?? null,
      site_b_id: null,
    }
  }

  let firstEvaluable: GeographicCheckOutcome | null = null
  let earliestOutcome: GeographicCheckOutcome | null = null
  for (let i = 0; i < rows.length - 1; i += 1) {
    const outcome = await evaluateConsecutivePair(
      rows[i] as GeoRow,
      rows[i + 1] as GeoRow,
      personId,
      entryDate,
      legalEntityId,
    )
    if (i === 0) earliestOutcome = outcome
    if (outcome.verdict === 'implausible') return outcome
    const isSameSite = outcome.verdict === 'not_evaluated' && outcome.reason === 'same_site'
    if (!isSameSite && firstEvaluable === null) firstEvaluable = outcome
  }
  return firstEvaluable ?? (earliestOutcome as GeographicCheckOutcome)
}

export function createAlertsService(): AlertsService {
  return { personDay, geographic }
}
