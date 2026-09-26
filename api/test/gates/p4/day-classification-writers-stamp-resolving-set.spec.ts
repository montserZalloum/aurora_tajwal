import { RULE_KINDS, type RuleKind } from '@tajwal/contracts'
import { describe, expect, it } from 'vitest'
import { ulid } from 'ulid'
import { createClassificationRunner } from '../../../src/operations/classification/index.js'
import { drainClassificationRequests } from '../../../src/operations/classification/request-drain.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { type RuleSpec } from '../../fixtures/p0/index.js'
import { supersedeActiveSystemRuleSetFixture } from '../../fixtures/p3/index.js'
import { seedAttendanceRecordFixture } from '../../fixtures/p3/attendance-records.js'
import {
  seedContractFixture,
  seedLookupsFixture,
  seedOrgFixture,
  seedPersonFixture,
} from '../../fixtures/p1/index.js'
import { seedRosterCoverFixture } from '../../fixtures/p2/index.js'
import { seedPayrollRuleLayer } from '../../fixtures/p5/index.js'
import { ownerPool } from '../../setup.js'

/**
 * Coordinator follow-up (26 Sep 2026), on top of PD-562/RE-010: proof, with file:line, that
 * EVERY writer of `day_classification.rule_set_id` stamps the set that actually resolved
 * that record's OWN `entry_date` — never the caller's requested/decision-date snapshot, and
 * never "whichever system set is active right now". Payroll's `readRollup`
 * (`money/payroll/run/inputs.ts:557-611`, PD-562) groups a contract-period's premium
 * seconds BY THIS COLUMN; a stamping mismatch on any one writer would silently collapse two
 * real windows into one and undo RE-010's fix without a single line failing on its own.
 *
 * The four writers, and where each one's stamp is proven:
 *
 *   1. `runInTransaction` (`runner.ts:594-639`, payroll's in-transaction re-run) — proven in
 *      `gates/p4/payroll-snapshot-rerun.spec.ts:136-251`: calling it with the LATE set's id
 *      as `ruleSnapshotId` still stamps the EARLY-dated record with the EARLY set.
 *   2. `runWithTrigger` (`runner.ts:497-593`; the activation hook's, and every other,
 *      whole-scope run) — proven in
 *      `gates/p4/rule-set-window-prices-premiums-per-window.spec.ts:99-125` (a plain
 *      `createClassificationRunner().run()` over a two-window period stamps each day with
 *      its OWN governing set) and in `gates/p4/rule-activation-whole-population-run.spec.ts`
 *      (the activation hook itself, `classification.module.ts:112-179`).
 *   3 & 4. THIS FILE: the request-drainer (`request-drain.ts:225-248`'s `runOne`, which is
 *      exactly `runWithTrigger('import', …)` — same code as #2, but proven against a REAL
 *      queued `classification_request` row, PD-542's own mechanism) and the single-record
 *      hook (`runner.ts:641-749`'s `reclassifyWithTrigger` → `classifySingleRecord`
 *      `runner.ts:750-786`, the function `attendanceRecordWriteHooks`'s consumer
 *      (`classification.module.ts:77-97`) dispatches into).
 *
 * All four share ONE root cause class and one fix: `runner.ts:953-1052`'s `prepareRecord` is
 * the SOLE function that computes the stamp (`ruleSetId = sourceResolution.rule.ruleSetId`,
 * `runner.ts:1016` — the CLASSIFICATION_SOURCE kind's own winning rule, from whichever
 * resolver the caller passed in) and the SOLE writer that reaches `day_classification`
 * (`buildDayRow`, `runner.ts:2299-2330`, called from exactly one site, `runner.ts:1138`).
 * Both `processRecords` (used by `run`/`runWithTrigger`/`runInTransaction`) and
 * `classifySingleRecord` (used by `reclassifyWithTrigger`) call `prepareRecord` with
 * `createSerializedResolver(createCachedLiveResolver())` — the per-date PD-351 walk — so
 * the stamp is correct for every caller as long as EVERY caller hands `prepareRecord` that
 * SAME resolver. This file is the falsifier for the two callers whose resolver choice this
 * PD-562 follow-up had not yet exercised end-to-end.
 */

const HOUR = 3600
const PERIOD = '2026-06'
const BOUNDARY = '2026-06-15'
const EARLY_DAY = '2026-06-05'
const LATE_DAY = '2026-06-20'
const SINGLE_RECORD_DAY = '2026-06-03' // early-window, exercised via reclassify() directly

const CTX: WriteContext = {
  actorId: 'p4-stamp-proof',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'p4-stamp-proof',
}

/** The same "read the incumbent, override, supersede" shape as `seedPayrollRuleLayer`
 *  itself uses internally — needed here because that fixture cannot be called twice (see
 *  `rule-set-window-prices-premiums-per-window.spec.ts`'s own copy of this helper). */
async function supersedeWithOverride(options: {
  effectiveFrom: string
  parameters: Partial<Record<RuleKind, Record<string, unknown>>>
}): Promise<{ ruleSetId: string }> {
  const { rows: base } = await ownerPool().query<{
    kind: RuleKind
    targeting: Record<string, unknown>
    priority: number
    scope_level: number
    template_id: string
    parameters: Record<string, unknown>
  }>(
    `SELECT r.kind, r.targeting, r.priority, r.scope_level, r.template_id, r.parameters
       FROM rule r
       JOIN rule_set s ON s.id = r.rule_set_id
      WHERE s.kind = 'system' AND s.status = 'active'`,
  )
  const byKind = new Map<RuleKind, (typeof base)[number]>()
  for (const row of base) {
    const held = byKind.get(row.kind)
    if (!held || row.priority < held.priority) byKind.set(row.kind, row)
  }
  const carried = base.filter((row) => byKind.get(row.kind) !== row)
  const rules: RuleSpec[] = RULE_KINDS.map((kind, index) => {
    const incumbent = byKind.get(kind)
    if (!incumbent) throw new Error(`supersedeWithOverride: no ${kind} rule to build on`)
    return {
      id: `STAMPPROOF-${kind.replaceAll('_', '').slice(0, 10)}-${index + 1}`,
      kind,
      targeting: incumbent.targeting as RuleSpec['targeting'],
      priority: incumbent.priority,
      scopeLevel: incumbent.scope_level as RuleSpec['scopeLevel'],
      templateId: incumbent.template_id,
      parameters: { ...incumbent.parameters, ...options.parameters[kind] },
    }
  })
  for (const [index, row] of carried.entries()) {
    rules.push({
      id: `STAMPPROOFC-${row.kind.replaceAll('_', '').slice(0, 8)}-${index + 1}`,
      kind: row.kind,
      targeting: row.targeting as RuleSpec['targeting'],
      priority: row.priority,
      scopeLevel: row.scope_level as RuleSpec['scopeLevel'],
      templateId: row.template_id,
      parameters: row.parameters,
    })
  }
  const draft = await supersedeActiveSystemRuleSetFixture(rules, {
    effectiveFrom: options.effectiveFrom,
    version: 3,
  })
  return { ruleSetId: draft.ruleSetId }
}

describe('PD-562 follow-up · the request-drainer and the single-record hook stamp the RESOLVING set, never the snapshot', () => {
  it('drainClassificationRequests (PD-542’s queue) stamps each day with its OWN governing rule set', async () => {
    const early = await seedPayrollRuleLayer({
      effectiveFrom: '2026-01-01',
      parameters: { ot_rule: { multiplier: '1.2500' } },
    })
    const late = await supersedeWithOverride({
      effectiveFrom: BOUNDARY,
      parameters: { ot_rule: { multiplier: '1.5000' } },
    })
    expect(late.ruleSetId, 'the supersede must mint a genuinely new set').not.toBe(early.ruleSetId)

    const org = await seedOrgFixture()
    const lookups = await seedLookupsFixture({ commercialContractId: org.commercialContractId })
    const person = await seedPersonFixture({ n: 1, nameAr: 'إثبات الختم — الطابور' })
    const contract = await seedContractFixture({
      n: 1,
      personId: person.id,
      siteId: org.siteId,
      departmentId: org.openDepartmentId,
      jobTitleId: lookups.jobTitleIds[0],
      gradeId: lookups.gradeIds[0],
      effectiveFrom: '2025-01-01',
    })
    await seedRosterCoverFixture({ contractIds: [contract.id], period: PERIOD, hours: 8 })

    const earlyRecord = await seedAttendanceRecordFixture({
      employmentContractId: contract.id,
      departmentId: org.openDepartmentId,
      entryDate: EARLY_DAY,
      payableSeconds: 8 * HOUR,
    })
    const lateRecord = await seedAttendanceRecordFixture({
      employmentContractId: contract.id,
      departmentId: org.openDepartmentId,
      entryDate: LATE_DAY,
      payableSeconds: 8 * HOUR,
    })

    // PD-542's own mechanism: a queued classification_request, department-scoped, the
    // WHOLE month — exactly what an import batch's post-commit hook writes (0407).
    const requestId = `CRQ-STAMPPROOF-${ulid()}`
    await ownerPool().query(
      `INSERT INTO classification_request
         (id, legal_entity_id, scope_kind, scope_ref, period, status, source_kind, requested_at)
       VALUES ($1, $2, 'department', $3, $4, 'pending', 'manual', now())`,
      [requestId, org.legalEntityId, org.openDepartmentId, PERIOD],
    )

    // request-drain.ts:225-248 (`runOne`) — `runWithTrigger('import', …)`, no `fromDate`:
    // the WHOLE scope×period, resolved per record by its own entry_date.
    await drainClassificationRequests()

    const { rows: requestRows } = await ownerPool().query<{ status: string }>(
      `SELECT status FROM classification_request WHERE id = $1`,
      [requestId],
    )
    expect(requestRows[0]?.status, 'the drainer must have claimed and finished the request').toBe('complete')

    const { rows: dayRows } = await ownerPool().query<{ entry_date: string; rule_set_id: string }>(
      `SELECT to_char(entry_date, 'YYYY-MM-DD') AS entry_date, rule_set_id
         FROM day_classification WHERE attendance_record_id = ANY($1::text[])
        ORDER BY entry_date`,
      [[earlyRecord.id, lateRecord.id]],
    )
    const earlyDay = dayRows.find((row) => row.entry_date === EARLY_DAY)
    const lateDay = dayRows.find((row) => row.entry_date === LATE_DAY)
    expect(
      earlyDay?.rule_set_id,
      'the drainer must stamp the EARLY-dated record with the set that governed IT, not the ' +
        'currently-active (late) set the drain ran under',
    ).toBe(early.ruleSetId)
    expect(lateDay?.rule_set_id, 'the late-dated record resolves the late set').toBe(late.ruleSetId)
    expect(earlyDay?.rule_set_id).not.toBe(lateDay?.rule_set_id)
  })

  it('reclassify() (the single-record hook’s own function) stamps the resolving set even though a LATER set is now active', async () => {
    const early = await seedPayrollRuleLayer({
      effectiveFrom: '2026-01-01',
      parameters: { ot_rule: { multiplier: '1.2500' } },
    })
    const late = await supersedeWithOverride({
      effectiveFrom: BOUNDARY,
      parameters: { ot_rule: { multiplier: '1.5000' } },
    })

    const org = await seedOrgFixture()
    const lookups = await seedLookupsFixture({ commercialContractId: org.commercialContractId })
    const person = await seedPersonFixture({ n: 1, nameAr: 'إثبات الختم — سجل مفرد' })
    const contract = await seedContractFixture({
      n: 1,
      personId: person.id,
      siteId: org.siteId,
      departmentId: org.openDepartmentId,
      jobTitleId: lookups.jobTitleIds[0],
      gradeId: lookups.gradeIds[0],
      effectiveFrom: '2025-01-01',
    })
    await seedRosterCoverFixture({ contractIds: [contract.id], period: PERIOD, hours: 8 })

    // Written and reclassified AFTER `late` is the entity's ONLY active system set — the
    // record's own date is still in the EARLY window. A resolver keyed on "whichever set is
    // active now" (the bug this whole programme is about) would stamp `late` here.
    const record = await seedAttendanceRecordFixture({
      employmentContractId: contract.id,
      departmentId: org.openDepartmentId,
      entryDate: SINGLE_RECORD_DAY,
      payableSeconds: 8 * HOUR,
    })

    // classification/index.ts's `createClassificationRunner().reclassify` IS
    // `reclassifyWithTrigger('attendance_change', …)` (runner.ts:641), the exact function
    // `attendanceRecordWriteHooks`'s classification consumer dispatches into
    // (`classification.module.ts:76-97`) — called directly here so the proof does not
    // depend on the write-hook's own event plumbing, only on the resolver it hands
    // `classifySingleRecord` (runner.ts:750-786).
    const runner = createClassificationRunner()
    await runner.reclassify(record.id, CTX)

    const { rows: dayRows } = await ownerPool().query<{ rule_set_id: string }>(
      `SELECT rule_set_id FROM day_classification WHERE attendance_record_id = $1`,
      [record.id],
    )
    expect(
      dayRows[0]?.rule_set_id,
      'the single-record hook must stamp the set that governs the RECORD’S OWN DATE ' +
        '(early), never the currently-active set (late) it happens to run under',
    ).toBe(early.ruleSetId)
    expect(dayRows[0]?.rule_set_id).not.toBe(late.ruleSetId)
  })
})
