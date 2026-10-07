import { NoRuleResolves, type TargetingSubject } from '@tajwal/contracts'
import type pg from 'pg'
import { contractSubjects, type ContractSubjectKey } from '../../../kernel/identity/index.js'
import { scoped, type ScopeContext } from '../../../kernel/iam/index.js'
import { createResolver, type ExplainableResolver } from '../../../kernel/rules/index.js'
import { createCachedLiveResolver } from '../../classification/live-resolver.js'
import { appPool } from '../../../platform/db/pool.js'
import { currentTx } from '../../../platform/db/tx.js'

/**
 * PD-673 R9 / study §12.0 — the ONE exempt predicate, dated and per contract.
 *
 * ## What «fingerprint-exempt» actually means (OD-6)
 * It is not one rule. `person.fingerprint_exempt` is an UNDATED person flag; the pay model
 * is a DATED `fingerprint_exempt_policy` rule; and whether pay depends on time at all is a
 * property of the CONTRACT's pay rate kind. A person is exempt for a given contract on a
 * given date only when all three hold:
 *
 *   1. `person.fingerprint_exempt` is set — the person declares the intent;
 *   2. `employment_contract.pay_rate_kind = 'monthly'` — the pay is fixed, so it cannot
 *      depend on IN/OUT. `NOT NULL` on every contract (`0103_identity.sql:157`); `مقطوع`
 *      included;
 *   3. the `fingerprint_exempt_policy` RESOLVED FOR THAT CONTRACT ON THAT DATE carries
 *      `policy = 'fixed_salary_no_premiums'`. This is the dating the person flag lacks
 *      (§12.0), and it is the same resolution `payroll/run/compute.ts:419-421` reads.
 *
 * ## Why the pay-kind clause is not optional (OD-6, §12.2)
 * A person flagged exempt holding a `يوميات`/hourly contract is a CONFIGURATION CONFLICT,
 * not a business case: their pay IS attendance-based, so the fixed-salary path must never
 * run for them. Such a contract is attendance-based until the data is corrected (§12.0b) —
 * segments required, missing punches raise the normal exceptions, pay follows the policy,
 * billing comes from attendance.
 *
 * ## ONE implementation
 * Every exempt-aware path — payroll, day state, the pairing queue, the roster-mismatch
 * detector, SS, billing, screens — asks THIS module, so a second implementation cannot
 * drift (the failure the `rostering_day`/override-precedence story in §8 exists to prevent).
 *
 * ## `enabled`
 * A policy whose `enabled` is `false` is switched off, so the contract is NOT exempt. This
 * is `kernel/rules`' own convention (`day-facts.ts`'s `policyResolver` applies the same
 * `parameters.enabled !== false` test) and it is a DIVERGENCE from
 * `payroll/run/compute.ts:419`, which reads `parameters['policy']` without the flag. The
 * predicate is the source of truth; §12.2 item 1 moves payroll onto it, so the two agree
 * once that lands. Until then this difference is reported rather than hidden.
 */

type Queryable = Pick<pg.Pool, 'query'>
function queryable(): Queryable {
  return currentTx() ?? appPool()
}

/** Why a contract is NOT exempt on a date — the §12.0b data-quality report's vocabulary. */
export type ExemptFailureReason =
  | 'not_flagged'
  | 'pay_not_monthly'
  | 'policy_missing_on_date'
  | 'policy_not_fixed'

export type FixedPayExemptVerdict = {
  /** The one answer every caller branches on. */
  exempt: boolean
  /** `null` exactly when `exempt`; otherwise the FIRST failing clause, in §12.0's order. */
  reason: ExemptFailureReason | null
  /** Whether the person carries the undated flag at all — the cheapest of the three. */
  flagged: boolean
  /** The contract's pay rate kind, so a caller can name it in a message without a second read. */
  payRateKind: string
}

const EXEMPT: FixedPayExemptVerdict = {
  exempt: true,
  reason: null,
  flagged: true,
  payRateKind: 'monthly',
}

type ContractRow = {
  id: string
  person_id: string
  pay_rate_kind: string
  fingerprint_exempt: boolean
}

function key(contractId: string, date: string): string {
  return `${contractId}|${date}`
}

async function loadContracts(contractIds: readonly string[]): Promise<ContractRow[]> {
  if (contractIds.length === 0) return []
  const { rows } = await queryable().query<ContractRow>(
    `SELECT ec.id, ec.person_id, ec.pay_rate_kind, p.fingerprint_exempt
       FROM employment_contract ec
       JOIN person p ON p.id = ec.person_id
      WHERE ec.id = ANY($1::text[])`,
    [[...contractIds]],
  )
  return rows
}

type LiveContractRow = ContractRow & {
  effective_from: string
  effective_to: string | null
}

/** A person's contracts LIVE on a date — the same half-open `[from, to)` the roster uses. */
async function loadLiveContracts(
  personId: string,
  date: string,
  ctx?: ScopeContext,
): Promise<LiveContractRow[]> {
  const base = {
    text: `SELECT ec.id, ec.person_id, ec.pay_rate_kind, p.fingerprint_exempt,
            ec.effective_from::text AS effective_from, ec.effective_to::text AS effective_to
       FROM employment_contract ec
       JOIN person p ON p.id = ec.person_id
      WHERE ec.person_id = $1
        AND ec.effective_from <= $2::date
        AND (ec.effective_to IS NULL OR ec.effective_to > $2::date)`,
    values: [personId, date],
  }
  const statement = ctx ? scoped(base, ctx, { legal_entity: 'ec.legal_entity_id' }) : base
  const { rows } = await queryable().query<LiveContractRow>(statement.text, statement.values)
  return rows
}

/**
 * The ids of a person's contracts LIVE on a date — the ONE `[from, to)` window
 * `personIsFullyExempt` judges over, exposed for a read that must report PER CONTRACT
 * (T-6's exempt note: «معفى من البصمة» names a contract-day, not a person).
 *
 * Exposed here rather than re-derived by the caller because §12.0's whole argument is that a
 * second implementation of the window is a second answer: a reader that wrote its own
 * `effective_from <= date` would drift from the very predicate it reports on.
 *
 * `ctx` is OPTIONAL and only ever passed by a request-bound read. A person may hold contracts
 * in more than one legal entity, so a read that named a foreign contract id would leak tenancy
 * — the punches day read passes its own `ScopeContext` for that reason, while the internal
 * callers (`personIsFullyExempt`, pairing) keep today's unscoped statement because they
 * already hold a scoped punch.
 */
export async function liveContractIdsFor(
  personId: string,
  date: string,
  ctx?: ScopeContext,
): Promise<string[]> {
  const live = await loadLiveContracts(personId, date, ctx)
  return live.map((contract) => contract.id)
}

/**
 * The resolved `fingerprint_exempt_policy` for a subject on a date, or `null` when no rule
 * governs that date (a rule set predating the kind — INV-15 freezes the kinds a set carries).
 * Any OTHER resolver failure — an ambiguity above all — is a defect in the rule set and
 * propagates, never silently guessed around (the same contract `day-facts.ts` keeps).
 */
async function exemptPolicyOnDate(
  subject: TargetingSubject,
  date: string,
  memo: Map<string, Promise<'fixed' | 'not_fixed' | 'missing'>>,
  resolver: ExplainableResolver,
): Promise<'fixed' | 'not_fixed' | 'missing'> {
  const memoKey = `${subject.person_id ?? ''}|${date}`
  let pending = memo.get(memoKey)
  if (pending === undefined) {
    pending = resolver
      .resolve('fingerprint_exempt_policy', subject, date)
      .then((resolution): 'fixed' | 'not_fixed' | 'missing' => {
        const parameters = resolution.parameters
        if (parameters['enabled'] === false) return 'not_fixed'
        return parameters['policy'] === 'fixed_salary_no_premiums' ? 'fixed' : 'not_fixed'
      })
      .catch((error: unknown) => {
        if (error instanceof NoRuleResolves) return 'missing'
        throw error
      })
    memo.set(memoKey, pending)
  }
  return pending
}

/** Keep a batch's cached live resolver on one transaction query at a time. */
function createSerializedExemptPolicyResolver(): ExplainableResolver {
  const inner = createCachedLiveResolver()
  let tail: Promise<unknown> = Promise.resolve()
  return {
    resolve(kind, subject, date) {
      const result = tail.then(() => inner.resolve(kind, subject, date))
      tail = result.then(() => undefined, () => undefined)
      return result
    },
  }
}

function judge(contract: ContractRow, policy: 'fixed' | 'not_fixed' | 'missing'): FixedPayExemptVerdict {
  // §12.0's clause order — the reported reason is the FIRST that fails, so a data-quality
  // row names the first thing to fix rather than the last.
  if (!contract.fingerprint_exempt) {
    return { exempt: false, reason: 'not_flagged', flagged: false, payRateKind: contract.pay_rate_kind }
  }
  if (contract.pay_rate_kind !== 'monthly') {
    return { exempt: false, reason: 'pay_not_monthly', flagged: true, payRateKind: contract.pay_rate_kind }
  }
  if (policy === 'missing') {
    return { exempt: false, reason: 'policy_missing_on_date', flagged: true, payRateKind: contract.pay_rate_kind }
  }
  if (policy === 'not_fixed') {
    return { exempt: false, reason: 'policy_not_fixed', flagged: true, payRateKind: contract.pay_rate_kind }
  }
  return { ...EXEMPT, payRateKind: contract.pay_rate_kind }
}

/**
 * `isFixedPayExempt(contract, date)` — the single-question form every caller reaches for.
 * A contract id that does not exist (or the caller has no scope over) is NOT exempt: the
 * predicate never grants an exemption it could not prove.
 */
export async function fixedPayExemptVerdict(
  contractId: string,
  date: string,
): Promise<FixedPayExemptVerdict> {
  const [contract] = await loadContracts([contractId])
  if (!contract) return { exempt: false, reason: 'not_flagged', flagged: false, payRateKind: 'monthly' }
  const [subject] = await contractSubjects(queryable(), [{ employmentContractId: contractId, date }])
  if (!subject) return { ...judge(contract, 'missing'), reason: 'policy_missing_on_date' }
  const policy = await exemptPolicyOnDate(subject, date, new Map(), createResolver())
  return judge(contract, policy)
}

export async function isFixedPayExempt(contractId: string, date: string): Promise<boolean> {
  return (await fixedPayExemptVerdict(contractId, date)).exempt
}

/**
 * The BATCHED form: contracts × date range → one verdict per contract-day.
 *
 * Pairing, the detector and the SS day count all need many contract-days at once, and a
 * per-day call would resolve the same policy row over and over. Subjects are fetched in one
 * statement (`contractSubjects` keeps the key order) and the policy resolution is memoized
 * per person-date, so a range is a bounded number of round trips.
 *
 * The key is `${contractId}|${date}` — the same `key()` the day-facts reader uses.
 */
export async function fixedPayExemptVerdicts(
  contractIds: readonly string[],
  from: string,
  to: string,
): Promise<Map<string, FixedPayExemptVerdict>> {
  const out = new Map<string, FixedPayExemptVerdict>()
  if (contractIds.length === 0) return out
  const contracts = await loadContracts(contractIds)
  if (contracts.length === 0) return out

  const dates: string[] = []
  const end = Date.parse(`${to}T00:00:00Z`)
  for (let at = Date.parse(`${from}T00:00:00Z`); at <= end; at += 86_400_000) {
    dates.push(new Date(at).toISOString().slice(0, 10))
  }
  if (dates.length === 0) return out

  const byId = new Map(contracts.map((contract) => [contract.id, contract]))
  const subjectKeys: ContractSubjectKey[] = []
  for (const contract of contracts) {
    for (const date of dates) subjectKeys.push({ employmentContractId: contract.id, date })
  }
  const subjects = await contractSubjects(queryable(), subjectKeys)
  const memo = new Map<string, Promise<'fixed' | 'not_fixed' | 'missing'>>()
  const resolver = createSerializedExemptPolicyResolver()

  const byIndex = new Map<number, TargetingSubject>()
  subjects.forEach((subject, index) => {
    if (subject) byIndex.set(index, subject)
  })

  const awaited: Array<Promise<'fixed' | 'not_fixed' | 'missing'>> = []
  subjectKeys.forEach((subjectKey, index) => {
    const subject = byIndex.get(index)
    if (!subject) {
      awaited.push(Promise.resolve('missing' as const))
      return
    }
    awaited.push(exemptPolicyOnDate(subject, subjectKey.date, memo, resolver))
  })
  const policies = await Promise.all(awaited)

  let cursor = 0
  for (const contract of contracts) {
    for (const date of dates) {
      out.set(key(contract.id, date), judge(contract, policies[cursor]!))
      cursor += 1
    }
  }
  void byId
  return out
}

/**
 * Pairing's question (R9, §12.1): pairing has no contract, so it skips
 * `unpaired_punch`/`orphan_out` only when EVERY live contract of the person on the punch date
 * passes the predicate. One attendance-based contract — including a configuration conflict —
 * and the item is raised, because that contract still needs the evidence.
 *
 * A person with no live contract on the date is NOT exempt: there is nothing to prove the
 * exemption with, and raising the item is the safe answer.
 */
export async function personIsFullyExempt(personId: string, date: string): Promise<boolean> {
  const live = await loadLiveContracts(personId, date)
  if (live.length === 0) return false
  const verdicts = await fixedPayExemptVerdicts(
    live.map((contract) => contract.id),
    date,
    date,
  )
  return live.every((contract) => verdicts.get(key(contract.id, date))?.exempt === true)
}

/** One person on one date — the grain `personIsFullyExempt` answers, named for a batch. */
export type PersonDate = { personId: string; date: string }

function personDateKey(personId: string, date: string): string {
  return `${personId}|${date}`
}

/**
 * The BATCHED form of `personIsFullyExempt`, because a device file carries thousands of
 * punches from a few hundred people: the contracts, the subjects and the policy resolutions
 * are each fetched once for the whole batch instead of once per punch.
 *
 * The key is `${personId}|${date}`. A person with no live contract on that date is absent
 * from the map, which callers read as «not exempt» — raising the item is the safe answer.
 */
export async function fullyExemptPeople(
  entries: readonly PersonDate[],
): Promise<Map<string, boolean>> {
  const out = new Map<string, boolean>()
  const wanted = [...new Map(entries.map((entry) => [personDateKey(entry.personId, entry.date), entry])).values()]
  if (wanted.length === 0) return out

  // One statement for every (person, date) in the batch. The pairs travel as one encoded
  // text array and are split here: two `unnest`s in one SELECT list produce a RECORD, and
  // `$2::date[]` then fails with «cannot cast type record to date».
  const { rows } = await queryable().query<{
    person_id: string
    date: string
    id: string
    pay_rate_kind: string
    fingerprint_exempt: boolean
  }>(
    `SELECT ec.person_id, to_char(w.date, 'YYYY-MM-DD') AS date, ec.id, ec.pay_rate_kind,
            p.fingerprint_exempt
       FROM unnest($1::text[]) AS raw(pair)
       CROSS JOIN LATERAL (
         SELECT split_part(raw.pair, '|', 1) AS person_id,
                split_part(raw.pair, '|', 2)::date AS date
       ) w
       JOIN employment_contract ec ON ec.person_id = w.person_id
        AND ec.effective_from <= w.date
        AND (ec.effective_to IS NULL OR ec.effective_to > w.date)
       JOIN person p ON p.id = ec.person_id`,
    [wanted.map((entry) => personDateKey(entry.personId, entry.date))],
  )

  const byPersonDate = new Map<string, Array<{ id: string; pay_rate_kind: string; fingerprint_exempt: boolean }>>()
  for (const row of rows) {
    const k = personDateKey(row.person_id, row.date)
    const list = byPersonDate.get(k) ?? []
    list.push({ id: row.id, pay_rate_kind: row.pay_rate_kind, fingerprint_exempt: row.fingerprint_exempt })
    byPersonDate.set(k, list)
  }

  // One policy resolution per (contract, date) across the whole batch, memoized per
  // person-date exactly as the batched contract form does.
  const subjectKeys: ContractSubjectKey[] = rows.map((row) => ({ employmentContractId: row.id, date: row.date }))
  const subjects = subjectKeys.length === 0 ? [] : await contractSubjects(queryable(), subjectKeys)
  const policyByIdDate = new Map<string, 'fixed' | 'not_fixed' | 'missing'>()
  const memo = new Map<string, Promise<'fixed' | 'not_fixed' | 'missing'>>()
  const resolver = createSerializedExemptPolicyResolver()
  for (const [index, subjectKey] of subjectKeys.entries()) {
    const subject = subjects[index]
    const verdict = subject
      ? await exemptPolicyOnDate(subject, subjectKey.date, memo, resolver)
      : ('missing' as const)
    policyByIdDate.set(`${subjectKey.employmentContractId}|${subjectKey.date}`, verdict)
  }

  for (const entry of wanted) {
    const k = personDateKey(entry.personId, entry.date)
    const live = byPersonDate.get(k)
    if (!live || live.length === 0) continue
    out.set(
      k,
      live.every(
        (contract) =>
          judge(
            { id: contract.id, person_id: entry.personId, pay_rate_kind: contract.pay_rate_kind, fingerprint_exempt: contract.fingerprint_exempt },
            policyByIdDate.get(`${contract.id}|${entry.date}`) ?? 'missing',
          ).exempt,
      ),
    )
  }
  return out
}

/**
 * The WS-C arrival matrix's exempt carve-out (PD-673 R7's last sentence, R9): a fixed-pay
 * exempt contract never gets a `segment_conflict`, halt or hold from its stray punches. It is
 * the §12.0 predicate itself, per CONTRACT and on the held segment's own `entry_date` — a
 * person exempt on a monthly contract stays attendance-based on a يوميات one. The
 * transaction is not needed for the read: the predicate reads configuration (person flag,
 * contract pay kind, the resolved rule), never the attendance rows the caller is writing.
 */
export async function conflictExemptForPerson(
  _tx: unknown,
  _personId: string,
  contractId: string,
  entryDate: string,
): Promise<boolean> {
  return isFixedPayExempt(contractId, entryDate)
}
