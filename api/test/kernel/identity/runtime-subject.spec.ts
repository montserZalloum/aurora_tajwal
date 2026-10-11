import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { otAuthorizationParameters, roundingParameters } from '@tajwal/contracts'
import { describe, expect, it } from 'vitest'
import {
  contractSubject,
  createContractCohortSource,
  recordSubject,
} from '../../../src/kernel/identity/index.js'
import {
  createOvertimeCoverageReader,
  createPayableService,
} from '../../../src/operations/attendance/index.js'
import { seedRuleTemplates, templateId } from '../../../db/seed/templates.js'
import {
  activateSeededRuleSet,
  condition,
  fixtureId,
  seedDraftRuleSet,
  target,
} from '../../fixtures/p0/index.js'
import {
  seedContractFixture,
  seedOrgFixture,
  seedPersonFixture,
  seedTagFixture,
} from '../../fixtures/p1/index.js'
import { JULY, dateOf, seedRosterCoverFixture } from '../../fixtures/p2/index.js'
import { seedAttendanceRecordFixture, withAttendanceSettings } from '../../fixtures/p3/index.js'
import { ownerPool } from '../../setup.js'

/**
 * Phase 0 of the attendance-policy work (24 Sep 2026): the runtime targeting subject.
 *
 * THE DEFECT THIS FILE PINS. Every operations and payroll resolution used to build its
 * `TargetingSubject` by hand, with no `commercial_contract` and `tags: []` (several without
 * `client` either), while the completeness check's cohort source projects all three. A rule
 * targeted at a commercial contract or a tag was therefore certified complete and then never
 * matched at run time — it silently lost to the next rule down the scope chain. The shared
 * builder (`kernel/identity`'s `contractSubject` / `recordSubject`) now serves every
 * contract- and record-grain resolution, from the same SQL as the cohort source.
 *
 * Four layers:
 *   1. the builder's vector — client, commercial contract (client's live one, or the work
 *      package's), dated tags, record placement, a billing lineage's named contract;
 *   2. parity with the cohort source on the period's first day — the check and the run
 *      agree by construction, and this is the falsifier if they ever part;
 *   3. two real callers where the scope chain decides a number — station D's rounding and
 *      the overtime reader's `ot_authorization` policy — each proven to pick a commercial-
 *      contract rule and a tag rule over the system floor;
 *   4. a source guard: no contract-grain resolution in `api/src` may hand-build a subject
 *      again (the listed exceptions resolve at site, department, person or entity grain,
 *      where there is no single contract to project).
 */

const ENTRY_DATE = dateOf(JULY, 6)
/** 7 h 40 min: exact to the minute, 8 h to the nearest hour, 7.5 h to the nearest half. */
const DEVICE_SECONDS = 7 * 3_600 + 40 * 60

async function secondCommercialContract(clientId: string, n: number, validFrom: string): Promise<string> {
  const id = fixtureId('CMCB', n)
  await ownerPool().query(
    `INSERT INTO commercial_contract
       (id, legal_entity_id, client_id, series_id, contract_number, valid_from, special_month_billing_face,
        billable_default, external_reverify_days, status, created_by)
     SELECT $1, legal_entity_id, $2, $1, $3, $4::date, 'value', true, 90, 'active', 'fixture'
       FROM client WHERE id = $2`,
    [id, clientId, `CMCB-${n}`, validFrom],
  )
  return id
}

describe('runtime targeting subject — the builder vector', () => {
  it('carries client, the client’s live commercial contract, placement and the contract/person facts', async () => {
    const org = await seedOrgFixture()
    const contract = await seedContractFixture()

    const subject = await contractSubject(ownerPool(), { employmentContractId: contract.id, date: ENTRY_DATE })

    expect(subject).toMatchObject({
      legal_entity: 'TAJWAL',
      client: org.clientId,
      commercial_contract: org.commercialContractId,
      site: org.siteId,
      department: org.openDepartmentId,
      attendance_type: contract.attendanceType,
      job_title: contract.jobTitleId,
      person_id: contract.personId,
      fingerprint_exempt: false,
      tags: [],
      date: ENTRY_DATE,
    })
  })

  it('a contract on a work package bills against the package’s commercial contract, not the client’s latest', async () => {
    const org = await seedOrgFixture()
    // A second, NEWER contract for the same client: the client-derived pick would be this one.
    await secondCommercialContract(org.clientId, 1, '2026-06-01')
    const contract = await seedContractFixture({ workPackageId: org.workPackageId })

    const subject = await contractSubject(ownerPool(), { employmentContractId: contract.id, date: ENTRY_DATE })
    expect(subject?.commercial_contract).toBe(org.commercialContractId)

    const unpackaged = await seedContractFixture({ n: 2 })
    const derived = await contractSubject(ownerPool(), { employmentContractId: unpackaged.id, date: ENTRY_DATE })
    expect(derived?.commercial_contract, 'no package: the client’s contract live on the date, newest first').toBe(
      fixtureId('CMCB', 1),
    )
  })

  it('tags are the contract’s and the person’s memberships live ON the date — never an expired or future one', async () => {
    const contract = await seedContractFixture()
    const nightTag = await seedTagFixture({ n: 1, code: 'NIGHT', subjectKind: 'contract', subjectRef: contract.id, validFrom: '2026-07-01' })
    const medicalTag = await seedTagFixture({
      n: 2,
      code: 'MEDICAL',
      appliesTo: ['person'],
      subjectKind: 'person',
      subjectRef: contract.personId,
      validFrom: '2026-01-01',
    })
    await seedTagFixture({
      n: 3,
      code: 'EXPIRED',
      subjectKind: 'contract',
      subjectRef: contract.id,
      validFrom: '2026-01-01',
      validTo: ENTRY_DATE,
    })
    await seedTagFixture({ n: 4, code: 'FUTURE', subjectKind: 'contract', subjectRef: contract.id, validFrom: '2026-07-07' })

    const subject = await contractSubject(ownerPool(), { employmentContractId: contract.id, date: ENTRY_DATE })
    expect(subject?.tags).toEqual([medicalTag.tagId, nightTag.tagId].toSorted())
  })

  it('a record resolves at its OWN placement — another client’s site means that client and that client’s contract', async () => {
    const contract = await seedContractFixture()
    const away = await seedOrgFixture({ n: 2 })
    const record = await seedAttendanceRecordFixture({
      employmentContractId: contract.id,
      siteId: away.siteId,
      departmentId: away.openDepartmentId,
      entryDate: ENTRY_DATE,
      deviceSeconds: DEVICE_SECONDS,
    })

    const subject = await recordSubject(ownerPool(), record.id)
    expect(subject).toMatchObject({
      site: away.siteId,
      department: away.openDepartmentId,
      client: away.clientId,
      commercial_contract: away.commercialContractId,
      person_id: contract.personId,
      date: ENTRY_DATE,
    })
  })

  it('a billing lineage’s named commercial contract wins and decides the client', async () => {
    const contract = await seedContractFixture()
    const other = await seedOrgFixture({ n: 2 })

    const subject = await contractSubject(ownerPool(), {
      employmentContractId: contract.id,
      date: ENTRY_DATE,
      commercialContractId: other.commercialContractId,
    })
    expect(subject?.commercial_contract).toBe(other.commercialContractId)
    expect(subject?.client).toBe(other.clientId)
  })

  it('agrees with the completeness check’s cohort source on the period’s first day (PRD §4.6)', async () => {
    const org = await seedOrgFixture()
    const person = await seedPersonFixture({ n: 7 })
    const contract = await seedContractFixture({ n: 7, personId: person.id, workPackageId: org.workPackageId })
    await seedTagFixture({ n: 1, code: 'NIGHT', subjectKind: 'contract', subjectRef: contract.id, validFrom: '2026-01-01' })

    const firstDay = dateOf(JULY, 1)
    const cohorts = await createContractCohortSource().enumerate(JULY)
    const cohort = cohorts.find((candidate) => candidate.person_id === person.id)
    const runtime = await contractSubject(ownerPool(), { employmentContractId: contract.id, date: firstDay })

    expect(cohort, 'the contract is live in July, so the check enumerates it').toBeDefined()
    expect(runtime).toEqual(cohort)
  })
})

describe('runtime targeting subject — callers where the scope chain decides a number', () => {
  it('a grade-id rule resolves against the contract grade_id', async () => {
    await seedRuleTemplates()
    const org = await seedOrgFixture()
    const contract = await seedContractFixture()
    const { rows: gradeRows } = await ownerPool().query<{ grade_id: string | null }>(
      'SELECT grade_id FROM employment_contract WHERE id = $1',
      [contract.id],
    )
    expect(gradeRows[0]?.grade_id).toBeTruthy()
    const gradeId = gradeRows[0]!.grade_id!
    const { id: ruleSetId, ruleIds } = await seedDraftRuleSet({
      rules: [
        {
          kind: 'rounding',
          targeting: target('legal_entity', 'eq', 'TAJWAL'),
          scopeLevel: 0,
          templateId: templateId('rounding'),
          parameters: roundingParameters.parse({ granularity: 'exact_minutes' }),
        },
        {
          kind: 'rounding',
          targeting: target('grade', 'eq', gradeId),
          priority: 1,
          scopeLevel: 0,
          templateId: templateId('rounding'),
          parameters: roundingParameters.parse({ granularity: 'nearest_hour' }),
        },
      ],
    })
    await activateSeededRuleSet(ruleSetId)
    await seedRosterCoverFixture({ contractIds: [contract.id], period: JULY })
    const record = await seedAttendanceRecordFixture({
      employmentContractId: contract.id,
      departmentId: org.openDepartmentId,
      entryDate: ENTRY_DATE,
      deviceSeconds: DEVICE_SECONDS,
    })

    const trace = await createPayableService().payable(record.id)
    expect(trace.rounding.rule_id).toBe(ruleIds[1])
    expect(trace.payable_seconds).toEqual({ seconds: 8 * 3_600 })
  })

  it('station D rounds by a commercial-contract rule over the system floor, and by a tag rule where one is carried', async () => {
    await seedRuleTemplates()
    const org = await seedOrgFixture()
    const contract = await seedContractFixture()
    const tagged = await seedContractFixture({ n: 2, orgN: 2 })
    const halfTag = await seedTagFixture({ n: 1, code: 'HALF', subjectKind: 'contract', subjectRef: tagged.id, validFrom: '2026-01-01' })
    const { id: ruleSetId, ruleIds } = await seedDraftRuleSet({
      rules: [
        {
          kind: 'rounding',
          targeting: target('legal_entity', 'eq', 'TAJWAL'),
          scopeLevel: 0,
          templateId: templateId('rounding'),
          parameters: roundingParameters.parse({ granularity: 'exact_minutes' }),
        },
        {
          kind: 'rounding',
          targeting: target('commercial_contract', 'eq', org.commercialContractId),
          scopeLevel: 2,
          templateId: templateId('rounding'),
          parameters: roundingParameters.parse({ granularity: 'nearest_hour' }),
        },
        {
          kind: 'rounding',
          targeting: { all: [condition('legal_entity', 'eq', 'TAJWAL'), condition('tag', 'has', halfTag.tagId)] },
          priority: 1,
          scopeLevel: 0,
          templateId: templateId('rounding'),
          parameters: roundingParameters.parse({ granularity: 'nearest_half' }),
        },
      ],
    })
    await activateSeededRuleSet(ruleSetId)
    await seedRosterCoverFixture({ contractIds: [contract.id], period: JULY })
    await seedRosterCoverFixture({ contractIds: [tagged.id], period: JULY })

    const onContract = await seedAttendanceRecordFixture({
      employmentContractId: contract.id,
      departmentId: org.openDepartmentId,
      entryDate: ENTRY_DATE,
      deviceSeconds: DEVICE_SECONDS,
    })
    const onTag = await seedAttendanceRecordFixture({
      employmentContractId: tagged.id,
      departmentId: fixtureId('DEPT', 2),
      entryDate: ENTRY_DATE,
      deviceSeconds: DEVICE_SECONDS,
    })
    expect(onContract.outOfRoster).toBe(false)
    expect(onTag.outOfRoster).toBe(false)

    const contractTrace = await createPayableService().payable(onContract.id)
    expect(contractTrace.rounding.rule_id, 'the commercial-contract rule wins (scope 2 > 0)').toBe(ruleIds[1])
    expect(contractTrace.payable_seconds).toEqual({ seconds: 8 * 3_600 })

    const tagTrace = await createPayableService().payable(onTag.id)
    expect(tagTrace.rounding.rule_id, 'the tag rule wins on priority at system scope').toBe(ruleIds[2])
    expect(tagTrace.payable_seconds).toEqual({ seconds: 7 * 3_600 + 30 * 60 })
  })

  it('the overtime reader resolves ot_authorization against the record’s full subject — a commercial-contract rule wins', async () => {
    await seedRuleTemplates()
    const org = await seedOrgFixture()
    const contract = await seedContractFixture()
    const { id: ruleSetId, ruleIds } = await seedDraftRuleSet({
      rules: [
        {
          kind: 'ot_authorization',
          targeting: target('legal_entity', 'eq', 'TAJWAL'),
          scopeLevel: 0,
          templateId: templateId('ot_authorization'),
          parameters: otAuthorizationParameters.parse({ mode: 'required' }),
        },
        {
          kind: 'ot_authorization',
          targeting: target('commercial_contract', 'eq', org.commercialContractId),
          scopeLevel: 2,
          templateId: templateId('ot_authorization'),
          parameters: otAuthorizationParameters.parse({ mode: 'not_required' }),
        },
      ],
    })
    await activateSeededRuleSet(ruleSetId)
    // PD-148: `legal_entity.ot_authorization_gate_from` survives truncation, and an earlier
    // file in the same worker can leave it after this entry date (run-appends-leave-and-
    // allowance-lines sets 2027-01-01) — the reader then answers `pre_gate_date` with no
    // rule. Pin the gate OFF for the case; the helper restores the pre-image.
    await withAttendanceSettings({ otAuthorizationGateFrom: null }, async () => {
      const entryDate = '2026-09-06'
      const record = await seedAttendanceRecordFixture({
        employmentContractId: contract.id,
        departmentId: org.openDepartmentId,
        entryDate,
        deviceSeconds: 10 * 3_600,
      })

      const resolved = await createOvertimeCoverageReader().resolvePolicy({
        attendance_record_id: record.id,
        person_id: contract.personId,
        employment_contract_id: contract.id,
        department_id: org.openDepartmentId,
        work_package_id: null,
        entry_date: entryDate,
        overtime_eligible: true,
        overtime: { seconds: 2 * 3_600 },
      })
      expect(resolved.rule_id).toBe(ruleIds[1])
      expect(resolved.policy).toBe('not_required')
    })
  })
})

describe('runtime targeting subject — no hand-built contract subjects in api/src', () => {
  /**
   * Resolutions whose subject is not a contract on a date, so there is nothing for the
   * shared builder to project: cleaning windows resolve per SITE before attribution, the
   * T-15 policy report per DEPARTMENT, SS allocation per PERSON across contracts, tax and
   * end-of-service per ENTITY. The two billing files keep a lineage-only fallback for a line
   * with no contract behind it (non-labour). The dry-run preview (PD-568) re-resolves
   * `queue_sla` per SITE for open queue items, the same subject the live queue writer
   * builds in `cleaning/parameters.ts`.
   */
  const ALLOWED = new Set([
    'operations/attendance/cleaning/parameters.ts',
    'operations/attendance/authorisation/policy-report.ts',
    'money/payroll/ss/allocation.ts',
    'money/payroll/tax/calculator.ts',
    'money/payroll/eos/service.ts',
    'money/billing/corrections/detector.ts',
    'money/billing/run/service.ts',
    'kernel/rules/dry-run/kind-preview.ts',
  ])
  const API_SRC = path.resolve(import.meta.dirname, '../../../src')

  async function sourceFiles(dir: string): Promise<string[]> {
    const entries = await readdir(dir, { withFileTypes: true })
    const nested = await Promise.all(
      entries.map((entry) => {
        const full = path.join(dir, entry.name)
        if (entry.isDirectory()) return sourceFiles(full)
        return Promise.resolve(entry.name.endsWith('.ts') ? [full] : [])
      }),
    )
    return nested.flat()
  }

  /** Comments document the old shape (`tags: []`) and must not read as using it. */
  function stripComments(source: string): string {
    return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
  }

  it('every `tags: []` subject literal is in a file resolving at a non-contract grain', async () => {
    const files = await sourceFiles(API_SRC)
    expect(files.length, 'anti-tautology: the scan found the source tree').toBeGreaterThan(100)
    const offenders: string[] = []
    for (const file of files) {
      const source = stripComments(await readFile(file, 'utf8'))
      if (/tags:\s*\[\]/.test(source)) {
        const relative = path.relative(API_SRC, file).split(path.sep).join('/')
        if (!ALLOWED.has(relative)) offenders.push(relative)
      }
    }
    expect(offenders).toEqual([])
  })
})
