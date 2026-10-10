import { SCOPE_LEVELS, type BillingClassificationRow } from '@tajwal/contracts'
import { describe, expect, it } from 'vitest'
import { seedRuleTemplates, templateId } from '../../../db/seed/templates.js'
import { createLinePricer, createRateResolver } from '../../../src/money/billing/index.js'
import {
  activateSeededRuleSet,
  seedDraftRuleSet,
  target,
} from '../../fixtures/p0/index.js'
import {
  seedAttendanceDays,
  seedDayClassificationRows,
  seedEngineSubject,
  type EngineSubject,
} from '../../fixtures/p7/engine-world.js'
import { ownerPool } from '../../setup.js'

const HOUR = 3600

type BucketInput = {
  regularSeconds?: number
  overtimeSeconds?: number
  overtimeHolidaySeconds?: number
  heldOvertimeSeconds?: number
  rosterDayKind?: 'work' | 'rest' | 'public_holiday' | 'unassigned'
  holidaySeconds?: number
  restDaySeconds?: number
  ruleSetId?: string
  ruleSetVersion?: number
  classificationSource?: 'roster_comparison' | 'checkout_threshold' | 'calendar'
}

async function seedClassification(
  subject: EngineSubject,
  n: number,
  date: string,
  input: BucketInput,
): Promise<{ classification: BillingClassificationRow; attendanceRecordId: string }> {
  const regularSeconds = input.regularSeconds ?? 0
  const overtimeSeconds = input.overtimeSeconds ?? 0
  const overtimeHolidaySeconds = input.overtimeHolidaySeconds ?? 0
  const heldOvertimeSeconds = input.heldOvertimeSeconds ?? 0
  const holidaySeconds = input.holidaySeconds ?? 0
  const restDaySeconds = input.restDaySeconds ?? 0
  const actualSeconds =
    regularSeconds + overtimeSeconds + overtimeHolidaySeconds + heldOvertimeSeconds
  const [record] = await seedAttendanceDays({
    contract: subject.contract,
    days: [{ date, payableSeconds: actualSeconds }],
  })
  if (!record) throw new Error('line-pricer fixture did not seed an attendance record')

  const ruleSet =
    input.ruleSetId === undefined
      ? await seedDraftRuleSet({ id: `RS-P7T05-LINE-${n}` })
      : { id: input.ruleSetId }
  await ownerPool().query(
    `INSERT INTO classification_run
       (id, scope_kind, scope_ref, period, trigger_kind, status, rule_set_id, finished_at)
     VALUES ('RUN-P7T04A', 'contract', $1, $2, 'manual', 'complete', $3, now())
     ON CONFLICT (id) DO NOTHING`,
    [subject.contract.id, date.slice(0, 7), ruleSet.id],
  )
  await seedDayClassificationRows([
    {
      id: `DC-P7T05-LINE-${n}`,
      attendanceRecordId: record.id,
      employmentContractId: subject.contract.id,
      personId: subject.person.id,
      entryDate: date,
      rosterSeconds: actualSeconds,
      rosterDayKind: input.rosterDayKind ?? 'work',
      basicSeconds: regularSeconds,
      overtimeSeconds: overtimeSeconds + heldOvertimeSeconds,
      restDaySeconds,
      holidaySeconds,
      authorisedOvertimeSeconds: overtimeSeconds,
      unauthorisedOvertimeSeconds: heldOvertimeSeconds,
      classificationSource: input.classificationSource ?? 'roster_comparison',
      ruleSetId: ruleSet.id,
      ruleSetVersion: input.ruleSetVersion ?? 1,
    },
  ])

  return {
    attendanceRecordId: record.id,
    classification: {
      id: `BC-P7T05-LINE-${n}`,
      legal_entity_id: subject.org.legalEntityId,
      attendance_record_id: record.id,
      employment_contract_id: subject.contract.id,
      person_id: subject.person.id,
      entry_date: date,
      source_code: input.classificationSource ?? 'roster_comparison',
      face: 'billing',
      actual_seconds: actualSeconds,
      regular_seconds: regularSeconds,
      overtime_seconds: overtimeSeconds,
      overtime_holiday_seconds: overtimeHolidaySeconds,
      held_overtime_seconds: heldOvertimeSeconds,
      rule_set_id: ruleSet.id,
      rule_set_version: input.ruleSetVersion ?? 1,
      trace_id: null,
      superseded_at: null,
      computed_at: `${date}T20:00:00+03:00`,
    },
  }
}

function contextOf(subject: EngineSubject) {
  return {
    commercialContractId: subject.org.commercialContractId,
    personId: subject.person.id,
    employmentContractId: subject.contract.id,
    billingTitleId: subject.lookups.billingTitleId,
    gradeId: subject.lookups.gradeIds[0]!,
    workPackageId: subject.org.workPackageId,
    departmentId: subject.org.openDepartmentId,
    periodOfWork: '2026-08',
    priceListId: null,
    billingTitleOverrideId: null,
    billingTitleOverrideReason: null,
  }
}

function rateInputOf(
  subject: EngineSubject,
  options: {
    workDate?: string
    departmentId?: string | null
    personId?: string | null
    priceListId?: string | null
    nonLaborItemId?: string | null
    hourClass?: 'regular' | 'overtime' | 'overtime_holiday' | 'rest_pay' | 'holiday_unworked'
  } = {},
) {
  return {
    commercialContractId: subject.org.commercialContractId,
    priceListId: options.priceListId ?? null,
    departmentId:
      options.departmentId === undefined ? subject.org.openDepartmentId : options.departmentId,
    personId: options.personId === undefined ? subject.person.id : options.personId,
    billingTitleId: subject.lookups.billingTitleId,
    gradeId: subject.lookups.gradeIds[2]!,
    hourClass: options.hourClass ?? 'regular',
    workDate: options.workDate ?? '2026-07-20',
    ...(options.nonLaborItemId === undefined ? {} : { nonLaborItemId: options.nonLaborItemId }),
  }
}

async function insertPriceListVersion(options: {
  id: string
  legalEntityId: string
  commercialContractId: string
  seriesId?: string
  code: string
  validFrom: string
  validTo?: string | null
  status?: 'active' | 'superseded' | 'draft'
}): Promise<void> {
  await ownerPool().query(
    `INSERT INTO price_list
       (id, series_id, legal_entity_id, commercial_contract_id, name_ar, valid_from, valid_to, status, created_by)
     VALUES ($1, $8, $2, $3, $4, $5::date, $6::date, $7, 'p7-t05-line-pricer')`,
    [
      options.id,
      options.legalEntityId,
      options.commercialContractId,
      options.code,
      options.validFrom,
      options.validTo ?? null,
      options.status ?? 'active',
      options.seriesId ?? options.code,
    ],
  )
}

async function insertPriceListItem(options: {
  id: string
  priceListId: string
  billingTitleId: string
  gradeId: string
  hourClass?: string
  unitRate: string
}): Promise<void> {
  await ownerPool().query(
    `INSERT INTO price_list_item
       (id, price_list_id, billing_title_id, grade_id, hour_class, unit_rate, uom)
     VALUES ($1, $2, $3, $4, $5, $6::numeric, 'hour')`,
    [
      options.id,
      options.priceListId,
      options.billingTitleId,
      options.gradeId,
      options.hourClass ?? 'regular',
      options.unitRate,
    ],
  )
}

async function seedHolidayRecognition(options: {
  subject: EngineSubject
  date: string
  billingTreatment: 'as_worked' | 'as_holiday' | 'not_billed'
}): Promise<string> {
  const calendarId = `HC-P7T05-${options.subject.org.legalEntityId.slice(-6)}`
  const existingCalendar = await ownerPool().query<{ id: string }>(
    `SELECT id
       FROM holiday_calendar
      WHERE legal_entity_id = $1
        AND year = $2`,
    [options.subject.org.legalEntityId, Number(options.date.slice(0, 4))],
  )
  const resolvedCalendarId = existingCalendar.rows[0]?.id ?? calendarId
  if (existingCalendar.rows[0] === undefined) {
    await ownerPool().query(
      `INSERT INTO holiday_calendar (id, legal_entity_id, year, created_by)
       VALUES ($1, $2, $3, 'p7-t05-line-pricer')`,
      [calendarId, options.subject.org.legalEntityId, Number(options.date.slice(0, 4))],
    )
  }

  const holidayId = `HOL-P7T05-${options.date}`
  await ownerPool().query(
    `INSERT INTO holiday (id, calendar_id, date, name_ar, created_by)
     VALUES ($1, $2, $3::date, 'P7 T05 fixture', 'p7-t05-line-pricer')
     ON CONFLICT (calendar_id, date) DO NOTHING`,
    [holidayId, resolvedCalendarId, options.date],
  )
  const holiday = await ownerPool().query<{ id: string }>(
    `SELECT id FROM holiday WHERE calendar_id = $1 AND date = $2::date`,
    [resolvedCalendarId, options.date],
  )
  const resolvedHolidayId = holiday.rows[0]?.id
  if (!resolvedHolidayId) throw new Error('line-pricer fixture did not seed a holiday')
  await ownerPool().query(
    `INSERT INTO client_holiday_recognition
       (commercial_contract_id, holiday_id, recognised, billing_treatment, created_by)
     VALUES ($1, $2, $3, $4, 'p7-t05-line-pricer')
     ON CONFLICT (commercial_contract_id, holiday_id)
     DO UPDATE SET recognised = EXCLUDED.recognised,
                   billing_treatment = EXCLUDED.billing_treatment`,
    [
      options.subject.org.commercialContractId,
      resolvedHolidayId,
      options.billingTreatment !== 'not_billed',
      options.billingTreatment,
    ],
  )
  return resolvedHolidayId
}

describe('P7-T05 · billing line pricer delta', () => {
  it('writes NULL quantity for hour lines while retaining quantity_seconds', async () => {
    const subject = await seedEngineSubject({ n: 31, billingRate: '2.5000' })
    const { classification } = await seedClassification(subject, 31, '2026-08-01', {
      regularSeconds: 2 * HOUR,
    })

    const [line] = await createLinePricer().price(classification, contextOf(subject))
    expect(line).toMatchObject({
      uom: 'hour',
      quantity_seconds: 2 * HOUR,
      quantity: null,
    })
  })

  it('rejects both conflicting treatments that would share one price key', async () => {
    const notBilledSubject = await seedEngineSubject({ n: 32, billingRate: '2.5000' })
    const date = '2026-08-04'
    await seedHolidayRecognition({
      subject: notBilledSubject,
      date,
      billingTreatment: 'not_billed',
    })
    const notBilled = await seedClassification(notBilledSubject, 32, date, {
      overtimeHolidaySeconds: 2 * HOUR,
      holidaySeconds: HOUR,
      restDaySeconds: HOUR,
      rosterDayKind: 'rest',
    })
    await expect(createLinePricer().price(notBilled.classification, contextOf(notBilledSubject)))
      .rejects.toThrow(
        new RegExp(`attendance_record ${notBilled.attendanceRecordId}.*not_billed.*billable`),
      )

    const unassignedSubject = await seedEngineSubject({ n: 33, billingRate: '2.5000' })
    const unassigned = await seedClassification(unassignedSubject, 33, '2026-08-05', {
      overtimeHolidaySeconds: 2 * HOUR,
      restDaySeconds: HOUR,
      rosterDayKind: 'unassigned',
    })
    await expect(createLinePricer().price(unassigned.classification, contextOf(unassignedSubject)))
      .rejects.toThrow(
        new RegExp(`attendance_record ${unassigned.attendanceRecordId}.*roster_unassigned.*none`),
      )
  })

  it('coalesces held overtime with priced overtime when both resolve no_rate', async () => {
    const subject = await seedEngineSubject({ n: 34, billingRate: null })
    const { classification } = await seedClassification(subject, 34, '2026-08-06', {
      overtimeSeconds: HOUR,
      heldOvertimeSeconds: HOUR / 2,
    })

    const drafts = await createLinePricer().price(classification, contextOf(subject))
    expect(drafts).toHaveLength(1)
    expect(drafts[0]).toMatchObject({
      hour_class: 'overtime',
      quantity_seconds: HOUR + HOUR / 2,
      quantity: null,
      status: 'held',
      hold_reason: 'no_rate',
      billable: false,
      rate_source: 'none',
      unit_rate: null,
      exact_amount: null,
      amount: null,
    })
    expect(
      drafts[0]?.trace_steps.some((step) => step.label.includes('held_overtime_seconds')),
    ).toBe(true)
  })

  it('forces overtime_holiday for a source weekday even when client recognition says as_worked', async () => {
    const subject = await seedEngineSubject({ n: 35, billingRate: '2.5000' })
    await ownerPool().query(
      `UPDATE commercial_contract
          SET billing_class_multipliers = '{"overtime_holiday":"1.5000"}'::jsonb
        WHERE id = $1`,
      [subject.org.commercialContractId],
    )
    const date = '2026-08-03'
    await seedHolidayRecognition({ subject, date, billingTreatment: 'as_worked' })
    await seedRuleTemplates()
    const rules = await seedDraftRuleSet({
      id: 'RS-P7T05-SOURCE-35',
      rules: [
        {
          id: 'RULE-P7T05-SOURCE-35',
          kind: 'classification_source',
          targeting: target(
            'commercial_contract',
            'eq',
            subject.org.commercialContractId,
          ),
          scopeLevel: SCOPE_LEVELS.commercial_contract,
          templateId: templateId('classification_source'),
          parameters: {
            enabled: true,
            source: 'calendar',
            weekday_as_holiday: [1],
            date_overrides: [],
          },
        },
      ],
    })
    await activateSeededRuleSet(rules.id, { effectiveFrom: '2026-01-01' })
    const { classification } = await seedClassification(subject, 35, date, {
      overtimeHolidaySeconds: HOUR,
      holidaySeconds: HOUR,
      rosterDayKind: 'public_holiday',
      ruleSetId: rules.id,
    })

    const [line] = await createLinePricer().price(classification, contextOf(subject))
    expect(line?.hour_class).toBe('overtime_holiday')
    expect(line?.billable).toBe(true)
    expect(
      line?.trace_steps.some(
        (step) => step.label === 'classification source holiday class' && step.value === 'overtime_holiday',
      ),
    ).toBe(true)
  })

  it('resolves the contract pointer through the dated list lineage', async () => {
    const subject = await seedEngineSubject({ n: 36 })
    const versionOneId = subject.lookups.priceListId
    const seriesId = (
      await ownerPool().query<{ series_id: string }>(
        'SELECT series_id FROM price_list WHERE id = $1',
        [versionOneId],
      )
    ).rows[0]?.series_id
    if (!seriesId) throw new Error('line-pricer fixture did not find the contract list series')

    await ownerPool().query(
      `UPDATE price_list
          SET valid_to = '2026-07-15'::date, status = 'superseded'
        WHERE id = $1`,
      [versionOneId],
    )
    const versionTwoId = 'PL-P7T05-LINE-36-V2'
    await insertPriceListVersion({
      id: versionTwoId,
      legalEntityId: subject.org.legalEntityId,
      commercialContractId: subject.org.commercialContractId,
      code: 'قائمة سنوية',
      seriesId,
      validFrom: '2026-07-15',
    })
    await insertPriceListItem({
      id: 'PLIT-P7T05-LINE-36-V2',
      priceListId: versionTwoId,
      billingTitleId: subject.lookups.billingTitleId,
      gradeId: subject.lookups.gradeIds[2]!,
      unitRate: '6.2500',
    })

    const pointer = await ownerPool().query<{ price_list_id: string }>(
      'SELECT price_list_id FROM commercial_contract WHERE id = $1',
      [subject.org.commercialContractId],
    )
    expect(pointer.rows[0]?.price_list_id).toBe(versionOneId)

    const resolver = createRateResolver()
    const beforeChange = await resolver.resolve(
      rateInputOf(subject, { workDate: '2026-07-10', personId: null, departmentId: null }),
    )
    const afterChange = await resolver.resolve(
      rateInputOf(subject, { workDate: '2026-07-20', personId: null, departmentId: null }),
    )
    expect(beforeChange).toMatchObject({ rate_source: 'price_list', unit_rate: '2.5000' })
    expect(afterChange).toMatchObject({ rate_source: 'price_list', unit_rate: '6.2500' })
  })

  it('resolves a department pointer through its current lineage version', async () => {
    const subject = await seedEngineSubject({ n: 37 })
    const code = 'DEPT-P7T05-LINE-37'
    const versionOneId = 'PL-P7T05-DEPT-37-V1'
    const versionTwoId = 'PL-P7T05-DEPT-37-V2'
    await insertPriceListVersion({
      id: versionOneId,
      legalEntityId: subject.org.legalEntityId,
      commercialContractId: subject.org.commercialContractId,
      code,
      validFrom: '2026-01-01',
      validTo: '2026-07-15',
      status: 'superseded',
    })
    await insertPriceListVersion({
      id: versionTwoId,
      legalEntityId: subject.org.legalEntityId,
      commercialContractId: subject.org.commercialContractId,
      code,
      validFrom: '2026-07-15',
    })
    await insertPriceListItem({
      id: 'PLIT-P7T05-DEPT-37-V2',
      priceListId: versionTwoId,
      billingTitleId: subject.lookups.billingTitleId,
      gradeId: subject.lookups.gradeIds[2]!,
      unitRate: '8.7500',
    })
    await ownerPool().query(
      'UPDATE department SET price_list_override_id = $2 WHERE id = $1',
      [subject.org.openDepartmentId, versionOneId],
    )

    const resolved = await createRateResolver().resolve(rateInputOf(subject, { personId: null }))
    expect(resolved).toMatchObject({
      rate_source: 'department',
      unit_rate: '8.7500',
      price_list_item_id: 'PLIT-P7T05-DEPT-37-V2',
    })
  })

  it('halts when two versions of one lineage are in force', async () => {
    const subject = await seedEngineSubject({ n: 38 })
    const versionOneId = subject.lookups.priceListId
    const code = (
      await ownerPool().query<{ series_id: string }>('SELECT series_id FROM price_list WHERE id = $1', [
        versionOneId,
      ])
    ).rows[0]?.series_id
    if (!code) throw new Error('line-pricer fixture did not find the ambiguous list series')
    const versionTwoId = 'PL-P7T05-LINE-38-V2'
    await insertPriceListVersion({
      id: versionTwoId,
      legalEntityId: subject.org.legalEntityId,
      commercialContractId: subject.org.commercialContractId,
      code,
      seriesId: code,
      validFrom: '2026-07-01',
    })

    await expect(
      createRateResolver().resolve(
        rateInputOf(subject, { personId: null, departmentId: null, workDate: '2026-07-10' }),
      ),
    ).rejects.toMatchObject({
      code: 'AmbiguousRuleResolution',
      details: { rules: expect.arrayContaining([versionOneId, versionTwoId]) },
    })
  })

  it('prices a dated non-labor item even after it is retired', async () => {
    const subject = await seedEngineSubject({ n: 39 })
    const itemId = 'NLI-P7T05-39-V1'
    const itemSeriesId = 'NLIS-P7T05-39'
    await ownerPool().query(
      `INSERT INTO non_labor_item_series (id, legal_entity_id, commercial_contract_id)
       VALUES ($1, $2, $3)`,
      [itemSeriesId, subject.org.legalEntityId, subject.org.commercialContractId],
    )
    await ownerPool().query(
      `INSERT INTO non_labor_item
         (id, legal_entity_id, commercial_contract_id, series_id, kind_id, description_ar, uom,
          unit_rate, valid_from, valid_to, retired_at, created_by)
       VALUES ($1, $2, $3, $4, $5, 'عنصر اختبار', 'unit', 4.2500,
               '2026-07-01'::date, '2026-08-01'::date, '2026-07-16T00:00:00Z'::timestamptz,
               'p7-t05-line-pricer')`,
      [
        itemId,
        subject.org.legalEntityId,
        subject.org.commercialContractId,
        itemSeriesId,
        subject.lookups.nonLaborKindIds[0],
      ],
    )
    await ownerPool().query(
      `INSERT INTO non_labor_item
         (id, legal_entity_id, commercial_contract_id, series_id, kind_id, description_ar, uom,
          unit_rate, valid_from, created_by)
       VALUES ($1, $2, $3, $4, $5, 'عنصر اختبار أحدث', 'unit', 5.0000,
               '2026-08-01'::date, 'p7-t05-line-pricer')`,
      [
        'NLI-P7T05-39-V2',
        subject.org.legalEntityId,
        subject.org.commercialContractId,
        itemSeriesId,
        subject.lookups.nonLaborKindIds[0],
      ],
    )

    const resolved = await createRateResolver().resolve(
      rateInputOf(subject, {
        workDate: '2026-07-20',
        nonLaborItemId: itemId,
        personId: null,
        departmentId: null,
      }),
    )
    expect(resolved).toMatchObject({
      rate_source: 'non_labor_item',
      unit_rate: '4.2500',
    })
  })
})
