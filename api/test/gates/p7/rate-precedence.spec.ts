import { commercialContractSuccessorSchema, Dec } from '@tajwal/contracts'
import { describe, expect, it } from 'vitest'
import { createCommercialContractService } from '../../../src/kernel/org/index.js'
import { createRateResolver } from '../../../src/money/billing/index.js'
import { seedEngineSubject, writeCtx } from '../../fixtures/p7/engine-world.js'
import { ownerPool } from '../../setup.js'

/**
 * `docs/phases/phase-7-billing/gate.md:28`
 *
 *   > the five steps of `spec.md` §2.2 in order, each with `rate_source` recorded
 *
 * OWED BY: **P7-T05** (`createRateResolver`).
 *
 * WHAT THIS PINS — spec §2.2's precedence chain, in order:
 *   1. `price_list_item` with `person_id = p`            → `rate_source = 'person'`
 *   2. `employment_contract.billing_rate` (× the contract's `billing_class_multipliers`
 *      for a premium class)                               → `'contract_rate'`
 *   3. `price_list_item` of `department.price_list_override_id` → `'department'`
 *   4. `price_list_item` of the contract's price list    → `'price_list'`
 *   5. none                                              → HELD, `hold_reason = 'no_rate'`
 *      (spec §2.2 step 5, PRD §5.8 «silent-zero must be impossible»)
 *
 * RED TODAY: every case's first line is `createRateResolver()`, which throws
 * `owedBy('RateResolver', 'P7-T05')`.
 */

const WORK_DATE = '2026-07-06'

async function insertPriceItem(options: {
  id: string
  priceListId: string
  billingTitleId: string
  gradeId: string | null
  hourClass: string
  unitRate: string
  personId?: string | null
}): Promise<void> {
  await ownerPool().query(
    `INSERT INTO price_list_item
       (id, price_list_id, billing_title_id, grade_id, hour_class, unit_rate, uom, person_id)
     VALUES ($1, $2, $3, $4, $5, $6::numeric, 'hour', $7)`,
    [
      options.id,
      options.priceListId,
      options.billingTitleId,
      options.gradeId,
      options.hourClass,
      options.unitRate,
      options.personId ?? null,
    ],
  )
}

async function createSuccessor(
  subject: Awaited<ReturnType<typeof seedEngineSubject>>,
  predecessorId: string,
  effectiveFrom: string,
  billableDefault: boolean,
  priceListId?: string,
) {
  return createCommercialContractService().createSuccessor(
    predecessorId,
    commercialContractSuccessorSchema.parse({
      effective_from: effectiveFrom,
      billable_default: billableDefault,
      ...(priceListId === undefined ? {} : { price_list_id: priceListId }),
    }),
    writeCtx({ legalEntityId: subject.org.legalEntityId }),
  )
}

describe('P7 gate · sale-rate precedence (gate.md:28, spec §2.2)', () => {
  it('step 1 — a person-specific price_list_item wins, rate_source = person', async () => {
    // RED HERE: owedBy('RateResolver', 'P7-T05').
    const resolver = createRateResolver()
    const subject = await seedEngineSubject({ n: 11 })
    const gradeId = subject.lookups.gradeIds[2]
    await insertPriceItem({
      id: 'PLIT-P7T04A-PERSON',
      priceListId: subject.lookups.priceListId,
      billingTitleId: subject.lookups.billingTitleId,
      gradeId,
      hourClass: 'regular',
      unitRate: '9.0000',
      personId: subject.person.id,
    })

    const resolved = await resolver.resolve({
      commercialContractId: subject.org.commercialContractId,
      priceListId: subject.lookups.priceListId,
      departmentId: subject.org.openDepartmentId,
      personId: subject.person.id,
      billingTitleId: subject.lookups.billingTitleId,
      gradeId,
      hourClass: 'regular',
      workDate: WORK_DATE,
    })
    expect(resolved).toMatchObject({ rate_source: 'person', unit_rate: '9.0000' })
  })

  it('step 2 — employment_contract.billing_rate outranks the price list (× multiplier for a premium class)', async () => {
    // RED HERE: owedBy('RateResolver', 'P7-T05').
    const resolver = createRateResolver()
    const subject = await seedEngineSubject({ n: 12, billingRate: '4.0000' })
    const gradeId = subject.lookups.gradeIds[2]
    await ownerPool().query(
      `UPDATE commercial_contract SET billing_class_multipliers = '{"overtime":"1.2500"}'::jsonb
        WHERE id = $1`,
      [subject.org.commercialContractId],
    )

    const regular = await resolver.resolve({
      commercialContractId: subject.org.commercialContractId,
      priceListId: subject.lookups.priceListId,
      departmentId: subject.org.openDepartmentId,
      personId: subject.person.id,
      billingTitleId: subject.lookups.billingTitleId,
      gradeId,
      hourClass: 'regular',
      workDate: WORK_DATE,
    })
    expect(regular).toMatchObject({ rate_source: 'contract_rate', unit_rate: '4.0000' })

    const overtime = await resolver.resolve({
      commercialContractId: subject.org.commercialContractId,
      priceListId: subject.lookups.priceListId,
      departmentId: subject.org.openDepartmentId,
      personId: subject.person.id,
      billingTitleId: subject.lookups.billingTitleId,
      gradeId,
      hourClass: 'overtime',
      workDate: WORK_DATE,
    })
    // 4.0000 × 1.2500 — never an implied 1.0 (R-10). The rate is an EXACT decimal (NUMERIC(40,20),
    // R-6): compared by value, never by its string scale — a pinned '5.0000' once invited the
    // resolver to pad zeros to match it (wave-1 review, 23 Sep 2026).
    expect(overtime).toMatchObject({ rate_source: 'contract_rate' })
    const overtimeRate = 'unit_rate' in overtime ? overtime.unit_rate : null
    expect(overtimeRate !== null && new Dec(overtimeRate).eq('5'), `unit_rate ${overtimeRate} = 5`).toBe(true)
  })

  it('step 3 — department.price_list_override_id outranks the contract price list', async () => {
    // RED HERE: owedBy('RateResolver', 'P7-T05').
    const resolver = createRateResolver()
    const subject = await seedEngineSubject({ n: 13 })
    const gradeId = subject.lookups.gradeIds[2]
    await ownerPool().query(
      `INSERT INTO price_list
         (id, series_id, legal_entity_id, commercial_contract_id, name_ar, valid_from, status, created_by)
       VALUES ('PL-P7T04A-DEPT', 'SERIES-PL-DEPT', $1, $2, 'قائمة القسم', '2026-01-01'::date, 'active', 'p7-t04a')`,
      [subject.org.legalEntityId, subject.org.commercialContractId],
    )
    await insertPriceItem({
      id: 'PLIT-P7T04A-DEPT',
      priceListId: 'PL-P7T04A-DEPT',
      billingTitleId: subject.lookups.billingTitleId,
      gradeId,
      hourClass: 'regular',
      unitRate: '7.0000',
    })
    await ownerPool().query(`UPDATE department SET price_list_override_id = $2 WHERE id = $1`, [
      subject.org.openDepartmentId,
      'PL-P7T04A-DEPT',
    ])

    const resolved = await resolver.resolve({
      commercialContractId: subject.org.commercialContractId,
      priceListId: subject.lookups.priceListId,
      departmentId: subject.org.openDepartmentId,
      personId: subject.person.id,
      billingTitleId: subject.lookups.billingTitleId,
      gradeId,
      hourClass: 'regular',
      workDate: WORK_DATE,
    })
    expect(resolved).toMatchObject({ rate_source: 'department', unit_rate: '7.0000' })
  })

  it('step 4 — the contract price list is the normal case', async () => {
    // RED HERE: owedBy('RateResolver', 'P7-T05').
    const resolver = createRateResolver()
    const subject = await seedEngineSubject({ n: 14 })
    const gradeId = subject.lookups.gradeIds[2]

    const resolved = await resolver.resolve({
      commercialContractId: subject.org.commercialContractId,
      priceListId: subject.lookups.priceListId,
      departmentId: subject.org.openDepartmentId,
      personId: subject.person.id,
      billingTitleId: subject.lookups.billingTitleId,
      gradeId,
      hourClass: 'regular',
      workDate: WORK_DATE,
    })
    expect(resolved).toMatchObject({ rate_source: 'price_list', unit_rate: '2.5000' })
  })

  it('prices an ungraded contract from its all-grades cell and records that item id', async () => {
    const resolver = createRateResolver()
    const subject = await seedEngineSubject({ n: 71 })
    const itemId = 'PLIT-PD677-UN-GRADED'
    await ownerPool().query('UPDATE employment_contract SET grade_id = NULL WHERE id = $1', [subject.contract.id])
    await insertPriceItem({
      id: itemId,
      priceListId: subject.lookups.priceListId,
      billingTitleId: subject.lookups.billingTitleId,
      gradeId: null,
      hourClass: 'regular',
      unitRate: '8.2500',
    })

    const resolved = await resolver.resolve({
      commercialContractId: subject.org.commercialContractId,
      priceListId: subject.lookups.priceListId,
      departmentId: subject.org.openDepartmentId,
      personId: subject.person.id,
      billingTitleId: subject.lookups.billingTitleId,
      gradeId: null,
      hourClass: 'regular',
      workDate: WORK_DATE,
    })
    expect(resolved).toMatchObject({
      rate_source: 'price_list',
      unit_rate: '8.2500',
      price_list_item_id: itemId,
    })
  })

  it('uses an exact grade cell before the all-grades cell', async () => {
    const resolver = createRateResolver()
    const subject = await seedEngineSubject({ n: 72 })
    const gradeId = subject.lookups.gradeIds[2]!
    const { rows } = await ownerPool().query<{ id: string }>(
      `SELECT id FROM price_list_item
        WHERE price_list_id = $1 AND billing_title_id = $2 AND grade_id = $3
          AND hour_class = 'regular' AND person_id IS NULL AND archived_at IS NULL`,
      [subject.lookups.priceListId, subject.lookups.billingTitleId, gradeId],
    )
    const exactId = rows[0]?.id
    if (!exactId) throw new Error('rate-precedence fixture has no exact-grade regular cell')
    await insertPriceItem({
      id: 'PLIT-PD677-EXACT-FALLBACK',
      priceListId: subject.lookups.priceListId,
      billingTitleId: subject.lookups.billingTitleId,
      gradeId: null,
      hourClass: 'regular',
      unitRate: '8.2500',
    })

    const resolved = await resolver.resolve({
      commercialContractId: subject.org.commercialContractId,
      priceListId: subject.lookups.priceListId,
      departmentId: subject.org.openDepartmentId,
      personId: subject.person.id,
      billingTitleId: subject.lookups.billingTitleId,
      gradeId,
      hourClass: 'regular',
      workDate: WORK_DATE,
    })
    expect(resolved).toMatchObject({ rate_source: 'price_list', price_list_item_id: exactId })
    expect('unit_rate' in resolved && resolved.unit_rate).toBe('2.5000')
  })

  it('falls back to the all-grades cell when a graded contract has no exact cell', async () => {
    const resolver = createRateResolver()
    const subject = await seedEngineSubject({ n: 73 })
    const gradeId = subject.lookups.gradeIds[2]!
    await ownerPool().query(
      `UPDATE price_list_item SET archived_at = now()
        WHERE price_list_id = $1 AND billing_title_id = $2 AND grade_id = $3
          AND hour_class = 'regular' AND person_id IS NULL AND archived_at IS NULL`,
      [subject.lookups.priceListId, subject.lookups.billingTitleId, gradeId],
    )
    await insertPriceItem({
      id: 'PLIT-PD677-GRADED-FALLBACK',
      priceListId: subject.lookups.priceListId,
      billingTitleId: subject.lookups.billingTitleId,
      gradeId: null,
      hourClass: 'regular',
      unitRate: '8.2500',
    })

    const resolved = await resolver.resolve({
      commercialContractId: subject.org.commercialContractId,
      priceListId: subject.lookups.priceListId,
      departmentId: subject.org.openDepartmentId,
      personId: subject.person.id,
      billingTitleId: subject.lookups.billingTitleId,
      gradeId,
      hourClass: 'regular',
      workDate: WORK_DATE,
    })
    expect(resolved).toMatchObject({
      rate_source: 'price_list',
      unit_rate: '8.2500',
      price_list_item_id: 'PLIT-PD677-GRADED-FALLBACK',
    })
  })

  it('prices a two-version successor chain from its inherited predecessor list and traces the item', async () => {
    const resolver = createRateResolver()
    const subject = await seedEngineSubject({ n: 781 })
    const predecessorListId = subject.lookups.priceListId
    const first = await createSuccessor(
      subject,
      subject.org.commercialContractId,
      '2026-07-01',
      false,
    )
    const second = await createSuccessor(subject, first.successor.id, '2026-07-05', true)
    const gradeId = subject.lookups.gradeIds[2]!
    const { rows: cells } = await ownerPool().query<{ id: string }>(
      `SELECT id FROM price_list_item
        WHERE price_list_id = $1 AND billing_title_id = $2 AND grade_id = $3
          AND hour_class = 'regular' AND person_id IS NULL AND archived_at IS NULL`,
      [predecessorListId, subject.lookups.billingTitleId, gradeId],
    )
    const inheritedCell = cells[0]
    if (!inheritedCell) throw new Error('successor price-list witness has no exact-grade cell')

    const { rows: pointerReadback } = await ownerPool().query<{
      supersedes_commercial_contract_id: string
      price_list_id: string
      list_owner_id: string
    }>(
      `SELECT child.supersedes_commercial_contract_id, child.price_list_id,
              pointer.commercial_contract_id AS list_owner_id
         FROM commercial_contract child
         JOIN price_list pointer ON pointer.id = child.price_list_id
        WHERE child.id = $1`,
      [second.successor.id],
    )
    expect(pointerReadback[0]).toEqual({
      supersedes_commercial_contract_id: first.successor.id,
      price_list_id: predecessorListId,
      list_owner_id: subject.org.commercialContractId,
    })

    const resolved = await resolver.resolve({
      commercialContractId: second.successor.id,
      priceListId: second.successor.price_list_id,
      departmentId: null,
      personId: null,
      billingTitleId: subject.lookups.billingTitleId,
      gradeId,
      hourClass: 'regular',
      workDate: WORK_DATE,
    })
    expect(resolved).toMatchObject({
      rate_source: 'price_list',
      unit_rate: '2.5000',
      price_list_item_id: inheritedCell.id,
    })
    expect(resolved.trace_steps).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          label: 'price list',
          from: expect.stringContaining(`price_list_item:${inheritedCell.id}`),
          value: 'hit',
        }),
      ]),
    )
  })

  it('uses the inherited predecessor list all-grades fallback for a successor with a grade', async () => {
    const resolver = createRateResolver()
    const subject = await seedEngineSubject({ n: 782 })
    const predecessorListId = subject.lookups.priceListId
    const gradeId = subject.lookups.gradeIds[2]!
    await ownerPool().query(
      `UPDATE price_list_item SET archived_at = now()
        WHERE price_list_id = $1 AND billing_title_id = $2 AND grade_id = $3
          AND hour_class = 'regular' AND person_id IS NULL AND archived_at IS NULL`,
      [predecessorListId, subject.lookups.billingTitleId, gradeId],
    )
    await insertPriceItem({
      id: 'PLIT-PD677-SUCCESSOR-ALL-GRADES',
      priceListId: predecessorListId,
      billingTitleId: subject.lookups.billingTitleId,
      gradeId: null,
      hourClass: 'regular',
      unitRate: '8.2500',
    })
    const { successor } = await createSuccessor(
      subject,
      subject.org.commercialContractId,
      '2026-07-01',
      false,
    )

    const resolved = await resolver.resolve({
      commercialContractId: successor.id,
      priceListId: successor.price_list_id,
      departmentId: null,
      personId: null,
      billingTitleId: subject.lookups.billingTitleId,
      gradeId,
      hourClass: 'regular',
      workDate: WORK_DATE,
    })
    expect(resolved).toMatchObject({
      rate_source: 'price_list',
      unit_rate: '8.2500',
      price_list_item_id: 'PLIT-PD677-SUCCESSOR-ALL-GRADES',
    })
  })

  it('keeps pricing from a new list owned by the successor', async () => {
    const resolver = createRateResolver()
    const subject = await seedEngineSubject({ n: 783 })
    const { successor } = await createSuccessor(
      subject,
      subject.org.commercialContractId,
      '2026-07-01',
      false,
    )
    const ownListId = 'PL-P7-SUCCESSOR-OWN'
    await ownerPool().query(
      `INSERT INTO price_list
         (id, series_id, legal_entity_id, commercial_contract_id, name_ar, valid_from, status, created_by)
       VALUES ($1, 'SERIES-SUCCESSOR-OWN', $2, $3, 'قائمة العقد الجديد', '2026-01-01', 'active', 'p7-successor')`,
      [ownListId, subject.org.legalEntityId, successor.id],
    )
    await insertPriceItem({
      id: 'PLIT-P7-SUCCESSOR-OWN',
      priceListId: ownListId,
      billingTitleId: subject.lookups.billingTitleId,
      gradeId: subject.lookups.gradeIds[2]!,
      hourClass: 'regular',
      unitRate: '9.2500',
    })
    await ownerPool().query('UPDATE commercial_contract SET price_list_id = $2 WHERE id = $1', [
      successor.id,
      ownListId,
    ])

    const resolved = await resolver.resolve({
      commercialContractId: successor.id,
      priceListId: ownListId,
      departmentId: null,
      personId: null,
      billingTitleId: subject.lookups.billingTitleId,
      gradeId: subject.lookups.gradeIds[2]!,
      hourClass: 'regular',
      workDate: WORK_DATE,
    })
    expect(resolved).toMatchObject({
      rate_source: 'price_list',
      unit_rate: '9.2500',
      price_list_item_id: 'PLIT-P7-SUCCESSOR-OWN',
    })
  })

  it('does not use a same-entity price list owned by another contract chain', async () => {
    const resolver = createRateResolver()
    const subject = await seedEngineSubject({ n: 784 })
    const other = await seedEngineSubject({ n: 785 })
    const { successor } = await createSuccessor(
      subject,
      subject.org.commercialContractId,
      '2026-07-01',
      false,
      other.lookups.priceListId,
    )
    const gradeId = subject.lookups.gradeIds[2]!
    const { rows: existing } = await ownerPool().query<{ id: string }>(
      `SELECT id FROM price_list_item
        WHERE price_list_id = $1 AND billing_title_id = $2 AND grade_id = $3
          AND hour_class = 'regular' AND person_id IS NULL AND archived_at IS NULL`,
      [other.lookups.priceListId, subject.lookups.billingTitleId, gradeId],
    )
    if (existing[0]) {
      await ownerPool().query('UPDATE price_list_item SET unit_rate = 99.0000 WHERE id = $1', [existing[0].id])
    } else {
      await insertPriceItem({
        id: 'PLIT-P7-FOREIGN-CHAIN',
        priceListId: other.lookups.priceListId,
        billingTitleId: subject.lookups.billingTitleId,
        gradeId,
        hourClass: 'regular',
        unitRate: '99.0000',
      })
    }

    const resolved = await resolver.resolve({
      commercialContractId: successor.id,
      priceListId: successor.price_list_id,
      departmentId: null,
      personId: null,
      billingTitleId: subject.lookups.billingTitleId,
      gradeId,
      hourClass: 'regular',
      workDate: WORK_DATE,
    })
    expect(resolved).toMatchObject({ hold_reason: 'no_rate' })
    expect('unit_rate' in resolved, 'foreign-chain rates are never read').toBe(false)
  })

  it('resolves a predecessor-owned department override on a successor', async () => {
    const resolver = createRateResolver()
    const subject = await seedEngineSubject({ n: 786 })
    const overrideId = 'PL-P7-SUCCESSOR-DEPT'
    await ownerPool().query(
      `INSERT INTO price_list
         (id, series_id, legal_entity_id, commercial_contract_id, name_ar, valid_from, status, created_by)
       VALUES ($1, 'SERIES-SUCCESSOR-DEPT', $2, $3, 'قائمة القسم', '2026-01-01', 'active', 'p7-successor')`,
      [overrideId, subject.org.legalEntityId, subject.org.commercialContractId],
    )
    await insertPriceItem({
      id: 'PLIT-P7-SUCCESSOR-DEPT',
      priceListId: overrideId,
      billingTitleId: subject.lookups.billingTitleId,
      gradeId: subject.lookups.gradeIds[2]!,
      hourClass: 'regular',
      unitRate: '7.2500',
    })
    await ownerPool().query('UPDATE department SET price_list_override_id = $2 WHERE id = $1', [
      subject.org.openDepartmentId,
      overrideId,
    ])
    const { successor } = await createSuccessor(
      subject,
      subject.org.commercialContractId,
      '2026-07-01',
      false,
    )

    const resolved = await resolver.resolve({
      commercialContractId: successor.id,
      priceListId: successor.price_list_id,
      departmentId: subject.org.openDepartmentId,
      personId: null,
      billingTitleId: subject.lookups.billingTitleId,
      gradeId: subject.lookups.gradeIds[2]!,
      hourClass: 'regular',
      workDate: WORK_DATE,
    })
    expect(resolved).toMatchObject({
      rate_source: 'department',
      unit_rate: '7.2500',
      price_list_item_id: 'PLIT-P7-SUCCESSOR-DEPT',
    })
  })

  it('keeps the predecessor override eligible when a successor has its own unpointed list', async () => {
    const resolver = createRateResolver()
    const subject = await seedEngineSubject({ n: 787 })
    const gradeId = subject.lookups.gradeIds[2]!
    const predecessorOverrideId = 'PL-P7-CROSS-CONTRACT-DEPT'
    await ownerPool().query(
      `INSERT INTO price_list
         (id, series_id, legal_entity_id, commercial_contract_id, name_ar, valid_from, status, created_by)
       VALUES ($1, 'SERIES-PREDECESSOR-DEPT', $2, $3, 'قائمة القسم السابقة', '2026-01-01', 'active', 'p7-successor')`,
      [predecessorOverrideId, subject.org.legalEntityId, subject.org.commercialContractId],
    )
    await insertPriceItem({
      id: 'PLIT-P7-CROSS-CONTRACT-DEPT',
      priceListId: predecessorOverrideId,
      billingTitleId: subject.lookups.billingTitleId,
      gradeId,
      hourClass: 'regular',
      unitRate: '7.2500',
    })
    await ownerPool().query('UPDATE department SET price_list_override_id = $2 WHERE id = $1', [
      subject.org.openDepartmentId,
      predecessorOverrideId,
    ])
    const { successor } = await createSuccessor(
      subject,
      subject.org.commercialContractId,
      '2026-07-01',
      false,
    )
    const successorListId = 'PL-P7-CROSS-CONTRACT-OWN'
    await ownerPool().query(
      `INSERT INTO price_list
         (id, series_id, legal_entity_id, commercial_contract_id, name_ar, valid_from, status, created_by)
       VALUES ($1, 'SERIES-SUCCESSOR-OWN-UNPOINTED', $2, $3, 'قائمة العقد الجديد', '2026-01-01', 'active', 'p7-successor')`,
      [successorListId, subject.org.legalEntityId, successor.id],
    )
    await insertPriceItem({
      id: 'PLIT-P7-CROSS-CONTRACT-OWN',
      priceListId: successorListId,
      billingTitleId: subject.lookups.billingTitleId,
      gradeId,
      hourClass: 'regular',
      unitRate: '9.2500',
    })

    const resolved = await resolver.resolve({
      commercialContractId: successor.id,
      priceListId: null,
      departmentId: subject.org.openDepartmentId,
      personId: null,
      billingTitleId: subject.lookups.billingTitleId,
      gradeId,
      hourClass: 'regular',
      workDate: WORK_DATE,
    })
    expect(resolved).toMatchObject({
      rate_source: 'department',
      unit_rate: '7.2500',
      price_list_item_id: 'PLIT-P7-CROSS-CONTRACT-DEPT',
    })
  })

  it('uses the same all-grades fallback for a department override', async () => {
    const resolver = createRateResolver()
    const subject = await seedEngineSubject({ n: 74 })
    const gradeId = subject.lookups.gradeIds[2]!
    await ownerPool().query(
      `INSERT INTO price_list
         (id, series_id, legal_entity_id, commercial_contract_id, name_ar, valid_from, status, created_by)
       VALUES ('PL-PD677-DEPT', 'SERIES-PL-PD677-DEPT', $1, $2, 'قائمة القسم', '2026-01-01'::date, 'active', 'pd677')`,
      [subject.org.legalEntityId, subject.org.commercialContractId],
    )
    await insertPriceItem({
      id: 'PLIT-PD677-DEPT-ALL',
      priceListId: 'PL-PD677-DEPT',
      billingTitleId: subject.lookups.billingTitleId,
      gradeId: null,
      hourClass: 'regular',
      unitRate: '7.2500',
    })
    await ownerPool().query('UPDATE department SET price_list_override_id = $2 WHERE id = $1', [
      subject.org.openDepartmentId,
      'PL-PD677-DEPT',
    ])

    const resolved = await resolver.resolve({
      commercialContractId: subject.org.commercialContractId,
      priceListId: subject.lookups.priceListId,
      departmentId: subject.org.openDepartmentId,
      personId: subject.person.id,
      billingTitleId: subject.lookups.billingTitleId,
      gradeId,
      hourClass: 'regular',
      workDate: WORK_DATE,
    })
    expect(resolved).toMatchObject({
      rate_source: 'department',
      unit_rate: '7.2500',
      price_list_item_id: 'PLIT-PD677-DEPT-ALL',
    })
  })

  it('uses an all-grades person-specific cell before the contract rate steps', async () => {
    const resolver = createRateResolver()
    const subject = await seedEngineSubject({ n: 75 })
    await insertPriceItem({
      id: 'PLIT-PD677-PERSON-ALL',
      priceListId: subject.lookups.priceListId,
      billingTitleId: subject.lookups.billingTitleId,
      gradeId: null,
      hourClass: 'regular',
      unitRate: '9.2500',
      personId: subject.person.id,
    })

    const resolved = await resolver.resolve({
      commercialContractId: subject.org.commercialContractId,
      priceListId: subject.lookups.priceListId,
      departmentId: subject.org.openDepartmentId,
      personId: subject.person.id,
      billingTitleId: subject.lookups.billingTitleId,
      gradeId: subject.lookups.gradeIds[2]!,
      hourClass: 'regular',
      workDate: WORK_DATE,
    })
    expect(resolved).toMatchObject({
      rate_source: 'person',
      unit_rate: '9.2500',
      price_list_item_id: 'PLIT-PD677-PERSON-ALL',
    })
  })

  it('holds no_rate when neither the exact grade nor the all-grades cell exists', async () => {
    const resolver = createRateResolver()
    const subject = await seedEngineSubject({ n: 76 })
    const resolved = await resolver.resolve({
      commercialContractId: subject.org.commercialContractId,
      priceListId: subject.lookups.priceListId,
      departmentId: subject.org.openDepartmentId,
      personId: subject.person.id,
      billingTitleId: subject.lookups.billingTitleId,
      gradeId: null,
      hourClass: 'holiday_unworked',
      workDate: WORK_DATE,
    })
    expect(resolved).toMatchObject({ hold_reason: 'no_rate' })
    expect('unit_rate' in resolved).toBe(false)
  })

  it('refuses a duplicate live all-grades cell at the database index', async () => {
    const subject = await seedEngineSubject({ n: 77 })
    const item = {
      priceListId: subject.lookups.priceListId,
      billingTitleId: subject.lookups.billingTitleId,
      gradeId: null,
      hourClass: 'regular',
      unitRate: '8.2500',
    }
    await insertPriceItem({ id: 'PLIT-PD677-DUP-ALL-1', ...item })
    await expect(insertPriceItem({ id: 'PLIT-PD677-DUP-ALL-2', ...item }))
      .rejects.toMatchObject({ code: '23505' })
  })

  it('a DRAFT price list never prices, even in force on the day (the control for step 4)', async () => {
    const resolver = createRateResolver()
    const subject = await seedEngineSubject({ n: 16 })
    const gradeId = subject.lookups.gradeIds[2]
    // The same world as step 4, with the list put back to draft: an unapproved list is a
    // proposal, not a price (wave-1 ruling on «in force»; A-4's activate is the approval).
    await ownerPool().query(`UPDATE price_list SET status = 'draft' WHERE id = $1`, [
      subject.lookups.priceListId,
    ])

    const resolved = await resolver.resolve({
      commercialContractId: subject.org.commercialContractId,
      priceListId: subject.lookups.priceListId,
      departmentId: subject.org.openDepartmentId,
      personId: subject.person.id,
      billingTitleId: subject.lookups.billingTitleId,
      gradeId,
      hourClass: 'regular',
      workDate: WORK_DATE,
    })
    expect(resolved).toMatchObject({ hold_reason: 'no_rate' })
  })

  it('step 5 — no rate holds the line, never a zero', async () => {
    // RED HERE: owedBy('RateResolver', 'P7-T05').
    const resolver = createRateResolver()
    const subject = await seedEngineSubject({ n: 15 })
    const gradeId = subject.lookups.gradeIds[2]

    const resolved = await resolver.resolve({
      commercialContractId: subject.org.commercialContractId,
      priceListId: subject.lookups.priceListId,
      departmentId: subject.org.openDepartmentId,
      personId: subject.person.id,
      billingTitleId: subject.lookups.billingTitleId,
      gradeId,
      // no price_list_item carries this class — the contract price list has regular/overtime/rest_pay only
      hourClass: 'holiday_unworked',
      workDate: WORK_DATE,
    })
    expect(resolved).toMatchObject({ hold_reason: 'no_rate' })
    expect('unit_rate' in resolved, 'a no-rate resolution carries NO rate').toBe(false)
  })
})
