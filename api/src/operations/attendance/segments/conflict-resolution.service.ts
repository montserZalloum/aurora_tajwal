import { ulid } from 'ulid'
import { assertAttendanceDayNotClientFinal } from '../../../kernel/approval/index.js'
import {
  DOMAIN_ERROR_CODES,
  DomainError,
  type EvidenceSpanDetails,
  type PostAdjustmentInput,
  type ReplacePunchPairInput,
  type ResolveSegmentConflictInput,
  type SegmentInput,
  type SegmentOrigin,
  type SourceFlag,
} from '@tajwal/contracts'
import { createAuditWriter } from '../../../kernel/audit/index.js'
import { type ScopeContext } from '../../../kernel/iam/index.js'
import type { WriteContext } from '../../../platform/db/repository.js'
import { inTransaction, type Tx } from '../../../platform/db/tx.js'
import { assertNoFrozenPeriod } from '../../../platform/periods/frozen-periods.js'
import {
  setAttendanceSheetChangeCause,
  withAttendanceSheetChangeBatch,
  type WorkflowEditAudit,
} from '../records/sheet-change-hooks.js'
import { authorizeWorkflowEdit, workflowEditAuditBlock } from '../workflow-edit-authority.js'
import { attendanceRecordWriteHooks } from '../records/write-hooks.js'
import { createPayableService } from '../records/payable.service.js'
import {
  recheckDiscretionsAgainstBase,
  resolveDiscretionCeiling as resolveCeiling,
} from '../records/discretion-ceiling.js'
import { upsertAttributedRecord } from '../records/record-upsert.js'
import { recomputeReattributionShell } from '../records/reattribution-shell.js'
import { composeFromTo } from '../offline/offline-capture.js'
import { effectiveSegmentPredicateForDay } from './effective-segments.js'
import { lockPersonSegments } from './segment-arrival.js'

/**
 * SEGMENT WRITES — the three acts PD-673 puts on top of the evidence, and the one endpoint
 * each of them is (study §15.3, §14 rev 5, R7, R8).
 *
 *   · `resolveSegmentConflict` — settle a `segment_conflict` as `adopt_device`,
 *     `keep_approved` or `edited`. One click, one audited act.
 *   · `replacePunchPair` — supersede a WRONG AUTOMATIC pair (T-6's own act; R7 amended
 *     PD-256/618/619: superseding device evidence is a T-6 act only).
 *   · `postAdjustment` — a discretion or an approved reduction, separate from times (R8).
 *
 * ## WHY THE THREE LIVE TOGETHER
 *
 * They are the same act seen from three doors: each SUPERSEDES (never deletes, R2), each
 * re-derives the day's effective seconds and lets the payable layer recompute, each must
 * re-check R8's ceiling against the base it is about to change, and each publishes the sheet
 * change that re-opens an approval. Writing that spine three times is how the three doors
 * come to disagree about what «supersede and recompute» means — and the disagreement would
 * only ever show up as a wrong number on a payslip.
 *
 * ## THE ORDER EVERY WRITE FOLLOWS, AND WHY
 *
 *   1. read + validate (scope, month state, version, evidence span);
 *   2. re-check R8's ceiling against the base that WILL result;
 *   3. write the NEW row(s) FIRST, supersede the old ones SECOND;
 *   4. re-derive `device_seconds` / `source_flag` and let the payable layer recompute;
 *   5. resolve/attach the queue item, publish the sheet change, write the audit.
 *
 * Step 3 is not a style choice. `superseded_by_pair_id` points FORWARD at the replacement and
 * the exclusion constraint is `DEFERRABLE INITIALLY DEFERRED` (1151), checked at COMMIT — so
 * the replacement must exist before anything can point at it, or the old segment is still
 * effective in the window where the new one is not yet written. `offline-capture.ts:629-658`
 * inserts-then-supersedes for the same reason and §15's «Edit» works the same way.
 *
 * ## NOTHING HERE DELETES (R2)
 *
 * Every act is an INSERT plus a link plus a queue UPDATE, so a month of resolutions leaves
 * the rows it had plus the ones that explain them. That is what makes «keep approved» able
 * to leave the held device pair visible forever without a special case for it.
 */

// ─────────────────────────────────────────────────────────────── shared reads

type PairRow = {
  id: string
  legal_entity_id: string
  person_id: string | null
  employment_contract_id: string | null
  entry_date: string
  in_at: Date
  out_at: Date | null
  origin: SegmentOrigin
  duration_seconds: number | null
  held_by_item_id: string | null
  superseded_by_pair_id: string | null
  in_event_id: string | null
  out_event_id: string | null
  version: number
}

const PAIR_COLUMNS = `id, legal_entity_id, person_id, employment_contract_id,
       to_char(entry_date, 'YYYY-MM-DD') AS entry_date,
       in_at, out_at, origin, duration_seconds, held_by_item_id, superseded_by_pair_id,
       in_event_id, out_event_id, version`

async function loadPair(tx: Tx, pairId: string, legalEntityId: string): Promise<PairRow> {
  const { rows } = await tx.query<PairRow>(
    `SELECT ${PAIR_COLUMNS} FROM punch_pair WHERE id = $1 AND legal_entity_id = $2`,
    [pairId, legalEntityId],
  )
  const row = rows[0]
  // «does not exist» is the string the controller's `notFoundOn404` matches, so a foreign
  // pair is a 404 and never a cross-tenant write (the same convention write-scope.ts uses).
  if (!row) throw new Error(`punch_pair ${pairId} does not exist`)
  return row
}

/** Effective segments with a positive half-open interval overlap, including another entry date. */
async function effectiveSegmentsOverlapping(
  tx: Tx,
  personId: string,
  held: PairRow,
): Promise<PairRow[]> {
  if (held.out_at === null) return []
  return effectiveSegmentsOverlappingInterval(tx, personId, held.in_at, held.out_at, [held.id])
}

export async function effectiveSegmentsOverlappingInterval(
  tx: Tx,
  personId: string,
  inAt: Date,
  outAt: Date,
  excludePairIds: readonly string[] = [],
): Promise<PairRow[]> {
  const { rows } = await tx.query<PairRow>(
    `SELECT ${PAIR_COLUMNS}
       FROM punch_pair
      WHERE person_id = $1
        AND employment_contract_id IS NOT NULL
        AND ${effectiveSegmentPredicateForDay('punch_pair')}
        AND in_at < $3::timestamptz
        AND out_at > $2::timestamptz
        AND NOT (id = ANY($4::text[]))
      ORDER BY in_at, id`,
    [personId, inAt, outAt, [...excludePairIds]],
  )
  return rows
}

type ContractDay = { contractId: string; entryDate: string }

function contractDayKey(day: ContractDay): string {
  return `${day.contractId}|${day.entryDate}`
}

function affectedContractDays(held: PairRow, approved: readonly PairRow[]): ContractDay[] {
  const days = new Map<string, ContractDay>()
  if (held.employment_contract_id !== null) {
    const day = { contractId: held.employment_contract_id, entryDate: held.entry_date }
    days.set(contractDayKey(day), day)
  }
  for (const pair of approved) {
    if (pair.employment_contract_id === null) continue
    const day = { contractId: pair.employment_contract_id, entryDate: pair.entry_date }
    days.set(contractDayKey(day), day)
  }
  return [...days.values()]
}

type DayTotals = {
  recordId: string | null
  deviceSeconds: number
  payableSeconds: number
  sourceFlag: SourceFlag
}

async function readDayTotals(
  tx: Tx,
  personId: string,
  contractId: string,
  entryDate: string,
): Promise<DayTotals> {
  const { rows } = await tx.query<{
    id: string
    device_seconds: number
    payable_seconds: number
    source_flag: SourceFlag
  }>(
    `SELECT id, device_seconds, payable_seconds, source_flag
       FROM attendance_record
      WHERE person_id = $1 AND employment_contract_id = $2 AND entry_date = $3::date`,
    [personId, contractId, entryDate],
  )
  const row = rows[0]
  return {
    recordId: row?.id ?? null,
    deviceSeconds: row?.device_seconds ?? 0,
    payableSeconds: row?.payable_seconds ?? 0,
    sourceFlag: row?.source_flag ?? 'آلي',
  }
}

async function recordIdFor(tx: Tx, personId: string, contractId: string, entryDate: string): Promise<string> {
  const totals = await readDayTotals(tx, personId, contractId, entryDate)
  if (totals.recordId === null) {
    throw new Error(`no attendance_record for ${personId}/${contractId}/${entryDate}`)
  }
  return totals.recordId
}

/** Create the contract-day row when adopting the first effective segment for that contract. */
async function ensureRecordForEffectiveDay(
  tx: Tx,
  personId: string,
  contractId: string,
  entryDate: string,
  actorId: string,
): Promise<{ recordId: string; created: boolean } | null> {
  const { rows: existing } = await tx.query<{ id: string }>(
    `SELECT id FROM attendance_record
      WHERE person_id = $1 AND employment_contract_id = $2 AND entry_date = $3::date`,
    [personId, contractId, entryDate],
  )
  if (existing[0]) return { recordId: existing[0].id, created: false }

  const { rows: pairs } = await tx.query<{ id: string }>(
    `SELECT id FROM punch_pair
      WHERE person_id = $1 AND employment_contract_id = $2 AND entry_date = $3::date
        AND ${effectiveSegmentPredicateForDay('punch_pair')}
      ORDER BY in_at, id LIMIT 1`,
    [personId, contractId, entryDate],
  )
  const pair = pairs[0]
  if (!pair) return null

  const { rows: contracts } = await tx.query<{
    site_id: string
    department_id: string | null
    legal_entity_id: string
  }>(
    'SELECT site_id, department_id, legal_entity_id FROM employment_contract WHERE id = $1',
    [contractId],
  )
  const contract = contracts[0]
  if (!contract) throw new Error(`employment_contract ${contractId} does not exist`)
  const upserted = await upsertAttributedRecord(tx, pair.id, {
    personId,
    employmentContractId: contractId,
    entryDate,
    siteId: contract.site_id,
    departmentId: contract.department_id,
    legalEntityId: contract.legal_entity_id,
    actorId,
    publishChange: false,
  })
  return upserted.recordId === null ? null : { recordId: upserted.recordId, created: true }
}

async function departmentOf(tx: Tx, contractId: string): Promise<string | null> {
  const { rows } = await tx.query<{ department_id: string | null }>(
    'SELECT department_id FROM employment_contract WHERE id = $1',
    [contractId],
  )
  return rows[0]?.department_id ?? null
}

// ────────────────────────────────────────────────── the day's numbers, re-derived

/**
 * RE-DERIVE `device_seconds` AS Σ EFFECTIVE SEGMENTS — §15.5, and the half of the defect
 * §3 names that used to be a blind `SUM` over every non-superseded pair
 * (`record-upsert.ts:82-89`).
 *
 * The Σ runs over the SAME predicate every reader uses, so a held or superseded pair is
 * invisible to the money layer for the same structural reason it is invisible to the grid —
 * not because this function remembered to skip it.
 *
 * `payable_seconds` IS NOT WRITTEN HERE. It is the payable layer's column
 * (`attendance_payable_only_by_layer()`, 0301) and moves only through
 * `createPayableService().payable()`, which joins the ambient transaction (PD-110).
 */
export async function rederiveSegmentSeconds(tx: Tx, personId: string, contractId: string, entryDate: string): Promise<number> {
  const { rows } = await tx.query<{ total: number }>(
    `SELECT COALESCE(SUM(duration_seconds), 0)::int AS total
       FROM punch_pair
      WHERE person_id = $1 AND employment_contract_id = $2 AND entry_date = $3::date
        AND ${effectiveSegmentPredicateForDay('punch_pair')}`,
    [personId, contractId, entryDate],
  )
  const total = rows[0]?.total ?? 0
  const { rows: recordRows } = await tx.query<{ id: string }>(
    `SELECT id FROM attendance_record
      WHERE person_id = $1 AND employment_contract_id = $2 AND entry_date = $3::date
      FOR UPDATE`,
    [personId, contractId, entryDate],
  )
  if (recordRows[0]) await recomputeReattributionShell(tx, recordRows[0].id)
  await tx.query(
    `UPDATE attendance_record
        SET device_seconds = $2,
            version = version + 1,
            updated_at = now()
      WHERE person_id = $1 AND employment_contract_id = $3 AND entry_date = $4::date`,
    [personId, total, contractId, entryDate],
  )
  return total
}

/**
 * `source_flag` FROM THE EFFECTIVE SEGMENTS, never from the previous value (R3, §10).
 *
 * Any `roster_suggestion_accepted` → `مقترح`; else any `supervisor_typed` → `يدوي`; else any
 * `device_repaired` → `مصلح`; else `آلي`. The precedence is the decision's own, and keeping
 * the PREVIOUS value instead is how a `مقترح` record keeps its badge after every segment on
 * it became device evidence — which FR-ATT-11 exists to prevent.
 */
export async function rederiveSourceFlag(tx: Tx, personId: string, contractId: string, entryDate: string): Promise<SourceFlag> {
  const { rows } = await tx.query<{ origin: SegmentOrigin }>(
    `SELECT origin FROM punch_pair
      WHERE person_id = $1 AND employment_contract_id = $2 AND entry_date = $3::date
        AND ${effectiveSegmentPredicateForDay('punch_pair')}`,
    [personId, contractId, entryDate],
  )
  const origins = new Set(rows.map((row) => row.origin))
  const flag: SourceFlag = origins.has('roster_suggestion_accepted')
    ? 'مقترح'
    : origins.has('supervisor_typed')
      ? 'يدوي'
      : origins.has('device_repaired')
        ? 'مصلح'
        : 'آلي'
  await tx.query(
    `UPDATE attendance_record SET source_flag = $4
      WHERE person_id = $1 AND employment_contract_id = $2 AND entry_date = $3::date`,
    [personId, contractId, entryDate, flag],
  )
  return flag
}

// ──────────────────────────────────────────────── the evidence-span refusal (R8)

/**
 * R8: «A segment edit that lengthens time beyond its evidence (the device span, or the
 * originally accepted or typed segment) is refused and must be a `discretion`.»
 *
 * THE MEASUREMENT IS THE SPAN, NOT THE CLOCKS. `06:00 → 14:00` is 8 h of evidence whether
 * the supervisor typed it exactly or re-centred it as `05:30 → 15:00`; the question is «did
 * this make the day LONGER than the machine said it was». Comparing clocks would let a
 * longer segment through as «a different time», which is the case the rule refuses.
 */
function refuseLengtheningBeyondEvidence(
  recordId: string,
  pair: PairRow,
  requested: { inAt: Date; outAt: Date; seconds: number },
  evidence: { inAt: Date; outAt: Date; seconds: number },
): never {
  const excess = requested.seconds - evidence.seconds
  const details: EvidenceSpanDetails = {
    attendance_record_id: recordId,
    punch_pair_id: pair.id,
    evidence_in_at: evidence.inAt.toISOString(),
    evidence_out_at: evidence.outAt.toISOString(),
    requested_in_at: requested.inAt.toISOString(),
    requested_out_at: requested.outAt.toISOString(),
    evidence_seconds: { seconds: evidence.seconds },
    requested_seconds: { seconds: requested.seconds },
    excess_seconds: { seconds: excess },
  }
  throw new DomainError({
    code: DOMAIN_ERROR_CODES.SegmentExceedsEvidence,
    status: 422,
    messageAr: 'لا يمكن تمديد الدوام بعد أوقات البصمة — الزيادة تُسجَّل كتعديل تقديري',
    messageEn:
      `the requested segment is ${excess}s longer than the device evidence ` +
      `(${evidence.seconds}s). Lengthening past the evidence is an adjustment, not a ` +
      `correction — post a discretion, which carries the BR-16 ceiling and a note.`,
    details,
  })
}

// ──────────────────────────────────────── composing a typed segment on a day

/**
 * Compose one `SegmentInput` into Amman instants through the ONE composer (`composeFromTo`,
 * PD-272), and hand back its exact seconds. A client that re-derived these would be a
 * second timezone implementation in TypeScript (CONVENTIONS §3).
 */
function composeSegment(entryDate: string, segment: SegmentInput): {
  inAt: Date
  outAt: Date
  seconds: number
} {
  if (segment.ends_next_day === true) {
    // R1: the only 24 h spelling is equal clocks plus the flag, and the schema has already
    // refused the flag on different clocks — so the next day is added explicitly here rather
    // than inferred from an ordering the composer cannot see.
    const inAt = new Date(`${entryDate}T${segment.in_at}:00+03:00`)
    const nextDay = new Date(inAt.getTime() + 24 * 3600 * 1000)
    const outAt = new Date(nextDay.toISOString().slice(0, 10) + `T${segment.out_at}:00+03:00`)
    return { inAt, outAt, seconds: Math.round((outAt.getTime() - inAt.getTime()) / 1000) }
  }
  const composed = composeFromTo(entryDate, segment.in_at, segment.out_at)
  return { inAt: new Date(composed.inAt), outAt: new Date(composed.outAt), seconds: composed.deviceSeconds }
}

/**
 * INSERT one replacement segment and supersede what it replaces — the two statements of
 * R2's correction, in the order §15.5 requires.
 *
 * `pairing_method` is `'manual'`, and the ORIGIN IS DECIDED HERE from whether the
 * replacement keeps a real punch: a replace that carries one of the pair's events is
 * `device_repaired` (R6 — real device evidence a human corrected), and one that keeps none is
 * `supervisor_typed`, which under 1150's `punch_pair_acceptance_is_recorded` trigger then
 * REQUIRES `accepted_by`/`accepted_at`. That is why the caller passes the reason in.
 */
async function insertReplacementSegment(
  tx: Tx,
  args: {
    id: string
    legalEntityId: string
    personId: string
    contractId: string
    entryDate: string
    inAt: Date
    outAt: Date
    seconds: number
    origin: SegmentOrigin
    pairingMethod: 'manual' | 'manual_completion'
    keptEventIds: { in: string | null; out: string | null }
    keptPunchedAt: { in: Date | null; out: Date | null }
    reasonCodeId: string
    note: string | null
    actorId: string
    supersede: readonly string[]
  },
): Promise<string> {
  const id = args.id
  const acceptsAcceptance = args.origin === 'supervisor_typed' || args.origin === 'roster_suggestion_accepted'
  await tx.query(
    `INSERT INTO punch_pair
       (id, legal_entity_id, in_event_id, in_event_punched_at, out_event_id, out_event_punched_at,
        in_at, out_at, entry_date, duration_seconds, pairing_method, origin, confidence,
        person_id, employment_contract_id, reason_code_id, note, created_by,
        accepted_by, accepted_at)
     VALUES ($1, $2, $3, $4::timestamptz, $5, $6::timestamptz, $7::timestamptz, $8::timestamptz,
             $9::date, $10, $11, $12, $13, $14, $15, $16, $17, $18,
             CASE WHEN $19::boolean THEN $18 END, CASE WHEN $19::boolean THEN now() END)`,
    [
      id, args.legalEntityId, args.keptEventIds.in, args.keptPunchedAt.in,
      args.keptEventIds.out, args.keptPunchedAt.out, args.inAt, args.outAt, args.entryDate,
      args.seconds, args.pairingMethod, args.origin, args.origin === 'device' ? 'machine' : 'manual',
      args.personId, args.contractId, args.reasonCodeId, args.note, args.actorId, acceptsAcceptance,
    ],
  )
  return id
}

/** Supersede the ids, bumping the pair's own version so a second replace is refused (§2.15). */
async function supersedePairs(tx: Tx, pairIds: readonly string[], replacementId: string): Promise<void> {
  if (pairIds.length === 0) return
  await tx.query(
    `UPDATE punch_pair
        SET superseded_by_pair_id = $2, version = version + 1
      WHERE id = ANY($1::text[])`,
    [[...pairIds], replacementId],
  )
}

// ────────────────────────────────────────────── conflict resolution (R7, §15.3)

type ConflictItem = {
  id: string
  legal_entity_id: string
  person_id: string
  subject_ref: { punch_pair_id: string; person_id: string; entry_date: string }
  evidence: Record<string, unknown>
  status: string
}

export type SegmentConflictResolutionResult = {
  resolution: 'adopt_device' | 'keep_approved' | 'edited'
  queue_item_id: string
  segment: { punch_pair_id: string; in_at: string; out_at: string; origin: SegmentOrigin }
  superseded_pair_id: string | null
  record: { id: string; source_flag: SourceFlag; device_seconds: number; payable_seconds: number }
  /** The hour delta the act moved the day by — the number §15.2 promised the reviewer. */
  hour_delta_seconds: number
  /** Whether R8's ceiling re-check ran (it does when the base moved). */
  rechecked: boolean
}

async function loadConflictItem(tx: Tx, itemId: string, legalEntityId: string): Promise<ConflictItem> {
  const { rows } = await tx.query<ConflictItem>(
    `SELECT id, legal_entity_id, person_id, subject_ref, evidence, status
       FROM review_queue_item
      WHERE id = $1 AND legal_entity_id = $2 AND kind = 'segment_conflict'`,
    [itemId, legalEntityId],
  )
  const row = rows[0]
  if (!row) throw new Error(`review_queue_item ${itemId} does not exist`)
  return row
}

/**
 * `POST /punches/conflicts/{item_id}/resolve` — §15.3's ONE audited act, and the reason it
 * is a discriminated union on the wire: the three choices are not three labels on one write
 * but three DIFFERENT structural outcomes, and a body that mixed them has no honest reading.
 */
export async function resolveSegmentConflict(
  itemId: string,
  input: ResolveSegmentConflictInput,
  writeCtx: WriteContext,
  scopeCtx: ScopeContext,
): Promise<SegmentConflictResolutionResult> {
  const legalEntityId = scopeCtx.principal.legalEntityId
  return inTransaction((tx) =>
    withAttendanceSheetChangeBatch(
      tx,
      { legalEntityId, actorId: writeCtx.actorId, source: 'user', reasonCodeId: input.reason_code_id },
      async () => {
        const item = await loadConflictItem(tx, itemId, legalEntityId)
        if (item.status === 'resolved') {
          throw new DomainError({
            code: DOMAIN_ERROR_CODES.ValidationFailed,
            status: 409,
            messageAr: 'هذا التعارض محسوم مسبقاً',
            messageEn: `queue item ${itemId} is already resolved`,
            details: { queue_item_id: itemId, status: item.status },
          })
        }

        const held = await loadPair(tx, item.subject_ref.punch_pair_id, legalEntityId)
        if (held.superseded_by_pair_id !== null) {
          throw new DomainError({
            code: DOMAIN_ERROR_CODES.ValidationFailed,
            status: 409,
            messageAr: 'البصمة المحتجزة لهذا التعارض لم تعد موجودة',
            messageEn: `the held pair ${held.id} of queue item ${itemId} has been superseded`,
            details: { queue_item_id: itemId, punch_pair_id: held.id },
          })
        }
        if (held.person_id === null || held.employment_contract_id === null || held.out_at === null) {
          throw new DomainError({
            code: DOMAIN_ERROR_CODES.ValidationFailed,
            status: 409,
            messageAr: 'البصمة المحتجزة غير منسوبة — لا يمكن حسم التعارض',
            messageEn: `the held pair ${held.id} is unattributed or open, so this conflict has no day to decide`,
            details: { queue_item_id: itemId, punch_pair_id: held.id },
          })
        }
        if (held.held_by_item_id !== itemId) {
          throw new DomainError({
            code: DOMAIN_ERROR_CODES.ValidationFailed,
            status: 409,
            messageAr: 'هذا البند ليس ماسكاً لهذه البصمة',
            messageEn: `queue item ${itemId} does not hold pair ${held.id}`,
            details: { queue_item_id: itemId, punch_pair_id: held.id, held_by_item_id: held.held_by_item_id },
          })
        }

        const personId = held.person_id
        const contractId = held.employment_contract_id
        const entryDate = held.entry_date
        const finalDepartmentId = await departmentOf(tx, contractId)
        if (finalDepartmentId !== null) await assertAttendanceDayNotClientFinal(tx, {
          legalEntityId,
          departmentId: finalDepartmentId,
          date: entryDate,
        })
        await lockPersonSegments(tx, personId)
        const approved = input.resolution === 'keep_approved'
          ? []
          : await effectiveSegmentsOverlapping(tx, personId, held)
        // PD-565: a closed or proposed month never changes. §15.4's last bullet says the same
        // for every contract-month whose segment this act may supersede, not just the held
        // pair's contract. The same helper the T-6 repair uses keeps «closed» consistent.
        const affectedDays = affectedContractDays(held, approved)
        const frozenChecks = new Set<string>()
        for (const affectedDay of affectedDays) {
          const checkKey = `${affectedDay.contractId}|${affectedDay.entryDate}`
          if (frozenChecks.has(checkKey)) continue
          frozenChecks.add(checkKey)
          const departmentId = await departmentOf(tx, affectedDay.contractId)
          if (departmentId !== null) {
            await assertNoFrozenPeriod(tx, {
              departmentIds: [departmentId], from: affectedDay.entryDate, to: affectedDay.entryDate,
            })
          }
        }

        const before = await readDayTotals(tx, personId, contractId, entryDate)
        const applied = await applyResolution(tx, {
          item, held, approved, personId, contractId, entryDate, legalEntityId, actorId: writeCtx.actorId, input,
        })

        const payableByContractDay = new Map<string, Awaited<ReturnType<ReturnType<typeof createPayableService>['payable']>>>()
        const recordIds: string[] = []
        for (const affectedDay of applied.affectedContractDays) {
          const ensured = await ensureRecordForEffectiveDay(
            tx, personId, affectedDay.contractId, affectedDay.entryDate, writeCtx.actorId,
          )
          if (ensured === null) continue
          const { recordId, created } = ensured
          recordIds.push(recordId)

          const key = contractDayKey(affectedDay)
          const newBaseSeconds = created
            ? (await readDayTotals(tx, personId, affectedDay.contractId, affectedDay.entryDate)).deviceSeconds
            : await rederiveSegmentSeconds(tx, personId, affectedDay.contractId, affectedDay.entryDate)
          if (!created) {
            await rederiveSourceFlag(tx, personId, affectedDay.contractId, affectedDay.entryDate)
          }

          // R8's re-check applies to every contract whose base moved, including a shell's
          // resulting zero. `keep_approved` never moves the base.
          if (applied.baseMoved) {
            const ceiling = await resolveCeiling(tx, recordId, affectedDay.entryDate)
            if (ceiling !== null) {
              await recheckDiscretionsAgainstBase(
                tx,
                recordId,
                newBaseSeconds,
                ceiling,
                { queueItemId: itemId, act: input.resolution },
              )
            }
          }

          payableByContractDay.set(key, await createPayableService().payable(recordId))
        }
        if (applied.baseMoved && recordIds.length > 0) {
          // Reclassify the shared person-day and publish the attendance write to workflow;
          // all affected contract rows are passed together so a cross-contract shell cannot
          // retain a classification or an approval from its pre-resolution hours.
          await attendanceRecordWriteHooks.run({
            tx,
            legalEntityId,
            attendanceRecordIds: recordIds,
            ctx: writeCtx,
            reasonCodeId: input.reason_code_id,
          })
        }

        const recordId = await recordIdFor(tx, personId, contractId, entryDate)
        const trace = payableByContractDay.get(contractDayKey({ contractId, entryDate }))
          ?? await createPayableService().payable(recordId)
        const after = await readDayTotals(tx, personId, contractId, entryDate)

        await tx.query(
          `UPDATE review_queue_item
              SET status = 'resolved', resolution_kind = $2, resolution_ref = $3::jsonb,
                  resolution_note = $4, resolved_by = $5, resolved_at = now(), reason_code_id = $6
            WHERE id = $1`,
          [
            itemId,
            input.resolution,
            JSON.stringify({
              punch_pair_id: applied.effectivePairId,
              superseded_pair_id: applied.supersededPairId,
              before: applied.beforeEvidence,
              after: applied.afterEvidence,
              hour_delta_seconds: after.deviceSeconds - before.deviceSeconds,
            }),
            input.note,
            writeCtx.actorId,
            input.reason_code_id,
          ],
        )

        await createAuditWriter().write({
          actorId: writeCtx.actorId, actorRole: writeCtx.actorRole, realm: writeCtx.realm,
          legalEntityId,
          entityType: 'review_queue_item', entityId: itemId, action: 'update',
          before: {
            before_segments: applied.beforeEvidence,
            device_seconds: before.deviceSeconds,
            payable_seconds: before.payableSeconds,
            source_flag: before.sourceFlag,
          },
          after: {
            resolution: input.resolution,
            after_segments: applied.afterEvidence,
            device_seconds: after.deviceSeconds,
            payable_seconds: trace.payable_seconds.seconds,
            source_flag: after.sourceFlag,
            hour_delta_seconds: after.deviceSeconds - before.deviceSeconds,
          },
          reason: writeCtx.reason ?? input.note ?? `segment conflict resolved: ${input.resolution}`,
          reasonCodeId: input.reason_code_id,
          ip: writeCtx.ip ?? null, station: writeCtx.station ?? null, requestId: writeCtx.requestId,
        })

        return {
          resolution: input.resolution,
          queue_item_id: itemId,
          segment: applied.effectiveSegment,
          superseded_pair_id: applied.supersededPairId,
          record: {
            id: recordId,
            source_flag: after.sourceFlag,
            device_seconds: after.deviceSeconds,
            payable_seconds: trace.payable_seconds.seconds,
          },
          hour_delta_seconds: after.deviceSeconds - before.deviceSeconds,
          rechecked: applied.baseMoved,
        }
      },
    ),
  )
}

type AppliedResolution = {
  effectivePairId: string
  effectiveSegment: { punch_pair_id: string; in_at: string; out_at: string; origin: SegmentOrigin }
  supersededPairId: string | null
  beforeEvidence: unknown
  afterEvidence: unknown
  affectedContractDays: ContractDay[]
  baseMoved: boolean
}

/** The evidence shape §15.2 promises, reused verbatim for the audit's before/after. */
function evidenceOf(pairs: readonly PairRow[]): unknown {
  return pairs.map((pair) => ({
    punch_pair_id: pair.id,
    in_at: pair.in_at.toISOString(),
    out_at: pair.out_at?.toISOString() ?? null,
    origin: pair.origin,
    duration_seconds: pair.duration_seconds,
  }))
}

async function applyResolution(
  tx: Tx,
  args: {
    item: ConflictItem
    held: PairRow
    approved: PairRow[]
    personId: string
    contractId: string
    entryDate: string
    legalEntityId: string
    actorId: string
    input: ResolveSegmentConflictInput
  },
): Promise<AppliedResolution> {
  const { held, approved, personId, contractId, entryDate, legalEntityId, actorId, input } = args
  const heldEvidence = { inAt: held.in_at, outAt: held.out_at!, seconds: held.duration_seconds ?? 0 }

  // The APPROVED side: every effective segment of this person-day that is not the held one.
  // Person-grained, not contract-grained, because R7 makes the non-overlap law a per-person
  // one and a second contract's segment is exactly what a device file would collide with.
  const beforeEvidence = { device: evidenceOf([held]), approved: evidenceOf(approved) }

  if (input.resolution === 'keep_approved') {
    // «the device segment stays held as evidence and remains visible» — so this act writes
    // NOTHING to the held pair. The reason is mandatory and lives on the item.
    if (input.note === null) {
      throw new DomainError({
        code: DOMAIN_ERROR_CODES.ValidationFailed,
        status: 422,
        messageAr: 'الإبقاء على الحضور المعتمد يحتاج سبباً مكتوباً',
        messageEn: 'keep_approved needs a written reason — §15.3 makes it mandatory',
        details: { queue_item_id: args.item.id, field: 'note' },
      })
    }
    return {
      effectivePairId: approved[0]?.id ?? held.id,
      effectiveSegment: {
        punch_pair_id: approved[0]?.id ?? held.id,
        in_at: (approved[0]?.in_at ?? held.in_at).toISOString(),
        out_at: (approved[0]?.out_at ?? held.out_at!).toISOString(),
        origin: approved[0]?.origin ?? held.origin,
      },
      supersededPairId: null,
      beforeEvidence,
      afterEvidence: beforeEvidence,
      affectedContractDays: affectedContractDays(held, approved),
      baseMoved: false,
    }
  }

  if (input.resolution === 'adopt_device') {
    // THE DEVICE BECOMES EFFECTIVE: clear the hold, and SUPERSEDE the approved side — never
    // delete it (R2). The hold is cleared BEFORE the supersede so the device row is
    // effective and the approved ones stop being so in the same transaction; the constraint
    // is deferred to COMMIT, so the order inside it is ours to choose and this is the order
    // that never leaves the day double-counted.
    await tx.query('UPDATE punch_pair SET held_by_item_id = NULL, version = version + 1 WHERE id = $1', [held.id])
    const approvedIds = approved.map((pair) => pair.id)
    await supersedePairs(tx, approvedIds, held.id)
    const affectedDays = affectedContractDays(held, approved)
    return {
      effectivePairId: held.id,
      effectiveSegment: {
        punch_pair_id: held.id,
        in_at: held.in_at.toISOString(),
        out_at: held.out_at!.toISOString(),
        origin: held.origin,
      },
      supersededPairId: approvedIds[0] ?? null,
      beforeEvidence,
      afterEvidence: { device: evidenceOf([held]), approved: [] },
      affectedContractDays: affectedDays,
      baseMoved: true,
    }
  }

  // ── `edited`: a new supervisor-typed segment supersedes BOTH sides (R2, §15.3).
  //
  // R8 APPLIES AS THE FIRST CHECK, BEFORE ANY WRITE: a new typed segment that lengthens the
  // day past the DEVICE EVIDENCE is refused here and must be posted as a `discretion`
  // instead. The evidence is the held pair's span — the machine's own statement of how long
  // the work was — and it is the ONLY evidence span here, because the typed replacement is
  // what is being measured.
  const typed = args.input.resolution === 'edited' ? args.input.segments : []
  if (typed.length !== 1) {
    // One typed segment is what «a new typed segment supersedes both» means: the conflict is
    // about ONE pair of instants, and a body offering several is a client composing a whole
    // day through an endpoint that replaces one interval. Split shifts have their own
    // endpoint; refusing here keeps this one honest.
    throw new DomainError({
      code: DOMAIN_ERROR_CODES.ValidationFailed,
      status: 422,
      messageAr: 'تعديل التعارض يستبدل المقطعين بمقطع واحد',
      messageEn: 'edited resolves one interval of conflict with exactly one replacement segment',
      details: { queue_item_id: args.item.id, segments: typed.length },
    })
  }
  const composed = composeSegment(entryDate, typed[0]!)
  const recordIdBefore = await recordIdFor(tx, personId, contractId, entryDate)
  if (composed.seconds > heldEvidence.seconds) {
    refuseLengtheningBeyondEvidence(recordIdBefore, held, composed, heldEvidence)
  }
  if (composed.seconds > MANUAL_DAY_MAX_SECONDS) {
    throw new DomainError({
      code: DOMAIN_ERROR_CODES.SegmentExceedsEvidence,
      status: 422,
      messageAr: 'مدة المقطع تتجاوز يوماً كاملاً',
      messageEn: `the replacement segment is ${composed.seconds}s, above a full day`,
      details: {
        attendance_record_id: recordIdBefore,
        punch_pair_id: held.id,
        evidence_in_at: heldEvidence.inAt.toISOString(),
        evidence_out_at: heldEvidence.outAt.toISOString(),
        requested_in_at: composed.inAt.toISOString(),
        requested_out_at: composed.outAt.toISOString(),
        evidence_seconds: { seconds: heldEvidence.seconds },
        requested_seconds: { seconds: composed.seconds },
        excess_seconds: { seconds: composed.seconds - heldEvidence.seconds },
      } satisfies EvidenceSpanDetails,
    })
  }

  const supersededIds = [held.id, ...approved.map((pair) => pair.id)]
  const colliding = await effectiveSegmentsOverlappingInterval(
    tx,
    personId,
    composed.inAt,
    composed.outAt,
    supersededIds,
  )
  if (colliding.length > 0) {
    throw new DomainError({
      code: DOMAIN_ERROR_CODES.AttendanceOverlap,
      status: 409,
      messageAr: 'وقت الدوام يتداخل مع سجل آخر لهذا الموظف',
      messageEn:
        `the edited replacement overlaps effective segment ${colliding[0]!.id} outside the ` +
        `held interval; R7 cannot supersede work the resolution did not select`,
      details: {
        queue_item_id: args.item.id,
        punch_pair_id: held.id,
        overlaps: colliding.map((pair) => pair.id),
      },
    })
  }

  // The replacement is `supervisor_typed` and it keeps NO real punch — it supersedes the
  // device pair, so it may not keep that pair's events (they belong to the evidence that
  // stays readable through it). 1150's acceptance trigger therefore demands `accepted_by`.
  const replacementId = await insertReplacementSegment(tx, {
    id: ulid(),
    legalEntityId, personId, contractId, entryDate,
    inAt: composed.inAt, outAt: composed.outAt, seconds: composed.seconds,
    origin: 'supervisor_typed', pairingMethod: 'manual',
    keptEventIds: { in: null, out: null },
    keptPunchedAt: { in: null, out: null },
    reasonCodeId: input.reason_code_id, note: input.note, actorId: actorId,
    supersede: supersededIds,
  })
  // Clear the hold on the device pair FIRST, then supersede both sides onto the replacement.
  await tx.query('UPDATE punch_pair SET held_by_item_id = NULL WHERE id = $1', [held.id])
  await supersedePairs(tx, supersededIds, replacementId)
  const affectedDays = affectedContractDays(held, approved)
  return {
    effectivePairId: replacementId,
    effectiveSegment: {
      punch_pair_id: replacementId,
      in_at: composed.inAt.toISOString(),
      out_at: composed.outAt.toISOString(),
      origin: 'supervisor_typed',
    },
    supersededPairId: held.id,
    beforeEvidence,
    afterEvidence: { device: evidenceOf([held]), approved: [], replacement: {
      punch_pair_id: replacementId,
      in_at: composed.inAt.toISOString(),
      out_at: composed.outAt.toISOString(),
      origin: 'supervisor_typed',
      duration_seconds: composed.seconds,
    } },
    affectedContractDays: affectedDays,
    baseMoved: true,
  }
}

/** A day cannot pay more than a day (PD-585, and `MANUAL_ENTRY_MAX_SECONDS` in contracts). */
const MANUAL_DAY_MAX_SECONDS = 24 * 3600

// ───────────────────────────────────────────── T-6 replace a wrong pair (§14 rev 5)

export type ReplacePunchPairResult = {
  replaced: { punch_pair_id: string; in_at: string; out_at: string; origin: SegmentOrigin }
  replacement: { punch_pair_id: string; in_at: string; out_at: string; origin: SegmentOrigin }
  record: { id: string; source_flag: SourceFlag; device_seconds: number; payable_seconds: number }
}

/**
 * T-6 is also the correction path for an automatic `over_20h_span` item. Close open items
 * attached anywhere in the superseded ancestry only when this replacement is within the
 * threshold recorded on each item (legacy items without that evidence use the kind's
 * 20-hour default). If the replacement is still over its applicable limit, the item remains
 * open for a further repair or an explicit review decision.
 */
async function resolveCorrectedOver20hItems(
  tx: Tx,
  input: {
    sourcePairId: string
    replacementPairId: string
    replacementSeconds: number
    legalEntityId: string
    actor: WriteContext
    reasonCodeId: string | null
  },
): Promise<number> {
  const { rows } = await tx.query<{
    id: string
    status: string
    subject_ref: Record<string, unknown>
    evidence: Record<string, unknown>
  }>(
    `WITH RECURSIVE pair_ancestry AS (
       SELECT pp.id::text AS id, pp.superseded_by_pair_id::text AS superseded_by_pair_id,
              ARRAY[pp.id::text] AS visited
         FROM punch_pair pp
        WHERE pp.id = $1 AND pp.legal_entity_id = $2
       UNION ALL
       SELECT parent.id::text, parent.superseded_by_pair_id::text,
              ancestry.visited || parent.id::text
         FROM punch_pair parent
         JOIN pair_ancestry ancestry ON parent.superseded_by_pair_id::text = ancestry.id
        WHERE parent.legal_entity_id = $2
          AND NOT parent.id::text = ANY(ancestry.visited)
     )
     SELECT q.id, q.status, q.subject_ref, q.evidence
       FROM pair_ancestry ancestry
       JOIN review_queue_item q ON q.subject_ref ->> 'punch_pair_id' = ancestry.id
      WHERE q.legal_entity_id = $2
        AND q.kind = 'over_20h_span'
        AND q.status <> 'resolved'
        AND $3::integer <=
            COALESCE(NULLIF(q.evidence ->> 'max_span_hours', '')::integer, 20) * 3600
      FOR UPDATE OF q`,
    [input.sourcePairId, input.legalEntityId, input.replacementSeconds],
  )

  let resolved = 0
  for (const item of rows) {
    const resolutionRef = {
      punch_pair_id: input.replacementPairId,
      superseded_pair_id: item.subject_ref['punch_pair_id'],
      duration_seconds: input.replacementSeconds,
    }
    const resolutionNote = 'تم تصحيح امتداد البصمة باستبدال الزوج.'
    const update = await tx.query(
      `UPDATE review_queue_item
          SET status = 'resolved', resolution_kind = 'corrected', resolution_ref = $2::jsonb,
              resolution_note = $3, resolved_by = $4, resolved_at = now(), reason_code_id = $5
        WHERE id = $1 AND status <> 'resolved'`,
      [item.id, JSON.stringify(resolutionRef), resolutionNote, input.actor.actorId, input.reasonCodeId],
    )
    if (!update.rowCount) continue

    await createAuditWriter().write({
      actorId: input.actor.actorId,
      actorRole: input.actor.actorRole,
      realm: input.actor.realm,
      legalEntityId: input.legalEntityId,
      entityType: 'review_queue_item',
      entityId: item.id,
      action: 'update',
      before: { status: item.status, subject_ref: item.subject_ref, evidence: item.evidence },
      after: { status: 'resolved', resolution_kind: 'corrected', resolution_ref: resolutionRef },
      reason: input.actor.reason ?? 'تم إغلاق البند بعد تصحيح الزوج في مراجعة البصمات.',
      reasonCodeId: input.reasonCodeId,
      ip: input.actor.ip ?? null,
      station: input.actor.station ?? null,
      requestId: input.actor.requestId,
    })
    resolved += 1
  }
  return resolved
}

/**
 * `POST /punches/pairs/{id}/replace` (§14 rev 5) — the ONE act that supersedes a wrong
 * AUTOMATIC pair, which T-1's from-to no longer may do (R7 amended PD-256/618/619:
 * «superseding device evidence is a T-6 act only»). The wrong pair is SUPERSEDED and its
 * events stay evidence (R2); nothing is deleted.
 *
 * THE ORIGIN IS DECIDED BY THE SERVER, NOT CHOSEN BY THE CALLER, and the decision is the
 * point: `device_repaired` when the replacement KEEPS at least one real punch of the pair it
 * replaces, else `supervisor_typed` — which under 1150's acceptance trigger then requires a
 * reason, so a replacement that keeps no punch and carries no reason is refused here rather
 * than at the INSERT.
 *
 * A kept punch is KEPT BY INSTANT, not by id: the caller does not re-send event ids (the
 * body is clocks, §14), so «keeps ≥1 real punch» means «the replacement's IN or OUT lands on
 * an instant this pair already recorded». That is also the honest reading of the operator's
 * intent — they are re-typing the OTHER side of a real punch, not relinking evidence.
 */
export async function replacePunchPair(
  pairId: string,
  input: ReplacePunchPairInput,
  writeCtx: WriteContext,
  scopeCtx: ScopeContext,
): Promise<ReplacePunchPairResult> {
  const legalEntityId = scopeCtx.principal.legalEntityId
  return inTransaction((tx) =>
    withAttendanceSheetChangeBatch(
      tx,
      { legalEntityId, actorId: writeCtx.actorId, source: 'user', reasonCodeId: input.reason_code_id },
      async () => {
        const pair = await loadPair(tx, pairId, legalEntityId)
        if (pair.person_id === null || pair.employment_contract_id === null) {
          throw new DomainError({
            code: DOMAIN_ERROR_CODES.ValidationFailed,
            status: 409,
            messageAr: 'الزوج غير منسوب — لا يمكن استبداله',
            messageEn: `punch_pair ${pairId} is unattributed, so it has no day to correct`,
            details: { punch_pair_id: pairId },
          })
        }
        if (pair.superseded_by_pair_id !== null) {
          throw new DomainError({
            code: DOMAIN_ERROR_CODES.ValidationFailed,
            status: 409,
            messageAr: 'هذا الزوج مُستبدل مسبقاً',
            messageEn: `punch_pair ${pairId} was already superseded by ${pair.superseded_by_pair_id}`,
            details: { punch_pair_id: pairId, superseded_by: pair.superseded_by_pair_id },
          })
        }
        if (pair.version !== input.expected_version) {
          throw new DomainError({
            code: DOMAIN_ERROR_CODES.AttendanceRecordVersionConflict,
            status: 409,
            messageAr: `تغيّر الزوج إلى نسخة ${pair.version} بينما كان الطلب على أساس ${input.expected_version}`,
            messageEn: `punch_pair ${pairId} is at version ${pair.version}, expected ${input.expected_version}`,
            details: {
              punch_pair_id: pairId,
              expected_version: input.expected_version,
              current_version: pair.version,
            },
          })
        }

        const personId = pair.person_id
        const contractId = pair.employment_contract_id
        const entryDate = pair.entry_date
        await lockPersonSegments(tx, personId)
        const departmentId = await departmentOf(tx, contractId)
        if (departmentId !== null) await assertAttendanceDayNotClientFinal(tx, {
          legalEntityId,
          departmentId,
          date: entryDate,
        })
        if (departmentId !== null) {
          await assertNoFrozenPeriod(tx, { departmentIds: [departmentId], from: entryDate, to: entryDate })
        }

        if (input.segments.length !== 1) {
          throw new DomainError({
            code: DOMAIN_ERROR_CODES.ValidationFailed,
            status: 422,
            messageAr: 'استبدال الزوج يقبل مقطعاً واحداً',
            messageEn:
              'a replace replaces ONE interval. Several segments on a day are a split shift, ' +
              'which has its own endpoint; this one corrects a single wrong pair.',
            details: { punch_pair_id: pairId, segments: input.segments.length },
          })
        }
        const composed = composeSegment(entryDate, input.segments[0]!)

        // R8 AGAIN, AND HERE THE EVIDENCE IS THE PAIR BEING REPLACED: a replacement that
        // lengthens the day past the automatic pair's own span is a number somebody decided,
        // not a correction of what the machine recorded, so it must be a `discretion`.
        const evidenceSeconds = pair.duration_seconds ?? 0
        const recordId = await recordIdFor(tx, personId, contractId, entryDate)
        if (pair.out_at !== null && composed.seconds > evidenceSeconds) {
          refuseLengtheningBeyondEvidence(
            recordId,
            pair,
            composed,
            { inAt: pair.in_at, outAt: pair.out_at, seconds: evidenceSeconds },
          )
        }

        // DOES THE REPLACEMENT KEEP A REAL PUNCH? One side landing on an instant this pair
        // recorded is the whole test, and it is decided by INSTANT because the body is
        // clocks (§14) — a caller cannot claim an event it did not name.
        const keepsIn = Date.parse(composed.inAt.toISOString()) === pair.in_at.getTime()
        const keepsOut = pair.out_at !== null && Date.parse(composed.outAt.toISOString()) === pair.out_at.getTime()
        const origin: SegmentOrigin = keepsIn || keepsOut ? 'device_repaired' : 'supervisor_typed'
        if (origin === 'supervisor_typed' && input.note === null) {
          throw new DomainError({
            code: DOMAIN_ERROR_CODES.ValidationFailed,
            status: 422,
            messageAr: 'استبدال الزوج بلا بصمة حقيقية يحتاج ملاحظة تبرّره',
            messageEn:
              'the replacement keeps no real punch, so it is supervisor_typed and needs a ' +
              'written reason (R8). A `device_repaired` replacement needs a reason code alone.',
            details: { punch_pair_id: pairId, field: 'note' },
          })
        }

        // Every effective interval of this person, including a segment filed on an adjacent
        // entry date, so the replacement is admitted against the same half-open person-wide
        // rule the exclusion constraint enforces at COMMIT (R1/R7).
        const colliding = await effectiveSegmentsOverlappingInterval(
          tx,
          personId,
          composed.inAt,
          composed.outAt,
          [pair.id],
        )
        if (colliding.length > 0) {
          throw new DomainError({
            code: DOMAIN_ERROR_CODES.AttendanceOverlap,
            status: 409,
            messageAr: 'يوجد حضور فعّال يغطي نفس الفترة — لا يمكن الاستبدال',
            messageEn:
              `the replacement overlaps effective segment ${colliding[0]!.id} of this person ` +
              `(R1: effective segments never overlap across contracts or entry dates)`,
            details: {
              attendance_record_id: recordId,
              punch_pair_id: pairId,
              overlaps: colliding.map((other) => other.id),
            },
          })
        }

        // INSERT THEN SUPERSEDE, in that order (`superseded_by_pair_id` is a plain FK, so
        // the row it points at has to exist first).
        //
        // THE REPLACEMENT DOES NOT RE-CLAIM THE `punch_event`. `punch_pair_one_per_in_event`
        // is a UNIQUE index over `in_event_id` on every row that has one, superseded or not,
        // so a replacement cannot carry the same event while the evidence row still points at
        // it — and R2 («the superseded segment and its events stay readable as evidence») is
        // exactly the reason we do not clear it to make room. The event therefore stays
        // linked to the SUPERSEDED row, and the fact that the replacement kept a real punch
        // is recorded where it belongs: the ORIGIN is `device_repaired` and the pairing
        // method is `manual_completion`. «Keeps a real punch» is a claim about the INSTANT
        // the supervisor re-typed (it lands on a punch this pair recorded), not about
        // re-pointing a foreign key at a row that is evidence.
        const replacementId = await insertReplacementSegment(tx, {
          id: ulid(),
          legalEntityId, personId, contractId, entryDate,
          inAt: composed.inAt, outAt: composed.outAt, seconds: composed.seconds,
          origin,
          // `manual`, not `manual_completion`, and deliberately: the pairing method names how
          // the pair came to exist, and `punch_pair_manual_completion_has_one_event` requires
          // a completion pair to carry exactly one event — which, per the note above, the
          // replacement cannot do without stealing the evidence row's event. The ORIGIN is
          // where «this is real device evidence a human corrected» is recorded (R6), and it
          // is the column every reader and every §15 rule reads.
          pairingMethod: 'manual',
          keptEventIds: { in: null, out: null },
          keptPunchedAt: { in: null, out: null },
          reasonCodeId: input.reason_code_id, note: input.note, actorId: writeCtx.actorId,
          supersede: [pair.id],
        })
        await supersedePairs(tx, [pair.id], replacementId)

        const before = await readDayTotals(tx, personId, contractId, entryDate)
        const newBase = await rederiveSegmentSeconds(tx, personId, contractId, entryDate)
        await rederiveSourceFlag(tx, personId, contractId, entryDate)

        // R8's re-check, because a replace is a resolution of what the machine said and it
        // may land on a base a previously approved raise no longer fits.
        const ceiling = await resolveCeiling(tx, recordId, entryDate)
        if (ceiling !== null) {
          await recheckDiscretionsAgainstBase(tx, recordId, newBase, ceiling, {
            queueItemId: null,
            act: 'pair replacement',
          })
        }

        const trace = await createPayableService().payable(recordId)
        const after = await readDayTotals(tx, personId, contractId, entryDate)

        // P4-FIX-12a / spec §2.9: a write that moves attendance DISPATCHES the
        // `attendance_change` classification run on this transaction. A T-6 replace moves the
        // day's effective segments, so it must reclassify like any other attendance write —
        // without this the record keeps the classification of the pair it just replaced, and a
        // PD-661 cross-contract overlap stays open on a day that no longer overlaps. Same
        // contract as `manual-entry.service.ts` and the offline writers: the consumer never
        // refuses the write (NoActiveRuleSetError / subject halt / locked day are swallowed
        // inside the consumer).
        await attendanceRecordWriteHooks.run({
          tx,
          legalEntityId,
          attendanceRecordIds: [recordId],
          ctx: writeCtx,
          reasonCodeId: input.reason_code_id,
        })

        await resolveCorrectedOver20hItems(tx, {
          sourcePairId: pair.id,
          replacementPairId: replacementId,
          replacementSeconds: composed.seconds,
          legalEntityId,
          actor: writeCtx,
          reasonCodeId: input.reason_code_id,
        })

        await createAuditWriter().write({
          actorId: writeCtx.actorId, actorRole: writeCtx.actorRole, realm: writeCtx.realm,
          legalEntityId,
          entityType: 'punch_pair', entityId: pairId, action: 'update',
          before: {
            in_at: pair.in_at.toISOString(),
            out_at: pair.out_at?.toISOString() ?? null,
            origin: pair.origin,
            device_seconds: before.deviceSeconds,
          },
          after: {
            replacement_punch_pair_id: replacementId,
            in_at: composed.inAt.toISOString(),
            out_at: composed.outAt.toISOString(),
            origin,
            keeps_real_punch: keepsIn || keepsOut,
            device_seconds: after.deviceSeconds,
            payable_seconds: trace.payable_seconds.seconds,
            hour_delta_seconds: after.deviceSeconds - before.deviceSeconds,
          },
          reason: writeCtx.reason ?? input.note ?? 'T-6 replaced a wrong automatic pair',
          reasonCodeId: input.reason_code_id,
          ip: writeCtx.ip ?? null, station: writeCtx.station ?? null, requestId: writeCtx.requestId,
        })

        return {
          replaced: {
            punch_pair_id: pair.id,
            in_at: pair.in_at.toISOString(),
            out_at: pair.out_at?.toISOString() ?? '',
            origin: pair.origin,
          },
          replacement: {
            punch_pair_id: replacementId,
            in_at: composed.inAt.toISOString(),
            out_at: composed.outAt.toISOString(),
            origin,
          },
          record: {
            id: recordId,
            source_flag: after.sourceFlag,
            device_seconds: after.deviceSeconds,
            payable_seconds: trace.payable_seconds.seconds,
          },
        }
      },
    ),
  )
}

// ───────────────────────────────────────────────────── adjustments (R8, §14)

export type PostAdjustmentResult = {
  adjustment: {
    id: string
    attendance_record_id: string
    kind: string
    from_seconds: number
    to_seconds: number
    reason_code_id: string | null
    note: string | null
    /** The row's own instant — the audit trail's anchor, and what T-8 shows beside the row. */
    at: string
  }
  record: { id: string; device_seconds: number; payable_seconds: number }
}

/**
 * R8's FIRST RULE, checked here for BOTH writers: no adjustment on a record with an open
 * `segment_conflict` (409).
 *
 * The hours an adjustment adds are computed on a base the conflict is ABOUT TO CHANGE, so
 * posting first means re-deciding the raise against a different day than the supervisor was
 * shown. The item id is in `details` because the operator's next move is to settle it on
 * T-6, and naming it is the whole usefulness of the refusal.
 */
async function assertNoOpenSegmentConflict(
  tx: Tx,
  personId: string,
  contractId: string,
  entryDate: string,
  recordId: string,
): Promise<void> {
  const { rows } = await tx.query<{ id: string; punch_pair_id: string }>(
    `SELECT q.id, q.subject_ref ->> 'punch_pair_id' AS punch_pair_id
       FROM review_queue_item q
       JOIN punch_pair p ON p.held_by_item_id = q.id
      WHERE q.kind = 'segment_conflict'
        AND q.status <> 'resolved'
        AND p.person_id = $1
        AND p.employment_contract_id = $2
        AND p.entry_date = $3::date
      LIMIT 1`,
    [personId, contractId, entryDate],
  )
  const open = rows[0]
  if (!open) return
  throw new DomainError({
    code: DOMAIN_ERROR_CODES.SegmentConflictOpen,
    status: 409,
    messageAr: 'يوجد تعارض مفتوح على هذا اليوم — احسمه أولاً',
    messageEn:
      `attendance_record ${recordId} carries an open segment_conflict (${open.id}). ` +
      `Resolve it on T-6 before posting an adjustment — R8.`,
    details: {
      attendance_record_id: recordId,
      queue_item_id: open.id,
      person_id: personId,
      entry_date: entryDate,
      punch_pair_id: open.punch_pair_id,
    },
  })
}

/**
 * `POST /attendance/{id}/adjustments` — R8's endpoint, and the one that SUPERSEDES
 * `PUT /attendance/{id}`'s `to_seconds` arm (PD-615; the arm stays accepted, deprecated,
 * and WS-F removes it).
 *
 * **BR-16 IS MEASURED ABOVE THE DAY'S EFFECTIVE SEGMENT SECONDS ON EVERY ORIGIN.** That is
 * the sentence that supersedes PD-615 and amends PD-270: PD-615 and PD-270/BD-B13 both turned
 * a raise into a `discretion` only on a device-evidenced source (`آلي`/`مصلح`/`مرحّل`) and
 * let a `correction` stand on `يدوي`/`مقترح`, which is precisely backwards — those rows hold
 * TYPED or SUGGESTED hours, so a raise on them is a number a person decided, and a
 * `correction` (a change to what happened) is the wrong kind for it. R8 makes the raise a
 * `discretion` everywhere and the ceiling and note with it.
 */
export async function postAdjustment(
  recordId: string,
  input: PostAdjustmentInput,
  writeCtx: WriteContext,
  scopeCtx: ScopeContext,
): Promise<PostAdjustmentResult> {
  const legalEntityId = scopeCtx.principal.legalEntityId
  return inTransaction((tx) =>
    withAttendanceSheetChangeBatch(
      tx,
      { legalEntityId, actorId: writeCtx.actorId, source: 'user', reasonCodeId: input.reason_code_id },
      async () => {
        const { rows } = await tx.query<{
          person_id: string
          employment_contract_id: string
          entry_date: string
          device_seconds: number
          version: number
        }>(
          `SELECT person_id, employment_contract_id, to_char(entry_date, 'YYYY-MM-DD') AS entry_date,
                  device_seconds, version
             FROM attendance_record
            WHERE id = $1 AND legal_entity_id = $2`,
          [recordId, legalEntityId],
        )
        const before = rows[0]
        if (!before) throw new Error(`attendance_record ${recordId} does not exist`)

        const departmentId = await departmentOf(tx, before.employment_contract_id)
        if (departmentId !== null) {
          await assertAttendanceDayNotClientFinal(tx, {
            legalEntityId,
            departmentId,
            date: before.entry_date,
          })
          await assertNoFrozenPeriod(tx, { departmentIds: [departmentId], from: before.entry_date, to: before.entry_date })
        }
        if (before.version !== input.expected_version) {
          throw new DomainError({
            code: DOMAIN_ERROR_CODES.AttendanceRecordVersionConflict,
            status: 409,
            messageAr: `تغيّر السجل إلى نسخة ${before.version} بينما كان الطلب على أساس ${input.expected_version}`,
            messageEn:
              `attendance_record ${recordId} is at version ${before.version}, expected ${input.expected_version}`,
            details: {
              attendance_record_id: recordId,
              expected_version: input.expected_version,
              current_version: before.version,
            },
          })
        }

        await assertNoOpenSegmentConflict(
          tx, before.person_id, before.employment_contract_id, before.entry_date, recordId,
        )

        // THE BASE IS THE EFFECTIVE SEGMENT SECONDS, on EVERY ORIGIN (R8). It is read from
        // the same predicate every reader uses rather than from the stored column, so a held
        // or superseded pair is already outside the number the ceiling is measured against.
        const { rows: segmentRows } = await tx.query<{ total: number }>(
          `SELECT COALESCE(SUM(duration_seconds), 0)::int AS total
             FROM punch_pair
            WHERE person_id = $1 AND employment_contract_id = $2 AND entry_date = $3::date
              AND ${effectiveSegmentPredicateForDay('punch_pair')}`,
          [before.person_id, before.employment_contract_id, before.entry_date],
        )
        const baseSeconds = segmentRows[0]?.total ?? before.device_seconds
        const requestedTo = input.to_seconds.seconds
        const excess = requestedTo - baseSeconds

        if (input.kind === 'discretion' && excess > 0) {
          const ceiling = await resolveCeiling(tx, recordId, before.entry_date)
          const ceilingSeconds = ceiling?.ceilingSeconds ?? 0
          const overrideApproved =
            input.override_id !== null && (await isOverrideApproved(tx, input.override_id, legalEntityId))
          if (excess > ceilingSeconds && !overrideApproved) {
            throw new DomainError({
              code: DOMAIN_ERROR_CODES.DiscretionCeilingExceeded,
              status: 422,
              messageAr: `تجاوز الطلب سقف السماح بالتقدير (${ceiling?.discretionCeilingHours ?? '—'} ساعة)`,
              messageEn:
                `attendance_record ${recordId}: a discretion of ${excess}s above the day's ` +
                `effective segment seconds exceeds the resolved ceiling of ${ceilingSeconds}s ` +
                `with no approved override attached (R8 — the ceiling applies on every origin)`,
              details: {
                attendance_record_id: recordId,
                kind: 'discretion',
                device_seconds: { seconds: baseSeconds },
                requested_to_seconds: { seconds: requestedTo },
                excess_seconds: { seconds: excess },
                ceiling_seconds: { seconds: ceilingSeconds },
                ceiling_rule_id: ceiling?.ruleId ?? null,
                discretion_ceiling_hours: ceiling?.discretionCeilingHours ?? '0',
              },
            })
          }
        }

        // An `approved_reduction` THAT REDUCES NOTHING is refused rather than folded: the
        // field says «a reduction somebody approved», and a request above the base is a
        // caller who has misunderstood it (or means a discretion, which is the other kind
        // and carries the ceiling).
        if (input.kind === 'approved_reduction' && requestedTo > baseSeconds) {
          throw new DomainError({
            code: DOMAIN_ERROR_CODES.ValidationFailed,
            status: 422,
            messageAr: 'التخفيض المعتمد يجب أن يقلّل الساعات — الزيادة تُسجَّل كتعديل تقديري',
            messageEn:
              `an approved_reduction to ${requestedTo}s is above the day's ${baseSeconds}s. ` +
              `Post a discretion instead — R8 makes a raise a discretion on every origin.`,
            details: {
              attendance_record_id: recordId,
              field: 'kind',
              base_seconds: { seconds: baseSeconds },
              requested_to_seconds: { seconds: requestedTo },
            },
          })
        }

        // The running base this row folds against — a fresh recompute inside this same
        // transaction, never the pre-read column (PD-250: `payable_seconds` reads 0 whenever
        // a gate withholds).
        const pre = await createPayableService().payable(recordId)
        const fromSeconds = pre.adjustments.at(-1)?.running_seconds.seconds ?? pre.rounding.to.seconds

        const adjustmentId = ulid()
        // PD-654, BOTH HALVES OF IT. WS-D1 pointed the paste's bare-number door here instead of
        // `GridService.adjust`, and that function was the only place the two questions this write
        // has to answer were both asked:
        //
        //   1. MAY this principal make the edit at all? (permission, else a returned internal
        //      approval station, else 403) — `authorizeWorkflowEdit`, which is `authorizeManualEdit`
        //      verbatim. Dropping it made this a door anyone holding nothing could write through.
        //   2. WHICH station authorised it? — the grant, stamped on the audit row below.
        //
        // Asked in that order, as before. The refusal is main's, byte for byte, because a caller
        // that was refused here on main must not be able to reach the same write through the door
        // that replaced it.
        const grant: WorkflowEditAudit | null = await authorizeWorkflowEdit({
          tx,
          principal: scopeCtx.principal,
          permissionCode: 'attendance.adjustment.create',
          legalEntityId,
          contractId: before.employment_contract_id,
          entryDate: before.entry_date,
          actorId: writeCtx.actorId,
          realm: writeCtx.realm,
        })
        // 3. WHOSE authority was it, and on WHOSE BEHALF? — the same grant, published to the
        //    sheet-change cause so the `returned_holder_edit` EVENT carries it.
        //
        //    The audit row below is not enough on its own. `sheet-recheck.ts` reads
        //    `details.acting_for_user_id` from the CAUSE, not from the audit trail, so an
        //    R8 adjustment made by a delegate under returned-holder authority produced an
        //    approval event saying `acting_for_user_id: null` — the trail could not say whose
        //    authority was spent. The grant is resolved inside this callback (the batch cause
        //    is built before it), so the cause is updated here rather than at the call site.
        setAttendanceSheetChangeCause(tx, { workflowEdit: grant })
        const { rows: inserted } = await tx.query<{ at: Date }>(
          `INSERT INTO attendance_adjustment
             (id, attendance_record_id, kind, from_seconds, to_seconds, reason_code_id, note,
              override_id, actor_id)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
           RETURNING at`,
          [
            adjustmentId, recordId, input.kind, fromSeconds, requestedTo,
            input.reason_code_id, input.note, input.override_id, writeCtx.actorId,
          ],
        )
        const at = inserted[0]?.at ?? new Date()

        const trace = await createPayableService().payable(recordId)
        const { rows: afterRows } = await tx.query<{ device_seconds: number; payable_seconds: number }>(
          'SELECT device_seconds, payable_seconds FROM attendance_record WHERE id = $1',
          [recordId],
        )
        const after = afterRows[0]!

        await createAuditWriter().write({
          actorId: writeCtx.actorId, actorRole: writeCtx.actorRole, realm: writeCtx.realm,
          legalEntityId,
          entityType: 'attendance_adjustment', entityId: adjustmentId, action: 'create',
          before: {
            effective_segment_seconds: { seconds: baseSeconds },
            payable_seconds: { seconds: pre.payable_seconds.seconds },
          },
          after: {
            kind: input.kind,
            from_seconds: fromSeconds,
            to_seconds: requestedTo,
            payable_seconds: { seconds: trace.payable_seconds.seconds },
            override_id: input.override_id,
            // PD-654: the station that authorised this edit, when there was one.
            ...workflowEditAuditBlock(grant),
          },
          reason: writeCtx.reason ?? input.note ?? `adjustment posted: ${input.kind}`,
          reasonCodeId: input.reason_code_id,
          ip: writeCtx.ip ?? null, station: writeCtx.station ?? null, requestId: writeCtx.requestId,
        })

        // P4-FIX-12a / spec §2.9, and this write was the ONE attendance writer that did not do it.
        // An R8 adjustment moves `payable_seconds`, so it is an attendance change like any other
        // and must dispatch the `attendance_change` classification run on THIS transaction — the
        // same contract, and the same swallowed refusals, as the replace above it (`:1039`) and
        // `manual-entry.service.ts`. Without it the day kept the classification of the hours it no
        // longer has, and payroll read a payable nobody had re-derived. A caller arriving through
        // paste was masked by that service's own blanket dispatch, so the gap was only ever visible
        // on the DIRECT adjustment route.
        await attendanceRecordWriteHooks.run({
          tx,
          legalEntityId,
          attendanceRecordIds: [recordId],
          ctx: writeCtx,
          reasonCodeId: input.reason_code_id,
          // The grant travels on the WRITE event as well as on the batch cause above. This
          // dispatch is the one that re-publishes the sheet change for an R8 adjustment, and
          // its consumer normalises an absent marker to an explicit `null`
          // (`subscriptions/edits.ts`), which used to arrive at the re-check as «this write
          // has no grant» and overwrite the one the batch cause held. Carrying it here makes
          // the record-level attribution correct on its own terms.
          workflowEdit: grant,
        })

        return {
          adjustment: {
            id: adjustmentId,
            attendance_record_id: recordId,
            kind: input.kind,
            from_seconds: fromSeconds,
            to_seconds: requestedTo,
            reason_code_id: input.reason_code_id,
            note: input.note,
            at: at.toISOString(),
          },
          record: {
            id: recordId,
            device_seconds: after.device_seconds,
            payable_seconds: trace.payable_seconds.seconds,
          },
        }
      },
    ),
  )
}

/** The same predicate `manual-entry.service.ts:319` uses — «refused unless attached to an
 *  override» has to be checkable inside the refused request. */
async function isOverrideApproved(tx: Tx, overrideId: string, legalEntityId: string): Promise<boolean> {
  const { rows } = await tx.query<{ approved: boolean }>(
    `SELECT status = 'approved' AS approved FROM "override"
      WHERE id = $1 AND legal_entity_id = $2`,
    [overrideId, legalEntityId],
  )
  return rows[0]?.approved ?? false
}
