import { NotFoundException } from '@nestjs/common'
import { Dec } from '@tajwal/contracts'
import { describe, expect, it } from 'vitest'
import { createNonLaborService } from '../../../src/money/billing/index.js'
import { today } from '../../../src/platform/time.js'
import { ownerPool } from '../../setup.js'
import {
  nextDocId,
  seedBillingReason,
  seedDocumentsWorld,
  writeContext,
} from '../../fixtures/p7/documents-world.js'

describe('non-labor usage — dated item pricing and retirement', () => {
  it('prices a late usage from the item version in force on used_on', async () => {
    const world = await seedDocumentsWorld()
    const service = createNonLaborService()
    const itemV1 = await service.createItem(
      {
        commercial_contract_id: world.org.commercialContractId,
        code: 'EQUIPMENT-RATE',
        kind_id: world.lookups.nonLaborKindIds[0],
        description_ar: 'معدات الإصدار الأول',
        uom: 'unit',
        unit_rate: '3.0000',
        valid_from: '2026-07-01',
      },
      writeContext(world.readerUserId, 'seed dated non-labor rate'),
    )
    const itemV2 = await service.createItem(
      {
        commercial_contract_id: world.org.commercialContractId,
        code: 'EQUIPMENT-RATE',
        kind_id: world.lookups.nonLaborKindIds[0],
        description_ar: 'معدات الإصدار الثاني',
        uom: 'unit',
        unit_rate: '4.0000',
        valid_from: '2026-07-15',
      },
      writeContext(world.readerUserId, 'seed dated non-labor rate change'),
    )

    const beforeChange = await service.recordUsage(
      {
        non_labor_item_id: itemV1.item.id,
        work_package_id: world.org.workPackageId,
        used_on: '2026-07-10',
        quantity: '2.0000',
      },
      writeContext(world.readerUserId, 'record late usage before rate change'),
    )
    const afterChange = await service.recordUsage(
      {
        non_labor_item_id: itemV2.item.id,
        work_package_id: world.org.workPackageId,
        used_on: '2026-07-20',
        quantity: '2.0000',
      },
      writeContext(world.readerUserId, 'record late usage after rate change'),
    )

    const { rows } = await ownerPool().query<{ id: string; unit_rate: string; amount: string }>(
      `SELECT id, unit_rate, amount
         FROM billing_line
        WHERE non_labor_usage_id IN ($1, $2)
        ORDER BY period_of_work, id`,
      [beforeChange.usage.id, afterChange.usage.id],
    )
    expect(rows).toHaveLength(2)
    expect(new Dec(rows[0]?.unit_rate ?? '0').eq('3.0000')).toBe(true)
    expect(rows[0]?.amount).toBe('6.0000')
    expect(new Dec(rows[1]?.unit_rate ?? '0').eq('4.0000')).toBe(true)
    expect(rows[1]?.amount).toBe('8.0000')
  })

  it('closes retirement at today, accepts history, and refuses usage on the closed boundary', async () => {
    const world = await seedDocumentsWorld()
    const service = createNonLaborService()
    const reasonCodeId = await seedBillingReason('RETIRE')
    const item = await service.createItem(
      {
        commercial_contract_id: world.org.commercialContractId,
        code: 'RETIRABLE-EQUIPMENT',
        kind_id: world.lookups.nonLaborKindIds[0],
        description_ar: 'معدات قابلة للتقاعد',
        uom: 'unit',
        unit_rate: '5.0000',
        valid_from: '2026-07-01',
      },
      writeContext(world.readerUserId, 'seed retireable item'),
    )

    const retired = await service.retireItem(
      item.item.id,
      { reason_code_id: reasonCodeId },
      writeContext(world.readerUserId, 'retire item'),
    )
    expect(retired.item.valid_to).toBe(today())
    expect(retired.item.retired_at).not.toBeNull()

    const historical = await service.recordUsage(
      {
        non_labor_item_id: item.item.id,
        work_package_id: world.org.workPackageId,
        used_on: '2026-07-31',
        quantity: '1.0000',
      },
      writeContext(world.readerUserId, 'record historical usage'),
    )
    expect(historical.usage.unit_rate).toBe('5.0000')

    await expect(
      service.recordUsage(
        {
          non_labor_item_id: item.item.id,
          work_package_id: world.org.workPackageId,
          used_on: today(),
          quantity: '1.0000',
        },
        writeContext(world.readerUserId, 'record usage after retirement'),
      ),
    ).rejects.toMatchObject({ status: 422 })
  })

  it('refuses retirement of an item whose validity has not started', async () => {
    const world = await seedDocumentsWorld()
    const service = createNonLaborService()
    const reasonCodeId = await seedBillingReason('RETIRE-FUTURE')
    const item = await service.createItem(
      {
        commercial_contract_id: world.org.commercialContractId,
        code: 'FUTURE-EQUIPMENT',
        kind_id: world.lookups.nonLaborKindIds[0],
        description_ar: 'معدات مستقبلية',
        uom: 'unit',
        unit_rate: '5.0000',
        valid_from: today(),
      },
      writeContext(world.readerUserId, 'seed future item'),
    )

    await expect(
      service.retireItem(
        item.item.id,
        { reason_code_id: reasonCodeId },
        writeContext(world.readerUserId, 'retire future item'),
      ),
    ).rejects.toMatchObject({ status: 409 })
  })

  it("refuses a usage outside its work package's dates (PD-39 half-open) and writes no line", async () => {
    // Found by the wave-1 HTTP walk: a usage after the package ended was accepted, and the
    // invoice (which checks the package) could then never take its line.
    const world = await seedDocumentsWorld()
    const service = createNonLaborService()
    await ownerPool().query(
      `UPDATE work_package SET valid_from = '2026-07-01', valid_to = '2026-07-15' WHERE id = $1`,
      [world.org.workPackageId],
    )
    const item = await service.createItem(
      {
        commercial_contract_id: world.org.commercialContractId,
        code: 'PACKAGE-BOUND',
        kind_id: world.lookups.nonLaborKindIds[0],
        description_ar: 'معدات مرتبطة بحزمة',
        uom: 'unit',
        unit_rate: '5.0000',
        valid_from: '2026-07-01',
      },
      writeContext(world.readerUserId, 'seed item'),
    )

    const inside = await service.recordUsage(
      { non_labor_item_id: item.item.id, work_package_id: world.org.workPackageId, used_on: '2026-07-10', quantity: '1.0000' },
      writeContext(world.readerUserId, 'inside the package'),
    )
    expect(inside.usage.billing_line_id).not.toBeNull()

    // 07-15 is the package's first day NOT covered ([from, to)).
    await expect(
      service.recordUsage(
        { non_labor_item_id: item.item.id, work_package_id: world.org.workPackageId, used_on: '2026-07-15', quantity: '1.0000' },
        writeContext(world.readerUserId, 'after the package ended'),
      ),
    ).rejects.toMatchObject({ status: 422 })
    const { rows } = await ownerPool().query<{ n: string }>(
      `SELECT count(*)::text AS n FROM billing_line WHERE source_kind = 'non_labor' AND work_package_id = $1`,
      [world.org.workPackageId],
    )
    expect(rows[0]?.n, 'only the in-package usage wrote a line').toBe('1')
  })

  it('answers 404 for an unknown item id', async () => {
    const world = await seedDocumentsWorld()
    const service = createNonLaborService()
    let caught: unknown
    try {
      await service.recordUsage(
        {
          non_labor_item_id: nextDocId('MISSING-ITEM'),
          work_package_id: world.org.workPackageId,
          used_on: '2026-07-10',
          quantity: '1.0000',
        },
        writeContext(world.readerUserId, 'record missing item usage'),
      )
    } catch (error) {
      caught = error
    }

    expect(caught).toBeInstanceOf(NotFoundException)
    expect(caught instanceof NotFoundException ? caught.getStatus() : undefined).toBe(404)
  })
})
