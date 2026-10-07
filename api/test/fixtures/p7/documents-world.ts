import { PERMISSIONS } from '../../authz/matrix.js'
import { fixtureId, seedReasonCode, seedUser } from '../p0/index.js'
import {
  seedContractFixture,
  seedLookupsFixture,
  seedOrgFixture,
  seedPersonFixture,
  type LookupsFixture,
  type OrgFixture,
} from '../p1/index.js'
import { seedAttendanceRecordFixture } from '../p3/index.js'
import {
  completeDepartmentDaysFixture,
  registerApprovalFixtureHooks,
} from '../approval/complete-sheets.js'
import { seedRosterCoverFixture } from '../p2/index.js'
import { lineAmount } from '../../../src/money/billing/index.js'
import type { ScopeContext } from '../../../src/kernel/iam/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { ownerPool } from '../../setup.js'
import { withTransaction } from '../../../src/platform/db/tx.js'
import { recheckSheets } from '../../../src/surfaces/workflow/sheet-recheck.js'
import { readAttendanceDayApprovals } from '../../../src/surfaces/workflow/attendance-approval-predicate.js'

/**
 * `documents-world.ts` — the shared arrange world for the P7-T04β DOCUMENTS lane
 * (inv-19, corrections, invoices/templates, quotations, non-labor).
 *
 * ORCHESTRATION §2.5 A / CONVENTIONS §5: a fixture creates the SUBJECT of a test, never its
 * OUTCOME. This file seeds:
 *   · the org skeleton (client, commercial contract, site, departments, work package),
 *   · the title/grade/price-list catalogue,
 *   · persons and their employment contracts,
 *   · the persisted billing INPUT (`billing_classification`) and the priced subject a run
 *     would have produced (`billing_line`) — the invoice under test aggregates THESE.
 *
 * It never writes an `invoice`, an `invoice_line`, a `credit_note`, a `billing_correction`
 * or any price-list row an acceptance is supposed to create. Where a test needs an earlier
 * OUTCOME as its own subject («issue an invoice, then correct it»), it obtains it by calling
 * the seam in its arrange step — `createInvoiceService().createDraft` then `.issue` — which
 * is exactly what makes those specs red today (the owedBy throw names `P7-T07`).
 *
 * IDS are deterministic (`fixtureId`), `insert` is a plain parameterised INSERT, and every
 * money value is a decimal STRING (INV-5): the helper computes line amounts through the ONE
 * billing money module (`money/billing/amounts.ts`, R-6), never with JS arithmetic.
 */

/** The work month the corrections fixture and the invoice specs are built around. */
export const DOC_PERIOD = '2026-07'
/** The next month a `next_period_adjustment` lands in. */
export const DOC_NEXT_PERIOD = '2026-08'

const HOUR = 3600

/** Sale rates per hour class, from the seeded price list (`seedLookupsFixture`). */
export const DOC_RATES = {
  regular: '2.5000',
  overtime: '3.7500',
  overtime_holiday: '3.7500',
  rest_pay: '5.0000',
} as const

export type DocHourClass = keyof typeof DOC_RATES

/**
 * Plain parameterised INSERT — table and column names are literals at every call site,
 * only values are parameters (the schema-0701-0708 idiom).
 */
export async function insertRow(table: string, values: Record<string, unknown>): Promise<void> {
  const cols = Object.keys(values)
  const params = cols.map((_, i) => `$${i + 1}`)
  await ownerPool().query(
    `INSERT INTO ${table} (${cols.join(', ')}) VALUES (${params.join(', ')})`,
    cols.map((c) => values[c]),
  )
}

/** Nothing in this lane may leave a row behind on failure: one counter keys every id. */
let SEQ = 0
export function nextDocId(prefix: string): string {
  SEQ += 1
  return fixtureId(prefix, SEQ)
}

export type DocPerson = {
  id: string
  nameAr: string
  contractId: string
}

export type DocumentsWorld = {
  org: OrgFixture
  lookups: LookupsFixture
  people: readonly DocPerson[]
  /** A fully-permitted staff account, for `ScopeContext.principal`. */
  readerUserId: string
  /** A DIFFERENT account — the second approver a credit note needs. */
  approverUserId: string
}

export type SeedDocumentsWorldOptions = {
  /** The persons to seed, by Arabic name (also the string-search subjects of `no-names`). */
  names?: readonly string[]
  /** `commercial_contract.correction_policy` written onto the single commercial contract. */
  correctionPolicy?: 'credit_note' | 'next_period_adjustment' | 'client_choice' | null
  /** `commercial_contract.tax_rate` (0701 default 0.1600). */
  taxRate?: string
  /** When true, seed a roster cover for the work month and one 8 h `day_classification`
   *  per person-day (the corrections world needs a real phase-4 subject the writer maps). */
  withDayClassifications?: boolean
}

/**
 * The skeleton: org + catalogue + N persons/contracts + two staff accounts. It creates no
 * attendance, no classification and no line — `addAttendanceDay` writes those, one day at a
 * time, so a spec's own scenario is readable.
 */
export async function seedDocumentsWorld(
  options: SeedDocumentsWorldOptions = {},
): Promise<DocumentsWorld> {
  const org = await seedOrgFixture()
  const lookups = await seedLookupsFixture({
    commercialContractId: org.commercialContractId,
    // A draft list never prices (the wave-1 ruling on «in force»): the priced world's list is active.
    priceListStatus: 'active',
  })

  if (options.correctionPolicy !== undefined) {
    await ownerPool().query(
      'UPDATE commercial_contract SET correction_policy = $2 WHERE id = $1',
      [org.commercialContractId, options.correctionPolicy],
    )
  }
  if (options.taxRate !== undefined) {
    await ownerPool().query('UPDATE commercial_contract SET tax_rate = $2 WHERE id = $1', [
      org.commercialContractId,
      options.taxRate,
    ])
  }

  const names = options.names ?? DEFAULT_NAMES
  const people: DocPerson[] = []
  for (const [index, nameAr] of names.entries()) {
    const n = index + 1
    const person = await seedPersonFixture({ n, nameAr })
    const contract = await seedContractFixture({
      n,
      personId: person.id,
      siteId: org.siteId,
      departmentId: org.openDepartmentId,
      workPackageId: org.workPackageId,
      jobTitleId: lookups.jobTitleIds[0],
      gradeId: lookups.gradeIds[2],
      billingTitleId: lookups.billingTitleId,
      billingRate: DOC_RATES.regular,
    })
    people.push({ id: person.id, nameAr, contractId: contract.id })
  }

  const reader = await seedUser({ id: fixtureId('USERDOC', 1) })
  const approver = await seedUser({ id: fixtureId('USERDOC', 2) })

  if (options.withDayClassifications) {
    // PD-137: without a phase-2 roster covering `entryDate`, `0301`'s AFTER INSERT walk
    // flags the record out of roster and the payable guard withholds the day — which the
    // billing specs read as a silently zero classification. The cover is mandatory here.
    await seedRosterCoverFixture({
      contractIds: people.map((p) => p.contractId),
      period: DOC_PERIOD,
      hours: 8,
    })
  }

  return { org, lookups, people, readerUserId: reader.id, approverUserId: approver.id }
}

/** The three names the corrections fixture uses (corrections.json's `person` fields). */
export const CORRECTION_NAMES = ['أحمد علي', 'سمير محمد', 'خالد عيد'] as const
const DEFAULT_NAMES = ['ماهر كفنيّ', ...CORRECTION_NAMES] as const

export function personNamed(world: DocumentsWorld, nameAr: string): DocPerson {
  const person = world.people.find((p) => p.nameAr === nameAr)
  if (!person) throw new Error(`documents-world: no person named ${nameAr}`)
  return person
}

export type DocBucket = { hour_class: DocHourClass; seconds: number }

export type DocDay = {
  recordId: string
  classificationId: string
  lineIds: readonly string[]
}

/**
 * One attendance day for one person: the persisted `billing_classification` (billing's
 * INPUT, R-1) and one priced `billing_line` per non-zero class. `actual_seconds` is the sum
 * of the buckets, so 0702's continuity CHECK holds by construction.
 */
export async function addAttendanceDay(
  world: DocumentsWorld,
  personId: string,
  entryDate: string,
  buckets: readonly DocBucket[],
  options: { completeApproval?: boolean } = {},
): Promise<DocDay> {
  registerApprovalFixtureHooks()
  const person = world.people.find((p) => p.id === personId)
  if (!person) throw new Error(`documents-world: person ${personId} is not in the world`)
  const period = entryDate.slice(0, 7)
  const actualSeconds = buckets.reduce((sum, b) => sum + b.seconds, 0)

  const record = await seedAttendanceRecordFixture({
    employmentContractId: person.contractId,
    departmentId: world.org.openDepartmentId,
    entryDate,
    payableSeconds: 0,
  })

  if (options.completeApproval !== false) {
    await completeDepartmentDaysFixture({ departmentId: world.org.openDepartmentId, yearMonth: period })
  }
  const approval = options.completeApproval === false
    ? null
    : (await readAttendanceDayApprovals(ownerPool(), {
        legalEntityId: world.org.legalEntityId,
        attendanceRecordIds: [record.id],
      }))[0]
  if (options.completeApproval !== false && (!approval?.approved || !approval.approval_instance_id || !approval.approved_fingerprint)) {
    throw new Error(`documents-world: attendance record ${record.id} has no completed approval basis`)
  }

  const byClass: Record<DocHourClass, number> = {
    regular: 0,
    overtime: 0,
    overtime_holiday: 0,
    rest_pay: 0,
  }
  for (const bucket of buckets) byClass[bucket.hour_class] += bucket.seconds

  const classificationId = nextDocId('BCLS')
  await insertRow('billing_classification', {
    id: classificationId,
    attendance_record_id: record.id,
    employment_contract_id: person.contractId,
    person_id: person.id,
    entry_date: entryDate,
    source_code: 'roster_comparison',
    actual_seconds: actualSeconds,
    regular_seconds: byClass.regular,
    overtime_seconds: byClass.overtime,
    overtime_holiday_seconds: byClass.overtime_holiday,
    held_overtime_seconds: 0,
  })

  const lineIds: string[] = []
  for (const bucket of buckets) {
    if (bucket.seconds === 0) continue
    const unitRate = DOC_RATES[bucket.hour_class]
    const money = lineAmount({ quantitySeconds: bucket.seconds, unitRate })
    const lineId = nextDocId('BLIN')
    await insertRow('billing_line', {
      id: lineId,
      source_kind: 'attendance',
      attendance_record_id: record.id,
      billing_classification_id: classificationId,
      employment_contract_id: person.contractId,
      person_id: person.id,
      entry_date: entryDate,
      period_of_work: period,
      work_package_id: world.org.workPackageId,
      commercial_contract_id: world.org.commercialContractId,
      department_id: world.org.openDepartmentId,
      billing_title_id: world.lookups.billingTitleId,
      grade_id: world.lookups.gradeIds[2],
      hour_class: bucket.hour_class,
      classification_source: 'roster_comparison',
      quantity_seconds: bucket.seconds,
      uom: 'hour',
      unit_rate: unitRate,
      rate_source: 'price_list',
      price_list_item_id: null,
      exact_amount: money.exactAmount,
      amount: money.amount,
      billable: true,
      status: 'draft',
      approval_instance_id: approval?.approval_instance_id ?? null,
      approved_fingerprint: approval?.approved_fingerprint ?? null,
    })
    lineIds.push(lineId)
  }

  return { recordId: record.id, classificationId, lineIds }
}

/**
 * The corrections fixture's BEFORE state (corrections.json, spec §2.7, gate.md:20-22): three
 * named men and four July days, already priced. The test then flips / rejects / overrides
 * the work and runs the detector; the invoice the detector corrects is obtained through the
 * seam, never seeded here.
 */
export async function seedCorrectionsWorld(
  policy: 'credit_note' | 'next_period_adjustment' | 'client_choice' = 'next_period_adjustment',
): Promise<DocumentsWorld> {
  const world = await seedDocumentsWorld({
    names: CORRECTION_NAMES,
    correctionPolicy: policy,
    withDayClassifications: true,
  })
  const ahmed = personNamed(world, 'أحمد علي')
  const samir = personNamed(world, 'سمير محمد')
  const khaled = personNamed(world, 'خالد عيد')

  // The phases-4 subject and the BEFORE state (corrections.json): the days the flip later
  // re-opens (2026-07-10, 2026-07-11), the rejected day and the فروقات day.
  await addPhase4Day(world, ahmed.id, '2026-07-10', [
    { kind: 'basic', seconds: 8 * HOUR },
    { kind: 'authorised_overtime', seconds: 2 * HOUR },
  ])
  await addPhase4Day(world, ahmed.id, '2026-07-11', [
    { kind: 'holiday', seconds: 10 * HOUR },
  ])
  await addPhase4Day(world, samir.id, '2026-07-14', [{ kind: 'basic', seconds: 8 * HOUR }])
  await addPhase4Day(world, khaled.id, '2026-07-31', [{ kind: 'basic', seconds: 8 * HOUR }])
  return world
}

/** The reason code a credit note / correction needs (`credit_note.reason_code_id NOT NULL`). */
export function seedBillingReason(code = 'CORRECT'): Promise<string> {
  return seedReasonCode({ domain: 'billing', code })
}

/** A fully-permitted staff reader scoped to the whole estate (the a02 `fullyPermitted` idiom). */
export function scopeContext(org: OrgFixture, asOf: string = DOC_PERIOD): ScopeContext {
  return {
    principal: {
      userAccountId: 'DOCREADER000000000000000000',
      realm: 'staff',
      roles: ['commercial'],
      permissions: [...PERMISSIONS],
      legalEntityId: org.legalEntityId,
    },
    scopes: [
      { kind: 'legal_entity', ref: org.legalEntityId },
      { kind: 'client', ref: org.clientId },
      { kind: 'site', ref: org.siteId },
      { kind: 'department', ref: org.openDepartmentId },
      { kind: 'work_package', ref: org.workPackageId },
    ],
    asOf,
  }
}

/** A write context for a named actor; `reason` is carried when the action is sensitive. */
export function writeContext(actorId: string, reason?: string): WriteContext {
  return {
    actorId,
    actorRole: 'commercial',
    realm: 'staff',
    requestId: `documents-${SEQ}`,
    ...(reason === undefined ? {} : { reason }),
  }
}

/** A `count(*)` helper that returns a number (the inv specs' idiom). */
export async function countRows(sql: string, params: unknown[] = []): Promise<number> {
  const { rows } = await ownerPool().query<{ count: string }>(sql, params)
  return Number(rows[0]?.count ?? '0')
}

/* ────────────────────────────────────── the phase-4 subject for the corrections specs */
//
// R-1 IS THE POINT OF THESE HELPERS. `billing_classification` is the OUTPUT of T06's
// writer — a mapping of the persisted `day_classification` row. A correction spec that
// hand-writes a `billing_classification` row would bake the mapping into the test and stay
// green even if the writer mapped wrongly. So the corrections world seeds:
//   · the phase-4 SUBJECT (`day_classification`, one row per record, 0400:118),
//   · obtains `billing_classification` through `createBillingClassificationWriter()` (T06),
//   · prices the resulting lines the way a billing run would (`lineAmount`, R-6).
//
// This module may import the billing barrel: it is a test fixture, not `api/src`.

/** The writer as the production run would call it — T06's `BillingClassificationWriter`. */
export async function writeClassificationsViaWriter(
  attendanceRecordIds: readonly string[],
  ctx: WriteContext,
): Promise<void> {
  const { createBillingClassificationWriter } = await import(
    '../../../src/money/billing/index.js'
  )
  await createBillingClassificationWriter().writeFor(attendanceRecordIds, ctx)
}

export type Phase4Day = {
  /** The record's own id, for `writeClassificationsViaWriter`. */
  recordId: string
  /** The `day_classification` id (one row per record, updated in place on a re-open). */
  dayClassificationId: string
  lineIds: readonly string[]
}

/**
 * The correction specs' SUBJECT: for each person-day, an `attendance_record` and the
 * persisted `day_classification` row phase 4 leaves behind, then T06's writer maps them into
 * `billing_classification`, then a billing-run-shaped pricer writes one line per non-zero
 * bucket.
 *
 * The buckets are given in `day_classification` terms (`basic`, `overtime` split into
 * `authorised`/`unauthorised`, `rest_day`, `holiday`), which is the vocabulary the re-open
 * in `reopenDay` updates. The mapping to billing's three classes is the WRITER's (R-1), not
 * this fixture's.
 */
export async function addPhase4Day(
  world: DocumentsWorld,
  personId: string,
  entryDate: string,
  buckets: readonly Phase4Bucket[],
  options: { completeApproval?: boolean } = {},
): Promise<Phase4Day> {
  registerApprovalFixtureHooks()
  const person = world.people.find((p) => p.id === personId)
  if (!person) throw new Error(`documents-world: person ${personId} is not in the world`)
  const period = entryDate.slice(0, 7)
  const actualSeconds = buckets.reduce((sum, b) => sum + b.seconds, 0)

  const record = await seedAttendanceRecordFixture({
    employmentContractId: person.contractId,
    departmentId: world.org.openDepartmentId,
    entryDate,
    deviceSeconds: actualSeconds,
    payableSeconds: actualSeconds,
  })

  const byBucket: Record<Phase4BucketKind, number> = {
    basic: 0,
    authorised_overtime: 0,
    unauthorised_overtime: 0,
    rest_day: 0,
    holiday: 0,
  }
  for (const bucket of buckets) byBucket[bucket.kind] += bucket.seconds
  const overtime = byBucket.authorised_overtime + byBucket.unauthorised_overtime
  if (byBucket.basic + overtime + byBucket.rest_day + byBucket.holiday !== actualSeconds) {
    throw new Error('documents-world: the buckets do not sum to actual_seconds (INV-1)')
  }

  // The fixture materializes a classified day without running the classifier. Its synthetic
  // provenance must be complete: readiness treats a real `running` run as an active blocker.
  // One draft rule set for the file.
  const ruleSetId = fixtureId('RSDOCS', 1)
  const runId = fixtureId('CRUNDOCS', 1)
  await ownerPool().query(
    `INSERT INTO rule_set (id, legal_entity_id, name, kind, status, version, created_by)
     VALUES ($1, default_legal_entity_id(), 'p7 documents', 'system', 'draft', 1, 'fixture')
     ON CONFLICT (id) DO NOTHING`,
    [ruleSetId],
  )
  await ownerPool().query(
    `INSERT INTO classification_run
       (id, legal_entity_id, scope_kind, scope_ref, period, trigger_kind, status, rule_set_id,
        record_count, finished_at)
     VALUES ($1, default_legal_entity_id(), 'person', $2, $3, 'manual', 'complete', $4,
             1, now())
     ON CONFLICT (id) DO NOTHING`,
    [runId, person.id, period, ruleSetId],
  )

  const dayClassificationId = nextDocId('DCLS')
  await insertRow('day_classification', {
    id: dayClassificationId,
    attendance_record_id: record.id,
    employment_contract_id: person.contractId,
    person_id: person.id,
    entry_date: entryDate,
    roster_seconds: 8 * HOUR,
    roster_day_kind: 'work',
    actual_seconds: actualSeconds,
    basic_seconds: byBucket.basic,
    overtime_seconds: overtime,
    rest_day_seconds: byBucket.rest_day,
    holiday_seconds: byBucket.holiday,
    authorised_overtime_seconds: byBucket.authorised_overtime,
    unauthorised_overtime_seconds: byBucket.unauthorised_overtime,
    rule_set_id: ruleSetId,
    rule_set_version: 1,
    classification_source: 'roster_comparison',
    qualifies_as_worked_day: true,
    input_hash: `documents-${dayClassificationId}`,
    computed_by_run_id: runId,
  })

  await writeClassificationsViaWriter([record.id], writeContext(world.readerUserId))
  if (options.completeApproval !== false) {
    await completeDepartmentDaysFixture({ departmentId: world.org.openDepartmentId, yearMonth: period })
  }
  const approval = options.completeApproval === false
    ? null
    : (await readAttendanceDayApprovals(ownerPool(), {
        legalEntityId: world.org.legalEntityId,
        attendanceRecordIds: [record.id],
      }))[0]
  if (options.completeApproval !== false && (!approval?.approved || !approval.approval_instance_id || !approval.approved_fingerprint)) {
    throw new Error(`documents-world: attendance record ${record.id} has no completed approval basis`)
  }
  const lineIds = await priceClassification(world, record.id, period, approval)
  return { recordId: record.id, dayClassificationId, lineIds }
}

export type Phase4BucketKind =
  | 'basic'
  | 'authorised_overtime'
  | 'unauthorised_overtime'
  | 'rest_day'
  | 'holiday'

export type Phase4Bucket = { kind: Phase4BucketKind; seconds: number }

/**
 * The re-open: phase 4 changes the SUBJECT (the T-9 signed sheet / the rejected day / the
 * فروقات override), one `day_classification` row updated IN PLACE (`0400:118`
 * `day_classification_record_unique`, the runner's `updateMany`), then billing is re-derived
 * through T06's writer and T10's detector. `attendance_record.payable_seconds` moves with the
 * actual hours so the record and its classification agree.
 */
export async function reopenDay(
  world: DocumentsWorld,
  personId: string,
  entryDate: string,
  buckets: readonly Phase4Bucket[],
  ctx: WriteContext,
  options: { completeApproval?: boolean } = {},
): Promise<void> {
  const person = world.people.find((p) => p.id === personId)
  if (!person) throw new Error(`documents-world: person ${personId} is not in the world`)
  const actualSeconds = buckets.reduce((sum, b) => sum + b.seconds, 0)
  const byBucket: Record<Phase4BucketKind, number> = {
    basic: 0,
    authorised_overtime: 0,
    unauthorised_overtime: 0,
    rest_day: 0,
    holiday: 0,
  }
  for (const bucket of buckets) byBucket[bucket.kind] += bucket.seconds
  const overtime = byBucket.authorised_overtime + byBucket.unauthorised_overtime

  const { rows } = await ownerPool().query<{
    record_id: string
    day_id: string
    legal_entity_id: string
    department_id: string
  }>(
    `SELECT dc.attendance_record_id AS record_id, dc.id AS day_id,
            ar.legal_entity_id, ar.department_id
       FROM day_classification dc
       JOIN attendance_record ar ON ar.id = dc.attendance_record_id
      WHERE ar.person_id = $1 AND ar.entry_date = $2`,
    [personId, entryDate],
  )
  const row = rows[0]
  if (!row) throw new Error(`documents-world: no day_classification for ${personId} ${entryDate}`)

  await ownerPool().query(
    `UPDATE day_classification
        SET actual_seconds = $2, basic_seconds = $3, overtime_seconds = $4,
            rest_day_seconds = $5, holiday_seconds = $6, authorised_overtime_seconds = $7,
            unauthorised_overtime_seconds = $8, computed_at = now()
      WHERE id = $1`,
    [
      row.day_id,
      actualSeconds,
      byBucket.basic,
      overtime,
      byBucket.rest_day,
      byBucket.holiday,
      byBucket.authorised_overtime,
      byBucket.unauthorised_overtime,
    ],
  )
  // PD-110: `payable_seconds` is written only by the payable layer; the fixture stands in for
  // its recompute with the p3 fixtures' own escape (attendance-records.ts:210-218) — one
  // client, one transaction, `tajwal.payable_recompute` on. A bare UPDATE was refused by the
  // trigger and stopped every correction spec before T10's seam (wave-1 review).
  const client = await ownerPool().connect()
  try {
    await client.query('BEGIN')
    await client.query(`SELECT set_config('tajwal.payable_recompute', 'on', true)`)
    await client.query('UPDATE attendance_record SET payable_seconds = $2 WHERE id = $1', [
      row.record_id,
      actualSeconds,
    ])
    await client.query('COMMIT')
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  } finally {
    client.release()
  }

  await writeClassificationsViaWriter([row.record_id], ctx)
  if (row.department_id) {
    await withTransaction((tx) => recheckSheets(tx, [{ departmentId: row.department_id, sheetDate: entryDate }], {
      legalEntityId: row.legal_entity_id,
      actorId: ctx.actorId,
      source: 'user',
    }))
    if (options.completeApproval !== false) {
      await completeDepartmentDaysFixture({ departmentId: row.department_id, yearMonth: entryDate.slice(0, 7) })
    }
  }
  void person
}

/**
 * One `billing_line` per non-zero class of the classification T06 just wrote — the billing
 * run's pricing step (§2.2/§2.3), through the ONE money module (R-6). `period_of_work` is the
 * month the WORK belongs to (§5.7.1a).
 */
async function priceClassification(
  world: DocumentsWorld,
  recordId: string,
  period: string,
  approval: { approval_instance_id: string | null; approved_fingerprint: string | null } | null | undefined,
): Promise<string[]> {
  const { rows } = await ownerPool().query<{
    id: string
    person_id: string
    employment_contract_id: string
    entry_date: string
    regular_seconds: number
    overtime_seconds: number
    overtime_holiday_seconds: number
  }>(
    `SELECT id, person_id, employment_contract_id, entry_date::text AS entry_date,
            regular_seconds, overtime_seconds, overtime_holiday_seconds
       FROM billing_classification
      WHERE attendance_record_id = $1 AND superseded_at IS NULL`,
    [recordId],
  )
  const classification = rows[0]
  if (!classification) {
    throw new Error('documents-world: the writer produced no billing_classification row')
  }
  const buckets: Array<{ hour_class: DocHourClass; seconds: number }> = [
    { hour_class: 'regular', seconds: classification.regular_seconds },
    { hour_class: 'overtime', seconds: classification.overtime_seconds },
    { hour_class: 'overtime_holiday', seconds: classification.overtime_holiday_seconds },
  ]

  const lineIds: string[] = []
  for (const bucket of buckets) {
    if (bucket.seconds === 0) continue
    const unitRate =
      bucket.hour_class === 'regular' ? DOC_RATES.regular : DOC_RATES.overtime_holiday
    const money = lineAmount({ quantitySeconds: bucket.seconds, unitRate })
    const lineId = nextDocId('BLIN')
    await insertRow('billing_line', {
      id: lineId,
      source_kind: 'attendance',
      attendance_record_id: recordId,
      billing_classification_id: classification.id,
      employment_contract_id: classification.employment_contract_id,
      person_id: classification.person_id,
      entry_date: classification.entry_date,
      period_of_work: period,
      work_package_id: world.org.workPackageId,
      commercial_contract_id: world.org.commercialContractId,
      department_id: world.org.openDepartmentId,
      billing_title_id: world.lookups.billingTitleId,
      grade_id: world.lookups.gradeIds[2],
      hour_class: bucket.hour_class,
      classification_source: 'roster_comparison',
      quantity_seconds: bucket.seconds,
      uom: 'hour',
      unit_rate: unitRate,
      rate_source: 'price_list',
      price_list_item_id: null,
      exact_amount: money.exactAmount,
      amount: money.amount,
      billable: true,
      status: 'draft',
      approval_instance_id: approval?.approval_instance_id ?? null,
      approved_fingerprint: approval?.approved_fingerprint ?? null,
    })
    lineIds.push(lineId)
  }
  return lineIds
}
