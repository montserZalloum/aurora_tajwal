import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { A9_APPLIED_RATE, A9_CONTRACT_RATE } from '../../../db/seed/p1/witnesses.js'
import type { ScopeContext } from '../../../src/kernel/iam/index.js'
import { createContractService } from '../../../src/kernel/identity/index.js'
import { fixtureId } from '../../fixtures/p0/index.js'
import {
  defaultLegalEntityId,
  witnessNooreddin,
  type NooreddinFixture,
} from '../../fixtures/p1/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * Case A9 — نورالدين احمد, gate.md §2 row `a09-hand-rate-override.spec.ts`:
 *
 *   "the contract's `pay_rate` is `\"40.0000\"` daily; an `override` row against
 *    `contract.pay_rate` with `computed_value 40`, `applied_value 20`, a reason code and an
 *    approver exists; the contract row itself is unchanged; `PUT /contracts/{id}` with
 *    `pay_rate = 20` and no effective date is rejected (a deviation is an override, never an
 *    edit); the −313.33 money effect is phase 5's assertion (row 9 of PRD §8.2)"
 *
 * The corpus (requirements §10 A9, question س59; the Shutdown workbook, row r418): every
 * source in the estate said forty dinars a day. The DATA sheet said 40. The memo said 40.
 * Thirteen men on the same post were paid 40. The hand-written settlement sheet paid this one
 * man 20, and the difference — 313.33 over the month — was found only because somebody
 * re-added a column by hand. There was nothing in the file to read: no note, no approval, no
 * record that a decision had been made at all. The number simply differed from every source
 * that could be checked, which is why س59 exists.
 *
 * The design answer is that a deviation is an OVERRIDE and never an EDIT, and the two are not
 * near each other:
 *
 *   an EDIT rewrites the contract. Afterwards the rate IS 20, every source agrees with it,
 *   and the fact that somebody chose to pay half is unreachable. This is what the spreadsheet
 *   did, and it is why the corpus contains roughly two hundred untraceable adjustments.
 *
 *   an OVERRIDE leaves the contract at 40 and records, beside it, that 20 was applied, by
 *   whose authority and for what reason. `override(computed_value, applied_value,
 *   reason_code_id, approved_by)` is the row; `exception_ledger_entry` is the immutable
 *   record applying it leaves (third meeting §5.2).
 *
 * So the contract row being UNCHANGED is not incidental to this case — it is the assertion.
 * And the refusal is structural rather than a check somebody remembered to write:
 * `ContractService` has `amend` and `close` and deliberately no `update`, and the endpoint
 * table (spec §4) has `POST /contracts/{id}/amend` and no `PUT /contracts/{id}`. The absence
 * of the verb IS the refusal.
 *
 * **The −313.33 is not asserted here.** It is money, it is phase 5's arithmetic (PRD §8.2
 * row 9, and phase 5's own `gate.md`), and this phase has no payroll run to produce it.
 * What this phase owes phase 5 is `money_effect` on the override — computed at PROPOSAL time
 * so the approver sees the cost before saying yes (BR-16) — and here it is NULL, because
 * nothing in phase 1 can compute it. A phase-1 spec that asserted −313.33 would be asserting
 * a number it had written itself.
 *
 * RED where the behaviour is missing: `createContractService()` throws "P1-T06 has not run",
 * and `POST /api/contracts/{id}/amend` is not a route yet. GREEN where the DATABASE already
 * enforces the property (the override row and the untouched contract are 0004 and 0103, both
 * landed) and where the refusal is a STATIC property of the module surface — see the note on
 * the source scan below.
 */

/** The declared surface P1-T06 implements. The scan below reads this file as text. */
const IDENTITY_SKELETON = fileURLToPath(
  new URL('../../../src/kernel/identity/index.ts', import.meta.url),
)

/** Any date inside the contract's own range; the rate is not dated within it. */
const AS_OF = '2026-05-15'

/** What the override records was actually paid — and must never reach the contract row. */
const HAND_WRITTEN_RATE = A9_APPLIED_RATE

async function estateContext(): Promise<ScopeContext> {
  const legalEntityId = await defaultLegalEntityId()
  return {
    principal: {
      userAccountId: fixtureId('ACTRA9', 1),
      realm: 'staff',
      roles: ['payroll_accountant'],
      permissions: ['identity.contract.read'],
      legalEntityId,
    },
    scopes: [{ kind: 'legal_entity', ref: legalEntityId }],
    asOf: AS_OF,
  }
}

/**
 * One declared interface's body, as text. Used to assert that a VERB IS ABSENT, which is a
 * property of the surface and not of any behaviour — there is no call that proves a method
 * does not exist. It is green today and it bites tomorrow: adding `update(contractId, …)` to
 * `ContractService` fails this case, which is exactly when somebody is about to reintroduce
 * the spreadsheet.
 */
function interfaceBody(source: string, name: string): string {
  const start = source.indexOf(`export interface ${name} {`)
  expect(start, `${name} must be declared in kernel/identity`).toBeGreaterThanOrEqual(0)
  const end = source.indexOf('\n}', start)
  expect(end, `${name}'s declaration must be closed`).toBeGreaterThan(start)
  return source.slice(start, end)
}

describe('A9 · the hand-written 20 against a contract that says 40', () => {
  let witness: NooreddinFixture
  let app: TestApp

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app.close()
  })

  beforeEach(async () => {
    // Per TEST: truncation runs in `setup.ts`'s own `beforeEach`.
    witness = await witnessNooreddin()
  })

  it('holds the rate every source agreed on: forty dinars a day', async () => {
    const { rows } = await ownerPool().query<{
      pay_rate: string
      pay_rate_kind: string
      status: string
    }>('SELECT pay_rate, pay_rate_kind, status FROM employment_contract WHERE id = $1', [
      witness.contractId,
    ])

    // A decimal STRING, never a JS number (INV-5). `40` and `"40.0000"` are the same value
    // and not the same fact: the second one still says four decimal places after it has been
    // through JSON, a spreadsheet and a payment file.
    expect(rows[0]?.pay_rate).toBe(A9_CONTRACT_RATE)
    expect(rows[0]?.pay_rate).toBe(witness.contractRate)
    expect(typeof rows[0]?.pay_rate).toBe('string')
    expect(rows[0]?.pay_rate_kind).toBe('daily')
    expect(rows[0]?.status).toBe('active')
  })

  it('reads forty back through the contract service, not twenty', async () => {
    // The rate lives on the CONTRACT and nowhere else — «ممكن ميكانيكي يكون فيه أربعة ريتات»
    // — so the read path that the payslip, the screen and the cohort source all use has to
    // return the contract's number. An implementation that folded an approved override into
    // this read would make the deviation invisible again, in the one place it must not be.
    const contracts = createContractService()
    const live = await contracts.forPerson(witness.personId, AS_OF, await estateContext())

    expect(live).toHaveLength(1)
    expect(live[0]?.pay_rate).toBe(A9_CONTRACT_RATE)
    expect(live[0]?.pay_rate_kind).toBe('daily')
  })

  it('records the deviation as an override against the contract’s pay_rate', async () => {
    const { rows } = await ownerPool().query<{
      subject_ref: Record<string, unknown>
      computed_value: Record<string, unknown>
      applied_value: Record<string, unknown>
      reason_code_id: string
      approved_by: string | null
      status: string
      note: string | null
    }>(
      `SELECT subject_ref, computed_value, applied_value, reason_code_id, approved_by,
              status, note
         FROM "override" WHERE id = $1`,
      [witness.overrideId],
    )
    const row = rows[0]

    // The subject names the FIELD, not merely the contract: an override against
    // «this contract» would be unreadable a year later, when the question is which number
    // was deviated from.
    expect(row?.subject_ref).toEqual({
      entity: 'employment_contract',
      id: witness.contractId,
      field: 'pay_rate',
    })
    // Both halves are kept. `computed_value` is what the system said and `applied_value` is
    // what was paid; a row that stored only the second one is the spreadsheet with extra
    // steps, because the deviation would no longer be visible as one.
    expect(row?.computed_value).toEqual({ pay_rate: A9_CONTRACT_RATE })
    expect(row?.applied_value).toEqual({ pay_rate: HAND_WRITTEN_RATE })
    expect(typeof row?.computed_value['pay_rate'], 'money is a decimal string').toBe('string')
    expect(typeof row?.applied_value['pay_rate']).toBe('string')

    // A reason CODE, not free text: «تسوية» typed four ways is four reasons nobody can count
    // (§5.8, `reason_code`). And an approver, because the whole of س59 is that nobody could
    // say who had decided.
    expect(row?.reason_code_id).toBe(witness.reasonCodeId)
    expect(row?.status).toBe('approved')
    expect(row?.approved_by, 'somebody said yes, by name').not.toBeNull()
    expect(row?.note).not.toBeNull()

    const { rows: codes } = await ownerPool().query<{ domain: string; name_ar: string }>(
      'SELECT domain, name_ar FROM reason_code WHERE id = $1',
      [witness.reasonCodeId],
    )
    expect(codes[0]?.domain).toBe('payroll')
    expect(codes[0]?.name_ar).toMatch(/^سبب تجريبي لقائمة الرواتب رقم [\d,]+$/u)
  })

  it('leaves the −313.33 to phase 5 and carries no money effect of its own', async () => {
    // BR-16 wants `money_effect` populated at PROPOSAL time so the approver sees the cost
    // before agreeing. Phase 1 cannot compute it: there is no attendance, no payroll run and
    // no month. The number the corpus recorded — −313.33 over r418's month — is row 9 of PRD
    // §8.2 and belongs to phase 5's gate, which asserts it against a real run.
    //
    // So this asserts the honest state, and it is not a placeholder: a phase-1 implementation
    // that filled this column would be writing a money figure it had invented.
    const { rows } = await ownerPool().query<{ money_effect: string | null }>(
      'SELECT money_effect FROM "override" WHERE id = $1',
      [witness.overrideId],
    )
    expect(rows[0]?.money_effect).toBeNull()

    // And nothing has been APPLIED, so the ledger is empty: 0009's trigger writes an
    // `exception_ledger_entry` on the transition into `applied`, which is phase 5's act.
    const { rows: ledger } = await ownerPool().query<{ count: string }>(
      'SELECT count(*)::text AS count FROM exception_ledger_entry WHERE override_id = $1',
      [witness.overrideId],
    )
    expect(Number(ledger[0]?.count ?? '0')).toBe(0)
  })

  it('leaves the contract row itself untouched — one row, still at forty', async () => {
    // The other reading of A9 is that somebody «corrected» the rate to 20. That reading
    // produces exactly one row too, so the assertion is on the VALUE and on the absence of a
    // successor: an amendment would have closed this row and opened another
    // (`supersedes_contract_id`), and an edit would have left 20 here.
    const { rows } = await ownerPool().query<{
      id: string
      pay_rate: string
      effective_to: string | null
      supersedes_contract_id: string | null
    }>(
      `SELECT id, pay_rate, to_char(effective_to, 'YYYY-MM-DD') AS effective_to,
              supersedes_contract_id
         FROM employment_contract
        WHERE person_id = $1
        ORDER BY effective_from`,
      [witness.personId],
    )

    expect(rows, 'no successor: the deviation is not a rate change').toHaveLength(1)
    expect(rows[0]?.id).toBe(witness.contractId)
    expect(rows[0]?.pay_rate).toBe(A9_CONTRACT_RATE)
    expect(rows[0]?.effective_to, 'still open — the man is still employed').toBeNull()
    expect(rows[0]?.supersedes_contract_id).toBeNull()
  })

  it('declares no in-place update verb on ContractService', async () => {
    // A STATIC property of the module surface, asserted as text because there is no call
    // that proves a method is absent. Green today, and it is the case that fails on the day
    // somebody adds `update(contractId, input, ctx)` to make a screen simpler — which is
    // how the spreadsheet comes back.
    const source = await readFile(IDENTITY_SKELETON, 'utf8')
    const body = interfaceBody(source, 'ContractService')

    // The dated verbs must be there: this is not «the interface is small», it is «the only
    // ways to change a contract are dated ones».
    expect(body).toContain('amend(')
    expect(body).toContain('close(')
    expect(body).toContain('forPerson(')
    // …and no bare `update(` among its methods. Matched at the two-space indent of a member
    // declaration, so the word appearing inside a doc comment is not a false failure.
    expect(body, 'a deviation is an override, never an edit').not.toMatch(/^ {2}update\(/m)
  })

  it('has no route that edits a contract rate in place', async () => {
    const { agent } = await app.asStaff()
    const path = `/api/contracts/${witness.contractId}`

    // Both shapes somebody would reach for. spec §4's endpoint table has
    // `POST /contracts/{id}/amend` and no PUT or PATCH on a contract at all, so today these
    // are refused by the router; the assertion that matters, and that keeps mattering once
    // P1-T06 adds `amend` beside them, is the second half: the row is still forty.
    const attempts = await Promise.all([
      agent.put(path).send({ pay_rate: HAND_WRITTEN_RATE }),
      agent.patch(path).send({ pay_rate: HAND_WRITTEN_RATE }),
    ])

    for (const response of attempts) {
      expect(response.status, 'an in-place rate edit is never accepted').toBeGreaterThanOrEqual(400)
      expect(response.status).toBeLessThan(500)
      // CONVENTIONS §4: whatever refused it, it refuses in the one envelope.
      expect(response.body).toHaveProperty('code')
      expect(response.body).toHaveProperty('trace_id')
    }

    const { rows } = await ownerPool().query<{ pay_rate: string }>(
      'SELECT pay_rate FROM employment_contract WHERE id = $1',
      [witness.contractId],
    )
    expect(rows[0]?.pay_rate).toBe(A9_CONTRACT_RATE)
  })

  it('refuses the same change as an undated amendment, pointing at effective_from', async () => {
    // The dated route is the only door, and it will not open without a date. A9's twenty is
    // not a rate change at all — but if somebody insists on putting it through `amend`, the
    // refusal has to name the missing field rather than silently splitting the contract at
    // today's date, which is the failure A8's undated memo actually caused.
    const { agent } = await app.asStaff()
    const response = await agent
      .post(`/api/contracts/${witness.contractId}/amend`)
      .send({ changes: { pay_rate: HAND_WRITTEN_RATE }, reason: 'الكشف اليدوي دفع 20 بدل 40' })

    expect(response.status).toBe(422)
    expect(response.body.code).toBe('ValidationFailed')
    const fields = (response.body.details?.fields ?? []) as Array<{ path: string }>
    expect(
      fields.map((field) => field.path),
      'the form binds the error to the field the user must fill in',
    ).toContain('effective_from')

    const { rows } = await ownerPool().query<{ count: string }>(
      'SELECT count(*)::text AS count FROM employment_contract WHERE person_id = $1',
      [witness.personId],
    )
    expect(Number(rows[0]?.count ?? '0'), 'nothing was split').toBe(1)
  })
})
