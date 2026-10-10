import { ulid } from 'ulid'
import { NotFoundException } from '@nestjs/common'
import {
  DOMAIN_ERROR_CODES,
  DomainError,
  invoiceTemplateLayoutSchema,
  type InvoiceTemplateResponse,
  type InvoiceTemplateRow,
  type InvoiceTemplateWrite,
  type InvoiceTemplatesListResponse,
  type InvoiceTemplatesListQuery,
} from '@tajwal/contracts'
import { scoped, type ScopeContext } from '../../../kernel/iam/index.js'
import { createAuditWriter } from '../../../kernel/audit/index.js'
import { appPool } from '../../../platform/db/pool.js'
import { inTransaction, type Tx } from '../../../platform/db/tx.js'
import { pagedList, pageOf } from '../../../platform/http/pagination.js'
import { today } from '../../../platform/time.js'
import type { WriteContext } from '../../../platform/db/repository.js'
import type { InvoiceTemplateService } from '../index.js'
import { priceListOwnerInContractChainSql } from '../pricing/contract-chain.js'

type BillingWriteContext = WriteContext & { legalEntityId?: string }

type TemplateVersion = {
  id: string
  valid_from: string
  valid_to: string | null
}

const TEMPLATE_COLUMNS = `
  id, legal_entity_id, series_id, name_ar, commercial_contract_id, layout,
  valid_from::text AS valid_from, valid_to::text AS valid_to, created_by, created_at`

function instant(value: unknown): string {
  return value instanceof Date ? value.toISOString() : String(value)
}

function validation(messageEn: string, details: Record<string, unknown> = {}): DomainError {
  return new DomainError({
    code: DOMAIN_ERROR_CODES.ValidationFailed,
    status: 422,
    messageAr: 'بيانات قالب الفاتورة غير صالحة',
    messageEn,
    details,
  })
}

function duplicateTemplateName(name: string): DomainError {
  return new DomainError({
    code: DOMAIN_ERROR_CODES.ValidationFailed,
    status: 409,
    messageAr: `يوجد قالب نشط بالاسم «${name}» لهذا العقد`,
    messageEn: `a live invoice template named "${name}" already exists in this contract scope`,
    details: { name_ar: name },
  })
}

async function assertTemplateNameAvailable(
  tx: Tx,
  legalEntityId: string | null,
  contractId: string | null,
  name: string,
  seriesId: string,
): Promise<void> {
  await tx.query(
    `SELECT pg_advisory_xact_lock(hashtextextended(
       'invoice-template:' || COALESCE($1::text, default_legal_entity_id()) || ':' ||
       COALESCE($2::text, '<shared>') || ':' || lower(btrim($3)), 0))`,
    [legalEntityId, contractId, name],
  )
  const { rows } = await tx.query<{ id: string }>(
    `SELECT id FROM invoice_template
      WHERE legal_entity_id = COALESCE($1::text, default_legal_entity_id())
        AND commercial_contract_id IS NOT DISTINCT FROM $2::text
        AND lower(btrim(name_ar)) = lower(btrim($3))
        AND valid_to IS NULL
        AND series_id <> $4
      LIMIT 1`,
    [legalEntityId, contractId, name, seriesId],
  )
  if (rows[0]) throw duplicateTemplateName(name)
}

function notFound(resource: string, id: string): NotFoundException {
  return new NotFoundException(`${resource} ${id} does not exist`)
}

function datedRowStarted(id: string, validFrom: string): DomainError {
  return new DomainError({
    code: DOMAIN_ERROR_CODES.DatedRowStarted,
    status: 409,
    messageAr: 'قالب الفاتورة بدأ سريانه بالفعل — أنشئ إصداراً جديداً',
    messageEn: `invoice template ${id} has already started (valid_from ${validFrom}); create a successor`,
    details: { invoice_template_id: id, valid_from: validFrom },
  })
}

function parseLayout(layout: unknown) {
  const parsed = invoiceTemplateLayoutSchema.safeParse(layout)
  if (!parsed.success) {
    throw validation('layout does not match the invoice template layout schema', {
      fields: parsed.error.issues.map((issue) => ({
        path: issue.path.join('.'),
        code: issue.code,
        message_en: issue.message,
        message_ar: 'قيمة غير صالحة',
      })),
    })
  }
  return parsed.data
}

function mapTemplate(row: Record<string, unknown>): InvoiceTemplateRow {
  const layout = parseLayout(row.layout ?? {})
  return {
    id: String(row.id),
    legal_entity_id: String(row.legal_entity_id),
    series_id: String(row.series_id),
    name_ar: String(row.name_ar),
    commercial_contract_id:
      row.commercial_contract_id === null || row.commercial_contract_id === undefined
        ? null
        : String(row.commercial_contract_id),
    layout,
    valid_from: String(row.valid_from),
    valid_to: row.valid_to === null || row.valid_to === undefined ? null : String(row.valid_to),
    created_by: row.created_by === null || row.created_by === undefined ? null : String(row.created_by),
    created_at: instant(row.created_at),
  }
}

function entityParam(ctx: BillingWriteContext): string | null {
  return ctx.legalEntityId ?? null
}

async function assertContract(tx: Tx, contractId: string | null | undefined, entityId: string | null): Promise<void> {
  if (contractId === null || contractId === undefined) return
  const { rows } = await tx.query<{ id: string }>(
    `SELECT id
       FROM commercial_contract
      WHERE id = $1
        AND legal_entity_id = COALESCE($2::text, default_legal_entity_id())`,
    [contractId, entityId],
  )
  if (!rows[0]) throw notFound('commercial contract', contractId)
}

function assertRange(validFrom: string, validTo: string | null | undefined): void {
  if (validTo !== null && validTo !== undefined && validFrom >= validTo) {
    throw validation('valid_to must be after valid_from', {
      fields: [{ path: 'valid_to', code: 'after', message_en: 'valid_to must be after valid_from' }],
    })
  }
}

/**
 * Invoice templates are dated configuration. When a later version is written, the
 * predecessor is closed at its start date; a started row is never rewritten in place.
 * This is the same half-open versioning rule the 0704 columns document and keeps an
 * issued invoice's template history explainable.
 */
async function prepareVersionRange(
  tx: Tx,
  seriesId: string,
  validFrom: string,
  validTo: string | null | undefined,
  excludeId?: string,
): Promise<void> {
  const { rows } = await tx.query<TemplateVersion>(
    `SELECT id, valid_from::text AS valid_from, valid_to::text AS valid_to
      FROM invoice_template
      WHERE series_id = $1
        AND ($2::text IS NULL OR id <> $2)
      ORDER BY valid_from
      FOR UPDATE`,
    [seriesId, excludeId ?? null],
  )

  for (const row of rows) {
    if (row.valid_from === validFrom) {
      throw validation(`invoice template series ${seriesId} already has a version at ${validFrom}`, {
        fields: [{ path: 'valid_from', code: 'duplicate', message_en: 'a version already starts on this date' }],
      })
    }

    const predecessorOverlaps =
      row.valid_from < validFrom && (row.valid_to === null || validFrom < row.valid_to)
    if (predecessorOverlaps) {
      await tx.query(
        `UPDATE invoice_template
            SET valid_to = $2::date
          WHERE id = $1
            AND (valid_to IS NULL OR $2::date < valid_to)`,
        [row.id, validFrom],
      )
    }

    const successorOverlaps =
      row.valid_from > validFrom && (validTo === null || validTo === undefined || row.valid_from < validTo)
    if (successorOverlaps) {
      throw validation(`invoice template version in series ${seriesId} overlaps version ${row.id}`, {
        fields: [{ path: 'valid_from', code: 'overlap', message_en: 'the dated versions overlap' }],
      })
    }
  }
}

async function readTemplateForUpdate(
  tx: Tx,
  id: string,
  entityId: string | null,
): Promise<Record<string, unknown>> {
  const { rows } = await tx.query<Record<string, unknown>>(
    `SELECT ${TEMPLATE_COLUMNS}
       FROM invoice_template
      WHERE id = $1
        AND legal_entity_id = COALESCE($2::text, default_legal_entity_id())
      FOR UPDATE`,
    [id, entityId],
  )
  const row = rows[0]
  if (!row) throw notFound('invoice template', id)
  return row
}

async function audit(
  ctx: BillingWriteContext,
  entityId: string,
  action: 'create' | 'update',
  before: Record<string, unknown> | null,
  after: Record<string, unknown>,
): Promise<void> {
  const legalEntityId = after['legal_entity_id']
  if (typeof legalEntityId !== 'string' || legalEntityId.length === 0) {
    throw new Error('audited invoice template has no legal entity')
  }
  await createAuditWriter().write({
    actorId: ctx.actorId,
    legalEntityId,
    actorRole: ctx.actorRole,
    realm: ctx.realm,
    entityType: 'invoice_template',
    entityId,
    action,
    before,
    after,
    reason: ctx.reason ?? null,
    reasonCodeId: null,
    ip: ctx.ip ?? null,
    station: ctx.station ?? null,
    requestId: ctx.requestId,
  })
}

export class PgInvoiceTemplateService implements InvoiceTemplateService {
  async list(ctx: ScopeContext, query: InvoiceTemplatesListQuery): Promise<InvoiceTemplatesListResponse> {
    const values: unknown[] = []
    const where: string[] = []
    if (query.contract !== undefined) {
      values.push(query.contract)
      // Shared templates are entity-wide; owned templates follow price-list predecessor rules.
      where.push(
        `(t.commercial_contract_id IS NULL OR ${priceListOwnerInContractChainSql(
          `$${values.length}::text`,
          't.legal_entity_id',
          't.commercial_contract_id',
        )})`,
      )
    }
    const base = {
      text: `SELECT ${TEMPLATE_COLUMNS} FROM invoice_template t${where.length ? ` WHERE ${where.join(' AND ')}` : ''}`,
      values,
    }
    const queryWithScope = scoped(base, ctx, { legal_entity: 't.legal_entity_id' })

    return pagedList(appPool(), {
      select: '*',
      from: `(${queryWithScope.text}) AS scoped_template`,
      values: queryWithScope.values,
      orderBy: ['valid_from DESC', 'id ASC'],
      aggregates: {
        active_count:
          `count(*) FILTER (WHERE valid_from <= CURRENT_DATE::text AND ` +
          `(valid_to IS NULL OR CURRENT_DATE::text < valid_to))::int`,
      },
      mapRow: mapTemplate,
      mapTotals: (raw) => ({ active_count: Number(raw.active_count ?? 0) }),
      page: pageOf(query),
    })
  }

  async create(input: InvoiceTemplateWrite, context: WriteContext): Promise<InvoiceTemplateResponse> {
    const ctx = context as BillingWriteContext
    const layout = parseLayout(input.layout)
    assertRange(input.valid_from, input.valid_to)
    const id = ulid()
    const seriesId = input.series_id ?? ulid()
    const entityId = entityParam(ctx)

    const row = await inTransaction(async (tx) => {
      let contractId = input.commercial_contract_id ?? null
      if (input.series_id) {
        const { rows: seriesRows } = await tx.query<{ id: string; commercial_contract_id: string | null }>(
          `SELECT id, commercial_contract_id FROM invoice_template_series
            WHERE id = $1
              AND legal_entity_id = COALESCE($2::text, default_legal_entity_id())
            FOR UPDATE`,
          [seriesId, entityId],
        )
        const series = seriesRows[0]
        if (!series || (input.commercial_contract_id !== undefined &&
            input.commercial_contract_id !== series.commercial_contract_id)) {
          throw validation('invoice template series and contract cannot be changed', {
          fields: [{ path: 'series_id', code: 'invalid', message_en: 'series does not belong to this contract' }],
          })
        }
        contractId = series.commercial_contract_id
      } else {
        await assertContract(tx, contractId, entityId)
        await tx.query(
          `INSERT INTO invoice_template_series (id, legal_entity_id, commercial_contract_id)
           VALUES ($1, COALESCE($2::text, default_legal_entity_id()), $3)`,
          [seriesId, entityId, contractId],
        )
      }
      await assertContract(tx, contractId, entityId)
      await assertTemplateNameAvailable(tx, entityId, contractId, input.name_ar, seriesId)
      await prepareVersionRange(tx, seriesId, input.valid_from, input.valid_to)
      const { rows } = await tx.query<Record<string, unknown>>(
        `INSERT INTO invoice_template
           (id, legal_entity_id, series_id, name_ar, commercial_contract_id, layout,
            valid_from, valid_to, created_by)
         VALUES ($1, COALESCE($2::text, default_legal_entity_id()), $3, $4, $5,
                 $6::jsonb, $7::date, $8::date, $9)
         RETURNING ${TEMPLATE_COLUMNS}`,
        [
          id,
          entityId,
          seriesId,
          input.name_ar,
          contractId,
          JSON.stringify(layout),
          input.valid_from,
          input.valid_to ?? null,
          ctx.actorId,
        ],
      )
      const inserted = rows[0]
      if (!inserted) throw new Error(`invoice template ${id} insert returned no row`)
      await audit(ctx, String(inserted.legal_entity_id), 'create', null, inserted)
      return inserted
    })

    return { template: mapTemplate(row) }
  }

  async update(
    templateId: string,
    input: InvoiceTemplateWrite,
    context: WriteContext,
  ): Promise<InvoiceTemplateResponse> {
    const ctx = context as BillingWriteContext
    const layout = parseLayout(input.layout)
    assertRange(input.valid_from, input.valid_to)
    const entityId = entityParam(ctx)

    const row = await inTransaction(async (tx) => {
      const before = await readTemplateForUpdate(tx, templateId, entityId)
      const beforeValidFrom = String(before.valid_from)
      const beforeSeriesId = String(before.series_id)
      const beforeContractId = typeof before.commercial_contract_id === 'string'
        ? before.commercial_contract_id
        : null
      const effectiveContractId = input.commercial_contract_id === undefined
        ? beforeContractId
        : input.commercial_contract_id
      if ((input.series_id !== undefined && input.series_id !== beforeSeriesId) ||
          effectiveContractId !== beforeContractId) {
        throw validation('an invoice template version cannot change its series or commercial contract', {
          fields: [{ path: 'series_id', code: 'immutable', message_en: 'series_id and commercial_contract_id cannot change' }],
        })
      }
      if (input.valid_from < beforeValidFrom) {
        throw validation('an invoice template update cannot move backwards in time', {
          fields: [{ path: 'valid_from', code: 'before', message_en: 'valid_from cannot move backwards' }],
        })
      }
      await assertContract(tx, effectiveContractId, entityId)
      await assertTemplateNameAvailable(tx, entityId, effectiveContractId, input.name_ar, beforeSeriesId)

      if (input.valid_from === beforeValidFrom) {
        if (beforeValidFrom <= today()) throw datedRowStarted(templateId, beforeValidFrom)
        const { rows } = await tx.query<Record<string, unknown>>(
          `UPDATE invoice_template
              SET name_ar = $2, layout = $3::jsonb, valid_from = $4::date, valid_to = $5::date
            WHERE id = $1
            RETURNING ${TEMPLATE_COLUMNS}`,
          [
            templateId,
            input.name_ar,
            JSON.stringify(layout),
            input.valid_from,
            input.valid_to ?? null,
          ],
        )
        const updated = rows[0]
        if (!updated) throw new Error(`invoice template ${templateId} does not exist`)
        await audit(ctx, String(updated.legal_entity_id), 'update', before, updated)
        return updated
      }

      await prepareVersionRange(tx, beforeSeriesId, input.valid_from, input.valid_to, templateId)
      if (String(before.valid_to) === 'null' || input.valid_from < String(before.valid_to)) {
        const { rows: closedRows } = await tx.query<Record<string, unknown>>(
          `UPDATE invoice_template
              SET valid_to = $2::date
            WHERE id = $1
            RETURNING ${TEMPLATE_COLUMNS}`,
          [templateId, input.valid_from],
        )
        const closed = closedRows[0]
        if (!closed) throw new Error(`invoice template ${templateId} does not exist`)
        await audit(ctx, String(closed.legal_entity_id), 'update', before, closed)
      }

      const successorId = ulid()
      const { rows } = await tx.query<Record<string, unknown>>(
        `INSERT INTO invoice_template
           (id, legal_entity_id, series_id, name_ar, commercial_contract_id, layout,
            valid_from, valid_to, created_by)
         VALUES ($1, COALESCE($2::text, default_legal_entity_id()), $3, $4, $5,
                 $6::jsonb, $7::date, $8::date, $9)
         RETURNING ${TEMPLATE_COLUMNS}`,
        [
          successorId,
          entityId,
          beforeSeriesId,
          input.name_ar,
          effectiveContractId,
          JSON.stringify(layout),
          input.valid_from,
          input.valid_to ?? null,
          ctx.actorId,
        ],
      )
      const successor = rows[0]
      if (!successor) throw new Error(`invoice template ${successorId} insert returned no row`)
      await audit(ctx, String(successor.legal_entity_id), 'create', null, successor)
      return successor
    })

    return { template: mapTemplate(row) }
  }
}
