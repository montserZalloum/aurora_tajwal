import { Dec, NoRuleResolves, ssAllocationParameters } from '@tajwal/contracts'
import { createResolver } from '../../../kernel/rules/index.js'
import { appPool } from '../../../platform/db/pool.js'
import { currentTx } from '../../../platform/db/tx.js'
import type { WriteContext } from '../../../platform/db/repository.js'
import type { SsAllocationResolver } from '../index.js'

/**
 * P5-T10 — the `ss_allocation` resolver (spec §2.9, §3; BR-9c; tasks.md T10).
 *
 * §2.9's `post`: `target := resolve(ss_allocation, person, month)` — the contract whose
 * slip carries the person's ONE subscription, so a multi-contract person is never
 * deducted twice. `strategy = primary_contract` is the shipped default and falls back to
 * `earliest_active_contract`; the enum also carries `highest_pot_contract` and
 * `earliest_active_contract` (the v1 `highest_wage` spelling is still a legal value and
 * is treated as `highest_pot_contract`).
 *
 * THE RULE IS RESOLVED AS OF THE MONTH'S LAST DAY through the kernel resolver, over the
 * person's own subject — the same resolver every other kind uses. A period with no rule
 * set at all falls back to the template defaults (`primary_contract`), which is what
 * makes the resolver reachable for an unconfigured database rather than a silent
 * NoRuleResolves.
 *
 * The resolver is a pure chooser over the person's live contracts; it never writes.
 */

function lastDayOfMonth(yearMonth: string): string {
  const [year, month] = yearMonth.split('-').map(Number)
  return new Date(Date.UTC(year!, month!, 0)).toISOString().slice(0, 10)
}

function queryable() {
  return currentTx() ?? appPool()
}

async function defaultEntityId(): Promise<string | null> {
  const { rows } = await queryable().query<{ id: string }>('SELECT default_legal_entity_id() AS id')
  return rows[0]?.id ?? null
}

async function entityCode(entityId: string | null): Promise<string | null> {
  const { rows } = await queryable().query<{ code: string }>(
    'SELECT code FROM legal_entity WHERE id = COALESCE($1, default_legal_entity_id())',
    [entityId],
  )
  return rows[0]?.code ?? null
}

async function contractByIdOrdered(ids: readonly string[]): Promise<Map<string, { effective_from: string; pay_rate: string }>> {
  if (ids.length === 0) return new Map()
  const { rows } = await queryable().query<{ id: string; effective_from: string; pay_rate: string }>(
    `SELECT id, to_char(effective_from, 'YYYY-MM-DD') AS effective_from, pay_rate::text AS pay_rate
       FROM employment_contract WHERE id = ANY($1::text[])`,
    [[...ids]],
  )
  return new Map(rows.map((row) => [row.id, { effective_from: row.effective_from, pay_rate: row.pay_rate }]))
}

async function resolveStrategy(
  personId: string,
  yearMonth: string,
  entityId: string | null,
): Promise<string> {
  const asOf = lastDayOfMonth(yearMonth)
  const code = await entityCode(entityId)
  if (code === null) return ssAllocationParameters.parse({}).strategy
  try {
    const resolution = await createResolver().resolve(
      'ss_allocation',
      { legal_entity: code, tags: [], date: asOf, person_id: personId },
      asOf,
    )
    return ssAllocationParameters.parse(resolution.parameters).strategy
  } catch (error) {
    if (error instanceof NoRuleResolves) return ssAllocationParameters.parse({}).strategy
    throw error
  }
}

export function createSsAllocationResolver(): SsAllocationResolver {
  return {
    async resolve(input, ctx: WriteContext): Promise<string> {
      const ids = [...input.employmentContractIds]
      if (ids.length === 0) {
        throw new Error(
          `ss allocation: person ${input.personId} has no contract live in ${input.yearMonth}`,
        )
      }
      const entityId = (ctx as { legalEntityId?: string }).legalEntityId ?? (await defaultEntityId())
      const strategy = await resolveStrategy(input.personId, input.yearMonth, entityId)
      const contracts = await contractByIdOrdered(ids)

      const earliest = (): string => {
        let winner: string | null = null
        let winnerFrom: string | null = null
        for (const id of ids) {
          const from = contracts.get(id)?.effective_from ?? null
          if (from === null) continue
          if (winnerFrom === null || from < winnerFrom || (from === winnerFrom && id < winner!)) {
            winner = id
            winnerFrom = from
          }
        }
        return winner ?? ids[0]!
      }

      switch (strategy) {
        case 'earliest_active_contract':
          return earliest()
        case 'highest_pot_contract':
        case 'highest_wage': {
          let winner: string | null = null
          let winnerRate: string | null = null
          for (const id of ids) {
            const rate = contracts.get(id)?.pay_rate ?? null
            if (rate === null) continue
            if (winnerRate === null || new Dec(rate).greaterThan(new Dec(winnerRate))) {
              winner = id
              winnerRate = rate
            }
          }
          return winner ?? earliest()
        }
        case 'primary_contract':
        default: {
          const { rows } = await queryable().query<{ primary_contract_id: string | null }>(
            'SELECT primary_contract_id FROM person WHERE id = $1',
            [input.personId],
          )
          const declared = rows[0]?.primary_contract_id ?? null
          if (declared !== null && ids.includes(declared)) return declared
          return earliest()
        }
      }
    },
  }
}
