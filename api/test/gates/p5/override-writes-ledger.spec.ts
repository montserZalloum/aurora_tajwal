import { describe, expect, it } from 'vitest'
import { createOverrideService } from '../../../src/kernel/audit/index.js'
import { createPayrollOverrideService } from '../../../src/money/payroll/index.js'
import { seedReasonCode } from '../../fixtures/p0/index.js'
import { appRolePool, ownerPool } from '../../setup.js'

/**
 * `gate.md` §2.3 row (`gate.md:107`), `override-writes-ledger.spec.ts`:
 *
 *   > third meeting §5.2
 *
 * `spec.md:614-616` (§2.18) and third meeting §5.2: `apply` writes the line as
 * `is_override = true` and re-derives totals, and **the phase-0 trigger writes the immutable
 * `exception_ledger_entry`** (`0009_override_ledger_trigger.sql:34-58`). The ledger is
 * append-only by privilege (`0004_audit.sql:150-164`: the app role gets SELECT/INSERT and is
 * REVOKEd UPDATE/DELETE/TRUNCATE). This file reuses the pattern of
 * `gates/p0/override-ledger.spec.ts:365-390`.
 *
 * ## §2.5 A — the checks this file answers
 *
 * - **Red for the right reason.** `createPayrollOverrideService()` throws
 *   `owedBy('PayrollOverrideService', 'P5-T16')` — the payroll apply that must leave the
 *   ledger record is T16's. Labelled `RED HERE`.
 * - **Reaches the writer.** The `exception_ledger_entry` is produced by migration 0009's
 *   trigger on an `applied` transition; the override is driven through the phase-0 KERNEL
 *   service (a real writer), never an INSERT that fakes an applied state.
 * - **Golden not from the SUT.** The trigger and its `applied`/`reversal` kinds are
 *   `0009:30-70`; the grants are `0004:150-164`; the doctrine is `spec.md:614-616`.
 * - **Negative control is reachable.** A real `applied` override exists, so the ledger row
 *   is genuinely reachable; the app-role UPDATE/DELETE attempt is the violation INV-10
 *   forbids.
 * - **Pins sourced.** `0009` trigger, `0004:150-164` grants, third meeting §5.2
 *   (`spec.md:616`).
 * - **Tenancy probe: N/A.** In-process service, no route.
 */

const SUBJECT = { payslip_line: 'P5-OVR-LEDGER-LINE' }
const COMPUTED = '208.0000'
const APPLIED = '210.0000'
const EFFECT = '4.8387'

describe('p5 gate · apply leaves an immutable exception_ledger_entry (phase-0 trigger)', () => {
  it('an applied override writes one ledger entry; the app role cannot UPDATE or DELETE it (RED: PayrollOverrideService is T16)', async () => {
    const reasonCodeId = await seedReasonCode({ domain: 'payroll', code: 'LEDGER' })
    const kernel = createOverrideService()
    const proposed = await kernel.propose({
      subjectRef: SUBJECT,
      computedValue: COMPUTED,
      appliedValue: APPLIED,
      moneyEffect: EFFECT,
      reasonCodeId,
      note: 'تعديل يدوي مُوثّق',
      proposedBy: 'p5-proposer',
    })
    await kernel.approve(proposed.id, 'p5-approver', 'موافقة')
    await kernel.apply(proposed.id, 'p5-applier')

    const { rows: entries } = await ownerPool().query<{ kind: string; delta: string }>(
      `SELECT kind, delta::text AS delta FROM exception_ledger_entry WHERE override_id = $1`,
      [proposed.id],
    )
    expect(entries, 'one application, one entry (0009:34-43)').toHaveLength(1)
    expect(entries[0]?.kind).toBe('applied')
    expect(entries[0]?.delta).toBe(EFFECT)

    // RED HERE: `createPayrollOverrideService()` throws
    // `owedBy('PayrollOverrideService', 'P5-T16')`. T16's apply is what must route through
    // the same trigger for a payslip_line subject.
    const payroll = createPayrollOverrideService()
    expect(typeof payroll.apply).toBe('function')

    // The append-only guarantee is green today and is asserted against the privileges
    // (INV-10, 0004:150-164).
    const pool = appRolePool()
    try {
      const { rows } = await pool.query<{ upd: boolean; del: boolean }>(
        `SELECT has_table_privilege(current_user, 'exception_ledger_entry', 'UPDATE') AS upd,
                has_table_privilege(current_user, 'exception_ledger_entry', 'DELETE') AS del`,
      )
      expect(rows[0]?.upd).toBe(false)
      expect(rows[0]?.del).toBe(false)
      await expect(pool.query("UPDATE exception_ledger_entry SET delta = '0.0000'")).rejects.toMatchObject({
        code: '42501',
      })
      await expect(pool.query('DELETE FROM exception_ledger_entry')).rejects.toMatchObject({ code: '42501' })
    } finally {
      await pool.end()
    }
  })
})
