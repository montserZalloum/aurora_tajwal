import { DOMAIN_ERROR_CODES, DomainError } from '@tajwal/contracts'
import type { Tx } from '../../../platform/db/tx.js'
import type { RefreshScope } from '../index.js'
import { WALK_INSERT_SQL, setRefreshFlagSql, walkParams } from './walk.js'

/**
 * `refreshRosteringProjection(tx, scope)` — PRD-INV-2 mechanism 2, in full.
 *
 * TAKES THE TRANSACTION HANDLE AS A PARAMETER, on purpose, and never opens one of its own.
 * `refresh_rostering_projection` (spec §1.5's own name for it) has to be callable from
 * INSIDE the caller's own snapshot — the interactive path (`read.ts`, this task) and, from
 * phase 5, the payroll run itself, before it reads — because a refresh that quietly opened
 * a second connection would satisfy every test of mechanism 1 (no write path outside the
 * refresh) while defeating mechanism 2 entirely: the row it wrote would sit in a
 * transaction of its own, invisible to — and unable to roll back with — the one that asked
 * for it. `invariants/inv-02-refresh-requires-tx.spec.ts` is built to catch exactly that
 * shape of "fix": a refresh with no handle in scope must WRITE NOTHING while refusing, not
 * quietly find a connection and proceed.
 *
 * The refusal is `TransactionRequired` (`DomainError`, 500) rather than the bare `Error`
 * `requireTx()` throws elsewhere — this is a caller bug, not a business refusal, but it
 * still has to reach the error envelope as a code an operator can search for.
 */
function requireHandle(tx: Tx): Tx {
  if (tx === null || tx === undefined) {
    throw new DomainError({
      code: DOMAIN_ERROR_CODES.TransactionRequired,
      status: 500,
      messageAr: 'يجب أن يعمل تحديث الإسقاط ضمن معاملة قائمة',
      messageEn:
        'refreshRosteringProjection(tx, scope) was called with no transaction handle — ' +
        'PRD-INV-2 mechanism 2 requires the refresh to run inside the CALLER\'s own ' +
        'transaction, never one it opens itself',
      details: {},
    })
  }
  return tx
}

/**
 * `RefreshScope.absenceReductionSeconds` may not carry a non-zero reduction across more
 * than one period (P2-FIX-06). The map is `Record<employment_contract_id, seconds>` with
 * no period in the key, while `periods` may hold several; 0207's walk subtracts one number
 * from every period — and both faces — it emits, so a two-period refresh carrying a real
 * reduction would take one month's hours off a month nobody was absent in.
 *
 * NON-ZERO, NOT NON-EMPTY. `read.ts` calls `absenceReductionsFor(NoAbsences, …)` on every
 * interactive read, which returns one entry PER CONTRACT valued zero, and `drainRefreshQueue`
 * hands several periods to one call. Both are legal — a zero is period-independent by
 * definition — so this counts non-zero entries, never keys. This is a caller bug, like
 * `requireHandle()`'s refusal above, and still has to reach the error envelope as a code an
 * operator can search for. The real fix — a per-(contract, period) key — belongs to phase 3,
 * the first phase with a non-zero number to put in one.
 */
function requireSinglePeriodReduction(
  periods: readonly string[],
  absenceReductionSeconds: Readonly<Record<string, number>>,
): void {
  if (periods.length <= 1) return

  const nonZeroContractIds = Object.entries(absenceReductionSeconds)
    .filter(([, seconds]) => seconds !== 0)
    .map(([contractId]) => contractId)
  if (nonZeroContractIds.length === 0) return

  throw new DomainError({
    code: DOMAIN_ERROR_CODES.RefreshScopeInvalid,
    status: 500,
    messageAr:
      'لا يجوز أن يمتد تخفيض غياب غير صفري لعقد التوظيف عبر أكثر من فترة واحدة ضمن نطاق ' +
      'تحديث واحد',
    messageEn:
      `refreshProjection(tx, scope) was asked to refresh ${periods.length} periods while ` +
      'absenceReductionSeconds carried a non-zero reduction for employment_contract_id(s) ' +
      `${nonZeroContractIds.join(', ')} — a non-zero reduction is a (contract, period) fact ` +
      'and may not straddle more than one period in the same scope (P2-FIX-06)',
    details: { periods: [...periods], nonZeroContractIds },
  })
}

/**
 * Writes `rostering_projection` for every `(contract, period)` in `scope`, both faces, in
 * ONE statement (`WALK_INSERT_SQL`) issued on `tx` — the property
 * `inv-02-refresh-requires-tx.spec.ts`'s last case counts directly, by intercepting
 * `tx.query()`.
 *
 * The guard flag is set immediately before the INSERT and reset immediately after, on the
 * SAME transaction, so a caller that goes on to issue further queries on `tx` does not
 * inherit a standing licence to write the table by hand (0201's own comment on the trigger:
 * "one refresh does not license every later write in the same transaction").
 *
 * Returns the number of `(contract, period, face)` rows written.
 */
export async function refreshProjection(tx: Tx, scope: RefreshScope): Promise<number> {
  const handle = requireHandle(tx)

  const contractIds = [...new Set(scope.contractIds)]
  const periods = [...new Set(scope.periods)]
  if (contractIds.length === 0 || periods.length === 0) return 0

  const absenceReductionSeconds = scope.absenceReductionSeconds ?? {}
  requireSinglePeriodReduction(periods, absenceReductionSeconds)

  await handle.query(setRefreshFlagSql(true))
  try {
    const result = await handle.query(
      WALK_INSERT_SQL,
      walkParams(contractIds, periods, absenceReductionSeconds),
    )
    return result.rowCount ?? 0
  } finally {
    await handle.query(setRefreshFlagSql(false))
  }
}
