import { DOMAIN_ERROR_CODES, DomainError, SCOPE_LEVELS } from '@tajwal/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  createActivationService,
  createResolver,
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
import {
  seedContractFixture,
  seedLookupsFixture,
  seedOrgFixture,
  seedPersonFixture,
} from '../../fixtures/p1/index.js'
import { seedRosterCoverFixture } from '../../fixtures/p2/index.js'
import { seedAttendanceRecordFixture } from '../../fixtures/p3/attendance-records.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'
import { drainClassificationRequests } from '../../../src/operations/classification/request-drain.js'

/**
 * PD-582 (owner decision 28 Sep 2026) — the revision of PD-572's backdating bound.
 *
 * PD-572 refused a backdated `effective_from` that fell before the predecessor's own
 * start (`before_predecessor`), so a set activated today could never be superseded back
 * to an earlier month. The owner ruling replaces the piecemeal bounds with ONE rule:
 *
 *   a backdate is allowed exactly when EVERY month from the backdated date through today
 *   (the set's legal-entity scope) is open/reopened — or has no `accounting_period` row,
 *   which is open by convention. If any month in that window is proposed or closed, the
 *   activation is refused with a typed 422 naming the first blocking month; closed
 *   history stays immutable.
 *
 * When the window is open, the backdate may replace ANY intersecting predecessor,
 * INCLUDING one whose own start is later than the backdate: every set whose window
 * intersects `[backdate, ∞)` is cut back (or emptied, when its whole window lay after
 * the backdate) and the new set governs from the backdate. Ranges stay contiguous and
 * non-overlapping; no row is deleted.
 *
 * RED before the fix: the current `evaluateEffectiveFrom()` refuses a backdate earlier
 * than the predecessor (`before_predecessor`) and checks only the backdate's OWN month,
 * so a later closed/proposed month is silently accepted and `blockingMonth` does not
 * exist on the preview at all.
 */

const REASON = 'تصحيح قواعد موقع لشهر مفتوح بعد مراجعة البروفايل'
const LEGAL_ENTITY = 'TAJWAL'

const AUTHOR = fixtureId('PD579AUTHOR', 1)
const ACTIVATOR = fixtureId('PD579DOER', 2)

function currentMonth(): string {
  return today().slice(0, 7)
}

function monthBefore(period: string, delta = 1): string {
  const [year, month] = period.split('-').map(Number)
  if (!year || !month) throw new Error(`monthBefore: ${period} is not yyyy-MM`)
  const date = new Date(Date.UTC(year, month - 1 - delta, 1))
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`
}

const CURRENT = currentMonth()
const OPEN_MONTH = monthBefore(CURRENT, 2)
const LATER_MONTH = monthBefore(CURRENT, 1)
const EARLIER_MONTH = monthBefore(OPEN_MONTH, 1)

async function seedAccounts(): Promise<void> {
  await seedUser({ id: AUTHOR, login: 'pd579-author', realm: 'staff' })
  await seedUser({ id: ACTIVATOR, login: 'pd579-activator', realm: 'staff' })
}

async function seedPeriod(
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
      fixtureId(`AP579${nonce}`, nonce),
      departmentId,
      yearMonth,
      status,
      status === 'reopened' ? 1 : 0,
      status === 'closed' ? AUTHOR : null,
      status === 'closed' ? new Date().toISOString() : null,
    ],
  )
}

/** A draft carrying one `ph_multiplier` rule, with both reports bound to its hash. */
async function seedReadyDraft(
  version: number,
  multiplier: string,
  options: { nonce: number; id?: string } = { nonce: version },
): Promise<{ id: string }> {
  const templates = await seedTemplates()
  const ph = templates.get('ph_multiplier')!
  const id = options.id ?? fixtureId('SET579', options.nonce)
  await seedDraftRuleSet({
    id,
    name: `pd579 system v${version}`,
    version,
    versionHash: `hash-pd579-v${version}-${options.nonce}`,
    createdBy: AUTHOR,
    rules: [
      {
        id: fixtureId('RULE579', options.nonce),
        kind: 'ph_multiplier',
        targeting: target('legal_entity', 'eq', LEGAL_ENTITY),
        scopeLevel: SCOPE_LEVELS.system,
        templateId: ph.id,
        parameters: { enabled: true, multiplier },
      },
    ],
  })
  const hash = `hash-pd579-v${version}-${options.nonce}`
  const dryRunId = await attachDryRunReport(id, { versionHash: hash })
  const completenessId = await attachCompletenessReport(id, { versionHash: hash, errorCount: 0 })
  await ownerPool().query(
    'UPDATE rule_set SET dry_run_report_id = $2, completeness_report_id = $3 WHERE id = $1',
    [id, dryRunId, completenessId],
  )
  return { id }
}

/** An active predecessor carrying one `ph_multiplier` rule with `multiplier`. */
async function seedActivePredecessor(options: {
  nonce: number
  version: number
  multiplier: string
  effectiveFrom: string
}): Promise<string> {
  const templates = await seedTemplates()
  const ph = templates.get('ph_multiplier')!
  const id = fixtureId('SET579PRED', options.nonce)
  await seedDraftRuleSet({
    id,
    name: `pd579 predecessor v${options.version}`,
    version: options.version,
    rules: [
      {
        id: fixtureId('RULE579PRED', options.nonce),
        kind: 'ph_multiplier',
        targeting: target('legal_entity', 'eq', LEGAL_ENTITY),
        scopeLevel: SCOPE_LEVELS.system,
        templateId: ph.id,
        parameters: { enabled: true, multiplier: options.multiplier },
      },
    ],
  })
  await activateSeededRuleSet(id, { by: ACTIVATOR, effectiveFrom: options.effectiveFrom })
  return id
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

async function resolveRuleSetId(date: string): Promise<string | undefined> {
  const resolution = await createResolver().resolve(
    'ph_multiplier',
    { legal_entity: LEGAL_ENTITY, tags: [], date },
    date,
  )
  return resolution.rule.ruleSetId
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

describe('PD-582 · a backdated activation replaces a predecessor activated later (empty range)', () => {
  it('accepts, empties the predecessor and resolves the whole window to the new set', async () => {
    await seedAccounts()
    const org = await seedOrgFixture()
    await seedPeriod(org.openDepartmentId, OPEN_MONTH, 'reopened', 1)

    const predecessor = await seedActivePredecessor({
      nonce: 1,
      version: 1,
      multiplier: '1.5000',
      effectiveFrom: `${OPEN_MONTH}-15`,
    })
    const draft = await seedReadyDraft(2, '2.5000', { nonce: 1 })

    const activated: RuleSetRow = await createActivationService().activate(
      draft.id,
      ACTIVATOR,
      REASON,
      { effectiveFrom: `${OPEN_MONTH}-01` },
    )

    expect(activated.status).toBe('active')
    expect(activated.effectiveFrom).toBe(`${OPEN_MONTH}-01`)

    const previous = await stateOf(predecessor)
    expect(
      previous.status,
      'the later predecessor is superseded, not deleted',
    ).toBe('superseded')
    expect(previous.superseded_by).toBe(draft.id)
    expect(
      previous.effective_from,
      'a set whose whole window lay after the backdate keeps its own start',
    ).toBe(`${OPEN_MONTH}-15`)
    expect(
      previous.effective_to,
      'and is emptied — effective_from = effective_to — so it is never in force',
    ).toBe(`${OPEN_MONTH}-15`)

    // The whole [backdate, ∞) window now resolves the new set, including the dates the
    // emptied predecessor used to govern.
    expect(await resolveRuleSetId(`${OPEN_MONTH}-10`)).toBe(draft.id)
    expect(await resolveRuleSetId(`${OPEN_MONTH}-20`)).toBe(draft.id)
    expect(await resolveRuleSetId(`${LATER_MONTH}-05`)).toBe(draft.id)
  })

  it('cuts a predecessor that spans the backdate, leaving earlier dates on the predecessor', async () => {
    await seedAccounts()
    const org = await seedOrgFixture()
    await seedPeriod(org.openDepartmentId, OPEN_MONTH, 'open', 2)

    const predecessor = await seedActivePredecessor({
      nonce: 2,
      version: 1,
      multiplier: '1.5000',
      effectiveFrom: `${EARLIER_MONTH}-01`,
    })
    const draft = await seedReadyDraft(2, '2.5000', { nonce: 2 })

    await createActivationService().activate(draft.id, ACTIVATOR, REASON, {
      effectiveFrom: `${OPEN_MONTH}-10`,
    })

    const previous = await stateOf(predecessor)
    expect(previous.status).toBe('superseded')
    expect(previous.effective_to, 'the predecessor ends exactly at the backdate').toBe(
      `${OPEN_MONTH}-10`,
    )

    // Before the boundary the predecessor still governs; on/after it the new set does.
    expect(await resolveRuleSetId(`${OPEN_MONTH}-05`)).toBe(predecessor)
    expect(await resolveRuleSetId(`${OPEN_MONTH}-15`)).toBe(draft.id)
  })

  it('accepts a backdate before the earliest tracked open period (a no-row month is open)', async () => {
    await seedAccounts()
    const org = await seedOrgFixture()
    // The ONLY tracked period is OPEN_MONTH, and it is open. EARLIER_MONTH has no
    // accounting_period row at all — open by convention, and before the earliest tracked
    // open row — so PD-582 allows the backdate (the PD-572 earliest-open bound is gone).
    await seedPeriod(org.openDepartmentId, OPEN_MONTH, 'open', 12)

    const predecessor = await seedActivePredecessor({
      nonce: 4,
      version: 1,
      multiplier: '1.5000',
      effectiveFrom: `${EARLIER_MONTH}-01`,
    })
    const draft = await seedReadyDraft(2, '2.5000', { nonce: 8 })

    const activated = await createActivationService().activate(draft.id, ACTIVATOR, REASON, {
      effectiveFrom: `${EARLIER_MONTH}-10`,
    })

    expect(activated.status).toBe('active')
    expect(activated.effectiveFrom).toBe(`${EARLIER_MONTH}-10`)
    expect(
      await resolveRuleSetId(`${EARLIER_MONTH}-15`),
      'dates from the untracked backdate resolve the new set',
    ).toBe(draft.id)
    expect(await resolveRuleSetId(`${EARLIER_MONTH}-05`)).toBe(predecessor)
  })
})

describe('PD-582 · the affected window must be entirely open', () => {
  it('today-effective activation scans the current proposed month and refuses with inside_proposed', async () => {
    await seedAccounts()
    const org = await seedOrgFixture()
    await seedPeriod(org.openDepartmentId, CURRENT, 'proposed', 20)
    await seedActivePredecessor({
      nonce: 20,
      version: 1,
      multiplier: '1.5000',
      effectiveFrom: `${EARLIER_MONTH}-01`,
    })
    const draft = await seedReadyDraft(2, '2.5000', { nonce: 20 })
    const service = createActivationService()
    const todayDate = today()

    const preview = await service.preview(draft.id, todayDate)
    expect(preview.allowed).toBe(false)
    expect(preview.refusalCondition).toBe('inside_proposed')
    expect(preview.blockingMonth).toBe(CURRENT)
    const error = await refused(() => service.activate(draft.id, ACTIVATOR, REASON, { effectiveFrom: todayDate }))
    expect((error.details as { condition?: string }).condition).toBe('inside_proposed')
  })

  it('today-effective activation scans the current closed month and refuses with inside_closed', async () => {
    await seedAccounts()
    const org = await seedOrgFixture()
    await seedPeriod(org.openDepartmentId, CURRENT, 'closed', 21)
    await seedActivePredecessor({
      nonce: 21,
      version: 1,
      multiplier: '1.5000',
      effectiveFrom: `${EARLIER_MONTH}-01`,
    })
    const draft = await seedReadyDraft(2, '2.5000', { nonce: 21 })
    const service = createActivationService()
    const todayDate = today()

    const preview = await service.preview(draft.id, todayDate)
    expect(preview.allowed).toBe(false)
    expect(preview.refusalCondition).toBe('inside_closed')
    expect(preview.blockingMonth).toBe(CURRENT)
    const error = await refused(() => service.activate(draft.id, ACTIVATOR, REASON, { effectiveFrom: todayDate }))
    expect((error.details as { condition?: string }).condition).toBe('inside_closed')
  })

  it('refuses when a LATER affected month is closed, naming the blocking month', async () => {
    await seedAccounts()
    const org = await seedOrgFixture()
    await seedPeriod(org.openDepartmentId, OPEN_MONTH, 'open', 3)
    await seedPeriod(org.openDepartmentId, LATER_MONTH, 'closed', 4)

    const draft = await seedReadyDraft(2, '2.5000', { nonce: 3 })
    const error = await refused(() =>
      createActivationService().activate(draft.id, ACTIVATOR, REASON, {
        effectiveFrom: `${OPEN_MONTH}-01`,
      }),
    )

    expect(error.code).toBe(DOMAIN_ERROR_CODES.ValidationFailed)
    expect(error.status).toBe(422)
    const details = error.details as { condition?: string; blockingMonth?: string }
    expect(
      details.condition,
      'the backdate lands in an open month; the CLOSED month is the one that blocks it',
    ).toBe('inside_closed')
    expect(details.blockingMonth).toBe(LATER_MONTH)
    expect((await stateOf(draft.id)).status, 'a refused draft stays a draft').toBe('draft')
  })

  it('refuses when a later affected month is proposed for close', async () => {
    await seedAccounts()
    const org = await seedOrgFixture()
    await seedPeriod(org.openDepartmentId, OPEN_MONTH, 'open', 5)
    await seedPeriod(org.openDepartmentId, LATER_MONTH, 'proposed', 6)

    const draft = await seedReadyDraft(2, '2.5000', { nonce: 4 })
    const error = await refused(() =>
      createActivationService().activate(draft.id, ACTIVATOR, REASON, {
        effectiveFrom: `${OPEN_MONTH}-01`,
      }),
    )

    const details = error.details as { condition?: string; blockingMonth?: string }
    expect(details.condition).toBe('inside_proposed')
    expect(details.blockingMonth).toBe(LATER_MONTH)
  })

  it('preview refuses identically and names the same blocking month', async () => {
    await seedAccounts()
    const org = await seedOrgFixture()
    await seedPeriod(org.openDepartmentId, OPEN_MONTH, 'open', 7)
    await seedPeriod(org.openDepartmentId, LATER_MONTH, 'closed', 8)

    const draft = await seedReadyDraft(2, '2.5000', { nonce: 5 })
    const service = createActivationService()

    const preview = await service.preview(draft.id, `${OPEN_MONTH}-01`)
    expect(preview.allowed).toBe(false)
    expect(preview.refusalCondition).toBe('inside_closed')
    expect(
      preview.blockingMonth,
      'the preview must name the month the clerk has to open before the date works',
    ).toBe(LATER_MONTH)

    const error = await refused(() =>
      service.activate(draft.id, ACTIVATOR, REASON, { effectiveFrom: `${OPEN_MONTH}-01` }),
    )
    expect((error.details as { condition?: string }).condition).toBe(preview.refusalCondition)
    expect((error.details as { blockingMonth?: string }).blockingMonth).toBe(preview.blockingMonth)
  })
})

describe('PD-582 · closed history is immutable', () => {
  it('resolves a closed-month date exactly as it did before a backdate that follows it', async () => {
    await seedAccounts()
    const org = await seedOrgFixture()
    // A closed month BEFORE the backdate, and an open month the backdate lands in.
    await seedPeriod(org.openDepartmentId, EARLIER_MONTH, 'closed', 9)
    await seedPeriod(org.openDepartmentId, OPEN_MONTH, 'reopened', 10)

    const predecessor = await seedActivePredecessor({
      nonce: 3,
      version: 1,
      multiplier: '1.5000',
      effectiveFrom: `${EARLIER_MONTH}-01`,
    })
    const closedDate = `${EARLIER_MONTH}-15`
    const before = await resolveRuleSetId(closedDate)
    expect(before, 'the closed month is governed by the predecessor before activation').toBe(
      predecessor,
    )

    const draft = await seedReadyDraft(2, '2.5000', { nonce: 6 })
    await createActivationService().activate(draft.id, ACTIVATOR, REASON, {
      effectiveFrom: `${OPEN_MONTH}-01`,
    })

    expect(
      await resolveRuleSetId(closedDate),
      'no date in a closed month may resolve differently after the activation',
    ).toBe(before)
    expect(
      await resolveRuleSetId(`${OPEN_MONTH}-15`),
      'but dates from the backdate on resolve the new set',
    ).toBe(draft.id)
  })
})

describe('PD-582 · the activation hook reprocesses from the backdate', () => {
  let app: TestApp

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app?.close()
  })

  it('opens the backdated month and reports zero closed periods by construction', async () => {
    await seedAccounts()
    const templates = await seedTemplates()
    const ph = templates.get('ph_multiplier')!

    const predecessor = await seedDraftRuleSet({
      id: fixtureId('SET579HOOKPRED', 1),
      name: 'pd579 hook predecessor',
      version: 1,
      rules: [
        {
          id: fixtureId('RULE579HOOKPRED', 1),
          kind: 'ph_multiplier',
          targeting: target('legal_entity', 'eq', LEGAL_ENTITY),
          scopeLevel: SCOPE_LEVELS.system,
          templateId: ph.id,
          parameters: { enabled: true, multiplier: '1.5000' },
        },
      ],
    })
    await activateSeededRuleSet(predecessor.id, {
      by: ACTIVATOR,
      effectiveFrom: `${EARLIER_MONTH}-01`,
    })

    const org = await seedOrgFixture()
    const lookups = await seedLookupsFixture({ commercialContractId: org.commercialContractId })
    const person = await seedPersonFixture({ n: 1 })
    const contract = await seedContractFixture({
      n: 1,
      personId: person.id,
      siteId: org.siteId,
      departmentId: org.openDepartmentId,
      jobTitleId: lookups.jobTitleIds[0],
      gradeId: lookups.gradeIds[0],
      effectiveFrom: '2025-01-01',
    })
    await seedRosterCoverFixture({ contractIds: [contract.id], period: OPEN_MONTH, hours: 8 })
    await seedAttendanceRecordFixture({
      employmentContractId: contract.id,
      departmentId: org.openDepartmentId,
      entryDate: `${OPEN_MONTH}-15`,
      payableSeconds: 8 * 3600,
    })
    // The backdated month is open, so the hook must reprocess it, never skip it.
    await seedPeriod(org.openDepartmentId, OPEN_MONTH, 'open', 11)

    const draft = await seedReadyDraft(2, '2.5000', { nonce: 7 })
    const activated = await createActivationService().activate(draft.id, ACTIVATOR, REASON, {
      effectiveFrom: `${OPEN_MONTH}-01`,
    })

    expect(activated.reprocessing).toBeDefined()
    expect(
      activated.reprocessing?.closedPeriodsSkipped,
      'the whole affected window is open, so no period can be skipped as closed',
    ).toBe(0)
    expect(
      activated.reprocessing?.departmentMonthsQueued,
      'the backdated open month is durably queued in its department scope',
    ).toBeGreaterThanOrEqual(1)
    await drainClassificationRequests()
    const { rows: requests } = await ownerPool().query<{ status: string; source_kind: string }>(
      `SELECT status, source_kind FROM classification_request
        WHERE scope_kind = 'department' AND scope_ref = $1 AND period = $2
        ORDER BY requested_at DESC LIMIT 1`,
      [org.openDepartmentId, OPEN_MONTH],
    )
    expect(requests[0]?.status).toBe('complete')
    expect(requests[0]?.source_kind).toBe('rule_activation')
  })
})
