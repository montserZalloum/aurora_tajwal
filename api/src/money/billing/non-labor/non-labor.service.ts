import { ulid } from 'ulid'
import { NotFoundException } from '@nestjs/common'
import {
  Dec,
  DOMAIN_ERROR_CODES,
  DomainError,
  UseCorrection,
  type NonLaborItemResponse,
  type NonLaborItemRow,
  type NonLaborItemWrite,
  type NonLaborItemsListResponse,
  type NonLaborItemsListQuery,
  type NonLaborUsageCreateRequest,
  type NonLaborUsageListResponse,
  type NonLaborUsageListQuery,
  type NonLaborUsageResponse,
  type NonLaborUsageRow,
  type NonLaborUsageVoidRequest,
} from '@tajwal/contracts'
import { createAuditWriter } from '../../../kernel/audit/index.js'
import { scoped, type ScopeContext } from '../../../kernel/iam/index.js'
import { appPool } from '../../../platform/db/pool.js'
import { inTransaction, type Tx } from '../../../platform/db/tx.js'
import { pagedList, pageOf } from '../../../platform/http/pagination.js'
import { today } from '../../../platform/time.js'
import type { WriteContext } from '../../../platform/db/repository.js'
import { lineAmount } from '../amounts.js'
import type { NonLaborService } from '../index.js'

type BillingWriteContext = WriteContext & { legalEntityId?: string }

type ItemVersion = {
  id: string
  valid_from: string
  valid_to: string | null
  retired_at: Date | string | null
}

type UsageWithLine = Record<string, unknown> & {
  line_status?: string | null
}

function itemColumns(alias = ''): string {
  const q = alias ? `${alias}.` : ''
  return `${q}id, ${q}legal_entity_id, ${q}commercial_contract_id, ${q}series_id, ${q}kind_id,
    ${q}description_ar, ${q}description_en, ${q}uom, ${q}unit_rate, ${q}cost_rate,
    ${q}valid_from::text AS valid_from, ${q}valid_to::text AS valid_to,
    ${q}retired_at, ${q}created_by, ${q}created_at`
}

function usageColumns(alias = ''): string {
  const q = alias ? `${alias}.` : ''
  return `${q}id, ${q}legal_entity_id, ${q}non_labor_item_id, ${q}work_package_id,
    ${q}commercial_contract_id, ${q}period, ${q}used_on::text AS used_on, ${q}quantity,
    ${q}unit_rate, ${q}note, ${q}evidence_key, ${q}recorded_by, ${q}recorded_at,
    ${q}billing_line_id, ${q}voided_at, ${q}void_reason_code_id`
}

function instant(value: unknown): string {
  return value instanceof Date ? value.toISOString() : String(value)
}

function validation(messageEn: string, details: Record<string, unknown> = {}): DomainError {
  return new DomainError({
    code: DOMAIN_ERROR_CODES.ValidationFailed,
    status: 422,
    messageAr: 'بيانات بند أو استخدام غير صالحة',
    messageEn,
    details,
  })
}

function duplicateItemName(name: string): DomainError {
  return new DomainError({
    code: DOMAIN_ERROR_CODES.ValidationFailed,
    status: 409,
    messageAr: `يوجد بند نشط بالوصف «${name}» لهذا العقد`,
    messageEn: `a live non-labor item named "${name}" already exists for this contract`,
    details: { description_ar: name },
  })
}

async function assertItemNameAvailable(
  tx: Tx,
  contractId: string,
  name: string,
  seriesId: string,
  excludeId?: string,
): Promise<void> {
  await tx.query(
    `SELECT pg_advisory_xact_lock(hashtextextended($1 || ':' || lower(btrim($2)), 0))`,
    [`non-labor-item:${contractId}`, name],
  )
  const { rows } = await tx.query<{ id: string }>(
    `SELECT id FROM non_labor_item
      WHERE commercial_contract_id = $1
        AND lower(btrim(description_ar)) = lower(btrim($2))
        AND retired_at IS NULL
        AND series_id <> $3
        AND ($4::text IS NULL OR id <> $4)
      LIMIT 1`,
    [contractId, name, seriesId, excludeId ?? null],
  )
  if (rows[0]) throw duplicateItemName(name)
}

function notFound(resource: string, id: string): NotFoundException {
  return new NotFoundException(`${resource} ${id} does not exist`)
}

function retirementBeforeStart(id: string, validFrom: string, retirementDate: string): DomainError {
  return new DomainError({
    code: DOMAIN_ERROR_CODES.ValidationFailed,
    status: 409,
    messageAr: 'لا يمكن تقاعد بند غير العمالة قبل بدء سريانه',
    messageEn: `non-labor item ${id} cannot be retired on ${retirementDate} before valid_from ${validFrom}`,
    details: { non_labor_item_id: id, valid_from: validFrom, retirement_date: retirementDate },
  })
}

function datedRowStarted(id: string, validFrom: string): DomainError {
  return new DomainError({
    code: DOMAIN_ERROR_CODES.DatedRowStarted,
    status: 409,
    messageAr: 'بند غير العمالة بدأ سريانه بالفعل — أنشئ إصداراً مؤرخاً جديداً',
    messageEn: `non-labor item ${id} has already started (valid_from ${validFrom}); create a dated successor`,
    details: { non_labor_item_id: id, valid_from: validFrom },
  })
}

function assertRange(validFrom: string, validTo: string | null | undefined): void {
  if (validTo !== null && validTo !== undefined && validFrom >= validTo) {
    throw validation('valid_to must be after valid_from', {
      fields: [{ path: 'valid_to', code: 'after', message_en: 'valid_to must be after valid_from' }],
    })
  }
}

function assertNonNegativeMoney(value: string, path: string): void {
  if (new Dec(value).isNegative()) {
    throw validation(`${path} must be non-negative`, {
      fields: [{ path, code: 'nonnegative', message_en: `${path} must be non-negative` }],
    })
  }
}

function mapItem(row: Record<string, unknown>): NonLaborItemRow {
  return {
    id: String(row.id),
    legal_entity_id: String(row.legal_entity_id),
    commercial_contract_id: String(row.commercial_contract_id),
    series_id: String(row.series_id),
    kind_id: String(row.kind_id),
    description_ar: String(row.description_ar),
    description_en: row.description_en === null || row.description_en === undefined ? null : String(row.description_en),
    uom: String(row.uom),
    unit_rate: String(row.unit_rate),
    cost_rate: row.cost_rate === null || row.cost_rate === undefined ? null : String(row.cost_rate),
    valid_from: String(row.valid_from),
    valid_to: row.valid_to === null || row.valid_to === undefined ? null : String(row.valid_to),
    retired_at: row.retired_at === null || row.retired_at === undefined ? null : instant(row.retired_at),
    created_by: row.created_by === null || row.created_by === undefined ? null : String(row.created_by),
    created_at: instant(row.created_at),
  }
}

function mapUsage(row: Record<string, unknown>): NonLaborUsageRow {
  return {
    id: String(row.id),
    legal_entity_id: String(row.legal_entity_id),
    non_labor_item_id: String(row.non_labor_item_id),
    work_package_id: String(row.work_package_id),
    commercial_contract_id: String(row.commercial_contract_id),
    period: String(row.period),
    used_on: String(row.used_on),
    quantity: String(row.quantity),
    unit_rate: String(row.unit_rate),
    note: row.note === null || row.note === undefined ? null : String(row.note),
    evidence_key: row.evidence_key === null || row.evidence_key === undefined ? null : String(row.evidence_key),
    recorded_by: String(row.recorded_by),
    recorded_at: instant(row.recorded_at),
    billing_line_id: row.billing_line_id === null || row.billing_line_id === undefined ? null : String(row.billing_line_id),
    voided_at: row.voided_at === null || row.voided_at === undefined ? null : instant(row.voided_at),
    void_reason_code_id:
      row.void_reason_code_id === null || row.void_reason_code_id === undefined
        ? null
        : String(row.void_reason_code_id),
  }
}

function entityParam(ctx: BillingWriteContext): string | null {
  return ctx.legalEntityId ?? null
}

async function assertContract(tx: Tx, contractId: string, entityId: string | null): Promise<void> {
  const { rows } = await tx.query<{ id: string }>(
    `SELECT id
       FROM commercial_contract
      WHERE id = $1
        AND legal_entity_id = COALESCE($2::text, default_legal_entity_id())`,
    [contractId, entityId],
  )
  if (!rows[0]) throw notFound('commercial contract', contractId)
}

async function assertKind(tx: Tx, kindId: string): Promise<void> {
  const { rows } = await tx.query<{ id: string }>(
    `SELECT id FROM non_labor_kind WHERE id = $1 AND archived_at IS NULL`,
    [kindId],
  )
  if (!rows[0]) throw validation(`non-labor kind ${kindId} does not exist or is archived`, {
    fields: [{ path: 'kind_id', code: 'not_found', message_en: 'kind_id is not an active lookup row' }],
  })
}

async function assertWorkPackage(
  tx: Tx,
  packageId: string,
  contractId: string,
  entityId: string | null,
  usedOn: string,
): Promise<void> {
  const { rows } = await tx.query<{ id: string; in_force: boolean }>(
    `SELECT id,
            (valid_from <= $4::date AND (valid_to IS NULL OR $4::date < valid_to)) AS in_force
       FROM work_package
      WHERE id = $1
        AND commercial_contract_id = $2
        AND legal_entity_id = COALESCE($3::text, default_legal_entity_id())`,
    [packageId, contractId, entityId, usedOn],
  )
  const row = rows[0]
  if (!row) throw notFound('work package', packageId)
  // PD-39's half-open [valid_from, valid_to): a usage outside its package's dates would
  // write a billing line no invoice for that period can take (the invoice checks the
  // package too) — refuse it at the door (wave-1 HTTP walk, 23 Sep 2026).
  if (!row.in_force) {
    throw validation(`work package ${packageId} is not in force on ${usedOn}`, {
      fields: [
        { path: 'work_package_id', code: 'not_in_force', message_en: 'the work package is not in force on used_on' },
      ],
    })
  }
}

async function assertReasonCode(
  tx: Tx,
  reasonCodeId: string,
  entityId: string | null,
  note: string | null | undefined,
): Promise<void> {
  const { rows } = await tx.query<{ id: string; requires_note: boolean }>(
    `SELECT id, requires_note
       FROM reason_code
      WHERE id = $1
        AND legal_entity_id = COALESCE($2::text, default_legal_entity_id())
        AND retired_at IS NULL`,
    [reasonCodeId, entityId],
  )
  if (!rows[0]) {
    throw validation(`reason_code_id ${reasonCodeId} does not resolve in the caller's legal entity`, {
      fields: [{ path: 'reason_code_id', code: 'not_found', message_en: 'reason code was not found' }],
    })
  }
  if (rows[0].requires_note && (note === null || note === undefined || note.trim().length < 3)) {
    throw validation(`reason_code_id ${reasonCodeId} requires a note`, {
      fields: [{ path: 'note', code: 'required', message_en: 'this reason code requires a note' }],
    })
  }
}

function auditSubjectEntity(row: Record<string, unknown>): string {
  const id = row['legal_entity_id']
  if (typeof id !== 'string' || id.length === 0) throw new Error('audited billing subject has no legal entity')
  return id
}

async function audit(
  ctx: BillingWriteContext,
  entityType: string,
  entityId: string,
  action: 'create' | 'update' | 'archive' | 'void',
  before: Record<string, unknown> | null,
  after: Record<string, unknown>,
  reasonCodeId: string | null = null,
): Promise<void> {
  await createAuditWriter().write({
    actorId: ctx.actorId,
    legalEntityId: auditSubjectEntity(after),
    actorRole: ctx.actorRole,
    realm: ctx.realm,
    entityType,
    entityId,
    action,
    before,
    after,
    reason: ctx.reason ?? null,
    reasonCodeId,
    ip: ctx.ip ?? null,
    station: ctx.station ?? null,
    requestId: ctx.requestId,
  })
}

async function prepareItemVersion(
  tx: Tx,
  seriesId: string,
  input: NonLaborItemWrite,
  excludeId?: string,
): Promise<void> {
  const { rows } = await tx.query<ItemVersion>(
    `SELECT id, valid_from::text AS valid_from,
            valid_to::text AS valid_to, retired_at
       FROM non_labor_item
      WHERE series_id = $1
        AND ($2::text IS NULL OR id <> $2)
        AND retired_at IS NULL
      ORDER BY valid_from
      FOR UPDATE`,
    [seriesId, excludeId ?? null],
  )

  for (const row of rows) {
    if (row.valid_from === input.valid_from) {
      throw validation(`non-labor item series ${seriesId} already has a live version at ${input.valid_from}`, {
        fields: [{ path: 'valid_from', code: 'duplicate', message_en: 'a live version already starts on this date' }],
      })
    }
    const predecessorOverlaps =
      row.valid_from < input.valid_from && (row.valid_to === null || input.valid_from < row.valid_to)
    if (predecessorOverlaps) {
      await tx.query(
        `UPDATE non_labor_item
            SET valid_to = $2::date, retired_at = COALESCE(retired_at, now())
          WHERE id = $1`,
        [row.id, input.valid_from],
      )
    }
    const successorOverlaps =
      row.valid_from > input.valid_from &&
      (input.valid_to === null || input.valid_to === undefined || row.valid_from < input.valid_to)
    if (successorOverlaps) {
      throw validation(`non-labor item series ${seriesId} overlaps version ${row.id}`, {
        fields: [{ path: 'valid_from', code: 'overlap', message_en: 'the dated versions overlap' }],
      })
    }
  }
}

export class PgNonLaborService implements NonLaborService {
  async listItems(ctx: ScopeContext, query: NonLaborItemsListQuery): Promise<NonLaborItemsListResponse> {
    const base = {
      text: `SELECT ${itemColumns('nli')}
               FROM non_labor_item nli
              WHERE nli.commercial_contract_id = $1
                AND (($2::date IS NULL AND nli.retired_at IS NULL)
                     OR ($2::date IS NOT NULL
                         AND nli.valid_from <= $2::date
                         AND (nli.valid_to IS NULL OR $2::date < nli.valid_to)))`,
      values: [query.contract, query.as_of ?? null] as unknown[],
    }
    const queryWithScope = scoped(base, ctx, { legal_entity: 'nli.legal_entity_id' })

    return pagedList(appPool(), {
      select: '*',
      from: `(${queryWithScope.text}) AS scoped_item`,
      values: queryWithScope.values,
      orderBy: ['description_ar ASC', 'valid_from DESC', 'id ASC'],
      aggregates: { active_count: 'count(*)::int' },
      mapRow: mapItem,
      mapTotals: (raw) => ({ active_count: Number(raw.active_count ?? 0) }),
      page: pageOf(query),
    })
  }

  async createItem(input: NonLaborItemWrite, context: WriteContext): Promise<NonLaborItemResponse> {
    const ctx = context as BillingWriteContext
    assertRange(input.valid_from, input.valid_to)
    assertNonNegativeMoney(input.unit_rate, 'unit_rate')
    if (input.cost_rate !== null && input.cost_rate !== undefined) assertNonNegativeMoney(input.cost_rate, 'cost_rate')
    const entityId = entityParam(ctx)
    const id = ulid()
    const seriesId = input.series_id ?? ulid()

    const row = await inTransaction(async (tx) => {
      await assertContract(tx, input.commercial_contract_id, entityId)
      await assertKind(tx, input.kind_id)
      if (input.series_id) {
        const { rows: seriesRows } = await tx.query<{ id: string }>(
          `SELECT id FROM non_labor_item_series
            WHERE id = $1 AND legal_entity_id = COALESCE($2::text, default_legal_entity_id())
              AND commercial_contract_id = $3 FOR UPDATE`,
          [seriesId, entityId, input.commercial_contract_id],
        )
        if (!seriesRows[0]) throw validation('non-labor item series belongs to another contract', {
          fields: [{ path: 'series_id', code: 'invalid', message_en: 'series does not belong to this contract' }],
        })
      } else {
        await tx.query(
          `INSERT INTO non_labor_item_series (id, legal_entity_id, commercial_contract_id)
           VALUES ($1, COALESCE($2::text, default_legal_entity_id()), $3)`,
          [seriesId, entityId, input.commercial_contract_id],
        )
      }
      await prepareItemVersion(tx, seriesId, input)
      await assertItemNameAvailable(tx, input.commercial_contract_id, input.description_ar, seriesId)
      const { rows } = await tx.query<Record<string, unknown>>(
        `INSERT INTO non_labor_item
           (id, legal_entity_id, commercial_contract_id, series_id, kind_id, description_ar,
            description_en, uom, unit_rate, cost_rate, valid_from, valid_to, created_by)
         VALUES ($1, COALESCE($2::text, default_legal_entity_id()), $3, $4, $5, $6, $7,
                 $8, $9::numeric, $10::numeric, $11::date, $12::date, $13)
         RETURNING ${itemColumns()}`,
        [
          id,
          entityId,
          input.commercial_contract_id,
          seriesId,
          input.kind_id,
          input.description_ar,
          input.description_en ?? null,
          input.uom,
          input.unit_rate,
          input.cost_rate ?? null,
          input.valid_from,
          input.valid_to ?? null,
          ctx.actorId,
        ],
      )
      const inserted = rows[0]
      if (!inserted) throw new Error(`non-labor item ${id} insert returned no row`)
      await audit(ctx, 'non_labor_item', id, 'create', null, inserted)
      return inserted
    })

    return { item: mapItem(row) }
  }

  async updateItem(
    itemId: string,
    input: NonLaborItemWrite,
    context: WriteContext,
  ): Promise<NonLaborItemResponse> {
    const ctx = context as BillingWriteContext
    assertRange(input.valid_from, input.valid_to)
    assertNonNegativeMoney(input.unit_rate, 'unit_rate')
    if (input.cost_rate !== null && input.cost_rate !== undefined) assertNonNegativeMoney(input.cost_rate, 'cost_rate')
    const entityId = entityParam(ctx)

    const row = await inTransaction(async (tx) => {
      const { rows } = await tx.query<Record<string, unknown>>(
        `SELECT ${itemColumns()}
           FROM non_labor_item
          WHERE id = $1
            AND legal_entity_id = COALESCE($2::text, default_legal_entity_id())
          FOR UPDATE`,
        [itemId, entityId],
      )
      const before = rows[0]
      if (!before) throw notFound('non-labor item', itemId)
      if (input.series_id !== undefined && input.series_id !== String(before.series_id)) {
        throw validation('a non-labor item version cannot move to another series', {
          fields: [{ path: 'series_id', code: 'immutable', message_en: 'series_id cannot change' }],
        })
      }
      if (String(before.commercial_contract_id) !== input.commercial_contract_id) {
        throw validation('a non-labor item cannot move to another commercial contract', {
          fields: [{ path: 'commercial_contract_id', code: 'immutable', message_en: 'commercial_contract_id cannot change' }],
        })
      }
      await assertContract(tx, input.commercial_contract_id, entityId)
      await assertKind(tx, input.kind_id)
      await assertItemNameAvailable(
        tx,
        input.commercial_contract_id,
        input.description_ar,
        String(before.series_id),
        itemId,
      )
      const beforeValidFrom = String(before.valid_from)
      if (input.valid_from < beforeValidFrom) {
        throw validation('a non-labor item update cannot move backwards in time', {
          fields: [{ path: 'valid_from', code: 'before', message_en: 'valid_from cannot move backwards' }],
        })
      }

      if (input.valid_from === beforeValidFrom) {
        if (beforeValidFrom <= today()) throw datedRowStarted(itemId, beforeValidFrom)
        await prepareItemVersion(tx, String(before.series_id), input, itemId)
        const { rows: updatedRows } = await tx.query<Record<string, unknown>>(
          `UPDATE non_labor_item
              SET kind_id = $2, description_ar = $3, description_en = $4,
                  uom = $5, unit_rate = $6::numeric, cost_rate = $7::numeric,
                  valid_from = $8::date, valid_to = $9::date
            WHERE id = $1 AND retired_at IS NULL
            RETURNING ${itemColumns()}`,
          [
            itemId,
            input.kind_id,
            input.description_ar,
            input.description_en ?? null,
            input.uom,
            input.unit_rate,
            input.cost_rate ?? null,
            input.valid_from,
            input.valid_to ?? null,
          ],
        )
        const updated = updatedRows[0]
        if (!updated) throw datedRowStarted(itemId, beforeValidFrom)
        await audit(ctx, 'non_labor_item', itemId, 'update', before, updated)
        return updated
      }

      await prepareItemVersion(tx, String(before.series_id), input, itemId)
      const { rows: retiredRows } = await tx.query<Record<string, unknown>>(
        `UPDATE non_labor_item
            SET valid_to = CASE
                  WHEN valid_to IS NULL OR $2::date < valid_to THEN $2::date
                  ELSE valid_to
                END,
                retired_at = COALESCE(retired_at, now())
          WHERE id = $1
          RETURNING ${itemColumns()}`,
        [itemId, input.valid_from],
      )
      const retired = retiredRows[0]
      if (!retired) throw new Error(`non-labor item ${itemId} does not exist`)
      await audit(ctx, 'non_labor_item', itemId, 'archive', before, retired)

      const successorId = ulid()
      const { rows: successorRows } = await tx.query<Record<string, unknown>>(
        `INSERT INTO non_labor_item
           (id, legal_entity_id, commercial_contract_id, series_id, kind_id, description_ar,
            description_en, uom, unit_rate, cost_rate, valid_from, valid_to, created_by)
         VALUES ($1, COALESCE($2::text, default_legal_entity_id()), $3, $4, $5, $6, $7,
                 $8, $9::numeric, $10::numeric, $11::date, $12::date, $13)
         RETURNING ${itemColumns()}`,
        [
          successorId,
          entityId,
          input.commercial_contract_id,
          String(before.series_id),
          input.kind_id,
          input.description_ar,
          input.description_en ?? null,
          input.uom,
          input.unit_rate,
          input.cost_rate ?? null,
          input.valid_from,
          input.valid_to ?? null,
          ctx.actorId,
        ],
      )
      const successor = successorRows[0]
      if (!successor) throw new Error(`non-labor item ${successorId} insert returned no row`)
      await audit(ctx, 'non_labor_item', successorId, 'create', null, successor)
      return successor
    })

    return { item: mapItem(row) }
  }

  async retireItem(
    itemId: string,
    input: { reason_code_id: string; note?: string | null },
    context: WriteContext,
  ): Promise<NonLaborItemResponse> {
    const ctx = context as BillingWriteContext
    const entityId = entityParam(ctx)
    const row = await inTransaction(async (tx) => {
      const { rows } = await tx.query<Record<string, unknown>>(
        `SELECT ${itemColumns()}
           FROM non_labor_item
          WHERE id = $1
            AND legal_entity_id = COALESCE($2::text, default_legal_entity_id())
          FOR UPDATE`,
        [itemId, entityId],
      )
      const before = rows[0]
      if (!before) throw notFound('non-labor item', itemId)
      await assertReasonCode(tx, input.reason_code_id, entityId, input.note)
      const retirementDate = today()
      const validFrom = String(before.valid_from)
      if (validFrom >= retirementDate) throw retirementBeforeStart(itemId, validFrom, retirementDate)
      const beforeValidTo =
        before.valid_to === null || before.valid_to === undefined ? null : String(before.valid_to)
      if (
        before.retired_at !== null &&
        before.retired_at !== undefined &&
        beforeValidTo !== null &&
        beforeValidTo <= retirementDate
      ) {
        return before
      }
      const { rows: retiredRows } = await tx.query<Record<string, unknown>>(
        `UPDATE non_labor_item
            SET valid_to = CASE
                  WHEN valid_to IS NULL OR $2::date < valid_to THEN $2::date
                  ELSE valid_to
                END,
                retired_at = COALESCE(retired_at, now())
          WHERE id = $1
          RETURNING ${itemColumns()}`,
        [itemId, retirementDate],
      )
      const retired = retiredRows[0]
      if (!retired) throw new Error(`non-labor item ${itemId} does not exist`)
      await audit(ctx, 'non_labor_item', itemId, 'archive', before, retired, input.reason_code_id)
      return retired
    })
    return { item: mapItem(row) }
  }

  async recordUsage(input: NonLaborUsageCreateRequest, context: WriteContext): Promise<NonLaborUsageResponse> {
    const ctx = context as BillingWriteContext
    assertNonNegativeMoney(input.quantity, 'quantity')
    const entityId = entityParam(ctx)
    const usageId = ulid()
    const lineId = ulid()

    const row = await inTransaction(async (tx) => {
      const { rows: seriesRows } = await tx.query<{ id: string }>(
        `SELECT id FROM non_labor_item_series
          WHERE id = $1 AND legal_entity_id = COALESCE($2::text, default_legal_entity_id())`,
        [input.series_id, entityId],
      )
      if (!seriesRows[0]) throw notFound('non-labor item series', input.series_id)

      // 0706 keeps a retired predecessor as history; dated validity, not retired_at,
      // chooses the rate for a late-entered usage (spec §2.2 step 4b).
      const { rows: inForceRows } = await tx.query<Record<string, unknown>>(
        `SELECT ${itemColumns()}
           FROM non_labor_item
          WHERE series_id = $1
            AND legal_entity_id = COALESCE($2::text, default_legal_entity_id())
            AND valid_from <= $3::date
            AND (valid_to IS NULL OR $3::date < valid_to)
          ORDER BY valid_from DESC, id ASC
          LIMIT 1`,
        [input.series_id, entityId, input.used_on],
      )
      const inForce = inForceRows[0]
      if (!inForce) {
        throw validation(`no non-labor item is in force on ${input.used_on}`, {
          fields: [{ path: 'series_id', code: 'not_in_force', message_en: 'no item is in force on used_on' }],
        })
      }
      const uom = String(inForce.uom)
      if (uom !== 'unit' && uom !== 'month') {
        throw validation(`non-labor item series ${input.series_id} has unsupported usage uom ${uom}`, {
          fields: [{ path: 'uom', code: 'unsupported', message_en: 'non-labor usage must use unit or month' }],
        })
      }
      const contractId = String(inForce.commercial_contract_id)
      await assertWorkPackage(tx, input.work_package_id, contractId, entityId, input.used_on)

      // `unit_rate` is accepted by the wire contract for compatibility, but the dated
      // catalog row is authoritative: step 4b never resolves a non-labor price from the
      // price list and never trusts a client-supplied replacement rate.
      const unitRate = String(inForce.unit_rate)
      const money = lineAmount({ quantity: input.quantity, unitRate })
      const period = input.used_on.slice(0, 7)

      const { rows: usageRows } = await tx.query<Record<string, unknown>>(
        `INSERT INTO non_labor_usage
           (id, legal_entity_id, non_labor_item_id, work_package_id, commercial_contract_id,
            period, used_on, quantity, unit_rate, note, evidence_key, recorded_by)
         VALUES ($1, COALESCE($2::text, default_legal_entity_id()), $3, $4, $5,
                 $6, $7::date, $8::numeric, $9::numeric, $10, $11, $12)
         RETURNING ${usageColumns()}`,
        [
          usageId,
          entityId,
          String(inForce.id),
          input.work_package_id,
          contractId,
          period,
          input.used_on,
          input.quantity,
          unitRate,
          input.note ?? null,
          input.evidence_key ?? null,
          ctx.actorId,
        ],
      )
      const usage = usageRows[0]
      if (!usage) throw new Error(`non-labor usage ${usageId} insert returned no row`)

      const { rows: lineRows } = await tx.query<Record<string, unknown>>(
        `INSERT INTO billing_line
           (id, legal_entity_id, source_kind, period_of_work, work_package_id,
            commercial_contract_id, hour_class, classification_source, quantity, uom,
            unit_rate, rate_source, non_labor_usage_id, exact_amount, amount, billable, status)
         VALUES ($1, COALESCE($2::text, default_legal_entity_id()), 'non_labor', $3,
                 $4, $5, 'non_labor', 'none', $6::numeric, $7, $8::numeric,
                 'non_labor_item', $9, $10::numeric, $11::numeric, true, 'draft')
         RETURNING id, legal_entity_id, source_kind, period_of_work, work_package_id,
                   commercial_contract_id, hour_class, classification_source, quantity, uom,
                   unit_rate, rate_source, non_labor_usage_id, exact_amount, amount,
                   billable, status, created_at`,
        [
          lineId,
          entityId,
          period,
          input.work_package_id,
          contractId,
          input.quantity,
          uom,
          unitRate,
          usageId,
          money.exactAmount,
          money.amount,
        ],
      )
      const line = lineRows[0]
      if (!line) throw new Error(`billing line ${lineId} insert returned no row`)

      const { rows: updatedUsageRows } = await tx.query<Record<string, unknown>>(
        `UPDATE non_labor_usage
            SET billing_line_id = $2
          WHERE id = $1
          RETURNING ${usageColumns()}`,
        [usageId, lineId],
      )
      const updatedUsage = updatedUsageRows[0]
      if (!updatedUsage) throw new Error(`non-labor usage ${usageId} does not exist`)

      await createAuditWriter().writeMany([
        {
          actorId: ctx.actorId,
          legalEntityId: auditSubjectEntity(updatedUsage),
          actorRole: ctx.actorRole,
          realm: ctx.realm,
          entityType: 'non_labor_usage',
          entityId: usageId,
          action: 'create',
          before: null,
          after: updatedUsage,
          reason: ctx.reason ?? null,
          reasonCodeId: null,
          ip: ctx.ip ?? null,
          station: ctx.station ?? null,
          requestId: ctx.requestId,
        },
        {
          actorId: ctx.actorId,
          legalEntityId: auditSubjectEntity(updatedUsage),
          actorRole: ctx.actorRole,
          realm: ctx.realm,
          entityType: 'billing_line',
          entityId: lineId,
          action: 'create',
          before: null,
          after: line,
          reason: ctx.reason ?? null,
          reasonCodeId: null,
          ip: ctx.ip ?? null,
          station: ctx.station ?? null,
          requestId: ctx.requestId,
        },
      ])
      return updatedUsage
    })

    return { usage: mapUsage(row) }
  }

  async listUsage(ctx: ScopeContext, query: NonLaborUsageListQuery): Promise<NonLaborUsageListResponse> {
    const values: unknown[] = []
    const where: string[] = []
    if (query.package !== undefined) {
      values.push(query.package)
      where.push(`nlu.work_package_id = $${values.length}`)
    }
    if (query.period !== undefined) {
      values.push(query.period)
      where.push(`nlu.period = $${values.length}`)
    }
    const base = {
      text: `SELECT ${usageColumns('nlu')}, bl.status AS line_status, bl.amount AS line_amount
               FROM non_labor_usage nlu
               LEFT JOIN billing_line bl ON bl.id = nlu.billing_line_id
              WHERE ${where.length ? `${where.join(' AND ')} AND ` : ''}TRUE`,
      values,
    }
    const queryWithScope = scoped(base, ctx, { legal_entity: 'nlu.legal_entity_id' })

    return pagedList(appPool(), {
      select: '*',
      from: `(${queryWithScope.text}) AS scoped_usage`,
      values: queryWithScope.values,
      orderBy: ['used_on DESC', 'id DESC'],
      aggregates: {
        total_amount:
          `COALESCE(sum(line_amount) FILTER (WHERE voided_at IS NULL AND ` +
          `(line_status IS NULL OR line_status <> 'void')), 0)::text`,
      },
      mapRow: mapUsage,
      mapTotals: (raw) => ({ total_amount: String(raw.total_amount ?? '0') }),
      page: pageOf(query),
    })
  }

  async voidUsage(
    usageId: string,
    input: NonLaborUsageVoidRequest,
    context: WriteContext,
  ): Promise<NonLaborUsageResponse> {
    const ctx = context as BillingWriteContext
    const entityId = entityParam(ctx)
    const row = await inTransaction(async (tx) => {
      const { rows } = await tx.query<UsageWithLine>(
        `SELECT ${usageColumns('nlu')}, bl.status AS line_status
           FROM non_labor_usage nlu
           LEFT JOIN billing_line bl ON bl.id = nlu.billing_line_id
          WHERE nlu.id = $1
            AND nlu.legal_entity_id = COALESCE($2::text, default_legal_entity_id())
          FOR UPDATE OF nlu`,
        [usageId, entityId],
      )
      const before = rows[0]
      if (!before) throw notFound('non-labor usage', usageId)
      await assertReasonCode(tx, input.reason_code_id, entityId, input.note)
      if (before.voided_at !== null && before.voided_at !== undefined) return before
      const lineStatus = before.line_status
      if (lineStatus !== 'draft') {
        throw new UseCorrection({ billingLineId: String(before.billing_line_id), status: lineStatus ?? undefined })
      }
      const { rows: lineRows } = await tx.query<Record<string, unknown>>(
        `UPDATE billing_line
            SET status = 'void'
          WHERE id = $1 AND status = 'draft'
          RETURNING id, status`,
        [before.billing_line_id],
      )
      if (!lineRows[0]) {
        throw new UseCorrection({ billingLineId: String(before.billing_line_id), status: lineStatus ?? undefined })
      }
      const { rows: usageRows } = await tx.query<Record<string, unknown>>(
        `UPDATE non_labor_usage
            SET voided_at = now(), void_reason_code_id = $2
          WHERE id = $1
          RETURNING ${usageColumns()}`,
        [usageId, input.reason_code_id],
      )
      const after = usageRows[0]
      if (!after) throw new Error(`non-labor usage ${usageId} does not exist`)
      const reason = input.note ?? ctx.reason ?? null
      await createAuditWriter().writeMany([
        {
          actorId: ctx.actorId,
          legalEntityId: auditSubjectEntity(after),
          actorRole: ctx.actorRole,
          realm: ctx.realm,
          entityType: 'billing_line',
          entityId: String(before.billing_line_id),
          action: 'void',
          before: { id: before.billing_line_id, status: lineStatus },
          after: lineRows[0],
          reason,
          reasonCodeId: input.reason_code_id,
          ip: ctx.ip ?? null,
          station: ctx.station ?? null,
          requestId: ctx.requestId,
        },
        {
          actorId: ctx.actorId,
          legalEntityId: auditSubjectEntity(after),
          actorRole: ctx.actorRole,
          realm: ctx.realm,
          entityType: 'non_labor_usage',
          entityId: usageId,
          action: 'void',
          before,
          after,
          reason,
          reasonCodeId: input.reason_code_id,
          ip: ctx.ip ?? null,
          station: ctx.station ?? null,
          requestId: ctx.requestId,
        },
      ])
      return after
    })

    return { usage: mapUsage(row) }
  }
}
