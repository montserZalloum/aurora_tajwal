import { ulid } from 'ulid'
import type { PayrollPreviewer, PayrollPreviewResult, PayrollPreviewSlip } from '../../../kernel/rules/index.js'
import { ensureActor, runComputeInline } from './compute.js'

/**
 * RE-008 / PD-568 — the `PayrollPreviewer` money/payroll registers on the kernel's
 * `payrollPreviewRegistry` seam (the PD-362 pattern, applied a second time).
 *
 * `preview()` inserts a THROWAWAY `payroll_run` row (`version_kind = 'audit'`, the
 * lowest of the three real versions, so it can never collide with a saved
 * `post_audit`/`payment` version, and a `sequence` one past whatever slot already
 * exists — visible only inside the caller's own transaction) and runs `runComputeInline`
 * — the SAME function a real run's worker calls — against it. Nothing here opens or
 * closes a transaction, and nothing here deletes the row it inserted: the caller (the
 * dry-run engine, `kernel/rules/dry-run/dry-runner.ts`) owns the ONE transaction this
 * runs inside and is the one guaranteeing it always rolls back.
 *
 * Monthly accounting periods only (`pay_cycle_id` is always NULL here) — a free-date
 * pay-cycle preview is a genuine limitation of this lane's scope, recorded in PD-568,
 * not silently dropped: `readPayrollInputs` already refuses nothing about it, a cycle
 * preview would just need its own `pay_cycle_id`-keyed slot, which no caller needs yet
 * (A-9's dry-run tab previews one accounting-period month at a time).
 */
export function createPayrollPreviewer(): PayrollPreviewer {
  return {
    async preview({ tx, accountingPeriodId, ruleSnapshotId, ruleSetVersion, by, realm }): Promise<PayrollPreviewResult> {
      const period = await tx.query<{ legal_entity_id: string; department_id: string | null }>(
        // Lock before INSERT's FK KEY SHARE; upgrading it in compute could deadlock
        // with a start already waiting for this period. Same subject-first order.
        `SELECT legal_entity_id, department_id FROM accounting_period WHERE id = $1 FOR UPDATE`,
        [accountingPeriodId],
      )
      const row = period.rows[0]
      if (!row) throw new Error(`preview: no accounting_period ${accountingPeriodId}`)

      const { rows: slotRows } = await tx.query<{ next: number }>(
        `SELECT COALESCE(MAX(sequence), 0) + 1 AS next FROM payroll_run
          WHERE accounting_period_id = $1 AND pay_cycle_id IS NULL AND version_kind = 'audit'`,
        [accountingPeriodId],
      )
      const sequence = slotRows[0]?.next ?? 1

      // `payroll_run.computed_by` is `NOT NULL REFERENCES user_account(id)` (0503:58) — the
      // ONE FK-bearing actor column this file writes (grepped: no other INSERT here carries
      // one; `runComputeInline` below calls `ensureActor` itself before ITS OWN writes, so
      // this is the only gap). `by` is not always a real session's user: the seed's own
      // dry run runs as `'system'` (`db/seed/system-rule-set.ts`), which is not a row in
      // `user_account` — the SAME reason `run/service.ts`'s `start()` and `run/job.ts` both
      // call `ensureActor` BEFORE their own `INSERT INTO payroll_run`, never after. Same
      // fix, same place, here.
      const runId = ulid()
      await ensureActor(tx, by, realm)
      await tx.query(
        `INSERT INTO payroll_run
           (id, legal_entity_id, accounting_period_id, pay_cycle_id, version_kind, sequence,
            status, rule_snapshot_id, rule_set_version, computed_by)
         VALUES ($1, $2, $3, NULL, 'audit', $4, 'queued', $5, $6, $7)`,
        [runId, row.legal_entity_id, accountingPeriodId, sequence, ruleSnapshotId, ruleSetVersion, by],
      )

      await runComputeInline(tx, runId, {
        actorId: by,
        actorRole: '',
        realm,
        requestId: ulid(),
        legalEntityId: row.legal_entity_id,
      })

      const { rows: slipRows } = await tx.query<{
        id: string
        person_id: string
        employment_contract_id: string
        gross: string
        deductions: string
        net: string
        status: string
        halt_reason: string | null
        person_name_ar: string | null
        job_no: string | null
      }>(
        `SELECT s.id, s.person_id, s.employment_contract_id, s.gross, s.deductions, s.net,
                s.status, s.halt_reason, p.name_ar AS person_name_ar, p.master_job_number AS job_no
           FROM payslip s
           JOIN person p ON p.id = s.person_id
          WHERE s.payroll_run_id = $1
          ORDER BY s.employment_contract_id`,
        [runId],
      )
      if (slipRows.length === 0) return { accountingPeriodId, departmentId: row.department_id, slips: [] }

      const { rows: lineRows } = await tx.query<{
        payslip_id: string
        line_type: string
        hour_class: string | null
        amount: string
        rule_id: string | null
        rule_set_id: string | null
      }>(
        `SELECT payslip_id, line_type, hour_class, amount, rule_id, rule_set_id
           FROM payslip_line
          WHERE payslip_id = ANY($1::text[])
          ORDER BY payslip_id, id`,
        [slipRows.map((slip) => slip.id)],
      )
      const linesByPayslip = new Map<string, typeof lineRows>()
      for (const line of lineRows) {
        const list = linesByPayslip.get(line.payslip_id)
        if (list) list.push(line)
        else linesByPayslip.set(line.payslip_id, [line])
      }

      const slips: PayrollPreviewSlip[] = slipRows.map((slip) => ({
        personId: slip.person_id,
        employmentContractId: slip.employment_contract_id,
        personNameAr: slip.person_name_ar,
        jobNo: slip.job_no,
        gross: slip.gross,
        deductions: slip.deductions,
        net: slip.net,
        status: slip.status,
        haltReason: slip.halt_reason,
        lines: (linesByPayslip.get(slip.id) ?? []).map((line) => ({
          lineType: line.line_type,
          hourClass: line.hour_class,
          amount: line.amount,
          ruleId: line.rule_id,
          ruleSetId: line.rule_set_id,
        })),
      }))
      return { accountingPeriodId, departmentId: row.department_id, slips }
    },
  }
}
