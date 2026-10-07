import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { DOMAIN_ERROR_CODES, DomainError, type ErrorEnvelope } from '@tajwal/contracts'
import { closeHooks, type CloseHookEvent } from '../../../src/money/payroll/index.js'
import { seedContractFixture, seedOrgFixture, seedPersonFixture } from '../../fixtures/p1/index.js'
import { seedReviewQueueItemFixture } from '../../fixtures/p3/index.js'
import { P5_PERIOD_MAY, seedAccountingPeriodFixture, seedPayrollRuleLayer, seedPayrollRunFixture } from '../../fixtures/p5/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, seedSecondLegalEntity, type SecondLegalEntity, type TestApp } from '../../support/app.js'
import { freezePaymentRunForTest } from '../../support/freeze-payroll-run.js'

/**
 * `gates/p6/close-hooks.spec.ts` — P6-T11b's OWN gate (CONVENTIONS §1, "a dependency-
 * cruiser (or equivalent) rule enforces the arrow direction in CI" — landed nowhere
 * until now).
 *
 * Two halves:
 *
 *  1. STATIC: no file under `api/src/money/**`, `api/src/operations/**` or
 *     `api/src/kernel/**` imports from `api/src/surfaces/**` — the arrow is `WFL → PAY`
 *     (and `WFL → operations`/`WFL → kernel`), never the reverse. `money/payroll/close/
 *     periods.service.ts` used to violate this (`createChainService`/
 *     `createClosePolicyService`/`createNotificationRouter`/`isShippedDefaultClosePolicy`
 *     imported from `surfaces/workflow` directly) — P6-T11b's own fix, verified here so
 *     it cannot regress.
 *  2. BEHAVIOUR: (a) a `before_propose` `closeHooks` subscriber that throws stops
 *     `proposeClose` before any `accounting_period` write, and the thrown `DomainError`
 *     reaches the HTTP client AS ITSELF (409, its own code) — not `platform/hooks.ts`'s
 *     generic wrapper turned into a 500 (`periods.service.ts`'s `runCloseHooks` is the
 *     fix under test here); (b) `GET /payroll/periods/{id}/close-blockers` lists an open
 *     `blocks_close` item with its owner, and 404s a foreign-entity period (PD-191).
 *
 * ## §2.5 A
 * - **Red for the right reason.** The static scan is a real source read; the route did
 *   not exist before this task (404), so case (b) was unreachable at all.
 * - **Reaches the writer.** Case (a) reads `accounting_period.status` back from the DB
 *   after the refused propose; case (b) reads the real `collectBlockers` output.
 * - **Golden not from the SUT.** The forbidden import shape is CONVENTIONS §1's own
 *   sentence; the blocking item's kind/owner are this file's own fixture, read back.
 * - **Tenancy probe.** Case (b) — `asStaffOf(second.id)` against entity 1's period.
 */

function walk(dir: string, out: string[]): string[] {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry)
    if (statSync(full).isDirectory()) walk(full, out)
    else if (full.endsWith('.ts') && !full.endsWith('.d.ts')) out.push(full)
  }
  return out
}

/**
 * Every static `import … from '…'` / `export … from '…'` (including multi-line named
 * imports) plus every dynamic `import('…')`, whose module specifier names a `surfaces/`
 * path segment — restricted to lines that actually START an import/export statement, so
 * a doc-comment merely MENTIONING `surfaces/workflow` (this file's own header does)
 * never counts.
 */
const IMPORT_SPEC =
  /(?:^[ \t]*(?:import|export)\b[\s\S]*?\bfrom\s+['"]([^'"]+)['"])|(?:\bimport\(\s*['"]([^'"]+)['"]\s*\))/gm

export function reverseSurfaceImports(root: string, prefixes: readonly string[]): string[] {
  const offenders: string[] = []
  for (const prefix of prefixes) {
    const dir = join(root, prefix)
    let files: string[]
    try {
      files = walk(dir, [])
    } catch {
      continue // the prefix does not exist under this root — nothing to scan
    }
    for (const file of files) {
      const source = readFileSync(file, 'utf8')
      for (const match of source.matchAll(IMPORT_SPEC)) {
        const spec = match[1] ?? match[2] ?? ''
        if (!spec.includes('surfaces/')) continue
        const line = source.slice(0, match.index ?? 0).split('\n').length
        offenders.push(`${relative(root, file)}:${line} → ${spec}`)
      }
    }
  }
  return offenders.toSorted()
}

describe('gates/p6 · close-hooks — the module-arrow gate (CONVENTIONS §1, P6-T11b)', () => {
  it('no file under money/**, operations/** or kernel/** imports from surfaces/**', () => {
    const root = join(process.cwd(), 'src')
    const offenders = reverseSurfaceImports(root, ['money', 'operations', 'kernel'])
    expect(offenders, 'the arrow is WFL → PAY/operations/kernel, never the reverse').toEqual([])
  })
})

describe('gates/p6 · close-hooks — before_propose refusal and GET close-blockers (P6-T11b)', () => {
  let app: TestApp
  let second: SecondLegalEntity

  beforeAll(async () => {
    app = await createTestApp()
    second = await seedSecondLegalEntity()
  })

  afterAll(async () => {
    await second?.cleanup()
    await app?.close()
  })

  afterEach(() => {
    // Belt-and-braces: a test that throws before its own `finally` unregisters this
    // never leaves a synthetic subscriber registered for the NEXT test in this file (or
    // — `closeHooks` is a process-level singleton — a later spec file's `createTestApp()`,
    // which only ADDS the real `workflow_close` consumer back under its own name, never
    // removes a stray one).
    closeHooks.unregister('gate-close-hooks-throws')
  })

  it('a before_propose subscriber that throws stops the propose — no accounting_period write, and the DomainError reaches HTTP as itself (not a 500)', async () => {
    await seedPayrollRuleLayer()
    const org = await seedOrgFixture()
    const period = await seedAccountingPeriodFixture({
      departmentId: org.openDepartmentId,
      yearMonth: P5_PERIOD_MAY,
    })
    const run = await seedPayrollRunFixture({ accountingPeriodId: period.id, versionKind: 'payment', status: 'completed' })
    const staff = await app.asStaff()
    await freezePaymentRunForTest(run.id, {
      actorId: staff.userAccountId,
      actorRole: 'payroll_accountant',
      realm: 'staff',
      requestId: 'gate-close-hooks-freeze',
      legalEntityId: org.legalEntityId,
    })

    const THROW_MESSAGE_EN = 'gate close-hooks: synthetic before_propose refusal'
    closeHooks.register('gate-close-hooks-throws', async (event: CloseHookEvent) => {
      if (event.phase !== 'before_propose') return
      throw new DomainError({
        code: DOMAIN_ERROR_CODES.ValidationFailed,
        status: 409,
        messageAr: 'رفض اختباري',
        messageEn: THROW_MESSAGE_EN,
        details: {},
      })
    })

    const response = await staff.agent
      .post(`/api/payroll/periods/${period.id}/propose-close`)
      .set('Idempotency-Key', 'gate-close-hooks-throws')
      .send({})

    expect(
      response.status,
      `the thrown DomainError must reach HTTP as itself (409), never platform/hooks.ts's generic 500 wrapper — got ${response.status} (${response.text})`,
    ).toBe(409)
    const envelope = response.body as ErrorEnvelope
    expect(envelope.code, 'the ORIGINAL DomainError code, not a wrapper').toBe('ValidationFailed')
    expect(envelope.message_en).toBe(THROW_MESSAGE_EN)

    const { rows } = await ownerPool().query<{ status: string; proposed_by: string | null }>(
      'SELECT status, proposed_by FROM accounting_period WHERE id = $1',
      [period.id],
    )
    expect(rows[0]?.status, 'a before_propose throw writes nothing — the period is still open').toBe('open')
    expect(rows[0]?.proposed_by, 'proposed_by is never set when the hook refuses first').toBeNull()
  })

  it('GET /payroll/periods/{id}/close-blockers lists an open blocks_close item with its owner, and 404s a foreign-entity period', async () => {
    await seedPayrollRuleLayer()
    const org = await seedOrgFixture()
    const person = await seedPersonFixture({ n: 9611 })
    const contract = await seedContractFixture({
      n: 9611,
      personId: person.id,
      siteId: org.siteId,
      departmentId: org.openDepartmentId,
    })
    const period = await seedAccountingPeriodFixture({ departmentId: org.openDepartmentId, yearMonth: P5_PERIOD_MAY })
    const blocking = await seedReviewQueueItemFixture({
      kind: 'unauthorised_overtime',
      subjectRef: { employment_contract_id: contract.id, entry_date: '2026-05-14' },
      status: 'open',
      departmentId: org.openDepartmentId,
      siteId: org.siteId,
      personId: person.id,
      period: P5_PERIOD_MAY,
      blocksClose: true,
      escalatesToRole: 'payroll_accountant',
    })

    const staff = await app.asStaff()
    const listed = await staff.agent.get(`/api/payroll/periods/${period.id}/close-blockers`)
    expect(listed.status, `GET close-blockers — got ${listed.status} (${listed.text})`).toBe(200)
    const items = (listed.body as {
      items: Array<{
        kind: string
        owner_role: string
        owner_role_name_ar: string | null
        subject: string | null
        queue_item_id: string
      }>
    })
      .items
    const item = items.find((entry) => entry.queue_item_id === blocking.id)
    expect(item, 'the open blocks_close item is listed by id').toBeDefined()
    expect(item?.kind).toBe('unauthorised_overtime')
    expect(item?.owner_role, 'listed WITH its owner (A-19)').toBe('payroll_accountant')
    expect(item?.owner_role_name_ar).toBe('payroll_accountant')
    expect(item?.subject).toContain(person.nameAr)
    expect(item?.subject).not.toContain(blocking.id)

    const { agent } = await app.asStaffOf(second.id)
    const foreign = await agent.get(`/api/payroll/periods/${period.id}/close-blockers`)
    expect(foreign.status, 'never 403 — a foreign-entity period is a period that does not exist').not.toBe(403)
    expect(foreign.status, 'a foreign-entity period is 404 in the envelope (PD-191)').toBe(404)
  })
})
