import { beforeEach, describe, expect, it } from 'vitest'
import { createOverrideService } from '../../../src/kernel/audit/index.js'
import { fixtureId, seedReasonCode, seedUser } from '../../fixtures/p0/index.js'
import { appRolePool, ownerPool } from '../../setup.js'

/**
 * Phase-0 exit gate, `api/test/gates/p0/override-ledger.spec.ts` (gate.md §2):
 * "`proposed → approved → applied` writes one `exception_ledger_entry`; `void`
 * writes the reversal; the ledger rejects `UPDATE`; `applied` without `approved`
 * is impossible".
 *
 * The service scenarios are green when P0-T06 lands (`createOverrideService()`
 * throws today). The last two describes are pure schema and pass already —
 * migration 0004's CHECK constraints make an unapproved application unreachable and
 * its REVOKEs make the ledger append-only — and they are written against the
 * database directly so that the guarantee is proven by the thing that enforces it
 * rather than by the service that is supposed to respect it.
 *
 * Why these two tables exist at all: the verification analysis counted roughly two
 * hundred hand-adjusted cells in the customer's payroll files with no author, no
 * reason and no date (PRD §1, R5, §8.2). Each was a live money decision that nobody
 * could reconstruct. BR-16 answers it, and third meeting §5.2 splits the answer in
 * two, which is the distinction this whole file is about:
 *
 *   override                the ACTION of deviating. It has a state, an approver, a
 *                           mandatory reason and a money effect computed and stored
 *                           BEFORE approval, so the approver sees what the deviation
 *                           costs while they still have the choice.
 *   exception_ledger_entry  the immutable RECORD of a deviation that took effect.
 *                           Written on apply, and again on void as a reversal.
 *
 * A voided override keeps its approver and its `applied_at`. Voiding reverses the
 * effect on the money; it does not reverse the fact that somebody approved it and it
 * ran. A system that tidied those columns away on void would let an approval be
 * un-made, which is precisely the property the customer's spreadsheets had.
 */

const PROPOSER_ID = fixtureId('USERPROPOSER', 1)
const APPROVER_ID = fixtureId('USERAPPROVER', 2)
const VOIDER_ID = fixtureId('USERVOIDER', 3)

/**
 * Golden numbers from spec §2.6, the phase-0 monthly case: the computed payslip line
 * is `576.9230` and perfect attendance for the same person is `600.0000`. That is
 * exactly the shape of the corpus's hand-adjustments — the rule produced 576.9230
 * and somebody typed the round figure over it — so the deviation is the difference,
 * `600.0000 - 576.9230 = 23.0770`, at Money's four-decimal working scale.
 *
 * Sign convention, stated here because a ledger whose sign is ambiguous is a ledger
 * that gets summed the wrong way in RP-3: the effect is applied minus computed, so a
 * positive figure means the deviation cost more than the rule said. The reversal
 * carries the negation.
 */
const COMPUTED = '576.9230'
const APPLIED = '600.0000'
const EFFECT = '23.0770'
const REVERSAL = '-23.0770'

const SUBJECT = { person_id: 'PERSON-0001', period: '2026-05', line: 'basic' }
const NOTE = 'تسوية يدوية معتمدة من مدير المشروع'

/** Postgres SQLSTATEs, so a failing assertion names the constraint that refused. */
const CHECK_VIOLATION = '23514'
const NOT_NULL_VIOLATION = '23502'
const FOREIGN_KEY_VIOLATION = '23503'
const INSUFFICIENT_PRIVILEGE = '42501'

type OverrideRow = {
  id: string
  status: string
  money_effect: string | null
  subject_ref: Record<string, unknown>
  computed_value: unknown
  applied_value: unknown
  reason_code_id: string
  note: string | null
  proposed_by: string
  approved_by: string | null
  approved_at: Date | null
  applied_at: Date | null
  rejected_by: string | null
  rejected_at: Date | null
  voided_by: string | null
  voided_at: Date | null
  void_reason_code_id: string | null
}

type LedgerRow = {
  id: string
  override_id: string
  kind: string
  at: Date
  actor_id: string
  subject_ref: Record<string, unknown>
  computed_value: unknown
  applied_value: unknown
  delta: string | null
  reason_code_id: string
  note: string | null
}

async function overrideRow(id: string): Promise<OverrideRow | undefined> {
  const { rows } = await ownerPool().query<OverrideRow>(
    `SELECT id, status, money_effect, subject_ref, computed_value, applied_value,
            reason_code_id, note, proposed_by, approved_by, approved_at, applied_at,
            rejected_by, rejected_at, voided_by, voided_at, void_reason_code_id
       FROM "override" WHERE id = $1`,
    [id],
  )
  return rows[0]
}

async function ledgerRows(overrideId: string): Promise<LedgerRow[]> {
  const { rows } = await ownerPool().query<LedgerRow>(
    `SELECT id, override_id, kind, at, actor_id, subject_ref, computed_value,
            applied_value, delta, reason_code_id, note
       FROM exception_ledger_entry
      WHERE override_id = $1
      ORDER BY at, id`,
    [overrideId],
  )
  return rows
}

let reasonCodeId: string
let voidReasonCodeId: string

beforeEach(async () => {
  await seedUser({ id: PROPOSER_ID, login: 'proposer' })
  await seedUser({ id: APPROVER_ID, login: 'approver' })
  await seedUser({ id: VOIDER_ID, login: 'voider' })
  reasonCodeId = await seedReasonCode({ domain: 'payroll', code: 'ADJ', requiresNote: true })
  voidReasonCodeId = await seedReasonCode({ domain: 'payroll', code: 'VOIDADJ' })
})

/** The proposal every scenario starts from. */
function proposal() {
  return {
    subjectRef: SUBJECT,
    computedValue: COMPUTED,
    appliedValue: APPLIED,
    // BR-16: the cost is computed by the module that owns the subject and passed in
    // at PROPOSAL time. An effect computed at apply time is a number the approver
    // never saw, which defeats the point of an approval.
    moneyEffect: EFFECT,
    reasonCodeId,
    note: NOTE,
    proposedBy: PROPOSER_ID,
  }
}

describe('phase-0 gate · the override carries its cost to the approver', () => {
  it('stores the money effect at proposal time, before anyone has approved', async () => {
    const service = createOverrideService()
    const proposed = await service.propose(proposal())

    expect(proposed.status).toBe('proposed')
    expect(proposed.approvedBy).toBeNull()
    // BR-16: the approver is shown what the deviation costs while the decision is
    // still open. An effect computed at apply time is a number the approver never saw.
    expect(proposed.moneyEffect).toBe(EFFECT)

    const row = await overrideRow(proposed.id)
    expect(row?.status).toBe('proposed')
    expect(row?.approved_by).toBeNull()
    expect(row?.applied_at).toBeNull()
    // NUMERIC(18,4) comes back as a string (INV-5). A money_effect that arrived here
    // as a JavaScript number would already have lost the guarantee.
    expect(typeof row?.money_effect).toBe('string')
    expect(row?.money_effect).toBe(EFFECT)
    expect(row?.reason_code_id).toBe(reasonCodeId)
    expect(row?.subject_ref).toEqual(SUBJECT)

    // Nothing took effect yet, so there is nothing to record.
    expect(await ledgerRows(proposed.id)).toEqual([])
  })
})

describe('phase-0 gate · proposed → approved → applied writes one ledger entry', () => {
  it('records the entry on apply and not on approve', async () => {
    const service = createOverrideService()
    const proposed = await service.propose(proposal())

    const approved = await service.approve(proposed.id, APPROVER_ID, 'موافقة على التسوية')
    expect(approved.status).toBe('approved')
    expect(approved.approvedBy).toBe(APPROVER_ID)
    // An approval is a decision; the ledger records events. Writing the entry here
    // would put a deviation in the exceptions report that never reached a payslip.
    expect(await ledgerRows(proposed.id)).toEqual([])

    const applied = await service.apply(proposed.id, APPROVER_ID)
    expect(applied.status).toBe('applied')

    const entries = await ledgerRows(proposed.id)
    expect(entries, 'one application, one entry').toHaveLength(1)
    const entry = entries[0]
    expect(entry?.kind).toBe('applied')
    expect(entry?.actor_id).toBe(APPROVER_ID)
    expect(entry?.delta).toBe(EFFECT)
    expect(entry?.computed_value).toBe(COMPUTED)
    expect(entry?.applied_value).toBe(APPLIED)
    // The entry stands alone: RP-3 reports over this table, and a row that has to be
    // joined back to the override to say what it was for is a row that gets reported
    // without its reason.
    expect(entry?.subject_ref).toEqual(SUBJECT)
    expect(entry?.reason_code_id).toBe(reasonCodeId)
    expect(entry?.note).toBe(NOTE)

    const row = await overrideRow(proposed.id)
    expect(row?.applied_at).toBeInstanceOf(Date)
    expect(row?.approved_by).toBe(APPROVER_ID)
  })

  it('refuses to apply an override nobody approved', async () => {
    // The whole point of the entity. Applying straight from `proposed` is the
    // spreadsheet behaviour — type the number, tell someone later.
    const service = createOverrideService()
    const proposed = await service.propose(proposal())

    await expect(service.apply(proposed.id, PROPOSER_ID)).rejects.toThrow()

    const row = await overrideRow(proposed.id)
    expect(row?.status).toBe('proposed')
    expect(row?.applied_at).toBeNull()
    expect(await ledgerRows(proposed.id)).toEqual([])
  })

  it('leaves no ledger entry when the override is rejected', async () => {
    const service = createOverrideService()
    const proposed = await service.propose(proposal())

    const rejected = await service.reject(proposed.id, APPROVER_ID, 'القيمة المحتسبة صحيحة')
    expect(rejected.status).toBe('rejected')

    const row = await overrideRow(proposed.id)
    expect(row?.rejected_by).toBe(APPROVER_ID)
    expect(row?.rejected_at).toBeInstanceOf(Date)
    // A rejection is not an approval that was undone: the approver columns must stay
    // empty, which migration 0004 also enforces.
    expect(row?.approved_by).toBeNull()
    expect(await ledgerRows(proposed.id)).toEqual([])
  })

  it('refuses to void an override that never took effect', async () => {
    // There is nothing to reverse. A void here would put a reversal in the ledger for
    // money that was never moved, and RP-3 would report a deviation that never happened.
    const service = createOverrideService()
    const proposed = await service.propose(proposal())
    await expect(service.void(proposed.id, VOIDER_ID, voidReasonCodeId)).rejects.toThrow()
    expect(await ledgerRows(proposed.id)).toEqual([])
  })
})

describe('phase-0 gate · void writes the reversal and keeps the approval history', () => {
  it('adds a reversal entry and leaves the applied entry untouched', async () => {
    const service = createOverrideService()
    const proposed = await service.propose(proposal())
    await service.approve(proposed.id, APPROVER_ID, 'موافقة على التسوية')
    await service.apply(proposed.id, APPROVER_ID)
    const appliedEntry = (await ledgerRows(proposed.id))[0]

    const voided = await service.void(proposed.id, VOIDER_ID, voidReasonCodeId)
    expect(voided.status).toBe('void')

    const entries = await ledgerRows(proposed.id)
    expect(entries).toHaveLength(2)
    // Byte for byte the row that was written on apply — same id, same timestamp, same
    // delta. A ledger that corrects itself in place cannot be used as evidence,
    // because a reader cannot tell what it said before.
    expect(entries.find((e) => e.kind === 'applied')).toEqual(appliedEntry)

    const reversal = entries.find((e) => e.kind === 'reversal')
    expect(reversal?.delta, 'the reversal negates the effect').toBe(REVERSAL)
    expect(reversal?.actor_id).toBe(VOIDER_ID)
    expect(reversal?.override_id).toBe(proposed.id)
    // The reversal says why it happened, which is a different question from why the
    // original deviation happened, so it carries the void's own reason code.
    expect(reversal?.reason_code_id).toBe(voidReasonCodeId)
    expect(reversal?.subject_ref).toEqual(SUBJECT)
    expect(reversal?.computed_value).toBe(COMPUTED)
    expect(reversal?.applied_value).toBe(APPLIED)
  })

  it('keeps the approver and the applied_at of a voided override', async () => {
    const service = createOverrideService()
    const proposed = await service.propose(proposal())
    await service.approve(proposed.id, APPROVER_ID, 'موافقة على التسوية')
    await service.apply(proposed.id, APPROVER_ID)
    const appliedAt = (await overrideRow(proposed.id))?.applied_at

    await service.void(proposed.id, VOIDER_ID, voidReasonCodeId)

    const row = await overrideRow(proposed.id)
    expect(row?.status).toBe('void')
    expect(row?.voided_by).toBe(VOIDER_ID)
    expect(row?.voided_at).toBeInstanceOf(Date)
    expect(row?.void_reason_code_id).toBe(voidReasonCodeId)
    // Voiding reverses the effect; it does not rewrite the history of the approval.
    // Somebody approved this and it ran, and that stays true after it is reversed —
    // otherwise the reversal is also a way of erasing who approved the mistake.
    expect(row?.approved_by).toBe(APPROVER_ID)
    expect(row?.approved_at).toBeInstanceOf(Date)
    expect(row?.applied_at).toEqual(appliedAt)
  })
})

describe('phase-0 gate · applied without approved is unreachable', () => {
  // Green today: migration 0004's CHECK constraints already enforce this. Asserted
  // against the database rather than the service on purpose — a rule that only the
  // service knows is a rule that a migration script, an import, or next year's second
  // service does not know.
  it('refuses an insert that applies an override nobody approved', async () => {
    await expect(
      ownerPool().query(
        `INSERT INTO "override"
           (id, subject_ref, computed_value, applied_value, money_effect, reason_code_id,
            status, proposed_by, applied_at)
         VALUES ($1, $2::jsonb, $3::jsonb, $4::jsonb, $5, $6, 'applied', $7, now())`,
        [
          fixtureId('OVRUNAPPROVED', 1),
          JSON.stringify(SUBJECT),
          JSON.stringify(COMPUTED),
          JSON.stringify(APPLIED),
          EFFECT,
          reasonCodeId,
          PROPOSER_ID,
        ],
      ),
    ).rejects.toMatchObject({ code: CHECK_VIOLATION })
  })

  it('refuses a transition straight from proposed to applied', async () => {
    const id = fixtureId('OVRPROPOSED', 2)
    await ownerPool().query(
      `INSERT INTO "override"
         (id, subject_ref, computed_value, applied_value, money_effect, reason_code_id,
          status, proposed_by)
       VALUES ($1, $2::jsonb, $3::jsonb, $4::jsonb, $5, $6, 'proposed', $7)`,
      [
        id,
        JSON.stringify(SUBJECT),
        JSON.stringify(COMPUTED),
        JSON.stringify(APPLIED),
        EFFECT,
        reasonCodeId,
        PROPOSER_ID,
      ],
    )

    await expect(
      ownerPool().query(
        `UPDATE "override" SET status = 'applied', applied_at = now() WHERE id = $1`,
        [id],
      ),
    ).rejects.toMatchObject({ code: CHECK_VIOLATION })

    // And the approval cannot be quietly removed afterwards either: the constraint is
    // on the state, not on the transition, so there is no order of statements that
    // leaves an applied override without an approver.
    await ownerPool().query(
      `UPDATE "override"
          SET status = 'applied', approved_by = $2, approved_at = now(), applied_at = now()
        WHERE id = $1`,
      [id, APPROVER_ID],
    )
    await expect(
      ownerPool().query(
        `UPDATE "override" SET approved_by = NULL, approved_at = NULL WHERE id = $1`,
        [id],
      ),
    ).rejects.toMatchObject({ code: CHECK_VIOLATION })
  })
})

describe('phase-0 gate · the ledger is append-only and never orphaned', () => {
  // Green today: migration 0004 revokes UPDATE and DELETE from the application role
  // and the columns are NOT NULL. INV-10 asserts the grants across every append-only
  // table; this states it for the ledger specifically, because the ledger is the one
  // whose rows are money.
  let appliedOverrideId: string

  beforeEach(async () => {
    appliedOverrideId = fixtureId('OVRAPPLIED', 3)
    await ownerPool().query(
      `INSERT INTO "override"
         (id, subject_ref, computed_value, applied_value, money_effect, reason_code_id,
          status, proposed_by, approved_by, approved_at, applied_at)
       VALUES ($1, $2::jsonb, $3::jsonb, $4::jsonb, $5, $6, 'applied', $7, $8, now(), now())`,
      [
        appliedOverrideId,
        JSON.stringify(SUBJECT),
        JSON.stringify(COMPUTED),
        JSON.stringify(APPLIED),
        EFFECT,
        reasonCodeId,
        PROPOSER_ID,
        APPROVER_ID,
      ],
    )
    await ownerPool().query(
      `INSERT INTO exception_ledger_entry
         (id, override_id, kind, actor_id, subject_ref, computed_value, applied_value,
          delta, reason_code_id, note)
       VALUES ($1, $2, 'applied', $3, $4::jsonb, $5::jsonb, $6::jsonb, $7, $8, $9)`,
      [
        fixtureId('LEDGERAPPLIED', 3),
        appliedOverrideId,
        APPROVER_ID,
        JSON.stringify(SUBJECT),
        JSON.stringify(COMPUTED),
        JSON.stringify(APPLIED),
        EFFECT,
        reasonCodeId,
        NOTE,
      ],
    )
  })

  it('lets the application role insert and read, but not update or delete', async () => {
    const pool = appRolePool()
    try {
      const { rows } = await pool.query<{ ins: boolean; sel: boolean; upd: boolean; del: boolean }>(
        `SELECT has_table_privilege(current_user, 'exception_ledger_entry', 'INSERT') AS ins,
                has_table_privilege(current_user, 'exception_ledger_entry', 'SELECT') AS sel,
                has_table_privilege(current_user, 'exception_ledger_entry', 'UPDATE') AS upd,
                has_table_privilege(current_user, 'exception_ledger_entry', 'DELETE') AS del`,
      )
      expect(rows[0]?.ins, 'the ledger must accept new entries').toBe(true)
      expect(rows[0]?.sel, 'and be readable — RP-3 reports over it').toBe(true)
      expect(rows[0]?.upd).toBe(false)
      expect(rows[0]?.del).toBe(false)

      // The grant is the guarantee, so the violation is attempted rather than inferred.
      await expect(
        pool.query("UPDATE exception_ledger_entry SET delta = '0.0000'"),
      ).rejects.toMatchObject({ code: INSUFFICIENT_PRIVILEGE })
      await expect(pool.query('DELETE FROM exception_ledger_entry')).rejects.toMatchObject({
        code: INSUFFICIENT_PRIVILEGE,
      })
    } finally {
      await pool.end()
    }
  })

  it('refuses an entry with no override, no reason code, or an unknown kind', async () => {
    const insert = (
      overrideId: string,
      kind: string,
      reason: string | null,
    ): Promise<unknown> =>
      ownerPool().query(
        `INSERT INTO exception_ledger_entry
           (id, override_id, kind, actor_id, subject_ref, computed_value, applied_value,
            delta, reason_code_id)
         VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7::jsonb, $8, $9)`,
        [
          fixtureId(`LEDGERBAD${kind}`, 4),
          overrideId,
          kind,
          APPROVER_ID,
          JSON.stringify(SUBJECT),
          JSON.stringify(COMPUTED),
          JSON.stringify(APPLIED),
          EFFECT,
          reason,
        ],
      )

    // Evidence with no action behind it is an assertion, not a record.
    await expect(insert(fixtureId('OVRGHOST', 9), 'applied', reasonCodeId)).rejects.toMatchObject({
      code: FOREIGN_KEY_VIOLATION,
    })
    // INV-8: an unexplained entry is exactly the cell the verification analysis found.
    await expect(insert(appliedOverrideId, 'reversal', null)).rejects.toMatchObject({
      code: NOT_NULL_VIOLATION,
    })
    // Two kinds, both meaningful in RP-3's arithmetic. A third would be summed by
    // nobody's rule.
    await expect(
      insert(appliedOverrideId, 'adjustment', reasonCodeId),
    ).rejects.toMatchObject({ code: CHECK_VIOLATION })
  })
})
