import {
  RULE_KINDS,
  SCOPE_LEVELS,
  TARGETING_ATTRS,
  type RuleKind,
  type TargetingAttr,
  type TargetingSubject,
} from '@tajwal/contracts'
import { beforeEach, describe, expect, it } from 'vitest'
import { createContractCohortSource } from '../../../src/kernel/identity/index.js'
import {
  createCompletenessChecker,
  createTargetingCompiler,
} from '../../../src/kernel/rules/index.js'
import {
  condition,
  fixtureId,
  seedDraftRuleSet,
  seedTemplates,
  seedUser,
  target,
  type RuleSpec,
  type SeededTemplate,
} from '../../fixtures/p0/index.js'
import {
  ORG_VALID_FROM,
  seedContractFixture,
  seedLookupsFixture,
  seedOrgFixture,
  seedPersonFixture,
  seedTagFixture,
  witnessAtwil,
  witnessMashaqbeh,
  type LookupsFixture,
  type OrgFixture,
  type SeedContractOptions,
} from '../../fixtures/p1/index.js'
import { ownerPool } from '../../setup.js'

/**
 * Phase-1 exit gate, gate.md §2 — `gates/p1/contract-cohort-source.spec.ts`, PRD §4.6:
 * "the cohort set over the seeded population includes `person_id` in the vector, reduces
 * equivalence classes, and a person-scope rule for one witness is visible to the
 * completeness check for that person's cohort only".
 *
 * `ContractCohortSource` (phase-1 spec §2.6) REPLACES phase 0's `SeedCohortSource`. The
 * replacement is not plumbing. PRD §4.6 is explicit about what it is for:
 *
 *   > The cohort must be the resolver's own subject, not a convenient subset of it. v1.0
 *   > enumerated site × department × attendance_type × period — but §4.1's targeting also
 *   > ranges over contract_type, job_title, grade, nationality, tag, date_range, and §4.2
 *   > admits rules at scope_level = person, which are the HIGHEST scope and therefore
 *   > always win. A check blind to those attributes validates a winner that is not the
 *   > run-time winner.
 *
 * Third meeting §5.3 records what that cost: it stopped being a review note and became
 * «خطأً يدفع مالاً». A man swept into "everyone" by the narrow vector could be excluded by
 * name from the one rule that actually covered him, and the check would still certify the
 * set complete. Phase 0 answered this over `EMPLOYEES`, a flat array. Phase 1 answers it
 * over real `employment_contract` rows, where a person holds two of them (A2, A3), a rate
 * change leaves two rows on one post (A8), and a contract's liveness is a date range
 * rather than a status word.
 *
 * So the assertions below are, in order: the projection is COMPLETE (every attribute
 * §4.1 can target, `person_id` and `fingerprint_exempt` included); the reduction is by
 * the FULL vector (two rows that say the same thing are one cohort; one that says
 * something different is not); the window is the PERIOD (A2's May pair is in it and its
 * `status = 'ended'` label does not decide that); and a person-scope rule is visible for
 * that person's cohorts AND FOR NOBODY ELSE'S — because a check that reports the whole
 * site is as blind as one that reports nothing, only louder.
 *
 * Red until P1-T07 (`createContractCohortSource`), which throws
 * "P1-T07 has not run" today.
 *
 * A note for that implementer, because it is not discoverable from this file: spec §2.6
 * puts `commercial_contract_id` in the vector, and
 * `api/src/kernel/rules/completeness/additional-checks.ts` deliberately THROWS the moment
 * a cohort carries `commercial_contract` while `missing_correction_policy` is still
 * unimplemented ("loud rather than silent"). PRD §4.6 lists that assertion
 * (`PRD-INV-19`); phase 1 is where it stops being vacuous. Every test here that runs the
 * completeness check needs both halves.
 *
 * This spec builds its own population rather than reading `pnpm db:seed`'s, for the
 * reason `api/test/fixtures/p1/index.ts` gives in its header: the witnesses it needs are
 * corpus people the fixture module already knows how to build, and a spec that depends on
 * the global seed fails when somebody edits the seed for an unrelated reason.
 * `profiles-complete-on-real-population.spec.ts` is the gate row that runs over the
 * seeded population itself.
 */

/** Spec §2.6 works in 2026-05; every gate spec in both phases stays on the same period. */
const PERIOD = '2026-05'

/** The period's first day and its first EXCLUDED day — `[from, to)`, as everywhere else. */
const PERIOD_START = '2026-05-01'
const PERIOD_END = '2026-06-01'

/**
 * The day the twin rows split. A rate change is close + successor (A8, `[from, to)`), so
 * the two rows share zero days and BOTH of them are live inside May.
 */
const RATE_CHANGED_ON = '2026-05-15'

/** A contract that only starts on the 20th is still paid in May — «∩ period ≠ ∅». */
const STARTS_MID_PERIOD = '2026-05-20'

/** A corpus contract tag (seed-data `TAGS`): «شفت يعبر منتصف الليل — BR-5». */
const NIGHT_SHIFT_TAG = { code: 'NIGHT-SHIFT', nameAr: 'وردية ليلية' }

/**
 * Which `TargetingSubject` field each targetable attribute is projected onto — the
 * mirror of `kernel/rules/targeting/compiler.ts`'s `COLUMN` map, read from the cohort
 * side. It is a `Record` over the whole closed attribute set on purpose: the day someone
 * adds a targetable attribute, this file stops compiling until the projection test has an
 * answer for it, which is the only mechanism that keeps "projected on EVERY targetable
 * attribute" true a year from now.
 */
const SUBJECT_FIELD: Record<TargetingAttr, keyof TargetingSubject> = {
  legal_entity: 'legal_entity',
  client: 'client',
  commercial_contract: 'commercial_contract',
  site: 'site',
  department: 'department',
  contract_type: 'contract_type',
  attendance_type: 'attendance_type',
  job_title: 'job_title',
  grade: 'grade',
  nationality: 'nationality',
  fingerprint_exempt: 'fingerprint_exempt',
  tag: 'tags',
  date_range: 'date',
  person: 'person_id',
}

type World = {
  org: OrgFixture
  lookups: LookupsFixture
  /** A3 زيد المشاقبة — monthly in التعبئة, daily in الشافطة, both live on the same day. */
  witness: string
  /** «الشافطة» — the second department A3 brings, where the twins' third contract sits. */
  suctionDepartmentId: string
  /** A2 عتويل — two May contracts CLOSED at 2026-07-01 whose range still covers May. */
  atwil: string
  /** One person, THREE live contracts, TWO distinct vectors (the twin rows plus one). */
  twins: string
  /** `fingerprint_exempt = true`, and the only cohort carrying the night-shift tag. */
  exempt: string
  /** Closed exactly at the period start: `[…, 2026-05-01)` ∩ May = ∅. */
  endedBeforePeriod: string
  /** Hired on the 20th: in the period, invisible to a check that looks at day one only. */
  startsMidPeriod: string
  /** `status = 'archived'` with a contract that is otherwise perfectly live. */
  archived: string
  checkedBy: string
}

/**
 * The population every test enumerates. Nine people, thirteen contracts, every targetable
 * attribute represented at least once — small enough that a failing assertion names a
 * person a reader can find in this file, and shaped so that each edge the source has to
 * handle is held by a DIFFERENT person: a test that fails names the case.
 */
async function buildWorld(): Promise<World> {
  const org = await seedOrgFixture()
  const lookups = await seedLookupsFixture({ commercialContractId: org.commercialContractId })
  const mashaqbeh = await witnessMashaqbeh({ org, lookups })
  const atwil = await witnessAtwil({ org, lookups })

  // Everything the twin rows share. They differ ONLY in `pay_rate` and in their dates —
  // neither of which is a targeting attribute — so their vectors are identical and the
  // reduction has something real to collapse. The third contract differs in ONE attribute
  // (the department) and must therefore stay a cohort of its own.
  const twins = await seedPersonFixture({
    n: 21,
    nameAr: 'صاحب الصفّين المتطابقين',
    nationalityId: lookups.nationalityIds[0],
  })
  const twinPost: SeedContractOptions = {
    personId: twins.id,
    siteId: org.siteId,
    jobTitleId: lookups.jobTitleIds[0],
    gradeId: lookups.gradeIds[0],
    contractTypeId: lookups.contractTypeIds[0],
    workPackageId: org.workPackageId,
    attendanceType: 'يوميات',
    payRateKind: 'daily',
  }
  await seedContractFixture({
    ...twinPost,
    id: fixtureId('EMPC', 211),
    departmentId: org.openDepartmentId,
    effectiveFrom: ORG_VALID_FROM,
    effectiveTo: RATE_CHANGED_ON,
    payRate: '25.0000',
    status: 'ended',
  })
  await seedContractFixture({
    ...twinPost,
    id: fixtureId('EMPC', 212),
    departmentId: org.openDepartmentId,
    effectiveFrom: RATE_CHANGED_ON,
    payRate: '30.0000',
    supersedesContractId: fixtureId('EMPC', 211),
  })
  await seedContractFixture({
    ...twinPost,
    id: fixtureId('EMPC', 213),
    departmentId: mashaqbeh.suctionDepartmentId,
    effectiveFrom: ORG_VALID_FROM,
    payRate: '25.0000',
  })

  const exempt = await seedPersonFixture({
    n: 22,
    nameAr: 'المعفى من البصمة',
    nationalityId: lookups.nationalityIds[1],
    fingerprintExempt: true,
  })
  const exemptContract = await seedContractFixture({
    n: 22,
    personId: exempt.id,
    siteId: org.siteId,
    departmentId: org.openDepartmentId,
    jobTitleId: lookups.jobTitleIds[1],
    gradeId: lookups.gradeIds[1],
    contractTypeId: lookups.contractTypeIds[1],
    workPackageId: org.workPackageId,
    attendanceType: 'شفتات',
  })
  // Tagged on the CONTRACT, not on the man (PD-10, third meeting §5.4): a person with two
  // concurrent contracts is tagged differently on each, so `tag_membership(subject_kind =
  // contract)` is what the vector's tag set has to read.
  await seedTagFixture({
    n: 7,
    code: NIGHT_SHIFT_TAG.code,
    nameAr: NIGHT_SHIFT_TAG.nameAr,
    appliesTo: ['contract'],
    subjectKind: 'contract',
    subjectRef: exemptContract.id,
    validFrom: ORG_VALID_FROM,
  })

  const edge: SeedContractOptions = {
    siteId: org.siteId,
    departmentId: org.openDepartmentId,
    jobTitleId: lookups.jobTitleIds[0],
    gradeId: lookups.gradeIds[0],
    contractTypeId: lookups.contractTypeIds[0],
    workPackageId: org.workPackageId,
  }

  const endedBeforePeriod = await seedPersonFixture({
    n: 23,
    nameAr: 'من انتهى عقده قبل الشهر',
    nationalityId: lookups.nationalityIds[0],
  })
  await seedContractFixture({
    ...edge,
    n: 23,
    personId: endedBeforePeriod.id,
    effectiveFrom: ORG_VALID_FROM,
    effectiveTo: PERIOD_START,
    status: 'ended',
  })

  const startsMidPeriod = await seedPersonFixture({
    n: 24,
    nameAr: 'من باشر في العشرين',
    nationalityId: lookups.nationalityIds[0],
  })
  await seedContractFixture({
    ...edge,
    n: 24,
    personId: startsMidPeriod.id,
    effectiveFrom: STARTS_MID_PERIOD,
  })

  const archived = await seedPersonFixture({
    n: 25,
    nameAr: 'المؤرشف',
    nationalityId: lookups.nationalityIds[0],
  })
  await seedContractFixture({ ...edge, n: 25, personId: archived.id, effectiveFrom: ORG_VALID_FROM })
  // Archived AFTER the contract exists: the 0106 trigger refuses a contract for a DRAFT
  // person, so the draft half of §2.6's `person.status ∉ (draft, archived)` cannot even be
  // constructed here — `draft-person-guard.spec.ts` owns it. The archived half can.
  await ownerPool().query("UPDATE person SET status = 'archived' WHERE id = $1", [archived.id])

  const checker = await seedUser({ id: fixtureId('USERCHECKER', 1), login: 'completeness-runner' })

  return {
    org,
    lookups,
    witness: mashaqbeh.personId,
    suctionDepartmentId: mashaqbeh.suctionDepartmentId,
    atwil: atwil.personId,
    twins: twins.id,
    exempt: exempt.id,
    endedBeforePeriod: endedBeforePeriod.id,
    startsMidPeriod: startsMidPeriod.id,
    archived: archived.id,
    checkedBy: checker.id,
  }
}

/** The vectors under test. Enumerated inside each `it` so a red run names the assertion. */
async function enumerate(period = PERIOD): Promise<TargetingSubject[]> {
  return createContractCohortSource().enumerate(period)
}

/** Every cohort this person appears in — plural, because a person is not a cohort. */
function cohortsOf(cohorts: readonly TargetingSubject[], personId: string): TargetingSubject[] {
  return cohorts.filter((cohort) => cohort.person_id === personId)
}

/** How many live contracts the DATABASE holds for a person in the period — the source's input. */
async function liveContractCount(personId: string): Promise<number> {
  const { rows } = await ownerPool().query<{ count: string }>(
    `SELECT count(*)::text AS count
       FROM employment_contract
      WHERE person_id = $1
        AND effective_from < $2::date
        AND (effective_to IS NULL OR effective_to > $3::date)`,
    [personId, PERIOD_END, PERIOD_START],
  )
  return Number(rows[0]?.count ?? '0')
}

/**
 * One system-scope rule per kind, on the template defaults, EXCEPT the kinds a test wants
 * to be the only interesting thing in the report. Without it a report is a hundred
 * incidental gaps, and "the finding is scoped to one person" would pass by drowning
 * rather than by being true.
 *
 * The `legal_entity` value is read from the enumeration rather than written as 'TAJWAL':
 * whether the vector projects the entity's code or its id is P1-T07's business, and a
 * baseline that guessed wrong would report every cohort as a gap and hide the assertion.
 */
function baselineRules(
  templates: Map<RuleKind, SeededTemplate>,
  legalEntity: string,
  skip: readonly RuleKind[],
): RuleSpec[] {
  return RULE_KINDS.filter((kind) => !skip.includes(kind)).map((kind, index) => ({
    id: fixtureId('BASELINE', index + 1),
    kind,
    targeting: target('legal_entity', 'eq', legalEntity),
    scopeLevel: SCOPE_LEVELS.system,
    priority: 0,
    templateId: templates.get(kind)!.id,
    parameters: {},
  }))
}

describe('phase-1 gate · ContractCohortSource · the vector', () => {
  let world: World

  beforeEach(async () => {
    world = await buildWorld()
  })

  it('projects every attribute §4.1 can target, person_id and fingerprint_exempt included', async () => {
    // §5.3's remedy, verbatim: «يُوسَّع تعداد الفحص ليشمل كامل سمات الاستهداف — المسمى،
    // والدرجة، والجنسية، والوسم، ونوع العقد، ونطاق الشخص — لا الأربع الحالية». The four
    // current ones were site, department, attendance type and period. This asserts over
    // the CLOSED attribute set rather than over a list retyped here, so an attribute added
    // to targeting without being added to the projection fails this test rather than
    // silently narrowing the check the way v1.0's did.
    const cohorts = await enumerate()
    const missing: TargetingAttr[] = []
    for (const attr of TARGETING_ATTRS) {
      const field = SUBJECT_FIELD[attr]
      const carried = cohorts.some((cohort) => {
        const value = cohort[field]
        return Array.isArray(value) ? value.length > 0 : value !== undefined
      })
      if (!carried) missing.push(attr)
    }
    expect(
      missing,
      'a targeting attribute no cohort carries is a rule the completeness check cannot see',
    ).toEqual([])

    // The two the replacement exists for, named again so a partial regression is legible.
    expect(cohorts.every((cohort) => cohort.person_id !== undefined)).toBe(true)
    expect(cohorts.every((cohort) => typeof cohort.fingerprint_exempt === 'boolean')).toBe(true)
    expect(cohorts.every((cohort) => Array.isArray(cohort.tags))).toBe(true)
    // Order-independent: the same tag SET in a different order is the SAME cohort, which
    // is only true if the projection is canonical (`cohort-source.ts`'s `cohortKey`).
    expect(cohorts.every((cohort) => cohort.tags.every((tag) => typeof tag === 'string'))).toBe(true)
    for (const cohort of cohorts) {
      expect(cohort.tags, 'the tag set must be canonically ordered').toEqual([...cohort.tags].toSorted())
    }
    // One legal entity in this database (migration 0003) and one date: the period's.
    expect(new Set(cohorts.map((cohort) => cohort.legal_entity)).size).toBe(1)
    expect(cohorts.every((cohort) => cohort.date.startsWith(PERIOD))).toBe(true)
  })

  it('carries the contract tag as a targetable value, not merely a person attribute', async () => {
    // The tag is on the exempt man's CONTRACT. `tag has X` is how a rule reaches a shift
    // premium, so a vector whose tag set is empty makes every such rule invisible.
    const cohorts = await enumerate()
    const tagged = cohorts.filter((cohort) => cohort.tags.length > 0)

    expect(
      tagged.map((cohort) => cohort.person_id),
      'exactly the contract that holds the night-shift membership',
    ).toEqual([world.exempt])
    expect(
      [NIGHT_SHIFT_TAG.code, NIGHT_SHIFT_TAG.nameAr].some((token) =>
        tagged[0]?.tags.includes(token),
      ),
      'the tag reaches the vector by code or by name — either identifies the membership',
    ).toBe(true)
  })

  it('makes fingerprint_exempt targetable, not merely present (FR-EMP-11)', async () => {
    // v1.0 carried the column and stopped there. A column alone gives the category none of
    // its properties and is invisible to the completeness check (PRD §1257): the exempt
    // cohort's pay behaviour is a `fingerprint_exempt_policy` rule, and a rule can only
    // reach it if the flag is IN the vector the check enumerates. Asserted through the
    // compiler both halves of the engine share, not by reading the field back.
    const cohorts = await enumerate()
    const compiler = createTargetingCompiler()
    const exemptOnly = target('fingerprint_exempt', 'eq', true)

    const matched = cohorts.filter((cohort) => compiler.matches(exemptOnly, cohort))
    expect(new Set(matched.map((cohort) => cohort.person_id))).toEqual(new Set([world.exempt]))
    expect(matched.length, 'the exempt man holds one live contract').toBe(1)
  })
})

describe('phase-1 gate · ContractCohortSource · equivalence classes', () => {
  let world: World

  beforeEach(async () => {
    world = await buildWorld()
  })

  it('collapses two contracts with the identical vector and keeps a differing one apart', async () => {
    // The reason the interface exists at all (PRD §4.6): "Equivalence-class reduction
    // keeps this tractable: two contracts with the same targeting-attribute vector are ONE
    // cohort. Corpus scale ≈ 10³ classes." Without it the check is per-CONTRACT and a
    // 456-row shutdown mobilization multiplies the work by the number of rate changes
    // nobody made a rule about.
    //
    // The twins are the ordinary case, not a contrivance: a rate amendment closes the row
    // at 05-15 and opens its successor there (A8, `[from, to)`), so May holds two rows for
    // one post that say exactly the same thing about targeting and different things about
    // money. The third contract moves the man to another department for part of his week,
    // which is a DIFFERENT cohort and must survive as one — reduction by person, or by
    // site, would erase it and with it every departmental rule that ever applies to him.
    const cohorts = await enumerate()
    expect(
      await liveContractCount(world.twins),
      'three live contracts in May, or the reduction has nothing to reduce',
    ).toBe(3)

    const his = cohortsOf(cohorts, world.twins)
    expect(his, 'three contracts, two distinct vectors').toHaveLength(2)
    expect(
      his.map((cohort) => cohort.department).toSorted(),
      'the twins collapse into التعبئة; the الشافطة row is its own cohort',
    ).toEqual([world.org.openDepartmentId, world.suctionDepartmentId].toSorted())

    // …and the collapsed class is not a shortened vector: it still carries everything the
    // two rows agreed on, which is what the resolver will be asked about.
    const collapsed = his.find((cohort) => cohort.department === world.org.openDepartmentId)
    expect(collapsed?.person_id).toBe(world.twins)
    expect(collapsed?.site).toBe(world.org.siteId)
    expect(collapsed?.attendance_type).toBe('يوميات')
    expect(collapsed?.job_title).toBe(world.lookups.jobTitleIds[0])
    expect(collapsed?.grade).toBe(world.lookups.gradeIds[0])
  })

  it('keeps person_id in the vector, so two people are never one cohort', async () => {
    // The reduction is by the FULL vector, and `person_id` is in it (PRD §4.6: "person_id
    // is included because person-scope rules exist and outrank all others"). Reducing on
    // the organisational attributes alone would fold the whole department into one class
    // and no person-scope rule would ever be enumerated again — v1.0's defect, restored.
    const cohorts = await enumerate()
    const people = new Set(cohorts.map((cohort) => cohort.person_id))

    for (const person of [world.twins, world.witness, world.exempt]) {
      expect(people.has(person), `${person} must be enumerable by name`).toBe(true)
    }
    expect(
      cohorts.length,
      'as many cohorts as the population has distinct vectors, never fewer than its people',
    ).toBeGreaterThanOrEqual(people.size)
  })
})

describe('phase-1 gate · ContractCohortSource · the period window', () => {
  let world: World

  beforeEach(async () => {
    world = await buildWorld()
  })

  it('enumerates a contract whose range meets the period, whatever its status word says', async () => {
    // §2.6: `WHERE contract live ∩ period ≠ ∅`. عتويل's two May contracts carry
    // `status = 'ended'` because they were CLOSED at 2026-07-01 — and they are the rows
    // that pay him in May. A source that filtered on the lifecycle word instead of the
    // date range would drop both, and عتويل would be missing from the check entirely: no
    // gap, no ambiguity, no rule of any kind verified for a man who is being paid twice.
    const cohorts = await enumerate()

    expect(await liveContractCount(world.atwil), 'the May pair, both live in May').toBe(2)
    expect(
      cohortsOf(cohorts, world.atwil),
      'two live contracts at two different titles are two cohorts',
    ).toHaveLength(2)

    // The other side of the same window: the July successors do not exist in May.
    const titles = new Set(cohortsOf(cohorts, world.atwil).map((cohort) => cohort.job_title))
    expect(titles).toEqual(new Set(world.lookups.jobTitleIds))
  })

  it('includes a contract that only starts mid-period and excludes one that ended at its start', async () => {
    // «∩ period ≠ ∅» is an intersection with the MONTH, not a look at its first day. A man
    // hired on the 20th is paid for eleven days in this period, and every rule that decides
    // that pay has to be checked for him now — not next month, when the money has moved.
    //
    // Its mirror: `[…, 2026-05-01)` ends at the instant May begins, so it intersects
    // nothing. Half-open dates are the whole schema's convention (CONVENTIONS §3); a
    // closed upper bound here would enumerate a cohort with no contract behind it and
    // report gaps nobody can fix.
    const cohorts = await enumerate()

    expect(
      cohortsOf(cohorts, world.startsMidPeriod),
      'hired on the 20th, paid in May, therefore checked for May',
    ).toHaveLength(1)
    expect(
      cohortsOf(cohorts, world.endedBeforePeriod),
      'a contract that ended as May opened has no May cohort',
    ).toEqual([])

    // And the window moves with the period rather than being pinned to one month.
    const june = await enumerate('2026-06')
    expect(cohortsOf(june, world.startsMidPeriod), 'still live in June').toHaveLength(1)
    expect(cohortsOf(june, world.atwil), 'the May pair runs to 2026-07-01').toHaveLength(2)
    expect(june.every((cohort) => cohort.date.startsWith('2026-06'))).toBe(true)
  })

  it('leaves an archived person out of the population', async () => {
    // §2.6: `person.status ∉ (draft, archived)`. An archived man is a file kept for the
    // record (INV-10 — nothing is deleted), not a payroll line: enumerating him produces
    // gap findings for a person nobody can fix, and the report that matters gets read past.
    const cohorts = await enumerate()

    expect(await liveContractCount(world.archived), 'his contract is otherwise perfectly live').toBe(1)
    expect(cohortsOf(cohorts, world.archived)).toEqual([])
  })
})

describe('phase-1 gate · ContractCohortSource · a person-scope rule, for that person only', () => {
  let world: World

  beforeEach(async () => {
    world = await buildWorld()
  })

  it('reports the excluded witness — for both of his cohorts, and for nobody else', async () => {
    // The gate row's third clause, and the one third meeting §4.2 made unavoidable: the
    // rule editor accepts person include/exclude because the client needs it — a supervisor
    // who appears at every site and gets swept up by the site targeting, an individually
    // agreed rate. Here the ONLY `rounding` rule in the set excludes زيد المشاقبة by name.
    // He is then covered by nothing, and person scope is the highest scope there is, so at
    // run time his payroll line halts. A check blind to person scope sees a rule that
    // matches the whole population and signs the set off.
    //
    // He is A3: monthly in التعبئة and daily in الشافطة, simultaneously. So the finding is
    // TWO rows, one per cohort — a check that reported him once would have left one of his
    // two contracts unverified, which is the same blindness one level down.
    const cohorts = await enumerate()
    const his = cohortsOf(cohorts, world.witness)
    expect(his, 'A3 holds two live contracts with different vectors').toHaveLength(2)

    const templates = await seedTemplates()
    const legalEntity = cohorts[0]?.legal_entity ?? ''
    const setId = fixtureId('SETPERSONGAP', 1)
    const roundingRule = fixtureId('RULEROUNDEXCEPT', 1)
    await seedDraftRuleSet({
      id: setId,
      name: 'one witness excluded from the only rounding rule',
      rules: [
        ...baselineRules(templates, legalEntity, ['rounding']),
        {
          id: roundingRule,
          kind: 'rounding',
          targeting: { all: [condition('person', 'not_in', [world.witness])] },
          scopeLevel: SCOPE_LEVELS.person,
          templateId: templates.get('rounding')!.id,
          parameters: {},
        },
      ],
    })

    const checker = createCompletenessChecker({ cohorts: createContractCohortSource() })
    const report = await checker.check(setId, PERIOD, world.checkedBy)

    // A check over zero cohorts passes trivially, which is exactly how a completeness check
    // quietly stops being one (third meeting §5.3).
    expect(report.cohortCount, 'a check over zero cohorts proves nothing').toBe(cohorts.length)

    const gaps = report.rows.filter((row) => row.code === 'gap' && row.kind === 'rounding')
    expect(
      new Set(gaps.map((row) => row.cohort.person_id)),
      'the man the rule excludes, and only him',
    ).toEqual(new Set([world.witness]))
    expect(gaps, 'one finding per cohort of his, not one per person').toHaveLength(his.length)
    expect(gaps.every((row) => row.severity === 'error')).toBe(true)
    expect(gaps.every((row) => row.rules.length === 0), 'a gap has no rule by definition').toBe(true)
    // Both of his cohorts, named by the attribute that distinguishes them: the report has
    // to say WHICH contract of his is uncovered, or the fix is a guess.
    expect(new Set(gaps.map((row) => row.cohort.department))).toEqual(
      new Set(his.map((cohort) => cohort.department)),
    )

    // Everyone else resolves the rule cleanly. If the check reported the site, or the
    // whole population, it would have generalised one exclusion into a policy — as blind
    // as reporting nothing, only louder.
    for (const person of [world.twins, world.exempt, world.atwil, world.startsMidPeriod]) {
      expect(
        report.rows.filter((row) => row.cohort.person_id === person),
        `nothing is wrong for ${person}`,
      ).toEqual([])
    }
  })

  it('shows a rule written for one cohort of a two-contract person, not for the other', async () => {
    // The half that only exists once contracts are real (A3). A person-scope rule narrowed
    // by department reaches ONE of زيد's two contracts. The vector is what makes that
    // expressible: reduce person_id out and the rule matches nothing the check enumerates;
    // reduce department out and it matches both, and the monthly contract inherits a
    // decision that was made about the daily one.
    const cohorts = await enumerate()
    const his = cohortsOf(cohorts, world.witness)
    const [first] = his
    expect(first?.department, 'A3 works in two departments of one site').toBeDefined()

    const compiler = createTargetingCompiler()
    const onlyOneContract = {
      all: [
        condition('person', 'in', [world.witness]),
        condition('department', 'eq', first?.department ?? ''),
      ],
    }

    const matched = cohorts.filter((cohort) => compiler.matches(onlyOneContract, cohort))
    expect(matched, 'exactly one of his two cohorts').toHaveLength(1)
    expect(matched[0]?.person_id).toBe(world.witness)
    expect(matched[0]?.department).toBe(first?.department)
  })
})
