import { SCOPE_LEVELS, type RunClassificationQuery } from '@tajwal/contracts'
import { describe, expect, it } from 'vitest'
import { seedRuleTemplates, templateId } from '../../../db/seed/templates.js'
import { createClassificationRunner } from '../../../src/operations/classification/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { withTransaction } from '../../../src/platform/db/tx.js'
import { activateSeededRuleSet, seedDraftRuleSet, type RuleSpec } from '../../fixtures/p0/index.js'
import {
  seedContractFixture,
  seedLookupsFixture,
  seedOrgFixture,
  seedPersonFixture,
} from '../../fixtures/p1/index.js'
import { seedRosterCoverFixture } from '../../fixtures/p2/index.js'
import {
  seedAttendanceRecordFixture,
  supersedeActiveSystemRuleSetFixture,
} from '../../fixtures/p3/index.js'
import { ownerPool } from '../../setup.js'

/**
 * P4-T09 reviewer correction — the payroll snapshot entry point and the write-free preflight.
 *
 * Three focused proofs the correction exists for:
 *
 *   (a) PD-562 (26 Sep 2026, RE-010) — SUPERSEDES this file's earlier (a): `runInTransaction`
 *       no longer resolves every record from ONE explicit snapshot regardless of date. RE-010
 *       found that behaviour erases a classification-level rule's date scoping the instant
 *       payroll runs (a rule activated mid-period ends up governing the WHOLE period,
 *       contradicting PD-351). The corrected contract: each record resolves per its OWN
 *       `entry_date` through the `[effective_from, effective_to)` window that covers it —
 *       exactly like the activation hook's `runWithTrigger` — even when the caller's
 *       `ruleSnapshotId` argument names a different (now-superseded, or still-active) set.
 *       `ruleSnapshotId` is still validated and still stamped on the run row for provenance,
 *       but it no longer drives resolution.
 *   (b) the entry point refuses a call with no ambient transaction instead of silently opening
 *       one of its own (the payroll contract: the run commits with payroll, never before it).
 *   (c) the write-free preflight: a tie on a LATER date of one subject leaves THAT WHOLE SUBJECT
 *       with zero new rows and zero new traces — its earlier, resolvable date included — while
 *       an unaffected subject still completes.
 *
 * The rule sets are authored here rather than through the shipped layer so each case controls
 * exactly one discriminating parameter (the snapshot's `ot_rule` hourly rate in (a)) and the
 * date-scoped tie in (c).
 */

const HOUR = 3600
const PERIOD = '2026-05'
const EARLY_DATE = '2026-05-10'
const LATE_DATE = '2026-05-20'

const CTX: WriteContext = {
  actorId: 'p4-t09',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'p4-t09-snapshot',
}

const LEGAL_ENTITY_TARGET = {
  all: [{ attr: 'legal_entity' as const, op: 'eq' as const, value: 'TAJWAL' }],
}

/**
 * A complete seven-kind `system` rule set. `prefix` names every rule so the two sets in (a) are
 * distinguishable in the trace; `otHourly` is the one value that differs between the snapshot and
 * the currently active set.
 */
function systemRules(prefix: string, otHourly: string): RuleSpec[] {
  return [
    {
      id: `${prefix}-SOURCE`,
      kind: 'classification_source',
      targeting: LEGAL_ENTITY_TARGET,
      scopeLevel: SCOPE_LEVELS.system,
      templateId: templateId('classification_source'),
      parameters: { enabled: true, source: 'roster_comparison', standard_day_hours: null },
    },
    {
      id: `${prefix}-MIDNIGHT`,
      kind: 'midnight_ph',
      targeting: LEGAL_ENTITY_TARGET,
      scopeLevel: SCOPE_LEVELS.system,
      templateId: templateId('midnight_ph'),
      parameters: { enabled: true, split: 'split_at_midnight', bucket_source: 'overtime_first' },
    },
    {
      id: `${prefix}-OTAUTH`,
      kind: 'ot_authorization',
      targeting: LEGAL_ENTITY_TARGET,
      scopeLevel: SCOPE_LEVELS.system,
      templateId: templateId('ot_authorization'),
      parameters: { enabled: true, mode: 'required' },
    },
    {
      id: `${prefix}-OT`,
      kind: 'ot_rule',
      targeting: LEGAL_ENTITY_TARGET,
      scopeLevel: SCOPE_LEVELS.system,
      templateId: templateId('ot_rule'),
      parameters: {
        enabled: true,
        basic_denominator: '1.0000',
        premium_denominator: '1.0000',
        basic_hourly: otHourly,
        premium_flat_hourly: otHourly,
      },
    },
    {
      id: `${prefix}-REST`,
      kind: 'rest_day_multiplier',
      targeting: LEGAL_ENTITY_TARGET,
      scopeLevel: SCOPE_LEVELS.system,
      templateId: templateId('rest_day_multiplier'),
      parameters: { enabled: true, multiplier: '1.2500' },
    },
    {
      id: `${prefix}-PH`,
      kind: 'ph_multiplier',
      targeting: LEGAL_ENTITY_TARGET,
      scopeLevel: SCOPE_LEVELS.system,
      templateId: templateId('ph_multiplier'),
      parameters: { enabled: true, multiplier: '1.5000' },
    },
    {
      id: `${prefix}-QUAL`,
      kind: 'qualifying_day',
      targeting: LEGAL_ENTITY_TARGET,
      scopeLevel: SCOPE_LEVELS.system,
      templateId: templateId('qualifying_day'),
      parameters: { enabled: true, rule: 'any_basic_hours' },
    },
  ]
}

describe('P4-T09 · payroll snapshot re-run (runInTransaction) and the write-free preflight', () => {
  it('PD-562: resolves each record by ITS OWN entry_date window, never uniformly from the caller’s ruleSnapshotId', async () => {
    await seedRuleTemplates()

    // The set active when EARLY_DATE happens — later superseded mid-period.
    const early = await seedDraftRuleSet({
      id: 'RS-P4-SNAPSHOT',
      name: 'p4 snapshot v1',
      version: 1,
      rules: systemRules('SNAP', '2.0000'),
    })
    await activateSeededRuleSet(early.id, { effectiveFrom: '2026-01-01' })

    // A new set activates exactly ON LATE_DATE — PD-351: EARLY_DATE keeps resolving `early`,
    // LATE_DATE resolves `late`. Payroll's decision-date snapshot is `late` (the set active
    // at the run's own decision date, per phase-5 spec §2.1/§3.4) — the argument
    // `runInTransaction` receives below — yet EARLY_DATE must NOT be re-derived under it.
    const { ruleSetId: lateId, supersededId } = await supersedeActiveSystemRuleSetFixture(
      systemRules('ACT', '9.0000'),
      { ruleSetId: 'RS-P4-SNAPSHOT-ACTIVE', version: 2, effectiveFrom: LATE_DATE },
    )
    expect(supersededId, 'the incumbent is the earlier set').toBe(early.id)
    expect(lateId).not.toBe(early.id)

    const org = await seedOrgFixture()
    const lookups = await seedLookupsFixture({ commercialContractId: org.commercialContractId })
    const person = await seedPersonFixture({ n: 1, nameAr: 'لقطة الرواتب' })
    const contract = await seedContractFixture({
      n: 1,
      personId: person.id,
      siteId: org.siteId,
      departmentId: org.openDepartmentId,
      jobTitleId: lookups.jobTitleIds[0],
      gradeId: lookups.gradeIds[0],
    })
    await seedRosterCoverFixture({ contractIds: [contract.id], period: PERIOD, hours: 8 })
    const earlyRecord = await seedAttendanceRecordFixture({
      employmentContractId: contract.id,
      departmentId: org.openDepartmentId,
      entryDate: EARLY_DATE,
      payableSeconds: 8 * HOUR,
    })
    const lateRecord = await seedAttendanceRecordFixture({
      employmentContractId: contract.id,
      departmentId: org.openDepartmentId,
      entryDate: LATE_DATE,
      payableSeconds: 8 * HOUR,
    })

    const query: RunClassificationQuery = {
      scope: 'department',
      ref: org.openDepartmentId,
      period: PERIOD,
    }
    const runner = createClassificationRunner()

    // The PAYROLL shape: the caller already holds the transaction, the runner joins it, and
    // the argument is the DECISION-DATE (late) snapshot — exactly what a payroll run for a
    // period that ends on/after LATE_DATE would pass.
    const response = await withTransaction((_tx) => runner.runInTransaction(query, lateId, CTX))

    const { rows: runRows } = await ownerPool().query<{
      rule_set_id: string
      trigger_kind: string
      status: string
    }>(
      `SELECT rule_set_id, trigger_kind, status FROM classification_run WHERE id = $1`,
      [response.run_id],
    )
    expect(runRows[0]?.rule_set_id, 'the run row stamps the requested (decision-date) snapshot for provenance').toBe(
      lateId,
    )
    expect(runRows[0]?.trigger_kind).toBe('payroll_run')
    expect(runRows[0]?.status).toBe('complete')

    const { rows: dayRows } = await ownerPool().query<{
      entry_date: string
      rule_set_id: string
      rule_set_version: number
    }>(
      `SELECT to_char(entry_date, 'YYYY-MM-DD') AS entry_date, rule_set_id, rule_set_version
         FROM day_classification
        WHERE attendance_record_id = ANY($1::text[])
        ORDER BY entry_date`,
      [[earlyRecord.id, lateRecord.id]],
    )
    expect(dayRows).toHaveLength(2)
    const earlyDay = dayRows.find((row) => row.entry_date === EARLY_DATE)
    const lateDay = dayRows.find((row) => row.entry_date === LATE_DATE)
    expect(
      earlyDay?.rule_set_id,
      'a date before the later set’s effective_from resolves the EARLIER set, not the run’s requested snapshot (PD-351/PD-562)',
    ).toBe(early.id)
    expect(earlyDay?.rule_set_version).toBe(1)
    expect(
      lateDay?.rule_set_id,
      'a date on/after the later set’s effective_from resolves it',
    ).toBe(lateId)
    expect(lateDay?.rule_set_version).toBe(2)

    const { rows: traceRows } = await ownerPool().query<{
      subject_ref: { attendance_record_id: string }
      rule_set_id: string
      steps: Array<{ kind: string; label?: string; ruleId?: string }>
    }>(
      `SELECT subject_ref, rule_set_id, steps FROM resolution_trace
        WHERE subject_ref->>'attendance_record_id' = ANY($1::text[])`,
      [[earlyRecord.id, lateRecord.id]],
    )
    expect(traceRows).toHaveLength(2)
    const earlyTrace = traceRows.find((row) => row.subject_ref.attendance_record_id === earlyRecord.id)
    const lateTrace = traceRows.find((row) => row.subject_ref.attendance_record_id === lateRecord.id)
    const earlyOtStep = earlyTrace?.steps.find((step) => step.kind === 'rule' && step.label === 'ot_rule')
    const lateOtStep = lateTrace?.steps.find((step) => step.kind === 'rule' && step.label === 'ot_rule')
    expect(earlyOtStep?.ruleId, 'the earlier date’s own ot_rule won, not the later set’s').toBe('SNAP-OT')
    expect(lateOtStep?.ruleId, 'the later date’s own ot_rule won').toBe('ACT-OT')
  })

  it('rejects a call with no ambient transaction', async () => {
    const runner = createClassificationRunner()
    const query: RunClassificationQuery = {
      scope: 'department',
      ref: 'DEPT-P4-SNAPSHOT',
      period: PERIOD,
    }
    await expect(runner.runInTransaction(query, 'RS-ANY', CTX)).rejects.toThrow(
      /ambient transaction/,
    )
  })

  it('a later date-specific tie writes nothing for the whole subject, while the safe subject completes', async () => {
    await seedRuleTemplates()

    // A tie that matches ONLY on the later date — the earlier date resolves through the base rule.
    const dateTie = {
      all: [
        {
          attr: 'date_range' as const,
          op: 'between' as const,
          value: { from: LATE_DATE, to: null },
        },
      ],
    }
    const set = await seedDraftRuleSet({
      id: 'RS-P4-DATE-TIE',
      name: 'p4 date tie',
      version: 1,
      rules: [
        ...systemRules('TIE', '2.0000'),
        {
          id: 'RULE-TIE-OT-A',
          kind: 'ot_rule',
          targeting: dateTie,
          scopeLevel: SCOPE_LEVELS.period,
          priority: 0,
          templateId: templateId('ot_rule'),
          parameters: {
            enabled: true,
            basic_denominator: '1.0000',
            premium_denominator: '1.0000',
            basic_hourly: '3.0000',
            premium_flat_hourly: '3.0000',
          },
        },
        {
          id: 'RULE-TIE-OT-B',
          kind: 'ot_rule',
          targeting: dateTie,
          scopeLevel: SCOPE_LEVELS.period,
          priority: 0,
          templateId: templateId('ot_rule'),
          parameters: {
            enabled: true,
            basic_denominator: '1.0000',
            premium_denominator: '1.0000',
            basic_hourly: '4.0000',
            premium_flat_hourly: '4.0000',
          },
        },
      ],
    })
    await activateSeededRuleSet(set.id, { effectiveFrom: '2026-01-01' })

    const org = await seedOrgFixture()
    const lookups = await seedLookupsFixture({ commercialContractId: org.commercialContractId })
    const tied = await seedPersonFixture({ n: 1, nameAr: 'متعارض بتاريخ' })
    const safe = await seedPersonFixture({ n: 2, nameAr: 'عامل بلا تعارض' })
    const tiedContract = await seedContractFixture({
      n: 1,
      personId: tied.id,
      siteId: org.siteId,
      departmentId: org.openDepartmentId,
      jobTitleId: lookups.jobTitleIds[0],
      gradeId: lookups.gradeIds[0],
    })
    const safeContract = await seedContractFixture({
      n: 2,
      personId: safe.id,
      siteId: org.siteId,
      departmentId: org.openDepartmentId,
      jobTitleId: lookups.jobTitleIds[1],
      gradeId: lookups.gradeIds[1],
    })
    await seedRosterCoverFixture({
      contractIds: [tiedContract.id, safeContract.id],
      period: PERIOD,
      hours: 8,
    })

    // The tied subject has an EARLY resolvable date and a LATE tied date; the safe subject only
    // the early date. In entry-date order the tie is encountered AFTER a resolvable record.
    const tiedEarly = await seedAttendanceRecordFixture({
      employmentContractId: tiedContract.id,
      departmentId: org.openDepartmentId,
      entryDate: EARLY_DATE,
      payableSeconds: 8 * HOUR,
    })
    const tiedLate = await seedAttendanceRecordFixture({
      employmentContractId: tiedContract.id,
      departmentId: org.openDepartmentId,
      entryDate: LATE_DATE,
      payableSeconds: 8 * HOUR,
    })
    const safeEarly = await seedAttendanceRecordFixture({
      employmentContractId: safeContract.id,
      departmentId: org.openDepartmentId,
      entryDate: EARLY_DATE,
      payableSeconds: 8 * HOUR,
    })

    const query: RunClassificationQuery = {
      scope: 'department',
      ref: org.openDepartmentId,
      period: PERIOD,
    }
    const runner = createClassificationRunner()
    const { run_id } = await runner.run(query, CTX)

    // The tie halts the SUBJECT, never the run.
    const { rows: runRows } = await ownerPool().query<{
      status: string
      record_count: string
      halted_count: string
      halts: Array<Record<string, unknown>>
    }>(
      `SELECT status, record_count::text AS record_count, halted_count::text AS halted_count, halts
         FROM classification_run WHERE id = $1`,
      [run_id],
    )
    expect(runRows[0]?.status, 'a halt halts the subject, never the run').toBe('complete')
    expect(runRows[0]?.record_count, 'one count per selected record, never double-counted').toBe('3')
    expect(runRows[0]?.halted_count).toBe('1')
    const halt = (runRows[0]?.halts ?? []).find((row) => String(row.subject) === tied.id)
    expect(halt, 'the tied subject is the halted one').toBeDefined()
    expect(((halt?.rules as string[] | undefined) ?? []).toSorted()).toEqual(
      ['RULE-TIE-OT-A', 'RULE-TIE-OT-B'].toSorted(),
    )

    // NOTHING landed for the halted subject — its earlier, resolvable date included.
    const { rows: tiedDays } = await ownerPool().query<{ n: string }>(
      `SELECT count(*)::text AS n FROM day_classification WHERE person_id = $1`,
      [tied.id],
    )
    expect(tiedDays[0]?.n, 'the whole halted subject is write-free').toBe('0')
    const { rows: tiedTraces } = await ownerPool().query<{ n: string }>(
      `SELECT count(*)::text AS n FROM resolution_trace
        WHERE subject_ref->>'attendance_record_id' = ANY($1::text[])`,
      [[tiedEarly.id, tiedLate.id]],
    )
    expect(tiedTraces[0]?.n, 'no trace for either of the halted subject’s dates').toBe('0')

    // The unaffected subject still completes.
    const { rows: safeDays } = await ownerPool().query<{ n: string }>(
      `SELECT count(*)::text AS n FROM day_classification WHERE person_id = $1`,
      [safe.id],
    )
    expect(safeDays[0]?.n, 'the unaffected subject still classified').toBe('1')
    const { rows: safeTraces } = await ownerPool().query<{ n: string }>(
      `SELECT count(*)::text AS n FROM resolution_trace
        WHERE subject_ref->>'attendance_record_id' = $1`,
      [safeEarly.id],
    )
    expect(safeTraces[0]?.n, 'the unaffected subject still traced').toBe('1')
  })
})
