import { DOMAIN_ERROR_CODES, DomainError } from '@tajwal/contracts'
import type { Tx } from '../../../platform/db/tx.js'
import type { RefreshScope } from '../index.js'
import { parseAbsenceReductionKey } from './absence-source.js'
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
 * Every non-zero reduction key must be `<employment_contract_id>:<period>` and must name a
 * period the scope is actually refreshing (P3-T00c, migration 0297).
 *
 * WHAT THIS GUARD USED TO BE, and why it is not deleted. P2-FIX-06 refused a scope whose
 * reduction was non-zero across more than one period, because the map was keyed by contract
 * alone while the walk emits one row per (contract, **period**, face) — one month's hours
 * came off every month in the scope. 0297 re-keys the map and that class of error is now
 * unrepresentable. **The refusal is not thereby unnecessary; it moved.** A caller building
 * the key by hand instead of through `absenceReductionKey()` produces a key the SQL will
 * silently miss — `->>` on an absent key is NULL, `COALESCE` makes it zero, and the
 * reduction vanishes with no error anywhere. That is the same failure the old guard existed
 * to make loud, arriving through the door the fix opened.
 *
 * NON-ZERO, NOT NON-EMPTY, for the reason P2-FIX-06 gave: `read.ts` calls
 * `absenceReductionsFor(NoAbsences, …)` on every interactive read, which returns one entry
 * per (contract, period) valued zero. A zero is period-independent by definition and a
 * non-empty test would refuse the whole system.
 */
function requireWellFormedReductionKeys(
  periods: readonly string[],
  absenceReductionSeconds: Readonly<Record<string, number>>,
): void {
  const inScope = new Set(periods)
  const badKeys = Object.entries(absenceReductionSeconds)
    .filter(([, seconds]) => seconds !== 0)
    .map(([key]) => key)
    .filter((key) => {
      const parsed = parseAbsenceReductionKey(key)
      return parsed === null || !inScope.has(parsed.period)
    })
  if (badKeys.length === 0) return

  throw new DomainError({
    code: DOMAIN_ERROR_CODES.RefreshScopeInvalid,
    status: 500,
    messageAr:
      'مفتاح تخفيض الغياب يجب أن يكون «معرّف العقد:الفترة» وأن يسمّي فترة ضمن نطاق التحديث',
    messageEn:
      'refreshProjection(tx, scope) was given absenceReductionSeconds key(s) ' +
      `${badKeys.join(', ')} that are not <employment_contract_id>:<period>, or that name a ` +
      `period outside the scope's own [${periods.join(', ')}] — a reduction is a ` +
      '(contract, period) fact and a key the walk cannot find is a reduction that silently ' +
      'does not apply (P3-T00c; build keys with absenceReductionKey())',
    details: { periods: [...periods], badKeys },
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
  requireWellFormedReductionKeys(periods, absenceReductionSeconds)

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
