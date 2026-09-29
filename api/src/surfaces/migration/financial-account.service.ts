import { Money, type AdvanceListResponse } from '@tajwal/contracts'
import { scoped } from '../../kernel/iam/index.js'
import { personInScopeClause, personScopeColumns } from '../../kernel/identity/index.js'
import { createAdvanceService } from '../../money/payroll/index.js'
import { appPool } from '../../platform/db/pool.js'
import type { ScopeContext } from '../../kernel/iam/index.js'
import type { FinancialAccountMigrationService, FinancialAccountMigrationState } from './index.js'

type SuspenseRow = {
  id: string
  amount: string
  opened_at: Date | string
  reason_name_ar: string | null
  source: string
}

type AdvanceBalanceRow = {
  id: string
  closed_at: Date | string | null
  installment_count: number
  posted_installment_count: number
  outstanding_balance: string
}

function iso(value: Date | string): string {
  return (value instanceof Date ? value : new Date(value)).toISOString()
}

function scopePersonQuery(text: string, values: unknown[], ctx: ScopeContext) {
  const personScope = personInScopeClause(ctx, values)
  const queryText = personScope ? `${text} AND ${personScope}` : text
  return scoped({ text: queryText, values }, ctx, personScopeColumns(ctx))
}

export function createFinancialAccountService(): FinancialAccountMigrationService {
  return {
    async read(personId: string, ctx: ScopeContext): Promise<FinancialAccountMigrationState> {
      const entityId = ctx.principal.legalEntityId
      const advances = createAdvanceService()
      const firstPage = await advances.list(ctx, { person: personId, page: 1, limit: 500 })
      const advanceRows: AdvanceListResponse['rows'][number][] = [...firstPage.rows]
      const pages = Math.ceil(firstPage.total_row_count / 500)
      for (let page = 2; page <= pages; page += 1) {
        const next = await advances.list(ctx, { person: personId, page, limit: 500 })
        advanceRows.push(...next.rows)
      }
      const visibleAdvances = scopePersonQuery(
        `SELECT a.id, a.legal_entity_id, a.status, a.recovery_status,
                        a.approved_amount, a.requested_amount, a.disbursed_at
                   FROM advance a JOIN person p ON p.id = a.person_id AND p.legal_entity_id = a.legal_entity_id
                  WHERE a.person_id = $1 AND a.legal_entity_id = $2
                    AND a.id = ANY($3::text[])`,
        [personId, entityId, advanceRows.map((row) => row.id)],
        ctx,
      )
      const balanceQuery = {
        text: `WITH visible_advances AS (${visibleAdvances.text})
              SELECT a.id,
                        CASE WHEN a.status = 'completed'
                             THEN COALESCE(max(pr.computed_at), a.disbursed_at)
                             ELSE NULL END AS closed_at,
                        count(ai.sequence)::int AS installment_count,
                        count(ai.sequence) FILTER (
                          WHERE ai.posted_payslip_line_id IS NOT NULL OR ai.migration_posted
                        )::int AS posted_installment_count,
                        CASE WHEN a.status = 'disbursed'
                                   AND a.recovery_status NOT IN ('written_off', 'recovered')
                             THEN (COALESCE(a.approved_amount, a.requested_amount) -
                                   COALESCE(sum(ai.amount) FILTER (
                                     WHERE ai.posted_payslip_line_id IS NOT NULL OR ai.migration_posted
                                   ), 0))::numeric(18,4)::text
                             ELSE '0.0000' END AS outstanding_balance
                   FROM visible_advances a
                   LEFT JOIN advance_installment ai
                     ON ai.advance_id = a.id AND ai.legal_entity_id = a.legal_entity_id
                   LEFT JOIN payslip_line pl ON pl.id = ai.posted_payslip_line_id
                   LEFT JOIN payslip ps ON ps.id = pl.payslip_id AND ps.legal_entity_id = a.legal_entity_id
                   LEFT JOIN payroll_run pr ON pr.id = ps.payroll_run_id AND pr.legal_entity_id = a.legal_entity_id
                  GROUP BY a.id, a.status, a.recovery_status, a.approved_amount,
                           a.requested_amount, a.disbursed_at`,
        values: visibleAdvances.values,
      }
      const { rows: balances } = await appPool().query<AdvanceBalanceRow>(balanceQuery.text, balanceQuery.values)
      const balanceByAdvanceId = new Map(balances.map((row) => [row.id, row]))
      const accountRows = advanceRows.map((row) => {
        const balance = balanceByAdvanceId.get(row.id)
        return Object.assign({}, row, {
          closed_at: balance?.closed_at == null ? null : iso(balance.closed_at),
          installment_count: balance?.installment_count ?? 0,
          posted_installment_count: balance?.posted_installment_count ?? 0,
          outstanding_balance: balance?.outstanding_balance ?? '0.0000',
        })
      })
      const approvedRowsQuery = scopePersonQuery(
        `SELECT a.approved_amount::text AS approved_amount
                   FROM advance a JOIN person p ON p.id = a.person_id AND p.legal_entity_id = a.legal_entity_id
                  WHERE a.legal_entity_id = $1 AND a.person_id = $2 AND a.status IN ('disbursed', 'completed')
                    AND a.approved_amount IS NOT NULL`,
        [entityId, personId],
        ctx,
      )
      const { rows: approvedRows } = await appPool().query<{ approved_amount: string }>(
        approvedRowsQuery.text,
        approvedRowsQuery.values,
      )
      const approved = Money.sum(approvedRows.map((row) => Money.of(row.approved_amount, 4)), 4)

      const suspenseQuery = scopePersonQuery(
        `SELECT sb.id, sb.amount::text AS amount, sb.opened_at,
                       reason_code.name_ar AS reason_name_ar, sb.source
                   FROM suspense_balance sb JOIN person p ON p.id = sb.person_id AND p.legal_entity_id = sb.legal_entity_id
              LEFT JOIN reason_code
                     ON reason_code.domain = 'migration'
                    AND reason_code.code = sb.reason
                    AND reason_code.legal_entity_id = sb.legal_entity_id
                  WHERE sb.person_id = $1 AND sb.legal_entity_id = $2 AND sb.cleared_at IS NULL`,
        [personId, entityId],
        ctx,
      )
      const { rows: suspenseRows } = await appPool().query<SuspenseRow>(
        suspenseQuery.text,
        suspenseQuery.values,
      )
      const suspenseTotal = Money.sum(suspenseRows.map((row) => Money.of(row.amount, 2)), 2)
      const latest = [...suspenseRows].toSorted((a, b) => {
        const left = a.opened_at instanceof Date ? a.opened_at.getTime() : Date.parse(a.opened_at)
        const right = b.opened_at instanceof Date ? b.opened_at.getTime() : Date.parse(b.opened_at)
        return right - left
      })[0]
      return {
        person_id: personId,
        advances: {
          rows: accountRows,
          total_row_count: firstPage.total_row_count,
          totals: {
            approved_amount: approved.toString(),
            outstanding_balance: firstPage.totals.outstanding_total,
          },
        },
        suspense: {
          balance: Money.of(suspenseTotal.toString(), 4).toString(),
          opened_at: latest ? iso(latest.opened_at) : null,
          reason_name_ar: latest?.reason_name_ar ?? null,
          held: suspenseRows.some((row) => row.source === 'opening_held' || row.source === 'hold'),
        },
      }
    },
  }
}
