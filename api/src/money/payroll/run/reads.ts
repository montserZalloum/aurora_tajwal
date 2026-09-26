import { Dec, Money } from '@tajwal/contracts'
import type {
  AssembledPayslipResponse,
  PayslipLineWire,
  PayslipResponse,
  PayslipRow,
  PayslipTraceResponse,
} from '@tajwal/contracts'
import { scoped, type ScopeContext } from '../../../kernel/iam/index.js'
import { appPool } from '../../../platform/db/pool.js'
import { createTraceStore } from '../../../kernel/rules/index.js'

/**
 * P5-T05 — the payslip reads (spec §4): `GET /payslips/{id}`, `GET /payslips/{id}/trace`
 * and `GET /persons/{id}/payslip?period=`. Every read is `scoped()` by legal entity; a
 * foreign entity's id is a 404 in the envelope, never a 403.
 */

const PERSON_LEVEL_LINE_TYPES = new Set([
  'ss_employee',
  'ss_employer_display',
  'income_tax',
  'advance_repayment',
  'eos_accrual',
])

const PAYSLIP_READ_COLUMNS = `
  p.id, p.legal_entity_id, p.payroll_run_id, p.person_id, p.employment_contract_id,
  p.is_person_primary, p.gross::text AS gross, p.deductions::text AS deductions,
  p.net::text AS net, p.trace_id, p.status, p.halt_reason, trim(p.period_ref) AS period_ref,
  person.name_ar AS person_name_ar, person.master_job_number,
  jt.name_ar AS job_title_ar, site.name_ar AS site_name_ar, department.name_ar AS department_name_ar,
  ec.effective_from::text AS start_date,
  (slip_run.frozen OR COALESCE(slip_period.status = 'closed', false)) AS locked`

/** E2E-016: the joins `locked` reads — the slip's run and that run's accounting period. */
const PAYSLIP_LOCK_JOINS = `
  JOIN payroll_run slip_run ON slip_run.id = p.payroll_run_id
  LEFT JOIN accounting_period slip_period ON slip_period.id = slip_run.accounting_period_id`

function mapLine(row: Record<string, unknown>): PayslipLineWire {
  const hourClass = (row['hour_class'] as string | null) ?? null
  const quantitySeconds = row['quantity_seconds'] === null ? null : Number(row['quantity_seconds'])
  const quantity = (row['quantity'] as string | null) ?? null
  const twin = hourClass !== null && quantitySeconds !== null
    ? { seconds: quantitySeconds, hours: new Dec(quantitySeconds).div(3600).toString() }
    : quantity !== null
      ? { quantity }
      : null
  return {
    id: String(row['id']),
    legal_entity_id: String(row['legal_entity_id']),
    payslip_id: String(row['payslip_id']),
    line_type: row['line_type'] as PayslipLineWire['line_type'],
    leave_type_id: (row['leave_type_id'] as string | null) ?? null,
    hour_class: hourClass as PayslipLineWire['hour_class'],
    quantity_seconds: quantitySeconds,
    quantity,
    unit_rate: (row['unit_rate'] as string | null) ?? null,
    exact_amount: String(row['exact_amount']),
    amount: String(row['amount']),
    rule_id: (row['rule_id'] as string | null) ?? null,
    rule_set_id: (row['rule_set_id'] as string | null) ?? null,
    rule_set_version: row['rule_set_version'] === null ? null : Number(row['rule_set_version']),
    trace_id: (row['trace_id'] as string | null) ?? null,
    is_override: Boolean(row['is_override']),
    override_id: (row['override_id'] as string | null) ?? null,
    override_reason_code_id: (row['override_reason_code_id'] as string | null) ?? null,
    override_actor_id: (row['override_actor_id'] as string | null) ?? null,
    settlement_category_id: (row['settlement_category_id'] as string | null) ?? null,
    transfer_id: (row['transfer_id'] as string | null) ?? null,
    attendance_record_id: (row['attendance_record_id'] as string | null) ?? null,
    payable: Boolean(row['payable']),
    source_status: (row['source_status'] as 'transferred' | null) ?? null,
    sequence: Number(row['sequence']),
    quantity_twin: twin,
  }
}

function mapSlip(row: Record<string, unknown>): PayslipRow {
  return {
    id: String(row['id']),
    legal_entity_id: String(row['legal_entity_id']),
    payroll_run_id: String(row['payroll_run_id']),
    person_id: String(row['person_id']),
    employment_contract_id: String(row['employment_contract_id']),
    is_person_primary: Boolean(row['is_person_primary']),
    gross: String(row['gross']),
    deductions: String(row['deductions']),
    net: String(row['net']),
    trace_id: (row['trace_id'] as string | null) ?? null,
    status: row['status'] as PayslipRow['status'],
    halt_reason: (row['halt_reason'] as PayslipRow['halt_reason']) ?? null,
    period_ref: String(row['period_ref']),
    person_name_ar: (row['person_name_ar'] as string | null) ?? null,
    master_job_number: (row['master_job_number'] as string | null) ?? null,
    job_title_ar: (row['job_title_ar'] as string | null) ?? null,
    site_name_ar: (row['site_name_ar'] as string | null) ?? null,
    department_name_ar: (row['department_name_ar'] as string | null) ?? null,
    start_date: (row['start_date'] as string | null) ?? null,
    locked: Boolean(row['locked']),
  }
}

async function loadSlipScoped(ctx: ScopeContext, payslipId: string): Promise<Record<string, unknown>> {
  const query = scoped(
    {
      text: `SELECT ${PAYSLIP_READ_COLUMNS}
               FROM payslip p
               JOIN person ON person.id = p.person_id
               JOIN employment_contract ec ON ec.id = p.employment_contract_id
               JOIN job_title jt ON jt.id = ec.job_title_id
               JOIN site ON site.id = ec.site_id
               LEFT JOIN department ON department.id = ec.department_id
               ${PAYSLIP_LOCK_JOINS}
              WHERE p.id = $1`,
      values: [payslipId],
    },
    ctx,
    { legal_entity: 'p.legal_entity_id' },
  )
  const { rows } = await appPool().query(query.text, query.values)
  const row = rows[0]
  if (!row) throw new Error(`payslip ${payslipId} does not exist`)
  return row
}

async function loadLines(ctx: ScopeContext, payslipId: string): Promise<PayslipLineWire[]> {
  const query = scoped(
    { text: `SELECT * FROM payslip_line WHERE payslip_id = $1`, values: [payslipId] },
    ctx,
    { legal_entity: 'legal_entity_id' },
  )
  const { rows } = await appPool().query(query.text, query.values)
  return rows.map(mapLine).toSorted((a, b) => a.sequence - b.sequence)
}

export function createPayrollSlipReadService() {
  return {
    async payslip(ctx: ScopeContext, payslipId: string): Promise<PayslipResponse> {
      const slip = await loadSlipScoped(ctx, payslipId)
      const lines = await loadLines(ctx, payslipId)
      return { payslip: mapSlip(slip), lines }
    },

    async trace(ctx: ScopeContext, payslipId: string): Promise<PayslipTraceResponse> {
      await loadSlipScoped(ctx, payslipId)
      const lines = await loadLines(ctx, payslipId)
      const store = createTraceStore()
      const traced: PayslipTraceResponse['lines'] = []
      for (const line of lines) {
        const trace = line.trace_id ? await store.get(line.trace_id) : undefined
        traced.push({ line_id: line.id, trace_id: line.trace_id, steps: trace?.steps ?? [] })
      }
      return { payslip_id: payslipId, lines: traced }
    },

    async assembled(
      ctx: ScopeContext,
      personId: string,
      period: string,
    ): Promise<AssembledPayslipResponse> {
      const query = scoped(
        {
          // FIX-10 (PD-420): no ORDER BY inside a scoped text — sorted in memory below.
          text: `SELECT ${PAYSLIP_READ_COLUMNS}
                   FROM payslip p
                   JOIN person ON person.id = p.person_id
                   JOIN employment_contract ec ON ec.id = p.employment_contract_id
                   JOIN job_title jt ON jt.id = ec.job_title_id
                   JOIN site ON site.id = ec.site_id
                   LEFT JOIN department ON department.id = ec.department_id
                   ${PAYSLIP_LOCK_JOINS}
                  WHERE p.person_id = $1 AND p.period_ref = $2`,
          values: [personId, period],
        },
        ctx,
        { legal_entity: 'p.legal_entity_id' },
      )
      const { rows } = await appPool().query(query.text, query.values)
      const slips = rows
        .map(mapSlip)
        .sort((a, b) => a.employment_contract_id.localeCompare(b.employment_contract_id))
      const primary = slips.find((slip) => slip.is_person_primary) ?? null
      const personLevelLines: PayslipLineWire[] = primary
        ? (await loadLines(ctx, primary.id)).filter((line) => PERSON_LEVEL_LINE_TYPES.has(line.line_type))
        : []
      const summedNet = Money.sum(slips.map((slip) => Money.of(slip.net, 4)), 4).toString()
      const status = slips.some((slip) => slip.status === 'halted') ? 'halted' : 'computed'
      return {
        person_id: personId,
        person_name_ar: slips[0]?.person_name_ar ?? null,
        master_job_number: slips[0]?.master_job_number ?? null,
        period,
        slips,
        primary_payslip_id: primary?.id ?? null,
        person_level_lines: personLevelLines,
        halves: slips.map((slip) => ({ period_ref: slip.period_ref, payslip_id: slip.id })),
        summed_net: summedNet,
        status,
      }
    },
  }
}
