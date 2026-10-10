import { describe, expect, it, beforeEach } from 'vitest'
import { appRolePool, ownerPool } from '../../setup.js'
import { fixtureId, seedReasonCode, seedUser } from '../../fixtures/p0/index.js'
import {
  seedContractFixture,
  seedLookupsFixture,
  seedOrgFixture,
  seedPersonFixture,
  type LookupsFixture,
  type OrgFixture,
} from '../../fixtures/p1/index.js'
import { seedAttendanceRecordFixture } from '../../fixtures/p3/index.js'

/**
 * Phase-7 exit gate — the DDL of migrations 0701–0708, asserted against a real database.
 *
 * Written in the landed invariant-spec idiom: `ownerPool()` to build a subject and attempt
 * what must be refused (inv-15's «the trigger has to stop the person with every privilege»),
 * `appRolePool()` for the privilege claims (inv-10's 42501).
 *
 * CONVENTIONS §5 / ORCHESTRATION §2.5 A: a fixture creates the SUBJECT, never the OUTCOME.
 * Every case inserts the rows it is about and lets the DATABASE refuse or accept.
 *
 * The `it` names carry the delta item they are the witness of (D1–D7, E1–E19) and the
 * ruling/spec anchor.
 */

const P7_PERIOD = '2026-07'
const P7_PERIOD_NEXT = '2026-08'

/** A module-local id source, so two rows in one test never share a primary key. */
let SEQ = 0
function nextId(prefix: string): string {
  SEQ += 1
  return fixtureId(prefix, SEQ)
}

/**
 * A parameterised INSERT: the spec's subjects are plain rows. Table and column names are
 * literals at every call site; only values are parameters.
 */
async function insert(table: string, values: Record<string, unknown>): Promise<void> {
  const cols = Object.keys(values)
  const params = cols.map((_, i) => `$${i + 1}`)
  await ownerPool().query(
    `INSERT INTO ${table} (${cols.join(', ')}) VALUES (${params.join(', ')})`,
    cols.map((c) => values[c]),
  )
}

type Graph = {
  org: OrgFixture
  lookups: LookupsFixture
  personId: string
  contractId: string
  attendanceRecordId: string
  classificationId: string
  userId: string
}

/** The minimal subject graph every case hangs off. Seeded per TEST (setup.ts truncates). */
async function seedGraph(): Promise<Graph> {
  const org = await seedOrgFixture()
  const lookups = await seedLookupsFixture({ commercialContractId: org.commercialContractId })
  const person = await seedPersonFixture({ n: 1 })
  const contract = await seedContractFixture({
    personId: person.id,
    siteId: org.siteId,
    departmentId: org.openDepartmentId,
    jobTitleId: lookups.jobTitleIds[0],
    gradeId: lookups.gradeIds[0],
    billingTitleId: lookups.billingTitleId,
    billingRate: '2.5000',
  })
  const record = await seedAttendanceRecordFixture({
    employmentContractId: contract.id,
    departmentId: org.openDepartmentId,
    entryDate: `${P7_PERIOD}-01`,
    payableSeconds: 0,
  })
  const user = await seedUser({ id: fixtureId('USERBILL', 1) })
  const classificationId = nextId('BCLS')
  await insert('billing_classification', {
    id: classificationId,
    attendance_record_id: record.id,
    employment_contract_id: contract.id,
    person_id: person.id,
    entry_date: `${P7_PERIOD}-01`,
    source_code: 'roster_comparison',
    actual_seconds: 28800,
    regular_seconds: 28800,
  })
  return {
    org,
    lookups,
    personId: person.id,
    contractId: contract.id,
    attendanceRecordId: record.id,
    classificationId,
    userId: user.id,
  }
}

/** A second attendance record for a contract-day with no classification yet. */
async function secondRecord(g: Graph, day = '02'): Promise<string> {
  const record = await seedAttendanceRecordFixture({
    employmentContractId: g.contractId,
    departmentId: g.org.openDepartmentId,
    entryDate: `${P7_PERIOD}-${day}`,
    payableSeconds: 0,
  })
  return record.id
}

async function insertClassification(
  g: Graph,
  attendanceRecordId: string,
  over: Record<string, unknown> = {},
): Promise<string> {
  const id = nextId('BCLS')
  await insert('billing_classification', {
    id,
    attendance_record_id: attendanceRecordId,
    employment_contract_id: g.contractId,
    person_id: g.personId,
    entry_date: `${P7_PERIOD}-01`,
    source_code: 'roster_comparison',
    actual_seconds: 28800,
    regular_seconds: 28800,
    overtime_seconds: 0,
    overtime_holiday_seconds: 0,
    held_overtime_seconds: 0,
    ...over,
  })
  return id
}

/** A billing_line row, attendance kind by default; overrides select the other kinds. */
async function insertLine(g: Graph, over: Record<string, unknown> = {}): Promise<string> {
  const id = nextId('BLIN')
  await insert('billing_line', {
    id,
    source_kind: 'attendance',
    attendance_record_id: g.attendanceRecordId,
    billing_classification_id: g.classificationId,
    employment_contract_id: g.contractId,
    person_id: g.personId,
    entry_date: `${P7_PERIOD}-01`,
    period_of_work: P7_PERIOD,
    work_package_id: g.org.workPackageId,
    commercial_contract_id: g.org.commercialContractId,
    department_id: g.org.openDepartmentId,
    billing_title_id: g.lookups.billingTitleId,
    grade_id: g.lookups.gradeIds[2],
    hour_class: 'regular',
    classification_source: 'roster_comparison',
    quantity_seconds: 28800,
    uom: 'hour',
    unit_rate: '2.5000',
    rate_source: 'price_list',
    exact_amount: '20.0000',
    amount: '20.0000',
    ...over,
  })
  return id
}

async function insertInvoice(g: Graph, over: Record<string, unknown> = {}): Promise<string> {
  const id = nextId('INVC')
  await insert('invoice', {
    id,
    client_id: g.org.clientId,
    commercial_contract_id: g.org.commercialContractId,
    period: P7_PERIOD,
    status: 'draft',
    ...over,
  })
  return id
}

/** Fields every non-draft invoice needs (0704's `invoice_number_at_issue` CHECK). */
function issuedFields(g: Graph, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    number: `INV-2026-${String(SEQ).padStart(4, '0')}`,
    issued_at: new Date(),
    issued_by: g.userId,
    ...extra,
  }
}

/**
 * Issue a DRAFT invoice the way the issue transaction does: the lines are attached and
 * stamped FIRST (while it is still a draft, which E4's INSERT rail requires), then the
 * invoice moves to `issued`. An invoice created straight as `issued` could never receive a
 * line, so every INV-19 case builds it this way.
 */
async function issueInvoice(g: Graph, invoiceId: string): Promise<void> {
  await ownerPool().query(
    `UPDATE invoice SET status = 'issued', number = $2, issued_at = now(), issued_by = $3
      WHERE id = $1`,
    [invoiceId, `INV-2026-${String(SEQ).padStart(4, '0')}`, g.userId],
  )
}

/**
 * A draft invoice with one invoiced billing_line and one invoice_line, moved to `status`:
 * the lines are attached while it is a draft (E4's INSERT rail), then it is issued.
 */
async function frozenInvoice(
  g: Graph,
  status: 'issued' | 'credited' | 'superseded',
): Promise<{ invoiceId: string; lineId: string; invoiceLineId: string }> {
  const invoiceId = await insertInvoice(g, { status: 'draft' })
  const lineId = await insertLine(g, { status: 'invoiced', invoice_id: invoiceId })
  const invoiceLineId = await insertInvoiceLine(invoiceId)
  await issueInvoice(g, invoiceId)
  if (status === 'credited') {
    await ownerPool().query("UPDATE invoice SET status = 'credited' WHERE id = $1", [invoiceId])
  } else if (status === 'superseded') {
    const replacement = await insertInvoice(g, { period: P7_PERIOD_NEXT })
    await ownerPool().query(
      "UPDATE invoice SET status = 'superseded', superseded_by_invoice_id = $2 WHERE id = $1",
      [invoiceId, replacement],
    )
  }
  return { invoiceId, lineId, invoiceLineId }
}

async function insertInvoiceLine(
  invoiceId: string,
  over: Record<string, unknown> = {},
): Promise<string> {
  const id = nextId('INVL')
  await insert('invoice_line', {
    id,
    invoice_id: invoiceId,
    sort_order: 1,
    description_ar: 'بند احتساب',
    uom: 'hour',
    quantity_seconds: 28800,
    unit_rate: '2.5000',
    amount: '20.0000',
    period_of_work: P7_PERIOD,
    ...over,
  })
  return id
}

/** A ledger entry (and the override + reason code it needs) for a billing_correction. */
async function seedLedgerEntry(): Promise<string> {
  const reasonId = await seedReasonCode({ domain: 'billing', code: `BC${SEQ}` })
  const overrideId = nextId('OVRD')
  await insert('"override"', {
    id: overrideId,
    subject_ref: '{}',
    computed_value: '{}',
    applied_value: '{}',
    reason_code_id: reasonId,
    proposed_by: 'seed',
  })
  const entryId = nextId('LEDG')
  await insert('exception_ledger_entry', {
    id: entryId,
    override_id: overrideId,
    kind: 'applied',
    actor_id: 'seed',
    subject_ref: '{}',
    computed_value: '{}',
    applied_value: '{}',
    reason_code_id: reasonId,
  })
  return entryId
}

async function insertCreditNote(
  g: Graph,
  invoiceId: string,
  over: Record<string, unknown> = {},
): Promise<string> {
  const id = nextId('CRNT')
  await insert('credit_note', {
    id,
    invoice_id: invoiceId,
    reason_code_id: await seedReasonCode({ domain: 'billing', code: `CN${SEQ}` }),
    prepared_by: g.userId,
    ...over,
  })
  return id
}

async function insertCreditNoteLine(
  creditNoteId: string,
  billingLineId: string,
  over: Record<string, unknown> = {},
): Promise<string> {
  const id = nextId('CNLN')
  await insert('credit_note_line', {
    id,
    credit_note_id: creditNoteId,
    billing_line_id: billingLineId,
    uom: 'hour',
    quantity_seconds: 3600,
    ...over,
  })
  return id
}

// ═══════════════════════════════════════════════════ 0702 · billing_classification

describe('0702 · billing_classification — continuity, one live row, column grant', () => {
  let g: Graph
  beforeEach(async () => {
    g = await seedGraph()
  })

  it('refuses a row whose buckets do not sum to actual_seconds (R-1, PRD-INV-1)', async () => {
    const record = await secondRecord(g)
    await expect(
      insertClassification(g, record, { regular_seconds: 28800, overtime_seconds: 3600 }),
    ).rejects.toMatchObject({ code: '23514' })
    await expect(insertClassification(g, record)).resolves.toBeDefined()
  })

  it('allows one LIVE row per record and supersedes it for a re-run (R-13)', async () => {
    const record = await secondRecord(g)
    const live = await insertClassification(g, record)
    await expect(insertClassification(g, record)).rejects.toMatchObject({ code: '23505' })
    await ownerPool().query(
      'UPDATE billing_classification SET superseded_at = now() WHERE id = $1',
      [live],
    )
    await expect(insertClassification(g, record)).resolves.toBeDefined()
  })

  it('E18a: the app role may UPDATE superseded_at but NOT a bucket (42501)', async () => {
    const pool = appRolePool()
    try {
      await expect(
        pool.query('UPDATE billing_classification SET superseded_at = now() WHERE id = $1', [
          g.classificationId,
        ]),
      ).resolves.toBeDefined()
      await expect(
        pool.query('UPDATE billing_classification SET regular_seconds = 1 WHERE id = $1', [
          g.classificationId,
        ]),
      ).rejects.toMatchObject({ code: '42501' })
    } finally {
      await pool.end()
    }
  })
})

// ═══════════════════════════════════════════════════ 0703 · billing_line

describe('0703 · billing_line — subject by kind, money, holds, signs', () => {
  let g: Graph
  beforeEach(async () => {
    g = await seedGraph()
  })

  it('E6/D1: rejects an attendance line with no employment_contract_id (gate K1)', async () => {
    await expect(insertLine(g, { employment_contract_id: null })).rejects.toMatchObject({
      code: '23514',
    })
    await expect(insertLine(g, {})).resolves.toBeDefined()
  })

  it('D1: rejects a non_labor line with no usage, and one that carries a title', async () => {
    const base = {
      source_kind: 'non_labor',
      attendance_record_id: null,
      billing_classification_id: null,
      hour_class: 'non_labor',
      billing_title_id: null,
      uom: 'unit',
      quantity_seconds: null,
      quantity: '1.0000',
    }
    await expect(insertLine(g, base)).rejects.toMatchObject({ code: '23514' })
    await expect(
      insertLine(g, { ...base, billing_title_id: g.lookups.billingTitleId }),
    ).rejects.toMatchObject({ code: '23514' })
  })

  it('D1: rejects a lump_sum line with no price_list_item, and one whose uom is not month', async () => {
    const item = (
      await ownerPool().query<{ id: string }>('SELECT id FROM price_list_item LIMIT 1')
    ).rows[0]?.id
    const base = {
      source_kind: 'lump_sum',
      attendance_record_id: null,
      hour_class: 'regular',
      quantity_seconds: null,
      quantity: '1.0000',
      uom: 'month',
      price_list_item_id: item,
    }
    await expect(insertLine(g, base)).resolves.toBeDefined()
    await expect(insertLine(g, { ...base, price_list_item_id: null })).rejects.toMatchObject({
      code: '23514',
    })
    await expect(
      insertLine(g, { ...base, uom: 'hour', quantity: null, quantity_seconds: 3600 }),
    ).rejects.toMatchObject({ code: '23514' })
  })

  it('E18d: billing_line_quantity_shape refuses both/neither quantity', async () => {
    await expect(
      insertLine(g, { quantity_seconds: 3600, quantity: '1.0000' }),
    ).rejects.toMatchObject({ code: '23514' })
    await expect(
      insertLine(g, { uom: 'month', quantity_seconds: 3600, quantity: '1.0000' }),
    ).rejects.toMatchObject({ code: '23514' })
  })

  it('E18d: billing_line_adjustment_consistent refuses a mismatched adjustment', async () => {
    const original = await insertLine(g)
    await expect(insertLine(g, { source_kind: 'adjustment' })).rejects.toMatchObject({
      code: '23514',
    })
    await expect(
      insertLine(g, { source_kind: 'attendance', adjusts_billing_line_id: original }),
    ).rejects.toMatchObject({ code: '23514' })
  })

  it('R-5: rejects a second priced original, accepts an adjustment and a void', async () => {
    const original = await insertLine(g, { hour_class: 'regular' })
    await expect(insertLine(g, { hour_class: 'regular' })).rejects.toMatchObject({ code: '23505' })
    await expect(
      insertLine(g, {
        source_kind: 'adjustment',
        adjusts_billing_line_id: original,
        hour_class: 'regular',
      }),
    ).resolves.toBeDefined()
    await expect(insertLine(g, { hour_class: 'regular', status: 'void' })).resolves.toBeDefined()
  })

  it('E5: a priced and an INV-21-held line coexist', async () => {
    await expect(insertLine(g, { hour_class: 'overtime' })).resolves.toBeDefined()
    await expect(
      insertLine(g, {
        hour_class: 'overtime',
        status: 'held',
        hold_reason: 'unauthorised_overtime',
        billable: false,
      }),
    ).resolves.toBeDefined()
  })

  it('E18d: two held lines of DIFFERENT reasons coexist on one record/class', async () => {
    // E5's index expression keys only on `unauthorised_overtime`, so a no_rate held half
    // (which has no priced sibling) is not confused with the INV-21 held half.
    await expect(
      insertLine(g, {
        hour_class: 'overtime',
        status: 'held',
        hold_reason: 'unauthorised_overtime',
        billable: false,
      }),
    ).resolves.toBeDefined()
    await expect(
      insertLine(g, {
        hour_class: 'overtime',
        status: 'held',
        hold_reason: 'no_rate',
        billable: false,
        unit_rate: null,
        exact_amount: null,
        amount: null,
        rate_source: 'none',
      }),
    ).resolves.toBeDefined()
  })

  it('D2: a no_rate line carries NO money (never 0.0000)', async () => {
    // 0.0000 is refused: unit_rate NULL must equal no_rate.
    await expect(
      insertLine(g, { status: 'held', hold_reason: 'no_rate', billable: false, unit_rate: '0.0000' }),
    ).rejects.toMatchObject({ code: '23514' })
    await expect(
      insertLine(g, {
        status: 'held',
        hold_reason: 'no_rate',
        billable: false,
        unit_rate: null,
        exact_amount: null,
        amount: null,
        rate_source: 'none',
      }),
    ).resolves.toBeDefined()
  })

  it('D3: a held line may be VOIDED while keeping its hold_reason (R-2)', async () => {
    await expect(
      insertLine(g, {
        hour_class: 'overtime',
        status: 'void',
        hold_reason: 'unauthorised_overtime',
        billable: false,
      }),
    ).resolves.toBeDefined()
    // A draft may NOT carry a hold_reason.
    await expect(insertLine(g, { hold_reason: 'unauthorised_overtime' })).rejects.toMatchObject({
      code: '23514',
    })
  })

  it('E1: a signed adjustment is storable; a negative original is not', async () => {
    const original = await insertLine(g)
    await expect(
      insertLine(g, {
        source_kind: 'adjustment',
        adjusts_billing_line_id: original,
        quantity_seconds: -3600,
        exact_amount: '-9.0000',
        amount: '-9.0000',
      }),
    ).resolves.toBeDefined()
    await expect(
      insertLine(g, { quantity_seconds: -3600, exact_amount: '-9.0000', amount: '-9.0000', hour_class: 'overtime' }),
    ).rejects.toMatchObject({ code: '23514' })
  })

  it('R-6: amount must be the 4-dp truncation of exact_amount (NULL-tolerant)', async () => {
    await expect(
      insertLine(g, { exact_amount: '1.00009', amount: '1.0000' }),
    ).resolves.toBeDefined()
    await expect(
      insertLine(g, { exact_amount: '1.00009', amount: '1.0001', hour_class: 'overtime' }),
    ).rejects.toMatchObject({ code: '23514' })
  })

  it('E19c: an invoiced line names a document; a held line is not billable', async () => {
    await expect(insertLine(g, { status: 'invoiced' })).rejects.toMatchObject({ code: '23514' })
    await expect(
      insertLine(g, { status: 'held', hold_reason: 'no_rate', billable: true }),
    ).rejects.toMatchObject({ code: '23514' })
  })
})

// ═══════════════════════════════════════════════════ 0704 · INV-19

describe('0704 · INV-19 — an issued document freezes its lines', () => {
  let g: Graph
  beforeEach(async () => {
    g = await seedGraph()
  })

  it.each(['issued', 'credited', 'superseded'] as const)(
    'D5/E4: refuses UPDATE and DELETE of the %s invoice\'s lines',
    async (status) => {
      const { lineId, invoiceLineId } = await frozenInvoice(g, status)

      // The owner role is used deliberately: the app role HAS UPDATE on billing_line, so
      // the trigger is the only rail for an issued line (E18b).
      await expect(
        ownerPool().query('UPDATE billing_line SET trace_id = $2 WHERE id = $1', [lineId, 'x']),
      ).rejects.toThrow(/immutable \(INV-19\)/)
      await expect(
        ownerPool().query('DELETE FROM billing_line WHERE id = $1', [lineId]),
      ).rejects.toThrow(/immutable \(INV-19\)/)
      await expect(
        ownerPool().query('UPDATE invoice_line SET description_ar = $2 WHERE id = $1', [invoiceLineId, 'x']),
      ).rejects.toThrow(/immutable \(INV-19\)/)
      await expect(
        ownerPool().query('DELETE FROM invoice_line WHERE id = $1', [invoiceLineId]),
      ).rejects.toThrow(/immutable \(INV-19\)/)
    },
  )

  it('E4: refuses INSERTING a line into an issued invoice and re-pointing one onto it', async () => {
    const invoiceId = await insertInvoice(g, { status: 'issued', ...issuedFields(g) })
    await expect(insertLine(g, { status: 'invoiced', invoice_id: invoiceId })).rejects.toThrow(
      /\(INV-19\)/,
    )
    await expect(insertInvoiceLine(invoiceId)).rejects.toThrow(/\(INV-19\)/)

    // An existing DRAFT line cannot be moved onto the issued invoice.
    const draftInvoice = await insertInvoice(g, { period: P7_PERIOD_NEXT })
    const draftLine = await insertInvoiceLine(draftInvoice)
    await expect(
      ownerPool().query('UPDATE invoice_line SET invoice_id = $2 WHERE id = $1', [draftLine, invoiceId]),
    ).rejects.toThrow(/\(INV-19\)/)
  })

  it('D4/D6: a person_id-ONLY update of an issued line passes; person_id + amount raises', async () => {
    const { lineId } = await frozenInvoice(g, 'issued')
    const other = await seedPersonFixture({ n: 2 })

    // The merge-shaped UPDATE — person_id is the reconciliation link, never on an invoice.
    await expect(
      ownerPool().query('UPDATE billing_line SET person_id = $2 WHERE id = $1', [lineId, other.id]),
    ).resolves.toBeDefined()
    // Anything else alongside person_id is refused.
    await expect(
      ownerPool().query('UPDATE billing_line SET person_id = $2, amount = 1 WHERE id = $1', [
        lineId,
        other.id,
      ]),
    ).rejects.toThrow(/\(INV-19\)/)
  })

  it('D7: an adjusting line on an ISSUED credit note is frozen', async () => {
    const invoiceId = await insertInvoice(g, { status: 'draft' })
    const original = await insertLine(g, { status: 'invoiced', invoice_id: invoiceId })
    await issueInvoice(g, invoiceId)
    const other = await seedUser({ id: fixtureId('USERBILL', 2) })
    // The credit note is built as a DRAFT (the adjusting line cannot be attached once it is
    // issued — E4), then issued.
    const creditNoteId = await insertCreditNote(g, invoiceId, { status: 'draft' })
    const adjusting = await insertLine(g, {
      source_kind: 'adjustment',
      adjusts_billing_line_id: original,
      credit_note_id: creditNoteId,
      quantity_seconds: -3600,
      exact_amount: '-2.5000',
      amount: '-2.5000',
    })
    await ownerPool().query(
      `UPDATE credit_note SET status = 'issued', number = 'CN-2026-0001', issued_at = now(),
              issued_by = $2, approved_by = $3, approved_at = now() WHERE id = $1`,
      [creditNoteId, g.userId, other.id],
    )
    await expect(
      ownerPool().query('UPDATE billing_line SET trace_id = $2 WHERE id = $1', [adjusting, 'x']),
    ).rejects.toThrow(/\(INV-19\)/)
  })

  it('E19a: every INV-19 refusal is SQLSTATE P7001', async () => {
    const { lineId } = await frozenInvoice(g, 'issued')
    await expect(
      ownerPool().query('UPDATE billing_line SET trace_id = $2 WHERE id = $1', [lineId, 'x']),
    ).rejects.toMatchObject({ code: 'P7001' })
  })

  it('still lets a DRAFT invoice\'s line be voided and re-used (R-5, E3)', async () => {
    const invoiceId = await insertInvoice(g, { status: 'draft' })
    const lineId = await insertInvoiceLine(invoiceId, { sort_order: 1 })
    await expect(
      ownerPool().query('UPDATE invoice_line SET voided_at = now() WHERE id = $1', [lineId]),
    ).resolves.toBeDefined()
    // The same sort_order is free once the old row is voided (the partial unique index).
    await expect(insertInvoiceLine(invoiceId, { sort_order: 1 })).resolves.toBeDefined()
  })
})

describe('0704 · the invoice and credit-note rows freeze once issued (D5)', () => {
  let g: Graph
  beforeEach(async () => {
    g = await seedGraph()
  })

  it('refuses an UPDATE of an issued invoice\'s number, and a DELETE', async () => {
    const invoiceId = await insertInvoice(g, { status: 'issued', ...issuedFields(g) })
    await expect(
      ownerPool().query('UPDATE invoice SET number = $2 WHERE id = $1', [invoiceId, 'X']),
    ).rejects.toThrow(/immutable \(INV-19\)/)
    await expect(
      ownerPool().query('UPDATE invoice SET total = 1 WHERE id = $1', [invoiceId]),
    ).rejects.toThrow(/immutable \(INV-19\)/)
    await expect(
      ownerPool().query('DELETE FROM invoice WHERE id = $1', [invoiceId]),
    ).rejects.toThrow(/immutable \(INV-19\)/)
  })

  it('allows issued → credited and issued → superseded, nothing else', async () => {
    const invoiceId = await insertInvoice(g, { status: 'issued', ...issuedFields(g) })
    await expect(
      ownerPool().query('UPDATE invoice SET status = $2 WHERE id = $1', [invoiceId, 'credited']),
    ).resolves.toBeDefined()
    // credited → superseded needs a replacement (in another scope).
    const replacement = await insertInvoice(g, { period: P7_PERIOD_NEXT })
    await expect(
      ownerPool().query(
        'UPDATE invoice SET status = $2, superseded_by_invoice_id = $3 WHERE id = $1',
        [invoiceId, 'superseded', replacement],
      ),
    ).resolves.toBeDefined()
    // A superseded invoice is terminal.
    await expect(
      ownerPool().query('UPDATE invoice SET status = $2 WHERE id = $1', [invoiceId, 'draft']),
    ).rejects.toThrow(/\(INV-19\)/)
  })

  it('E9: a credit note approved/issued names its approver and its number', async () => {
    const invoiceId = await insertInvoice(g, { status: 'issued', ...issuedFields(g) })
    await expect(
      insertCreditNote(g, invoiceId, { status: 'approved' }),
    ).rejects.toMatchObject({ code: '23514' })
    await expect(
      insertCreditNote(g, invoiceId, { status: 'issued', number: 'CN-2026-0002' }),
    ).rejects.toMatchObject({ code: '23514' })
  })

  it('E10: a credit_note_line of an issued credit note is frozen', async () => {
    const invoiceId = await insertInvoice(g, { status: 'draft' })
    const original = await insertLine(g, { status: 'invoiced', invoice_id: invoiceId })
    await issueInvoice(g, invoiceId)
    const other = await seedUser({ id: fixtureId('USERBILL', 2) })
    const creditNoteId = await insertCreditNote(g, invoiceId, { status: 'draft' })
    const cnLine = await insertCreditNoteLine(creditNoteId, original)
    await ownerPool().query(
      `UPDATE credit_note SET status = 'issued', number = 'CN-2026-0003', issued_at = now(),
              issued_by = $2, approved_by = $3, approved_at = now() WHERE id = $1`,
      [creditNoteId, g.userId, other.id],
    )
    await expect(
      ownerPool().query('UPDATE credit_note_line SET amount = 1 WHERE id = $1', [cnLine]),
    ).rejects.toThrow(/\(INV-19\)/)
  })

  it('0704: refuses prepared_by = approved_by and accepts a different approver', async () => {
    const invoiceId = await insertInvoice(g, { status: 'draft' })
    const other = await seedUser({ id: fixtureId('USERBILL', 2) })
    const reasonId = await seedReasonCode({ domain: 'billing', code: 'APP' })
    await expect(
      insert('credit_note', {
        id: nextId('CRNT'),
        invoice_id: invoiceId,
        reason_code_id: reasonId,
        prepared_by: g.userId,
        approved_by: g.userId,
        approved_at: new Date(),
      }),
    ).rejects.toMatchObject({ code: '23514' })
    await expect(
      insert('credit_note', {
        id: nextId('CRNT'),
        invoice_id: invoiceId,
        reason_code_id: reasonId,
        prepared_by: g.userId,
        approved_by: other.id,
        approved_at: new Date(),
      }),
    ).resolves.toBeUndefined()
  })
})

describe('0704 · invoice scope, numbering and money (E3, E7, E8, E19c)', () => {
  let g: Graph
  beforeEach(async () => {
    g = await seedGraph()
  })

  it('E8: refuses a second live draft for one scope, accepts a replacement after supersede', async () => {
    const first = await insertInvoice(g, { status: 'draft' })
    await expect(insertInvoice(g, { status: 'draft' })).rejects.toMatchObject({ code: '23505' })
    // Issue, then supersede the first (a draft cannot move straight to superseded), then a
    // new draft fits the scope.
    await issueInvoice(g, first)
    const replacement = await insertInvoice(g, { period: P7_PERIOD_NEXT })
    await ownerPool().query(
      'UPDATE invoice SET status = $2, superseded_by_invoice_id = $3 WHERE id = $1',
      [first, 'superseded', replacement],
    )
    await expect(insertInvoice(g, { status: 'draft' })).resolves.toBeDefined()
  })

  it('E18d: invoice_number_at_issue refuses an issued invoice with no number', async () => {
    await expect(insertInvoice(g, { status: 'issued' })).rejects.toMatchObject({ code: '23514' })
  })

  it('E7: invoice_line money mirrors billing_line (shape + NUMERIC(40,20) rate)', async () => {
    const invoiceId = await insertInvoice(g, { status: 'draft' })
    // Both quantities set → refused.
    await expect(
      insertInvoiceLine(invoiceId, { sort_order: 2, quantity: '1.0000' }),
    ).rejects.toMatchObject({ code: '23514' })
    // A full-precision rate is stored exactly (no half-up rounding).
    const lineId = await insertInvoiceLine(invoiceId, { sort_order: 3, unit_rate: '2.50000000000000000001' })
    const { rows } = await ownerPool().query<{ unit_rate: string }>(
      'SELECT unit_rate::text AS unit_rate FROM invoice_line WHERE id = $1',
      [lineId],
    )
    expect(rows[0]?.unit_rate).toBe('2.50000000000000000001')
  })
})

// ═══════════════════════════════════════════════════ 0705 · corrections

describe('0705 · billing_correction — client_choice and once-only (E2, E14)', () => {
  let g: Graph
  beforeEach(async () => {
    g = await seedGraph()
  })

  it('E2: client_choice may exist before any line; routed may not', async () => {
    const entryId = await seedLedgerEntry()
    const original = await insertLine(g)
    const base = {
      commercial_contract_id: g.org.commercialContractId,
      period_of_work: P7_PERIOD,
      original_billing_line_id: original,
      cause: 'classification_changed',
      exception_ledger_entry_id: entryId,
    }
    await expect(
      insert('billing_correction', {
        ...base,
        id: nextId('BCOR'),
        basis_ref: 'choice-basis',
        policy_applied: 'client_choice',
        status: 'awaiting_choice',
      }),
    ).resolves.toBeUndefined()
    await expect(
      insert('billing_correction', {
        ...base,
        id: nextId('BCOR'),
        basis_ref: 'routed-basis',
        policy_applied: 'next_period_adjustment',
        status: 'routed',
      }),
    ).rejects.toMatchObject({ code: '23514' })
  })

  it('E14: the same (original, basis) cannot be corrected twice', async () => {
    const entryId = await seedLedgerEntry()
    const original = await insertLine(g)
    const base = {
      commercial_contract_id: g.org.commercialContractId,
      period_of_work: P7_PERIOD,
      original_billing_line_id: original,
      basis_ref: 'basis-x',
      cause: 'manual',
      policy_applied: 'next_period_adjustment',
      status: 'detected',
      exception_ledger_entry_id: entryId,
    }
    await expect(insert('billing_correction', { ...base, id: nextId('BCOR') })).resolves.toBeUndefined()
    await expect(
      insert('billing_correction', { ...base, id: nextId('BCOR') }),
    ).rejects.toMatchObject({ code: '23505' })
  })
})

// ═══════════════════════════════════════════════════ 0706 · non_labor

describe('0706 · non_labor — void, period and series uniqueness (E12, E19c, E19d)', () => {
  let g: Graph
  beforeEach(async () => {
    g = await seedGraph()
  })

  async function item(over: Record<string, unknown> = {}): Promise<string> {
    const kind = (
      await ownerPool().query<{ id: string }>('SELECT id FROM non_labor_kind LIMIT 1')
    ).rows[0]?.id
    const id = nextId('NLIT')
    const seriesId = String(over['series_id'] ?? nextId('NLIS'))
    await ownerPool().query(
      `INSERT INTO non_labor_item_series (id, legal_entity_id, commercial_contract_id)
       SELECT $1, legal_entity_id, id FROM commercial_contract WHERE id = $2
       ON CONFLICT (id) DO NOTHING`,
      [seriesId, g.org.commercialContractId],
    )
    await insert('non_labor_item', {
      id,
      commercial_contract_id: g.org.commercialContractId,
      series_id: seriesId,
      kind_id: kind,
      description_ar: 'كرين',
      uom: 'unit',
      unit_rate: '100.0000',
      valid_from: `${P7_PERIOD}-01`,
      ...over,
    })
    return id
  }

  it('E19d: a retired version permits a new live version in its series; two live versions collide', async () => {
    const seriesId = nextId('NLIS')
    await item({ series_id: seriesId, retired_at: new Date() })
    await expect(item({ series_id: seriesId })).resolves.toBeDefined()
    await expect(item({ series_id: seriesId })).rejects.toMatchObject({ code: '23505' })
  })

  it('E19c: non_labor_usage.period must be the month of used_on', async () => {
    const itemId = await item()
    await expect(
      insert('non_labor_usage', {
        id: nextId('NLUS'),
        non_labor_item_id: itemId,
        work_package_id: g.org.workPackageId,
        commercial_contract_id: g.org.commercialContractId,
        period: P7_PERIOD_NEXT,
        used_on: `${P7_PERIOD}-02`,
        quantity: '1.0000',
        unit_rate: '100.0000',
        recorded_by: g.userId,
      }),
    ).rejects.toMatchObject({ code: '23514' })
  })

  it('E12: a void names its reason; the two travel together', async () => {
    const itemId = await item()
    const base = {
      non_labor_item_id: itemId,
      work_package_id: g.org.workPackageId,
      commercial_contract_id: g.org.commercialContractId,
      period: P7_PERIOD,
      used_on: `${P7_PERIOD}-02`,
      quantity: '1.0000',
      unit_rate: '100.0000',
      recorded_by: g.userId,
    }
    const reasonId = await seedReasonCode({ domain: 'billing', code: 'VOID' })
    await expect(
      insert('non_labor_usage', { ...base, id: nextId('NLUS'), voided_at: new Date() }),
    ).rejects.toMatchObject({ code: '23514' })
    await expect(
      insert('non_labor_usage', {
        ...base,
        id: nextId('NLUS'),
        voided_at: new Date(),
        void_reason_code_id: reasonId,
      }),
    ).resolves.toBeUndefined()
  })
})

// ═══════════════════════════════════════════════════ 0707 · price list + quotations

describe('0707 · price_list_item.person_id and its widened live index (R-9)', () => {
  let g: Graph
  beforeEach(async () => {
    g = await seedGraph()
  })

  it('a title row and a person row coexist; two title rows collide', async () => {
    await expect(
      insert('price_list_item', {
        id: nextId('PLIP'),
        price_list_id: g.lookups.priceListId,
        billing_title_id: g.lookups.billingTitleId,
        grade_id: g.lookups.gradeIds[2],
        hour_class: 'regular',
        person_id: g.personId,
        unit_rate: '9.0000',
        uom: 'hour',
      }),
    ).resolves.toBeUndefined()
    await expect(
      insert('price_list_item', {
        id: nextId('PLIP'),
        price_list_id: g.lookups.priceListId,
        billing_title_id: g.lookups.billingTitleId,
        grade_id: g.lookups.gradeIds[2],
        hour_class: 'regular',
        unit_rate: '3.0000',
        uom: 'hour',
      }),
    ).rejects.toMatchObject({ code: '23505' })
    const other = await seedPersonFixture({ n: 2 })
    await expect(
      insert('price_list_item', {
        id: nextId('PLIP'),
        price_list_id: g.lookups.priceListId,
        billing_title_id: g.lookups.billingTitleId,
        grade_id: g.lookups.gradeIds[2],
        hour_class: 'regular',
        person_id: other.id,
        unit_rate: '8.0000',
        uom: 'hour',
      }),
    ).resolves.toBeUndefined()
  })
})

describe('0707 · quotation acceptance and line voiding (E11, E13)', () => {
  let g: Graph
  beforeEach(async () => {
    g = await seedGraph()
  })

  async function quotation(over: Record<string, unknown> = {}): Promise<string> {
    const id = nextId('QTNO')
    await insert('quotation', {
      id,
      client_id: g.org.clientId,
      title_ar: 'عرض سعر',
      valid_from: `${P7_PERIOD}-01`,
      prepared_by: g.userId,
      status: 'draft',
      ...over,
    })
    return id
  }

  it('E13: accepted requires evidence, and an accepted quotation can be superseded', async () => {
    await expect(
      quotation({ status: 'accepted', accepted_at: new Date(), accepted_by: g.userId }),
    ).rejects.toMatchObject({ code: '23514' })
    const accepted = await quotation({
      status: 'accepted',
      accepted_at: new Date(),
      accepted_by: g.userId,
      accepted_by_contact: 'مدير العميل',
      accepted_evidence_key: 'offer-signed.pdf',
    })
    // A status move to superseded is not an un-acceptance.
    await expect(
      ownerPool().query('UPDATE quotation SET status = $2 WHERE id = $1', [accepted, 'superseded']),
    ).resolves.toBeDefined()
  })

  it('E11: a draft voids a line and adds another at the same sort_order', async () => {
    const quotationId = await quotation()
    const lineId = nextId('QTLN')
    await insert('quotation_line', {
      id: lineId,
      quotation_id: quotationId,
      sort_order: 1,
      kind: 'labor',
      uom: 'hour',
      unit_rate: '2.5000',
    })
    await expect(
      insert('quotation_line', {
        id: nextId('QTLN'),
        quotation_id: quotationId,
        sort_order: 1,
        kind: 'labor',
        uom: 'hour',
        unit_rate: '3.0000',
      }),
    ).rejects.toMatchObject({ code: '23505' })
    await ownerPool().query('UPDATE quotation_line SET voided_at = now() WHERE id = $1', [lineId])
    await expect(
      insert('quotation_line', {
        id: nextId('QTLN'),
        quotation_id: quotationId,
        sort_order: 1,
        kind: 'labor',
        uom: 'hour',
        unit_rate: '3.0000',
      }),
    ).resolves.toBeUndefined()
  })
})

// ═══════════════════════════════════════════════════ 0708 · coverage

describe('0708 · coverage_commitment_snapshot declared gate (E17)', () => {
  let g: Graph
  beforeEach(async () => {
    g = await seedGraph()
  })

  function snapshot(over: Record<string, unknown>): Record<string, unknown> {
    return {
      id: nextId('COVS'),
      commercial_contract_id: g.org.commercialContractId,
      department_id: g.org.openDepartmentId,
      period: P7_PERIOD,
      ...over,
    }
  }

  it('allows coverage_pct NULL at declared 0, refuses a set one, and requires it above 0', async () => {
    await expect(
      insert('coverage_commitment_snapshot', snapshot({ declared_seconds: 0, gap_seconds: 0 })),
    ).resolves.toBeUndefined()
    await expect(
      insert(
        'coverage_commitment_snapshot',
        snapshot({ declared_seconds: 0, gap_seconds: 0, coverage_pct: '1.0000' }),
      ),
    ).rejects.toMatchObject({ code: '23514' })
    await expect(
      insert(
        'coverage_commitment_snapshot',
        snapshot({ declared_seconds: 3600, gap_seconds: 0 }),
      ),
    ).rejects.toMatchObject({ code: '23514' })
    await expect(
      insert(
        'coverage_commitment_snapshot',
        snapshot({ declared_seconds: 3600, gap_seconds: 0, coverage_pct: '1.0000' }),
      ),
    ).resolves.toBeUndefined()
  })
})

// ═══════════════════════════════════════════════════ 0701 / 0705 · contract

describe('0701 / 0705 · commercial_contract parameters and correction policy', () => {
  let g: Graph
  beforeEach(async () => {
    g = await seedGraph()
  })

  it('R-11: accepts correction_policy = client_choice, refuses an unknown policy', async () => {
    await expect(
      ownerPool().query('UPDATE commercial_contract SET correction_policy = $2 WHERE id = $1', [
        g.org.commercialContractId,
        'client_choice',
      ]),
    ).resolves.toBeDefined()
    await expect(
      ownerPool().query('UPDATE commercial_contract SET correction_policy = $2 WHERE id = $1', [
        g.org.commercialContractId,
        'whatever',
      ]),
    ).rejects.toMatchObject({ code: '23514' })
  })

  it('E19c: tax_rate ∈ [0,1) and the multipliers are a JSON object', async () => {
    await expect(
      ownerPool().query('UPDATE commercial_contract SET tax_rate = 1.5 WHERE id = $1', [
        g.org.commercialContractId,
      ]),
    ).rejects.toMatchObject({ code: '23514' })
    await expect(
      ownerPool().query("UPDATE commercial_contract SET billing_class_multipliers = '[]'::jsonb WHERE id = $1", [
        g.org.commercialContractId,
      ]),
    ).rejects.toMatchObject({ code: '23514' })
  })

  it('ships the R-10 defaults', async () => {
    const { rows } = await ownerPool().query<{
      bills_rest_pay: boolean
      billing_class_multipliers: Record<string, string>
      cost_basis: string
      tax_rate: string
      currency: string
      billing_invoice_basis: string
      billing_terms_unconfirmed: boolean
    }>(
      `SELECT bills_rest_pay, billing_class_multipliers, cost_basis, tax_rate::text AS tax_rate,
              currency, billing_invoice_basis, billing_terms_unconfirmed
         FROM commercial_contract WHERE id = $1`,
      [g.org.commercialContractId],
    )
    expect(rows[0]).toMatchObject({
      bills_rest_pay: false,
      billing_class_multipliers: {},
      cost_basis: 'gross_plus_employer_ss',
      tax_rate: '0.1600',
      currency: 'JOD',
      billing_invoice_basis: 'computed',
      billing_terms_unconfirmed: true,
    })
  })
})

// ═══════════════════════════════════════════════════ privileges

describe('0708 / 0703 · privileges', () => {
  let g: Graph
  beforeEach(async () => {
    g = await seedGraph()
  })

  it('the app role cannot DELETE a billing_line', async () => {
    const lineId = await insertLine(g)
    const pool = appRolePool()
    try {
      await expect(
        pool.query('DELETE FROM billing_line WHERE id = $1', [lineId]),
      ).rejects.toMatchObject({ code: '42501' })
    } finally {
      await pool.end()
    }
  })

  it('the app role cannot UPDATE a snapshot row (insert-only, R-13)', async () => {
    const snapId = nextId('PRFT')
    await insert('profitability_snapshot', {
      id: snapId,
      scope_kind: 'commercial_contract',
      scope_ref: g.org.commercialContractId,
      period: P7_PERIOD,
    })
    const pool = appRolePool()
    try {
      await expect(
        pool.query('UPDATE profitability_snapshot SET revenue = 1 WHERE id = $1', [snapId]),
      ).rejects.toMatchObject({ code: '42501' })
      await expect(
        pool.query('DELETE FROM profitability_snapshot WHERE id = $1', [snapId]),
      ).rejects.toMatchObject({ code: '42501' })
    } finally {
      await pool.end()
    }
  })
})
