import type { CreateSettlementComponentInput } from '@tajwal/contracts'
import { createSettlementComponentService } from '../../src/money/payroll/index.js'
import type { WriteContext } from '../../src/platform/db/repository.js'

/** Settlement-family tests exercise monetary effects after the maker/checker workflow. */
export async function createApprovedComponent(input: CreateSettlementComponentInput, ctx: WriteContext) {
  const service = createSettlementComponentService()
  const created = await service.create(input, ctx)
  await service.approve(created.id, { reason: 'اعتماد تعديل الاختبار' }, { ...ctx, actorId: `${ctx.actorId}-checker` })
  return created
}
