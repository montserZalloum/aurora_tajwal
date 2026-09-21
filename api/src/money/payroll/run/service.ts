import { ulid } from 'ulid'
import { NoRuleResolves } from '@tajwal/contracts'
import type {
  FreezePayrollRunResponse,
  PayrollRunPayslipsQuery,
  PayrollRunPayslipsResponse,
  PayslipListTotals,
  PayrollRunResponse,
  PayrollRunsQuery,
  PayrollRunsResponse,
  PayrollRunRow,
  StartPayrollRunInput,
  StartPayrollRunResponse,
} from '@tajwal/contracts'
import { scoped, type ScopeContext } from '../../../kernel/iam/index.js'
import { appPool } from '../../../platform/db/pool.js'
import { pageOf, pagedList } from '../../../platform/http/pagination.js'
import { withTransaction, type Tx } from '../../../platform/db/tx.js'
import type { WriteContext } from '../../../platform/db/repository.js'
import { PeriodClosed } from '../index.js'
import { computeRun, ensureActor, markRunFailed } from './compute.js'
import { computeInputsHash, readPayrollInputs, type PayrollInputs } from './inputs.js'
import { writePayrollInputSnapshot } from './snapshot.js'

/**
 * P5-T05 — `PayrollRunService` (spec §2.1, §2.17; PD-374/PD-376): start (rule snapshot +
 * input snapshot, then compute inline), the scoped reads, the list and the freeze.
 *
 * RE-ENTRANCY (spec §2.1, runbook 1). A re-run after a `failed`/`halted` run INSERTS a new
 * `payroll_run` with `resumed_from_run_id` and the next sequence; the failed row is never
 * mutated (PD-374). The input snapshot is reused when the fresh read hashes to the stored
 * `content_hash`, otherwise a new snapshot is written and the diff explains why.
 */

const PRECEDING_VERSION_KIND: Record<string, string | null> = {
  audit: null,
  post_audit: 'audit',
  payment: 'post_audit',
}

const PAYROLL_RUN_READ_COLUMNS = `
  r.*,
  COALESCE(trim(ap.year_month), to_char(c.period_start, 'YYYY-MM')) AS year_month,
  COALESCE(to_char(c.period_start, 'YYYY-MM-DD'), trim(ap.year_month) || '-01') AS period_start,
  COALESCE(
    to_char(c.period_end, 'YYYY-MM-DD'),
    to_char(c.period_start, 'YYYY-MM-DD'),
    to_char((trim(ap.year_month) || '-01')::date + INTERVAL '1 month - 1 day', 'YYYY-MM-DD')
  ) AS period_end,
  CASE
    WHEN r.pay_cycle_id IS NULL THEN r.progress_total
    ELSE (SELECT count(*)::int
            FROM pay_cycle_participation pp
           WHERE pp.pay_cycle_id = r.pay_cycle_id
             AND pp.legal_entity_id = r.legal_entity_id)
  END AS participant_count,
  (SELECT count(*)::int
     FROM payslip p
    WHERE p.payroll_run_id = r.id
      AND p.legal_entity_id = r.legal_entity_id) AS payslip_count,
  ua.display_name AS computed_by_display_name`

const PAYSLIP_READ_COLUMNS = `
  p.id, p.legal_entity_id, p.payroll_run_id, p.person_id, p.employment_contract_id,
  p.is_person_primary, p.gross::text AS gross, p.deductions::text AS deductions,
  p.net::text AS net, p.trace_id, p.status, p.halt_reason, trim(p.period_ref) AS period_ref,
  person.name_ar AS person_name_ar, person.master_job_number,
  jt.name_ar AS job_title_ar, site.name_ar AS site_name_ar, department.name_ar AS department_name_ar,
  ec.effective_from::text AS start_date`

function lastDayOfMonth(yearMonth: string): string {
  const [year, month] = yearMonth.split('-').map(Number)
  return new Date(Date.UTC(year!, month!, 0)).toISOString().slice(0, 10)
}

type SubjectScope = {
  legalEntityId: string
  decisionDate: string
  accountingPeriodId: string | null
  payCycleId: string | null
}

async function resolveSubjectScope(input: StartPayrollRunInput, tx: Tx): Promise<SubjectScope> {
  // PD-400: a month named by (department, year_month) is created on its first run — P-1
  // shows such a month as `open` before any row exists, and P-2 starts it from there.
  let periodId = input.accounting_period_id ?? null
  if (periodId === null && input.department_id && input.year_month) {
    const { rows: existing } = await tx.query<{ id: string }>(
      `SELECT id FROM accounting_period WHERE department_id = $1 AND year_month = $2`,
      [input.department_id, input.year_month],
    )
    periodId = existing[0]?.id ?? null
    if (periodId === null) {
      const { rows: departments } = await tx.query<{ legal_entity_id: string }>(
        `SELECT legal_entity_id FROM department WHERE id = $1`,
        [input.department_id],
      )
      if (!departments[0]) throw new Error(`start: department ${input.department_id} does not exist`)
      const created = ulid()
      await tx.query(
        `INSERT INTO accounting_period (id, legal_entity_id, department_id, year_month, status, reopened_count)
         VALUES ($1, $2, $3, $4, 'open', 0)`,
        [created, departments[0].legal_entity_id, input.department_id, input.year_month],
      )
      periodId = created
    }
  }
  if (periodId) {
    const { rows } = await tx.query<{
      id: string
      legal_entity_id: string
      year_month: string
      status: string
    }>(`SELECT id, legal_entity_id, year_month, status FROM accounting_period WHERE id = $1`, [periodId])
    const period = rows[0]
    if (!period) throw new Error(`start: no accounting_period ${periodId}`)
    if (period.status !== 'open' && period.status !== 'reopened') {
      throw new PeriodClosed({
        periodId: period.id,
        yearMonth: period.year_month,
        status: period.status,
      })
    }
    return {
      legalEntityId: period.legal_entity_id,
      decisionDate: lastDayOfMonth(period.year_month),
      accountingPeriodId: period.id,
      payCycleId: null,
    }
  }
  const { rows } = await tx.query<{ id: string; legal_entity_id: string; period_end: string | null; period_start: string }>(
    `SELECT id, legal_entity_id, to_char(period_end, 'YYYY-MM-DD') AS period_end,
            to_char(period_start, 'YYYY-MM-DD') AS period_start
       FROM pay_cycle WHERE id = $1`,
    [input.pay_cycle_id],
  )
  const cycle = rows[0]
  if (!cycle) throw new Error(`start: no pay_cycle ${input.pay_cycle_id}`)
  const end = cycle.period_end ?? cycle.period_start
  return {
    legalEntityId: cycle.legal_entity_id,
    decisionDate: end,
    accountingPeriodId: null,
    payCycleId: cycle.id,
  }
}

async function resolveRuleSnapshot(
  scope: SubjectScope,
  tx: Tx,
): Promise<{ id: string; version: number }> {
  const { rows } = await tx.query<{ id: string; version: number }>(
    `SELECT id, version FROM rule_set
      WHERE legal_entity_id = $1 AND kind = 'system' AND status IN ('active', 'superseded')
        AND effective_from <= $2::date
        AND (effective_to IS NULL OR effective_to > $2::date)
      ORDER BY effective_from DESC LIMIT 1`,
    [scope.legalEntityId, scope.decisionDate],
  )
  const ruleSet = rows[0]
  if (!ruleSet) {
    throw new NoRuleResolves({
      kind: 'pay_model',
      subject: { legal_entity: scope.legalEntityId, date: scope.decisionDate },
    })
  }
  return ruleSet
}

export function createPayrollRunService() {
  return {
    async start(
      input: StartPayrollRunInput,
      ctx: WriteContext & { legalEntityId?: string },
    ): Promise<StartPayrollRunResponse> {
      const runId = ulid()
      let inputs: PayrollInputs[] = []

      await withTransaction(async (tx) => {
        const scope = await resolveSubjectScope(input, tx)
        const ruleSet = await resolveRuleSnapshot(scope, tx)
        const slot = await tx.query<{
          sequence: number
          id: string
          status: string
          input_snapshot_id: string | null
        }>(
          `SELECT sequence, id, status, input_snapshot_id FROM payroll_run
            WHERE accounting_period_id IS NOT DISTINCT FROM $1
              AND pay_cycle_id IS NOT DISTINCT FROM $2
              AND version_kind = $3
            ORDER BY sequence DESC LIMIT 1`,
          [scope.accountingPeriodId, scope.payCycleId, input.version_kind],
        )
        const previous = slot.rows[0]
        const sequence = (previous?.sequence ?? 0) + 1
        const resumedFrom =
          previous && (previous.status === 'failed' || previous.status === 'halted')
            ? previous.id
            : null

        // Each version kind freezes the one before it (spec §2.17).
        const preceding = PRECEDING_VERSION_KIND[input.version_kind]
        if (preceding) {
          await tx.query(
            `UPDATE payroll_run SET frozen = true, status = 'frozen'
              WHERE accounting_period_id IS NOT DISTINCT FROM $1
                AND pay_cycle_id IS NOT DISTINCT FROM $2
                AND version_kind = $3 AND status = 'completed'`,
            [scope.accountingPeriodId, scope.payCycleId, preceding],
          )
        }

        await ensureActor(tx, ctx.actorId, ctx.realm)
        await tx.query(
          `INSERT INTO payroll_run
             (id, legal_entity_id, accounting_period_id, pay_cycle_id, version_kind, sequence,
              status, rule_snapshot_id, rule_set_version, resumed_from_run_id, job_id, computed_by)
           VALUES ($1, $2, $3, $4, $5, $6, 'queued', $7, $8, $9, $1, $10)`,
          [
            runId,
            scope.legalEntityId,
            scope.accountingPeriodId,
            scope.payCycleId,
            input.version_kind,
            sequence,
            ruleSet.id,
            ruleSet.version,
            resumedFrom,
            ctx.actorId,
          ],
        )

        inputs = await readPayrollInputs(runId, ctx)
        const contentHash = computeInputsHash(inputs)

        let snapshotId: string | null = null
        if (resumedFrom && previous?.input_snapshot_id) {
          const { rows } = await tx.query<{ content_hash: string }>(
            `SELECT content_hash FROM payroll_input_snapshot WHERE id = $1`,
            [previous.input_snapshot_id],
          )
          if (rows[0]?.content_hash === contentHash) snapshotId = previous.input_snapshot_id
        }
        if (!snapshotId) {
          // The writer re-reads inside the same transaction; we hand it the read we already
          // made so the hash cannot drift between the snapshot and the compute pass.
          const written = await writePayrollInputSnapshot(runId, inputs, {
            ...ctx,
            legalEntityId: scope.legalEntityId,
          })
          snapshotId = written.snapshotId
        }
        await tx.query(`UPDATE payroll_run SET input_snapshot_id = $2 WHERE id = $1`, [
          runId,
          snapshotId,
        ])
      })

      try {
        await computeRun(runId, ctx, inputs)
      } catch (error) {
        await markRunFailed(runId)
        throw error
      }

      return { run_id: runId, job_id: runId }
    },

    async get(ctx: ScopeContext, runId: string): Promise<PayrollRunResponse> {
      const run = await loadRunScoped(ctx, runId)
      const counts = await runCounts(run.id)
      const halts = await enrichHalts(ctx, parseHalts(run.halt_reasons))
      return {
        run,
        halts,
        counts,
        rule_snapshot_id: run.rule_snapshot_id,
        rule_set_version: run.rule_set_version,
        input_snapshot_id: run.input_snapshot_id,
      }
    },

    async list(ctx: ScopeContext, query: PayrollRunsQuery): Promise<PayrollRunsResponse> {
      const conditions: string[] = []
      const values: unknown[] = []
      if (query.period) {
        values.push(query.period)
        conditions.push(
          `r.accounting_period_id IN (SELECT id FROM accounting_period WHERE year_month = $${values.length})`,
        )
      }
      if (query.cycle) {
        values.push(query.cycle)
        conditions.push(`r.pay_cycle_id = $${values.length}`)
      }
      // `scoped()` APPENDS its predicate to the text, so no ORDER BY may precede it (the
      // P5-T28 finding: `… ORDER BY sequence AND legal_entity_id IN (…)` is a 42804); the
      // outer paged query applies the deterministic sequence/id order.
      const base = `SELECT ${PAYROLL_RUN_READ_COLUMNS}
                      FROM payroll_run r
                      LEFT JOIN accounting_period ap ON ap.id = r.accounting_period_id
                      LEFT JOIN pay_cycle c ON c.id = r.pay_cycle_id
                      LEFT JOIN user_account ua ON ua.id = r.computed_by
                     WHERE TRUE${
        conditions.length > 0 ? ` AND ${conditions.join(' AND ')}` : ''
      }`
      const scopedQuery = scoped(
        { text: base, values },
        ctx,
        { legal_entity: 'r.legal_entity_id' },
      )
      const result = await pagedList<PayrollRunsResponse['rows'][number], Record<string, never>>(appPool(), {
        select: 'runs.*',
        from: '(' + scopedQuery.text + ') AS runs',
        values: scopedQuery.values,
        orderBy: ['sequence ASC', 'id ASC'],
        mapRow: (raw) => mapRunRow(raw),
        mapTotals: () => ({}),
        page: pageOf(query),
      })
      return result
    },

    async payslips(
      ctx: ScopeContext,
      runId: string,
      query: PayrollRunPayslipsQuery,
    ): Promise<PayrollRunPayslipsResponse> {
      await loadRunScoped(ctx, runId)
      const text = query.halted
        ? `SELECT ${PAYSLIP_READ_COLUMNS}
             FROM payslip p
             JOIN person ON person.id = p.person_id
             JOIN employment_contract ec ON ec.id = p.employment_contract_id
             JOIN job_title jt ON jt.id = ec.job_title_id
             JOIN site ON site.id = ec.site_id
             LEFT JOIN department ON department.id = ec.department_id
            WHERE p.payroll_run_id = $1 AND p.status = 'halted'`
        : `SELECT ${PAYSLIP_READ_COLUMNS}
             FROM payslip p
             JOIN person ON person.id = p.person_id
             JOIN employment_contract ec ON ec.id = p.employment_contract_id
             JOIN job_title jt ON jt.id = ec.job_title_id
             JOIN site ON site.id = ec.site_id
             LEFT JOIN department ON department.id = ec.department_id
            WHERE p.payroll_run_id = $1`
      const scopedQuery = scoped({ text, values: [runId] }, ctx, {
        legal_entity: 'p.legal_entity_id',
      })
      const result = await pagedList<PayrollRunPayslipsResponse['rows'][number], PayslipListTotals>(
        appPool(),
        {
          select: 'payslips.*',
          from: '(' + scopedQuery.text + ') AS payslips',
          values: scopedQuery.values,
          orderBy: ['person_id ASC', 'id ASC'],
          aggregates: {
            gross: "to_char(COALESCE(sum(gross::numeric), 0)::numeric(18,4), 'FM99999999999990.0000')",
            deductions: "to_char(COALESCE(sum(deductions::numeric), 0)::numeric(18,4), 'FM99999999999990.0000')",
            net: "to_char(COALESCE(sum(net::numeric), 0)::numeric(18,4), 'FM99999999999990.0000')",
          },
          mapRow: (raw) => mapPayslipRow(raw),
          mapTotals: (raw) => ({
            gross: String(raw.gross ?? '0.0000'),
            deductions: String(raw.deductions ?? '0.0000'),
            net: String(raw.net ?? '0.0000'),
          }),
          page: pageOf(query),
        },
      )
      return result
    },

    async freeze(runId: string, ctx: WriteContext): Promise<FreezePayrollRunResponse> {
      const scope = scopeFromWrite(ctx)
      const run = await loadRunScoped(scope, runId)
      if (run.version_kind !== 'payment') {
        throw new Error('freeze: only the payment version of a run can be frozen (spec §2.17)')
      }
      await appPool().query(
        `UPDATE payroll_run SET frozen = true, status = 'frozen' WHERE id = $1`,
        [runId],
      )
      return { run_id: runId, frozen: true, status: 'frozen' }
    },
  }
}

/** A `ScopeContext` for an in-process write (the service specs call without a session). */
function scopeFromWrite(ctx: WriteContext & { legalEntityId?: string }): ScopeContext {
  return {
    principal: {
      userAccountId: ctx.actorId,
      realm: ctx.realm,
      roles: [ctx.actorRole],
      permissions: [],
      legalEntityId: ctx.legalEntityId ?? '00000000000000000000000000',
    },
    scopes: ctx.legalEntityId
      ? [{ kind: 'legal_entity', ref: ctx.legalEntityId }]
      : [{ kind: 'legal_entity', ref: '00000000000000000000000000' }],
    asOf: new Date().toISOString().slice(0, 10),
  }
}

async function loadRunScoped(ctx: ScopeContext, runId: string): Promise<PayrollRunRow> {
  const scopedQuery = scoped(
    {
      text: `SELECT ${PAYROLL_RUN_READ_COLUMNS}
               FROM payroll_run r
               LEFT JOIN accounting_period ap ON ap.id = r.accounting_period_id
               LEFT JOIN pay_cycle c ON c.id = r.pay_cycle_id
               LEFT JOIN user_account ua ON ua.id = r.computed_by
              WHERE r.id = $1`,
      values: [runId],
    },
    ctx,
    { legal_entity: 'r.legal_entity_id' },
  )
  const { rows } = await appPool().query(scopedQuery.text, scopedQuery.values)
  const row = rows[0]
  if (!row) throw new Error(`payroll run ${runId} does not exist`)
  return mapRunRow(row)
}

async function runCounts(runId: string): Promise<{
  contracts: number
  slips: number
  lines: number
  halted: number
}> {
  const { rows } = await appPool().query<{
    contracts: string
    slips: string
    lines: string
    halted: string
  }>(
    `SELECT
       (SELECT progress_total FROM payroll_run WHERE id = $1)::text AS contracts,
       (SELECT count(*) FROM payslip WHERE payroll_run_id = $1)::text AS slips,
       (SELECT count(*) FROM payslip_line l JOIN payslip p ON p.id = l.payslip_id
         WHERE p.payroll_run_id = $1)::text AS lines,
       (SELECT count(*) FROM payslip WHERE payroll_run_id = $1 AND status = 'halted')::text AS halted`,
    [runId],
  )
  const row = rows[0]
  return {
    contracts: Number(row?.contracts ?? '0'),
    slips: Number(row?.slips ?? '0'),
    lines: Number(row?.lines ?? '0'),
    halted: Number(row?.halted ?? '0'),
  }
}

function parseHalts(haltReasons: unknown): Array<{
  person_id: string
  reason: PayrollRunResponse['halts'][number]['reason']
  queue_item_id: string | null
}> {
  const valid = new Set([
    'negative_net',
    'continuity',
    'no_rule',
    'ambiguous_rule',
    'tax_brackets_empty',
    'roster_exceeds_nominal',
    'ss_reservation_pending',
    'denominator_inversion',
    'ss_pot_missing',
  ])
  if (!Array.isArray(haltReasons)) return []
  const halts: Array<{
    person_id: string
    reason: PayrollRunResponse['halts'][number]['reason']
    queue_item_id: string | null
  }> = []
  for (const entry of haltReasons) {
    if (entry === null || typeof entry !== 'object') continue
    const reason = (entry as { reason?: unknown }).reason
    const personId = (entry as { person_id?: unknown }).person_id
    if (typeof reason !== 'string' || !valid.has(reason)) continue
    if (typeof personId !== 'string') continue
    const queueItemId = (entry as { queue_item_id?: unknown }).queue_item_id
    halts.push({
      person_id: personId,
      reason: reason as PayrollRunResponse['halts'][number]['reason'],
      queue_item_id: typeof queueItemId === 'string' ? queueItemId : null,
    })
  }
  return halts
}

async function enrichHalts(
  ctx: ScopeContext,
  halts: ReturnType<typeof parseHalts>,
): Promise<PayrollRunResponse['halts']> {
  const ids = [...new Set(halts.map((halt) => halt.person_id))]
  if (ids.length === 0) return []
  const query = scoped(
    {
      text: `SELECT p.id, p.name_ar, p.master_job_number
               FROM person p
              WHERE p.id = ANY($1::text[])`,
      values: [ids],
    },
    ctx,
    { legal_entity: 'p.legal_entity_id' },
  )
  const { rows } = await appPool().query<{ id: string; name_ar: string; master_job_number: string | null }>(
    query.text,
    query.values,
  )
  const names = new Map(rows.map((row) => [row.id, row]))
  return halts.map((halt) => ({
    ...halt,
    person_name_ar: names.get(halt.person_id)?.name_ar ?? null,
    master_job_number: names.get(halt.person_id)?.master_job_number ?? null,
  }))
}

function instant(value: unknown): string | null {
  if (value === null || value === undefined) return null
  if (value instanceof Date) return value.toISOString()
  return String(value)
}

function mapRunRow(row: Record<string, unknown>): PayrollRunRow {
  return {
    id: String(row['id']),
    legal_entity_id: String(row['legal_entity_id']),
    accounting_period_id: (row['accounting_period_id'] as string | null) ?? null,
    pay_cycle_id: (row['pay_cycle_id'] as string | null) ?? null,
    version_kind: row['version_kind'] as PayrollRunRow['version_kind'],
    sequence: Number(row['sequence']),
    status: row['status'] as PayrollRunRow['status'],
    halt_reasons: (row['halt_reasons'] as unknown[]) ?? [],
    progress_done: Number(row['progress_done'] ?? 0),
    progress_total: Number(row['progress_total'] ?? 0),
    resumed_from_run_id: (row['resumed_from_run_id'] as string | null) ?? null,
    job_id: (row['job_id'] as string | null) ?? null,
    rule_snapshot_id: String(row['rule_snapshot_id']),
    rule_set_version: Number(row['rule_set_version']),
    input_snapshot_id: (row['input_snapshot_id'] as string | null) ?? null,
    frozen: Boolean(row['frozen']),
    computed_at: instant(row['computed_at']),
    computed_by: String(row['computed_by']),
    started_at: instant(row['started_at']) ?? new Date().toISOString(),
    finished_at: instant(row['finished_at']),
    year_month: (row['year_month'] as string | null) ?? null,
    period_start: (row['period_start'] as string | null) ?? null,
    period_end: (row['period_end'] as string | null) ?? null,
    participant_count: row['participant_count'] === null || row['participant_count'] === undefined
      ? undefined
      : Number(row['participant_count']),
    payslip_count: row['payslip_count'] === null || row['payslip_count'] === undefined
      ? undefined
      : Number(row['payslip_count']),
    computed_by_display_name: (row['computed_by_display_name'] as string | null) ?? null,
  }
}

function mapPayslipRow(row: Record<string, unknown>): PayrollRunPayslipsResponse['rows'][number] {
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
    status: row['status'] as PayrollRunPayslipsResponse['rows'][number]['status'],
    halt_reason:
      (row['halt_reason'] as PayrollRunPayslipsResponse['rows'][number]['halt_reason']) ?? null,
    period_ref: String(row['period_ref']),
    person_name_ar: (row['person_name_ar'] as string | null) ?? null,
    master_job_number: (row['master_job_number'] as string | null) ?? null,
    job_title_ar: (row['job_title_ar'] as string | null) ?? null,
    site_name_ar: (row['site_name_ar'] as string | null) ?? null,
    department_name_ar: (row['department_name_ar'] as string | null) ?? null,
    start_date: (row['start_date'] as string | null) ?? null,
  }
}
