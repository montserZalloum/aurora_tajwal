import { DOMAIN_ERROR_CODES, SCOPE_LEVELS, type ErrorEnvelope } from '@tajwal/contracts'
import type { Agent, Response } from 'supertest'
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EventsController } from '../../../src/platform/sse.js'
import { handleDryRunJob, startDryRunWorker, stopDryRunQueue, type DryRunJobData } from '../../../src/kernel/rules/dry-run.job.js'
import {
  activateSeededRuleSet,
  fixtureId,
  seedDraftRuleSet,
  seedTemplates,
  target,
} from '../../fixtures/p0/index.js'
import { seedContractFixture } from '../../fixtures/p1/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * Phase-0 exit gate · the API conventions of `CONVENTIONS.md` §4 that concern
 * failure and provenance. Red until P0-T10 builds `api/src/platform/http/*`.
 *
 * `gate.md` §2 gives this file no row of its own: it backs the clause the tie-halts
 * row ends on — "API returns 409 with `details.rules = [a, b]`" — and the three §4
 * laws that every later phase's endpoints inherit. `tie-halts.spec.ts` proves the
 * halt at the resolver and serialises the envelope by hand; this file proves the
 * same thing over the wire, which is where a client actually meets it.
 *
 * Three laws are asserted here, and each exists because of something the corpus did.
 *
 *   ONE ENVELOPE. `{ code, message_ar, message_en, details, trace_id }` for every
 *   failure, whatever raised it — a domain halt, a validation pipe, a guard, a route
 *   that does not exist. A client that has to recognise four error shapes ends up
 *   recognising none of them and showing «حدث خطأ», which is how a payroll clerk
 *   learns to click through errors instead of reading them.
 *
 *   A HALT NAMES BOTH RULES. `AmbiguousRuleResolution` is the engine
 *   refusing to guess (PRD §4.2, spec §2.2). The asynchronous dry run records
 *   that domain error on its job; there is no `rule_id` tiebreak, ever:
 *   a tiebreak returns a number that is stable, plausible and arbitrary, which is
 *   worse than a failure because nobody investigates a number that looks fine. The
 *   job failure must therefore carry BOTH rule ids and the subject, or the configurator is
 *   told a conflict exists without being told which conflict or for whom.
 *
 *   EVERY MONEY-PRODUCING RESPONSE CARRIES A trace_id. PRD §7 ties the support
 *   question ("why did this man get this number?") and the engineering question
 *   ("what did the run do?") to one identifier. Money that arrives without one is
 *   money nobody can explain later.
 *
 * The dry-run worker is the P0 path that resolves rules against real cohorts
 * (spec §2.5); a tie must fail the job rather than report a guessed difference.
 */

const PERIOD = '2026-05'

/** Exactly these keys, sorted. "And nothing else" is half the law. */
const ENVELOPE_KEYS = ['code', 'details', 'message_ar', 'message_en', 'trace_id']

/** The Arabic block. Used to prove message_ar is Arabic rather than a second copy of English. */
const ARABIC = /[؀-ۿ]/

const SET_BASELINE = fixtureId('SETBASE', 1)
const SET_TIED = fixtureId('SETTIE', 2)
const SET_DRAFT = fixtureId('SETDRAFT', 3)
const RULE_BASELINE = fixtureId('RULEPAYBASE', 1)
const RULE_TIE_A = fixtureId('RULEPAYTEA', 1)
const RULE_TIE_B = fixtureId('RULEPAYTEB', 2)
const REPORT_MONEY = fixtureId('DRYRUNMONEY', 9)

/** The pay_model parameters the seeded template's schema allows (fixtures §defaultSchemaFor). */
const PAY_PARAMETERS = { enabled: true, salary: '600.0000', denominator_hours_per_day: 8 }

/**
 * Asserts the HTTP envelope law and hands back the typed body. Worker failures
 * are read from the job status separately because the POST has already returned.
 */
function envelopeOf(response: Response): ErrorEnvelope {
  const body = response.body as Record<string, unknown>
  expect(Object.keys(body).sort(), `envelope of ${response.status}: ${response.text}`).toEqual(
    ENVELOPE_KEYS,
  )
  return body as unknown as ErrorEnvelope
}

type World = { phTemplateId: string; payTemplateId: string }

/**
 * An active system set v1 with one pay_model rule, a draft v2 whose two pay_model
 * rules tie, and an empty draft v3 to save rules into.
 *
 * The tie is on `pay_model` rather than on a multiplier deliberately: the monthly
 * evaluator cannot produce a number without resolving the pay model, so the halt is
 * reached for the first cohort the dry run touches instead of only for cohorts that
 * happen to have a public holiday in the period.
 */
async function seedWorld(): Promise<World> {
  const templates = await seedTemplates()
  const payTemplate = templates.get('pay_model')!
  const phTemplate = templates.get('ph_multiplier')!

  await seedDraftRuleSet({
    id: SET_BASELINE,
    name: 'system v1',
    version: 1,
    rules: [
      {
        id: RULE_BASELINE,
        kind: 'pay_model',
        targeting: target('legal_entity', 'eq', 'TAJWAL'),
        scopeLevel: SCOPE_LEVELS.system,
        priority: 0,
        templateId: payTemplate.id,
        parameters: PAY_PARAMETERS,
      },
    ],
  })
  await activateSeededRuleSet(SET_BASELINE, { effectiveFrom: '2026-01-01' })

  await seedDraftRuleSet({
    id: SET_TIED,
    name: 'system v2 — two pay models, same scope, same priority',
    version: 2,
    rules: [
      {
        id: RULE_TIE_A,
        kind: 'pay_model',
        targeting: target('legal_entity', 'eq', 'TAJWAL'),
        scopeLevel: SCOPE_LEVELS.system,
        priority: 0,
        templateId: payTemplate.id,
        parameters: PAY_PARAMETERS,
      },
      {
        id: RULE_TIE_B,
        kind: 'pay_model',
        targeting: target('legal_entity', 'eq', 'TAJWAL'),
        scopeLevel: SCOPE_LEVELS.system,
        priority: 0,
        templateId: payTemplate.id,
        parameters: { ...PAY_PARAMETERS, salary: '750.0000' },
      },
    ],
  })

  await seedDraftRuleSet({
    id: SET_DRAFT,
    name: 'system v3 — editable',
    version: 3,
    rules: [{
      id: fixtureId('RULEPAYDRAFT', 3),
      kind: 'pay_model',
      targeting: target('legal_entity', 'eq', 'TAJWAL'),
      scopeLevel: SCOPE_LEVELS.system,
      priority: 0,
      templateId: payTemplate.id,
      parameters: PAY_PARAMETERS,
    }],
  })

  // ONE live employment contract, so the dry-run route has a cohort to resolve for.
  //
  // The tied pair above targets `legal_entity eq TAJWAL` at system scope, so it matches
  // every cohort there is — but only if there IS one. Until P1-FIX-09 the route enumerated
  // `packages/seed-data`'s flat EMPLOYEES array and always had subjects; it now enumerates
  // `employment_contract`, which is the whole point of `ContractCohortSource` (spec §2.6)
  // and the reason the check that gates activation stopped examining a fixture. On an empty
  // business that means zero subjects, and a dry run over nobody resolves nothing and
  // cannot halt — a 201 with `evaluated_subjects: 0`, which is the honest answer to the
  // question asked and the wrong world for this case to ask it in.
  //
  // So the world gains a man with a contract live in `PERIOD`. That is what the halt is
  // about: «two rules tie FOR WHOM», and a tie nobody is standing under is not one.
  await seedContractFixture({ n: 91, effectiveFrom: '2026-01-01' })

  // A dry-run report carrying money. Raw SQL because no fixture builder covers a
  // report WITH rows — `activateSeededRuleSet` only makes the empty one activation
  // needs — and because this spec must fail on the missing platform, not on P0-T13.
  const rows = [
    { subject: { person_id: 'PERSON-0001' }, before: '600.0000', after: '700.0000', delta: '100.0000' },
    { subject: { person_id: 'PERSON-0002' }, before: '600.0000', after: '600.0000', delta: '0.0000' },
  ]
  await ownerPool().query(
    `INSERT INTO dry_run_report
       (id, rule_set_id, version_hash, period, ran_by, status, row_count, rows)
     VALUES ($1, $2, 'hash-money', $3, 'gate', 'complete', $4, $5::jsonb)`,
    [REPORT_MONEY, SET_BASELINE, PERIOD, rows.length, JSON.stringify(rows)],
  )

  return { phTemplateId: phTemplate.id, payTemplateId: payTemplate.id }
}

describe('phase-0 gate · one error envelope, one halt shape, one trace id', () => {
  let app!: TestApp
  let agent!: Agent
  let world!: World

  beforeEach(async () => {
    world = await seedWorld()
    app = await createTestApp()
    agent = (await app.asStaff()).agent
  })

  afterEach(async () => {
    await app?.close()
  })
  afterAll(async () => { await stopDryRunQueue() })

  async function jobData(jobId: string): Promise<DryRunJobData> {
    const { rows } = await ownerPool().query<{
      id: string; rule_set_id: string; period: string; requested_by: string; version_hash: string
    }>('SELECT id, rule_set_id, period, requested_by, version_hash FROM dry_run_job WHERE id = $1', [jobId])
    const job = rows[0]!
    return { job_id: job.id, rule_set_id: job.rule_set_id, period: job.period,
      requested_by: job.requested_by, version_hash: job.version_hash }
  }

  it('renders a domain halt in the envelope and nothing but the envelope', async () => {
    // Guardrail 3 (PRD §4.4): nothing becomes active without a dry run behind it.
    // gate.md's activation-guardrails row fixes the code as DryRunRequired; this
    // spec's interest is only that the refusal arrives in the one shape.
    const response = await agent
      .post(`/api/rule-sets/${SET_DRAFT}/activate`)
      .send({ reason: 'phase-0 gate' })

    expect(response.status, response.text).toBe(409)
    const envelope = envelopeOf(response)
    expect(envelope.code).toBe(DOMAIN_ERROR_CODES.DryRunRequired)
    expect(envelope.trace_id, 'a failure with no trace id cannot be looked up later').toBeTruthy()
  })

  it('says it in Arabic as well as in English', async () => {
    // The system's working language is Arabic (design-guidelines.md); an envelope
    // whose message_ar quietly falls back to the English string is an untranslated
    // error that will be read by nobody who can act on it.
    const response = await agent
      .post(`/api/rule-sets/${SET_DRAFT}/activate`)
      .send({ reason: 'phase-0 gate' })
    const envelope = envelopeOf(response)

    expect(envelope.message_ar).toMatch(ARABIC)
    expect(envelope.message_ar).not.toBe(envelope.message_en)
    expect(envelope.message_en.length).toBeGreaterThan(0)
  })

  it('uses the same envelope for a framework failure', async () => {
    // A 404 raised by the router, not by a service. Nest's own body is
    // { statusCode, message, error } — a second error shape the client would have to
    // learn, which is exactly what the one-envelope rule forbids.
    const response = await agent.get(`/api/rule-sets/${fixtureId('SETMISSING', 9)}`)

    expect(response.status, response.text).toBe(404)
    const envelope = envelopeOf(response)
    expect(typeof envelope.code, 'the code is a string, never an HTTP number').toBe('string')
  })

  it('uses the same envelope for a request that never reaches a handler', async () => {
    const response = await app.anonymous().get('/api/rule-sets')

    expect(response.status, response.text).toBe(401)
    envelopeOf(response)
  })

  it('records an ambiguous resolution as a failed job and names both rules', async () => {
    const response = await agent.post(`/api/rule-sets/${SET_TIED}/dry-run`).send({ period: PERIOD })

    expect(response.status, response.text).toBe(202)
    const jobId = (response.body as { job_id: string }).job_id
    await handleDryRunJob(await jobData(jobId))
    const status = await agent.get(`/api/rule-sets/${SET_TIED}/dry-run-jobs/${jobId}`)
    expect(status.status, status.text).toBe(200)
    expect(status.body.status).toBe('failed')
    const envelope = status.body.error as ErrorEnvelope
    expect(envelope.code).toBe(DOMAIN_ERROR_CODES.AmbiguousRuleResolution)

    const details = envelope.details ?? {}
    const rules = details['rules']
    expect(Array.isArray(rules)).toBe(true)
    expect(rules as string[]).toHaveLength(2)
    expect([...(rules as string[])].sort()).toEqual([RULE_TIE_A, RULE_TIE_B].sort())

    // "Which two rules" is only half the answer; "for whom" is the other half, and
    // without it the configurator cannot tell which cohort to go and fix.
    expect(details['kind']).toBe('pay_model')
    expect(details['subject']).toBeTypeOf('object')

    // And no winner anywhere: the moment a halt also reports a resolved rule, some
    // caller downstream will use it and the halt becomes advisory.
    expect(details['winner']).toBeUndefined()
    expect(details['rule_id']).toBeUndefined()
  })

  it('accepts a dry run as a job before a completed report exists', async () => {
    const response = await agent.post(`/api/rule-sets/${SET_DRAFT}/dry-run`).send({ period: PERIOD })

    expect(response.status, response.text).toBe(202)
    expect(response.body).toEqual(expect.objectContaining({
      job_id: expect.any(String),
      status: 'queued',
    }))
    const { rows } = await ownerPool().query(
      'SELECT id FROM dry_run_report WHERE rule_set_id = $1 AND status = $2',
      [SET_DRAFT, 'complete'],
    )
    expect(rows).toHaveLength(0)

    const jobId = (response.body as { job_id: string }).job_id
    const other = (await app.asStaff({ login: 'other-dry-run-reader' })).agent
    expect((await other.get(`/api/rule-sets/${SET_DRAFT}/dry-run-jobs/${jobId}`)).status).toBe(404)
    const events: Array<Record<string, unknown>> = []
    const subscription = app.nest.get(EventsController).stream().subscribe((event) => {
      events.push(event.data as Record<string, unknown>)
    })
    await handleDryRunJob(await jobData(jobId))
    subscription.unsubscribe()

    expect(events.filter((event) => event.job_id === jobId).map((event) => event.status))
      .toEqual(['running', 'complete'])
    const status = await agent.get(`/api/rule-sets/${SET_DRAFT}/dry-run-jobs/${jobId}`)
    expect(status.status, status.text).toBe(200)
    expect(status.body).toEqual(expect.objectContaining({ status: 'complete', report_id: jobId }))
    const report = await agent.get(`/api/dry-run-reports/${jobId}`)
    expect(report.status, report.text).toBe(200)
    expect(report.body).toEqual(expect.objectContaining({ id: jobId, rule_set_id: SET_DRAFT, status: 'complete' }))
    const detail = await agent.get(`/api/rule-sets/${SET_DRAFT}`)
    expect(detail.body.dryRunReportId).toBe(jobId)
  })

  it('does not attach a queued report after the rule-set hash changes', async () => {
    const response = await agent.post(`/api/rule-sets/${SET_DRAFT}/dry-run`).send({ period: PERIOD })
    expect(response.status, response.text).toBe(202)
    const jobId = (response.body as { job_id: string }).job_id
    await ownerPool().query('UPDATE rule_set SET version_hash = $2 WHERE id = $1', [SET_DRAFT, 'hash-after-enqueue'])

    await handleDryRunJob(await jobData(jobId))
    const status = await agent.get(`/api/rule-sets/${SET_DRAFT}/dry-run-jobs/${jobId}`)
    expect(status.body.status).toBe('failed')
    const { rows } = await ownerPool().query<{ dry_run_report_id: string | null }>(
      'SELECT dry_run_report_id FROM rule_set WHERE id = $1', [SET_DRAFT],
    )
    expect(rows[0]?.dry_run_report_id).toBeNull()
    expect((await agent.get(`/api/dry-run-reports/${jobId}`)).status).toBe(404)
  })

  it('the registered pg-boss worker completes an accepted dry run', async () => {
    await startDryRunWorker()
    const response = await agent.post(`/api/rule-sets/${SET_DRAFT}/dry-run`).send({ period: PERIOD })
    expect(response.status, response.text).toBe(202)
    const jobId = (response.body as { job_id: string }).job_id
    await vi.waitFor(async () => {
      const status = await agent.get(`/api/rule-sets/${SET_DRAFT}/dry-run-jobs/${jobId}`)
      expect(status.body.status).toBe('complete')
      expect(status.body.report_id).toBe(jobId)
    }, { timeout: 20_000, interval: 300 })
  })

  it('rejects a targeting attribute outside the closed set with 422, naming the field', async () => {
    // The attribute set is closed (spec §2.1). An unknown attribute must be refused
    // at save time rather than saved as a rule that silently matches nothing — a
    // rule that matches nothing is invisible to the resolver AND to the completeness
    // check, which is the previous vendor's failure repeated.
    const response = await agent.post(`/api/rule-sets/${SET_DRAFT}/rules`).send({
      kind: 'ph_multiplier',
      targeting: { all: [{ attr: 'favourite_colour', op: 'eq', value: 'blue' }] },
      priority: 0,
      scope_level: SCOPE_LEVELS.system,
      template_id: world.phTemplateId,
      parameters: { enabled: true },
    })

    expect(response.status, response.text).toBe(422)
    const envelope = envelopeOf(response)
    // The shape of the per-field list is the platform's to choose. That the failing
    // field is NAMED is not: a 422 that only says "invalid" sends the configurator
    // back to guessing, which is how an unusable rule gets saved on the next attempt.
    expect(JSON.stringify(envelope.details)).toContain('targeting')
  })

  it('rejects a parameter the template schema forbids with 422, naming the parameter', async () => {
    const response = await agent.post(`/api/rule-sets/${SET_DRAFT}/rules`).send({
      kind: 'pay_model',
      targeting: target('legal_entity', 'eq', 'TAJWAL'),
      priority: 0,
      scope_level: SCOPE_LEVELS.system,
      template_id: world.payTemplateId,
      parameters: { ...PAY_PARAMETERS, enabled: 'yes' },
    })

    expect(response.status, response.text).toBe(422)
    const envelope = envelopeOf(response)
    expect(JSON.stringify(envelope.details)).toContain('enabled')
  })

  it('carries a trace_id on a money-producing response', async () => {
    const response = await agent.get(`/api/dry-run-reports/${REPORT_MONEY}`)

    expect(response.status, response.text).toBe(200)
    const body = response.body as { trace_id?: unknown; rows?: unknown[] }
    expect(typeof body.trace_id, 'money without a trace id cannot be explained later').toBe(
      'string',
    )
    expect(String(body.trace_id).length).toBeGreaterThan(0)

    // While we are here: money crosses the wire as a string (CONVENTIONS §6). A JS
    // number would have already lost the fourth decimal place by the time anyone
    // looked at it.
    const row = body.rows?.[0] as { delta?: unknown } | undefined
    expect(typeof row?.delta).toBe('string')
  })
})
