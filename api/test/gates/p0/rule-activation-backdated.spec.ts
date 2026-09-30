import { DOMAIN_ERROR_CODES, DomainError, SCOPE_LEVELS } from '@tajwal/contracts'
import { describe, expect, it } from 'vitest'
import {
  createActivationService,
  ruleSetActivationHooks,
  type RuleSetRow,
} from '../../../src/kernel/rules/index.js'
import { today } from '../../../src/platform/time.js'
import {
  activateSeededRuleSet,
  attachCompletenessReport,
  attachDryRunReport,
  fixtureId,
  seedDraftRuleSet,
  seedTemplates,
  seedUser,
  target,
} from '../../fixtures/p0/index.js'
import { seedOrgFixture, seedContractFixture, seedPersonFixture } from '../../fixtures/p1/index.js'
import { seedAttendanceRecordFixture } from '../../fixtures/p3/attendance-records.js'
import { ownerPool } from '../../setup.js'

/**
 * E2E-R02-006 (owner ruling 27 Sep 2026) — a rule set's activation may be BACKDATED,
 * bounded by the set's scope's open accounting periods.
 *
 * PD-562 resolves each date-attributable rule by the set in force ON THAT DATE, so a
 * customer who loads a historical month, or corrects a site's rules for a month already
 * under way, could never make the new rules govern it while activation always took
 * effect from today. The ruling lets the caller name a past `effective_from`:
 *
 *   · accepted when every month from the backdate through today is open or has no
 *     `accounting_period` row, superseding the predecessor AT that date with contiguous
 *     windows — including a month BEFORE the entity's earliest tracked open period;
 *   · refused inside a proposed period, inside a closed period, or on a future date;
 *   · PD-582 (28 Sep 2026): a predecessor whose own start is LATER than the backdate is
 *     no longer a refusal — it is emptied (effective_from = effective_to) and the new
 *     set governs the whole window; the PD-572 `before_earliest_open` bound is gone;
 *   · a reason is mandatory when the date is in the past;
 *   · the reprocessing window the activation publishes starts at the backdated date;
 *   · no date at all keeps the historical behaviour — today.
 *
 * These assertions fail before the fix because `activate()` had no `effective_from`
 * input: it stamped `today()` and ignored any date, so a backdate either landed on
 * today (`effectiveFrom` wrong) or was never refused.
 */

const REASON = 'تصحيح قواعد موقع لشهر سابق بعد مراجعة البروفايل'

const AUTHOR = fixtureId('BACKDATEAUTHOR', 1)
const ACTIVATOR = fixtureId('BACKDATEDOER', 2)
const LEGAL_ENTITY = 'TAJWAL'

function currentMonth(): string {
  return today().slice(0, 7)
}

function monthBefore(period: string, delta = 1): string {
  const [year, month] = period.split('-').map(Number)
  if (!year || !month) throw new Error(`monthBefore: ${period} is not yyyy-MM`)
  const date = new Date(Date.UTC(year, month - 1 - delta, 1))
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`
}

/** The months this spec reasons over: all comfortably in the past. */
const CURRENT = currentMonth()
const OPEN_MONTH = monthBefore(CURRENT, 2) // the earliest open period
const PROPOSED_MONTH = monthBefore(CURRENT, 1)
const EARLIER_MONTH = monthBefore(OPEN_MONTH, 1)
const BACKDATE = `${OPEN_MONTH}-10`

async function seedAccounts(): Promise<void> {
  await seedUser({ id: AUTHOR, login: 'backdate-author', realm: 'staff' })
  await seedUser({ id: ACTIVATOR, login: 'backdate-activator', realm: 'staff' })
}

async function seedOpenPeriod(
  departmentId: string,
  yearMonth: string,
  status: 'open' | 'reopened' | 'proposed' | 'closed',
  nonce: number,
): Promise<void> {
  await ownerPool().query(
    `INSERT INTO accounting_period
       (id, department_id, year_month, status, reopened_count, approved_by, closed_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [
      fixtureId(`APBACK${nonce}`, nonce),
      departmentId,
      yearMonth,
      status,
      status === 'reopened' ? 1 : 0,
      // `accounting_period_closed_is_attributed` requires both for `closed`.
      status === 'closed' ? AUTHOR : null,
      status === 'closed' ? new Date().toISOString() : null,
    ],
  )
}

/** A system draft carrying one rule, with both reports bound to its current hash. */
async function seedReadyDraft(version: number): Promise<{ id: string }> {
  const templates = await seedTemplates()
  const payModel = templates.get('pay_model')!
  const { id } = await seedDraftRuleSet({
    id: fixtureId('SETBACK', version),
    name: `backdate system v${version}`,
    version,
    versionHash: `hash-backdate-v${version}`,
    createdBy: AUTHOR,
    rules: [
      {
        id: fixtureId('RULEBACK', version),
        kind: 'pay_model',
        targeting: target('legal_entity', 'eq', LEGAL_ENTITY),
        scopeLevel: SCOPE_LEVELS.system,
        templateId: payModel.id,
        parameters: { enabled: true, salary: '600.0000', denominator_hours_per_day: 8 },
      },
    ],
  })
  const hash = `hash-backdate-v${version}`
  const dryRunId = await attachDryRunReport(id, { versionHash: hash })
  const completenessId = await attachCompletenessReport(id, { versionHash: hash, errorCount: 0 })
  await ownerPool().query(
    'UPDATE rule_set SET dry_run_report_id = $2, completeness_report_id = $3 WHERE id = $1',
    [id, dryRunId, completenessId],
  )
  return { id }
}

type RuleSetState = {
  status: string
  effective_from: string | null
  effective_to: string | null
  superseded_by: string | null
}

async function stateOf(ruleSetId: string): Promise<RuleSetState> {
  const { rows } = await ownerPool().query<RuleSetState>(
    `SELECT status, effective_from::text AS effective_from, effective_to::text AS effective_to,
            superseded_by
       FROM rule_set WHERE id = $1`,
    [ruleSetId],
  )
  const state = rows[0]
  if (!state) throw new Error(`rule set ${ruleSetId} is missing`)
  return state
}

async function activationAudit(ruleSetId: string): Promise<Record<string, unknown> | undefined> {
  const { rows } = await ownerPool().query<{ after: Record<string, unknown> | null }>(
    `SELECT after FROM audit_event
      WHERE entity_type = 'rule_set' AND entity_id = $1 AND action = 'activate'
      ORDER BY at DESC LIMIT 1`,
    [ruleSetId],
  )
  return rows[0]?.after ?? undefined
}

async function refused(attempt: () => Promise<unknown>): Promise<DomainError> {
  try {
    await attempt()
  } catch (error) {
    if (error instanceof DomainError) return error
    throw error
  }
  throw new Error('the activation was allowed; it must have been refused')
}

describe('E2E-R02-006 · a rule set’s activation may be backdated inside an open month', () => {
  it('accepts a past effective_from inside the earliest open period and supersedes the predecessor at that date', async () => {
    await seedAccounts()
    const org = await seedOrgFixture()
    await seedOpenPeriod(org.openDepartmentId, OPEN_MONTH, 'reopened', 1)

    // The set already live from before the backdate: it must close AT the backdate.
    const predecessor = await seedDraftRuleSet({
      id: fixtureId('SETBACKPRED', 1),
      name: 'backdate predecessor v1',
      version: 1,
      createdBy: AUTHOR,
    })
    await activateSeededRuleSet(predecessor.id, {
      by: ACTIVATOR,
      effectiveFrom: `${EARLIER_MONTH}-01`,
    })

    const draft = await seedReadyDraft(2)
    const activated: RuleSetRow = await createActivationService().activate(
      draft.id,
      ACTIVATOR,
      REASON,
      { effectiveFrom: BACKDATE },
    )

    expect(activated.status).toBe('active')
    expect(
      activated.effectiveFrom,
      'a backdated activation must take effect on the requested date, not today',
    ).toBe(BACKDATE)
    expect(activated.effectiveFrom).not.toBe(today())

    const successor = await stateOf(draft.id)
    expect(successor.effective_from).toBe(BACKDATE)

    const previous = await stateOf(predecessor.id)
    expect(previous.status).toBe('superseded')
    expect(previous.superseded_by).toBe(draft.id)
    expect(
      previous.effective_to,
      'the predecessor’s window must close AT the backdate so the ranges stay contiguous',
    ).toBe(BACKDATE)

    const audited = await activationAudit(draft.id)
    expect(audited?.['effective_from']).toBe(BACKDATE)
  })

  it('starts the reprocessing window at the backdated date (the hook receives it unchanged)', async () => {
    await seedAccounts()
    const org = await seedOrgFixture()
    await seedOpenPeriod(org.openDepartmentId, OPEN_MONTH, 'open', 2)

    const draft = await seedReadyDraft(3)
    const seen: string[] = []
    ruleSetActivationHooks.register('backdate-spec-capture', async (event) => {
      seen.push(event.effectiveFrom)
      return {
        mode: 'enqueue',
        queuedScopes: [],
        reprocessing: {
          departmentMonthsQueued: 0,
          contractMonthsQueued: 0,
          proposedPeriodsSkipped: 0,
          closedPeriodsSkipped: 0,
        },
      }
    })

    await createActivationService().activate(draft.id, ACTIVATOR, REASON, {
      effectiveFrom: BACKDATE,
    })

    expect(
      seen,
      'the activation hook — the existing reprocessing consumer — must be handed the backdated date, ' +
        'so the months from that date on are recomputed',
    ).toEqual([BACKDATE])
  })

  it('leaves the historical behaviour alone when no date is given: today', async () => {
    await seedAccounts()
    const draft = await seedReadyDraft(4)

    const activated = await createActivationService().activate(draft.id, ACTIVATOR, REASON)

    expect(activated.effectiveFrom).toBe(today())
  })

  it('accepts a date before the earliest tracked open period when the whole window is open', async () => {
    await seedAccounts()
    const org = await seedOrgFixture()
    await seedOpenPeriod(org.openDepartmentId, OPEN_MONTH, 'open', 3)

    // EARLIER_MONTH has NO accounting_period row: open by convention (PD-582 drops the
    // PD-572 `before_earliest_open` bound), and nothing in the window is proposed/closed.
    const draft = await seedReadyDraft(5)
    const activated = await createActivationService().activate(draft.id, ACTIVATOR, REASON, {
      effectiveFrom: `${EARLIER_MONTH}-15`,
    })

    expect(activated.status).toBe('active')
    expect(activated.effectiveFrom).toBe(`${EARLIER_MONTH}-15`)
  })

  it('refuses a date inside a proposed period', async () => {
    await seedAccounts()
    const org = await seedOrgFixture()
    await seedOpenPeriod(org.openDepartmentId, OPEN_MONTH, 'open', 4)
    await seedOpenPeriod(org.openDepartmentId, PROPOSED_MONTH, 'proposed', 5)

    const draft = await seedReadyDraft(6)
    const error = await refused(() =>
      createActivationService().activate(draft.id, ACTIVATOR, REASON, {
        effectiveFrom: `${PROPOSED_MONTH}-05`,
      }),
    )

    expect(error.code).toBe(DOMAIN_ERROR_CODES.ValidationFailed)
    expect((error.details as { condition?: string }).condition).toBe('inside_proposed')
  })

  it('refuses a date inside a closed period', async () => {
    await seedAccounts()
    const org = await seedOrgFixture()
    await seedOpenPeriod(org.openDepartmentId, PROPOSED_MONTH, 'closed', 6)

    const draft = await seedReadyDraft(7)
    const error = await refused(() =>
      createActivationService().activate(draft.id, ACTIVATOR, REASON, {
        effectiveFrom: `${PROPOSED_MONTH}-05`,
      }),
    )

    expect(error.code).toBe(DOMAIN_ERROR_CODES.ValidationFailed)
    expect((error.details as { condition?: string }).condition).toBe('inside_closed')
  })

  it('replaces a predecessor activated later than the backdate by emptying its range', async () => {
    await seedAccounts()
    const org = await seedOrgFixture()
    await seedOpenPeriod(org.openDepartmentId, OPEN_MONTH, 'open', 7)

    const predecessor = await seedDraftRuleSet({
      id: fixtureId('SETBACKPRED', 2),
      name: 'backdate predecessor v2',
      version: 1,
      createdBy: AUTHOR,
    })
    // Starts mid-open-month, AFTER the backdate: PD-582 empties it rather than refusing.
    await activateSeededRuleSet(predecessor.id, {
      by: ACTIVATOR,
      effectiveFrom: `${OPEN_MONTH}-15`,
    })

    const draft = await seedReadyDraft(8)
    const activated = await createActivationService().activate(draft.id, ACTIVATOR, REASON, {
      effectiveFrom: `${OPEN_MONTH}-01`,
    })

    expect(activated.effectiveFrom).toBe(`${OPEN_MONTH}-01`)
    const previous = await stateOf(predecessor.id)
    expect(previous.status, 'the predecessor is kept, not deleted').toBe('superseded')
    expect(previous.superseded_by).toBe(draft.id)
    expect(previous.effective_from, 'its own start is preserved').toBe(`${OPEN_MONTH}-15`)
    expect(
      previous.effective_to,
      'emptied: effective_from = effective_to, so the whole window resolves the new set',
    ).toBe(`${OPEN_MONTH}-15`)
  })

  it('refuses a future date', async () => {
    await seedAccounts()
    const draft = await seedReadyDraft(9)
    const future = new Date(`${CURRENT}-01T00:00:00Z`)
    future.setUTCMonth(future.getUTCMonth() + 1)
    const futureDate = `${future.getUTCFullYear()}-${String(future.getUTCMonth() + 1).padStart(2, '0')}-01`

    const error = await refused(() =>
      createActivationService().activate(draft.id, ACTIVATOR, REASON, {
        effectiveFrom: futureDate,
      }),
    )

    expect((error.details as { condition?: string }).condition).toBe('future_date')
  })

  it('refuses a past date with no reason (ReasonRequired, not a blank audit line)', async () => {
    await seedAccounts()
    const org = await seedOrgFixture()
    await seedOpenPeriod(org.openDepartmentId, OPEN_MONTH, 'open', 8)

    const draft = await seedReadyDraft(10)
    const error = await refused(() =>
      createActivationService().activate(draft.id, ACTIVATOR, '  ', {
        effectiveFrom: BACKDATE,
      }),
    )

    expect(error.code).toBe(DOMAIN_ERROR_CODES.ReasonRequired)
    expect(error.status).toBe(422)
    expect((await stateOf(draft.id)).status).toBe('draft')
  })

  it('previews which open months a backdate would recompute, and whether the date is allowed', async () => {
    await seedAccounts()
    const org = await seedOrgFixture()
    await seedOpenPeriod(org.openDepartmentId, OPEN_MONTH, 'open', 9)

    const draft = await seedReadyDraft(11)
    const service = createActivationService()

    const allowed = await service.preview(draft.id, BACKDATE)
    expect(allowed.allowed).toBe(true)
    expect(allowed.isPast).toBe(true)
    expect(allowed.reasonRequired).toBe(true)
    expect(allowed.blockingMonth).toBeNull()

    // Attendance on either side of the backdate: only the months FROM it are recomputed.
    const person = await seedPersonFixture({ n: 1 })
    const contract = await seedContractFixture({
      n: 1,
      personId: person.id,
      siteId: org.siteId,
      departmentId: org.openDepartmentId,
      effectiveFrom: `${EARLIER_MONTH}-01`,
    })
    await seedAttendanceRecordFixture({
      employmentContractId: contract.id,
      departmentId: org.openDepartmentId,
      entryDate: `${EARLIER_MONTH}-15`,
      payableSeconds: 8 * 3600,
    })
    await seedAttendanceRecordFixture({
      employmentContractId: contract.id,
      departmentId: org.openDepartmentId,
      entryDate: `${OPEN_MONTH}-20`,
      payableSeconds: 8 * 3600,
    })

    const withRecords = await service.preview(draft.id, BACKDATE)
    expect(
      withRecords.recomputeMonths,
      'the preview must name the open months at or after the backdate that carry records',
    ).toEqual([OPEN_MONTH])

    // PD-582: a month before the earliest tracked open period has no row — open by
    // convention — so the preview allows it (no earliest-open bound any more).
    const beforeTracked = await service.preview(draft.id, `${EARLIER_MONTH}-15`)
    expect(beforeTracked.allowed).toBe(true)
    expect(beforeTracked.refusalCondition).toBeNull()
  })
})
