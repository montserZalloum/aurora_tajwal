import {
  DOMAIN_ERROR_CODES,
  DomainError,
} from '@tajwal/contracts'
import type {
  QuotationAcceptPreviewResponse,
  QuotationAcceptRequest,
  QuotationCreateRequest,
  QuotationLineRow,
  QuotationResponse,
  QuotationRow,
  QuotationsListQuery,
  QuotationsListResponse,
  QuotationSupersedeRequest,
  QuotationTransitionRequest,
  QuotationUpdateRequest,
} from '@tajwal/contracts'
import type pg from 'pg'
import { ulid } from 'ulid'
import { createAuditWriter, type AuditAction } from '../../../kernel/audit/index.js'
import { scoped, type ScopeContext } from '../../../kernel/iam/index.js'
import {
  createPriceListService,
  type PriceListAcceptanceItem,
} from '../../../kernel/org/index.js'
import { appPool } from '../../../platform/db/pool.js'
import type { WriteContext } from '../../../platform/db/repository.js'
import { inTransaction, type Tx } from '../../../platform/db/tx.js'
import { pagedList, type PageWindow } from '../../../platform/http/pagination.js'
import { priceListOwnerInContractChainSql } from '../pricing/contract-chain.js'
import type { QuotationService } from '../index.js'

type Queryable = Pick<pg.Pool | pg.PoolClient, 'query'>
type EntityWriteContext = WriteContext & { legalEntityId?: string }

type QuotationDbRow = {
  id: string
  legal_entity_id: string
  client_id: string
  number: string | null
  status: QuotationRow['status']
  title_ar: string
  valid_from: string
  valid_to: string | null
  currency: string
  tax_rate: string
  prepared_by: string
  prepared_at: Date | string
  approved_by: string | null
  sent_at: Date | string | null
  accepted_at: Date | string | null
  accepted_by: string | null
  accepted_by_contact: string | null
  accepted_evidence_key: string | null
  commercial_contract_id: string | null
  supersedes_quotation_id: string | null
  superseded_by_quotation_id: string | null
  notes: string | null
}

type QuotationLineDbRow = {
  id: string
  legal_entity_id: string
  quotation_id: string
  sort_order: number
  kind: QuotationLineRow['kind']
  billing_title_id: string | null
  grade_id: string | null
  person_id: string | null
  hour_class: QuotationLineRow['hour_class']
  uom: string
  unit_rate: string
  non_labor_item_ref: Record<string, unknown> | null
  valid_range: string | null
  note: string | null
  voided_at: Date | string | null
}

type PriceListSource = {
  id: string
  commercial_contract_id: string
  series_id: string
  valid_from: string
  valid_to: string | null
}

type AcceptancePlan = {
  preview: QuotationAcceptPreviewResponse
  contractId: string
  sourcePriceListId: string | null
  priceListSeriesId: string | null
  priceListValidTo: string | null
  items: PriceListAcceptanceItem[]
}

const quotationColumns = (alias: string): string => `
  ${alias}.id, ${alias}.legal_entity_id, ${alias}.client_id, ${alias}.number,
  ${alias}.status, ${alias}.title_ar, ${alias}.valid_from::text AS valid_from,
  ${alias}.valid_to::text AS valid_to, ${alias}.currency,
  ${alias}.tax_rate::text AS tax_rate, ${alias}.prepared_by, ${alias}.prepared_at,
  ${alias}.approved_by, ${alias}.sent_at, ${alias}.accepted_at, ${alias}.accepted_by,
  ${alias}.accepted_by_contact, ${alias}.accepted_evidence_key,
  ${alias}.commercial_contract_id, ${alias}.supersedes_quotation_id,
  ${alias}.superseded_by_quotation_id, ${alias}.notes`

const quotationLineColumns = (alias: string): string => `
  ${alias}.id, ${alias}.legal_entity_id, ${alias}.quotation_id, ${alias}.sort_order,
  ${alias}.kind, ${alias}.billing_title_id, ${alias}.grade_id, ${alias}.person_id,
  ${alias}.hour_class, ${alias}.uom, ${alias}.unit_rate::text AS unit_rate,
  ${alias}.non_labor_item_ref, ${alias}.valid_range::text AS valid_range,
  ${alias}.note, ${alias}.voided_at`

function instant(value: Date | string | null): string | null {
  if (value === null) return null
  return value instanceof Date ? value.toISOString() : value
}

function mapQuotation(row: QuotationDbRow): QuotationRow {
  return {
    id: row.id,
    legal_entity_id: row.legal_entity_id,
    client_id: row.client_id,
    number: row.number,
    status: row.status,
    title_ar: row.title_ar,
    valid_from: row.valid_from,
    valid_to: row.valid_to,
    currency: row.currency,
    tax_rate: row.tax_rate,
    prepared_by: row.prepared_by,
    prepared_at: instant(row.prepared_at) as string,
    approved_by: row.approved_by,
    sent_at: instant(row.sent_at),
    accepted_at: instant(row.accepted_at),
    accepted_by: row.accepted_by,
    accepted_by_contact: row.accepted_by_contact,
    accepted_evidence_key: row.accepted_evidence_key,
    commercial_contract_id: row.commercial_contract_id,
    supersedes_quotation_id: row.supersedes_quotation_id,
    superseded_by_quotation_id: row.superseded_by_quotation_id,
    notes: row.notes,
  }
}

function mapQuotationLine(row: QuotationLineDbRow): QuotationLineRow {
  return {
    id: row.id,
    legal_entity_id: row.legal_entity_id,
    quotation_id: row.quotation_id,
    sort_order: row.sort_order,
    kind: row.kind,
    billing_title_id: row.billing_title_id,
    grade_id: row.grade_id,
    person_id: row.person_id,
    hour_class: row.hour_class,
    uom: row.uom,
    unit_rate: row.unit_rate,
    non_labor_item_ref: row.non_labor_item_ref,
    valid_range: row.valid_range,
    note: row.note,
    voided_at: instant(row.voided_at),
  }
}

function pageOf(query: QuotationsListQuery): PageWindow {
  return {
    page: query.page,
    limit: query.limit,
    offset: (query.page - 1) * query.limit,
  }
}

function entityIdOf(ctx: WriteContext): string | null {
  return (ctx as EntityWriteContext).legalEntityId ?? null
}

function validationFailed(messageEn: string, fields?: readonly Record<string, unknown>[]): DomainError {
  return new DomainError({
    code: DOMAIN_ERROR_CODES.ValidationFailed,
    status: 422,
    messageAr: 'فشل التحقق من صحة طلب العرض',
    messageEn,
    details: fields === undefined ? {} : { fields: [...fields] },
  })
}

function notFound(entity: string, id: string): DomainError {
  const detailKey = `${entity.replaceAll(' ', '_')}_id`
  return new DomainError({
    code: DOMAIN_ERROR_CODES.ValidationFailed,
    status: 404,
    messageAr: 'المورد المطلوب غير موجود',
    messageEn: `${entity} ${id} does not exist`,
    details: { [detailKey]: id },
  })
}

function noCommercialContract(quotationId: string, clientId: string, validFrom: string): DomainError {
  return new DomainError({
    code: DOMAIN_ERROR_CODES.ValidationFailed,
    status: 409,
    messageAr: 'لا يمكن قبول العرض قبل إنشاء العقد التجاري في A-1',
    messageEn: 'create the contract in A-1 first',
    details: {
      quotation_id: quotationId,
      client_id: clientId,
      valid_from: validFrom,
      reason: 'NoCommercialContract',
    },
  })
}

function ambiguousPriceLists(
  contractId: string,
  validFrom: string,
  priceListIds: readonly string[],
): DomainError {
  return new DomainError({
    code: DOMAIN_ERROR_CODES.AmbiguousRuleResolution,
    status: 409,
    messageAr: 'توجد أكثر من قائمة أسعار سارية ولا يمكن اختيار واحدة تلقائياً',
    messageEn:
      `more than one non-draft price list is in force for commercial contract ${contractId} ` +
      `on ${validFrom}; name the lineage explicitly`,
    details: {
      commercial_contract_id: contractId,
      valid_from: validFrom,
      price_list_ids: [...priceListIds],
    },
  })
}

function stateConflict(quotation: QuotationRow, expected: string): DomainError {
  return new DomainError({
    code: DOMAIN_ERROR_CODES.ValidationFailed,
    status: 409,
    messageAr: 'لا يمكن تنفيذ الإجراء على العرض بحالته الحالية',
    messageEn:
      `quotation ${quotation.id} is ${quotation.status}; expected ${expected} ` +
      '(DS-59: only drafts are editable)',
    details: { quotation_id: quotation.id, status: quotation.status, expected },
  })
}

function lineValidation(sortOrder: number, messageEn: string): DomainError {
  return validationFailed(messageEn, [
    {
      path: `lines.${sortOrder - 1}`,
      code: 'invalid_labor_line',
      message_ar: 'بيانات سطر العمل غير مكتملة',
      message_en: messageEn,
    },
  ])
}

function acceptanceKey(item: {
  billing_title_id: string
  grade_id: string
  person_id: string | null
  hour_class: string
}): string {
  return [item.billing_title_id, item.grade_id, item.hour_class, item.person_id ?? ''].join('\u0000')
}

async function nextQuotationNumber(tx: Tx, legalEntityId: string): Promise<string> {
  const { rows } = await tx.query<{ year: number; ordinal: number }>(
    `INSERT INTO document_number_sequence (legal_entity_id, doc_kind, year, next)
     VALUES ($1, 'quotation', EXTRACT(YEAR FROM CURRENT_DATE)::int, 2)
     ON CONFLICT (legal_entity_id, doc_kind, year)
     DO UPDATE SET next = document_number_sequence.next + 1
     RETURNING year, next - 1 AS ordinal`,
    [legalEntityId],
  )
  const row = rows[0]
  if (!row) throw new Error('quotation number sequence did not return an allocation')
  return `QUO-${row.year}-${String(row.ordinal).padStart(4, '0')}`
}

async function ensureClient(
  tx: Queryable,
  clientId: string,
  legalEntityId: string | null,
): Promise<void> {
  const { rows } = await tx.query<{ id: string }>(
    `SELECT id
       FROM client
      WHERE id = $1
        AND legal_entity_id = COALESCE($2::text, default_legal_entity_id())`,
    [clientId, legalEntityId],
  )
  if (!rows[0]) throw notFound('client', clientId)
}

async function ensureCommercialContractForClient(
  tx: Queryable,
  commercialContractId: string | null | undefined,
  clientId: string,
  legalEntityId: string | null,
): Promise<void> {
  if (commercialContractId === null || commercialContractId === undefined) return
  const { rows } = await tx.query<{ id: string; client_id: string }>(
    `SELECT id, client_id
       FROM commercial_contract
      WHERE id = $1
        AND legal_entity_id = COALESCE($2::text, default_legal_entity_id())`,
    [commercialContractId, legalEntityId],
  )
  const contract = rows[0]
  if (!contract) throw notFound('commercial contract', commercialContractId)
  if (contract.client_id === clientId) return
  throw validationFailed(
    `commercial contract ${commercialContractId} must belong to quotation client ${clientId}`,
    [
      {
        path: 'commercial_contract_id',
        code: 'contract_client_mismatch',
        message_ar: 'العقد التجاري يجب أن يخص عميل العرض',
        message_en: 'the commercial contract must belong to the quotation client',
      },
    ],
  )
}

async function ensurePeople(
  tx: Queryable,
  lines: QuotationCreateRequest['lines'],
  legalEntityId: string | null,
): Promise<void> {
  const personIds = [...new Set(lines.flatMap((line) => (line.person_id ? [line.person_id] : [])))]
  if (personIds.length === 0) return
  const { rows } = await tx.query<{ id: string }>(
    `SELECT id
       FROM person
      WHERE id = ANY($1::text[])
        AND legal_entity_id = COALESCE($2::text, default_legal_entity_id())`,
    [personIds, legalEntityId],
  )
  const found = new Set(rows.map((row) => row.id))
  const missing = personIds.find((personId) => !found.has(personId))
  if (missing) throw notFound('person', missing)
}

async function insertLines(
  tx: Tx,
  quotationId: string,
  legalEntityId: string,
  lines: QuotationCreateRequest['lines'],
): Promise<void> {
  for (const [index, line] of lines.entries()) {
    await tx.query(
      `INSERT INTO quotation_line
         (id, legal_entity_id, quotation_id, sort_order, kind, billing_title_id,
          grade_id, person_id, hour_class, uom, unit_rate, non_labor_item_ref,
          valid_range, note)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::numeric,
               NULL, NULL, $12)`,
      [
        ulid(),
        legalEntityId,
        quotationId,
        index + 1,
        line.kind,
        line.billing_title_id ?? null,
        line.grade_id ?? null,
        line.person_id ?? null,
        line.hour_class ?? null,
        line.uom,
        line.unit_rate,
        line.note ?? null,
      ],
    )
  }
}

async function readLines(
  tx: Queryable,
  quotationId: string,
  legalEntityId: string,
): Promise<QuotationLineRow[]> {
  const { rows } = await tx.query<QuotationLineDbRow>(
    `SELECT ${quotationLineColumns('ql')}
       FROM quotation_line ql
      WHERE ql.quotation_id = $1
        AND ql.legal_entity_id = $2
        AND ql.voided_at IS NULL
      ORDER BY ql.sort_order, ql.id`,
    [quotationId, legalEntityId],
  )
  return rows.map(mapQuotationLine)
}

async function responseFromRow(
  tx: Queryable,
  row: QuotationDbRow,
): Promise<QuotationResponse> {
  return { quotation: mapQuotation(row), lines: await readLines(tx, row.id, row.legal_entity_id) }
}

async function writeQuotationAudit(args: {
  ctx: WriteContext
  quotationId: string
  action: AuditAction
  before: QuotationRow | null
  after: QuotationRow
  reason?: string
}): Promise<void> {
  await createAuditWriter().write({
    actorId: args.ctx.actorId,
    legalEntityId: args.after.legal_entity_id,
    actorRole: args.ctx.actorRole,
    realm: args.ctx.realm,
    entityType: 'quotation',
    entityId: args.quotationId,
    action: args.action,
    before: args.before as unknown as Record<string, unknown> | null,
    after: args.after as unknown as Record<string, unknown>,
    reason: args.reason ?? args.ctx.reason ?? null,
    reasonCodeId: null,
    ip: args.ctx.ip ?? null,
    station: args.ctx.station ?? null,
    requestId: args.ctx.requestId,
  })
}

async function loadScopedQuotation(
  ctx: ScopeContext,
  quotationId: string,
): Promise<QuotationResponse> {
  const quoteQuery = scoped(
    {
      text: `SELECT ${quotationColumns('q')} FROM quotation q
              WHERE q.id = $1 AND q.legal_entity_id = $2`,
      values: [quotationId, ctx.principal.legalEntityId],
    },
    ctx,
    { legal_entity: 'q.legal_entity_id' },
  )
  const { rows } = await appPool().query<QuotationDbRow>(quoteQuery.text, quoteQuery.values)
  const row = rows[0]
  if (!row) throw notFound('quotation', quotationId)

  const lineQuery = scoped(
    {
      text: `SELECT ${quotationLineColumns('ql')}
               FROM quotation_line ql
              WHERE ql.quotation_id = $1 AND ql.voided_at IS NULL`,
      values: [quotationId],
    },
    ctx,
    { legal_entity: 'ql.legal_entity_id' },
  )
  lineQuery.text += ' ORDER BY ql.sort_order, ql.id'
  const lineResult = await appPool().query<QuotationLineDbRow>(lineQuery.text, lineQuery.values)
  return { quotation: mapQuotation(row), lines: lineResult.rows.map(mapQuotationLine) }
}

async function loadLockedQuotation(
  tx: Tx,
  quotationId: string,
  legalEntityId: string | null,
): Promise<QuotationResponse> {
  const { rows } = await tx.query<QuotationDbRow>(
    `SELECT ${quotationColumns('q')}
       FROM quotation q
      WHERE q.id = $1
        AND q.legal_entity_id = COALESCE($2::text, default_legal_entity_id())
      FOR UPDATE`,
    [quotationId, legalEntityId],
  )
  const row = rows[0]
  if (!row) throw notFound('quotation', quotationId)
  return responseFromRow(tx, row)
}

async function loadPriceListSource(
  tx: Queryable,
  contract: {
    id: string
    price_list_id: string | null
    price_list_owner_id: string | null
    price_list_series_id: string | null
  },
  validFrom: string,
  legalEntityId: string,
): Promise<PriceListSource | null> {
  // A contract pointer names a price-list series, not one forever-current row
  // (R-25). A draft pointer still supplies the series, but cannot itself be
  // the source selected for acceptance (R-24).
  if (contract.price_list_id !== null && contract.price_list_owner_id === null) return null
  const ownerContractId = contract.price_list_owner_id ?? contract.id
  const lineageId = contract.price_list_id === null ? null : contract.price_list_series_id
  const { rows } = await tx.query<PriceListSource>(
    `SELECT p.id, p.commercial_contract_id, p.series_id,
            p.valid_from::text AS valid_from, p.valid_to::text AS valid_to
       FROM price_list p
      WHERE p.commercial_contract_id = $1
        AND p.legal_entity_id = $2
        AND p.status <> 'draft'
        AND p.valid_from <= $3::date
        AND (p.valid_to IS NULL OR $3::date < p.valid_to)
        AND ($4::text IS NULL OR p.series_id = $4)
        AND (
          $4::text IS NOT NULL
          OR NOT EXISTS (
            SELECT 1
              FROM department d
              JOIN price_list department_list
                ON department_list.id = d.price_list_override_id
             WHERE d.legal_entity_id = $2
               AND ${priceListOwnerInContractChainSql('$5::text', '$2::text', 'department_list.commercial_contract_id')}
               AND department_list.series_id = p.series_id
          )
        )
      ORDER BY p.series_id, p.valid_from, p.id`,
    [ownerContractId, legalEntityId, validFrom, lineageId, contract.id],
  )
  if (rows.length > 1) {
    throw ambiguousPriceLists(
      contract.id,
      validFrom,
      rows.map((row) => row.id),
    )
  }
  return rows[0] ?? null
}

async function buildAcceptancePlan(
  tx: Queryable,
  quotation: QuotationResponse,
): Promise<AcceptancePlan> {
  const quote = quotation.quotation
  await ensurePeople(tx, quotation.lines, quote.legal_entity_id)
  const legalEntityId = quote.legal_entity_id
  const explicitContractId = quote.commercial_contract_id
  const { rows: contracts } = await tx.query<{
    id: string
    client_id: string
    contract_number: string | null
    valid_from: string
    valid_to: string | null
    price_list_id: string | null
    price_list_owner_id: string | null
    price_list_series_id: string | null
  }>(
    `SELECT c.id, c.client_id, c.contract_number, c.valid_from::text AS valid_from,
            c.valid_to::text AS valid_to, c.price_list_id,
            pointed_price_list.commercial_contract_id AS price_list_owner_id,
            pointed_price_list.series_id AS price_list_series_id
       FROM commercial_contract c
       LEFT JOIN price_list pointed_price_list
        ON pointed_price_list.id = c.price_list_id
        AND pointed_price_list.legal_entity_id = c.legal_entity_id
        AND ${priceListOwnerInContractChainSql('c.id', 'c.legal_entity_id', 'pointed_price_list.commercial_contract_id')}
      WHERE c.legal_entity_id = $1
        AND ($2::text IS NULL OR c.id = $2)
        AND ($2::text IS NOT NULL OR c.client_id = $3)
        AND ($2::text IS NOT NULL OR c.valid_from <= $4::date)
        AND ($2::text IS NOT NULL OR c.valid_to IS NULL OR $4::date < c.valid_to)
      ORDER BY c.id`,
    [legalEntityId, explicitContractId, quote.client_id, quote.valid_from],
  )

  if (explicitContractId) {
    const explicitContract = contracts[0]
    if (!explicitContract) throw notFound('commercial contract', explicitContractId)
    if (
      explicitContract.client_id !== quote.client_id ||
      explicitContract.valid_from > quote.valid_from ||
      (explicitContract.valid_to !== null && quote.valid_from >= explicitContract.valid_to)
    ) {
      throw validationFailed(
        `commercial contract ${explicitContractId} must belong to the quotation client and be in force on ${quote.valid_from}`,
        [
          {
            path: 'commercial_contract_id',
            code: 'contract_not_in_force',
            message_ar: 'العقد التجاري يجب أن يخص العميل ويكون سارياً في تاريخ العرض',
            message_en: 'the commercial contract must belong to the client and be in force on valid_from',
          },
        ],
      )
    }
  } else if (contracts.length > 1) {
    throw validationFailed(
      'the quotation must name one of the commercial contracts in force on valid_from',
      [
        {
          path: 'commercial_contract_id',
          code: 'contract_selection_required',
          message_ar: 'يجب تحديد العقد التجاري عند وجود أكثر من عقد سارٍ',
          message_en: `more than one commercial contract is in force: ${contracts.map((row) => row.id).join(', ')}`,
          contract_ids: contracts.map((row) => row.id),
        },
      ],
    )
  }

  const contract = contracts[0]
  // R-24: 0101 has no draft commercial-contract status, so a client with no contract in force
  // is refused here — in the plan both the preview and the accept share — and the preview
  // never promises a `create_contract` the accept would then refuse.
  if (!contract) throw noCommercialContract(quote.id, quote.client_id, quote.valid_from)

  const source = await loadPriceListSource(tx, contract, quote.valid_from, legalEntityId)
  const previewPriceListId = source?.id ?? ulid()
  const existingRows = source
    ? (
        await tx.query<{
          billing_title_id: string
          grade_id: string
          person_id: string | null
          hour_class: string
        }>(
          `SELECT billing_title_id, grade_id, person_id, hour_class
             FROM price_list_item
            WHERE price_list_id = $1 AND archived_at IS NULL`,
          [source.id],
        )
      ).rows
    : []
  const existing = new Set(existingRows.map(acceptanceKey))
  const seen = new Set<string>()
  const items: PriceListAcceptanceItem[] = []

  for (const line of quotation.lines) {
    if (line.kind !== 'labor') continue
    if (!line.billing_title_id || !line.grade_id || !line.hour_class) {
      throw lineValidation(line.sort_order, 'a labor quotation line needs title, grade and hour class')
    }
    const item: PriceListAcceptanceItem = {
      billing_title_id: line.billing_title_id,
      grade_id: line.grade_id,
      person_id: line.person_id,
      hour_class: line.hour_class,
      unit_rate: line.unit_rate,
      uom: line.uom,
    }
    const key = acceptanceKey(item)
    if (seen.has(key)) {
      throw lineValidation(line.sort_order, 'a quotation cannot contain the same price-list cell twice')
    }
    seen.add(key)
    items.push(item)
  }

  return {
    preview: {
      price_list_rows_to_create: items.map((item) => ({
        price_list_id: previewPriceListId,
        billing_title_id: item.billing_title_id,
        grade_id: item.grade_id,
        person_id: item.person_id,
        hour_class: item.hour_class,
        unit_rate: item.unit_rate,
        action: existing.has(acceptanceKey(item)) ? 'amend' : 'create',
      })),
      contract_action: 'amend_contract',
    },
    contractId: contract.id,
    sourcePriceListId: source?.id ?? null,
    priceListSeriesId: source?.series_id ??
      (contract.price_list_owner_id === contract.id ? contract.price_list_series_id : null),
    priceListValidTo: source === null ? contract.valid_to : source.valid_to,
    items,
  }
}

export class PgQuotationService implements QuotationService {
  async get(ctx: ScopeContext, quotationId: string): Promise<QuotationResponse> {
    return loadScopedQuotation(ctx, quotationId)
  }

  async list(ctx: ScopeContext, query: QuotationsListQuery): Promise<QuotationsListResponse> {
    const conditions = ['q.legal_entity_id = $1']
    const values: unknown[] = [ctx.principal.legalEntityId]
    if (query.client) {
      values.push(query.client)
      conditions.push(`q.client_id = $${values.length}`)
    }
    if (query.status) {
      values.push(query.status)
      conditions.push(`q.status = $${values.length}`)
    }
    const scopedQuery = scoped(
      {
        text: 'SELECT ' + quotationColumns('q') + ' FROM quotation q WHERE ' + conditions.join(' AND '),
        values,
      },
      ctx,
      { legal_entity: 'q.legal_entity_id' },
    )

    return pagedList<QuotationRow, QuotationsListResponse['totals']>(appPool(), {
      select: 'scoped_quotations.*',
      from: '(' + scopedQuery.text + ') AS scoped_quotations',
      values: scopedQuery.values,
      orderBy: ['valid_from DESC', 'id DESC'],
      aggregates: {
        by_status: `(SELECT COALESCE(jsonb_object_agg(s.status, s.row_count), '{}'::jsonb)
                      FROM (
                        SELECT status, count(*)::int AS row_count
                        FROM filtered
                        GROUP BY status
                      ) AS s)`,
      },
      mapRow: (raw) => mapQuotation(raw as unknown as QuotationDbRow),
      mapTotals: (raw) => {
        const value = raw['by_status']
        if (value && typeof value === 'object' && !Array.isArray(value)) {
          return { by_status: value as Record<string, number> }
        }
        if (typeof value === 'string') {
          return { by_status: JSON.parse(value) as Record<string, number> }
        }
        return { by_status: {} }
      },
      page: pageOf(query),
    })
  }

  async create(input: QuotationCreateRequest, ctx: WriteContext): Promise<QuotationResponse> {
    const legalEntityId = entityIdOf(ctx)
    const quotationId = ulid()
    return inTransaction(async (tx) => {
      await ensureClient(tx, input.client_id, legalEntityId)
      await ensureCommercialContractForClient(
        tx,
        input.commercial_contract_id,
        input.client_id,
        legalEntityId,
      )
      await ensurePeople(tx, input.lines, legalEntityId)
      const { rows } = await tx.query<QuotationDbRow>(
        `INSERT INTO quotation
           (id, legal_entity_id, client_id, status, title_ar, valid_from, valid_to,
            currency, tax_rate, prepared_by, notes, commercial_contract_id)
         VALUES ($1, COALESCE($2::text, default_legal_entity_id()), $3, 'draft', $4,
                 $5::date, $6::date, COALESCE($7, 'JOD'), COALESCE($8::numeric, 0.1600),
                 $9, $10, $11)
         RETURNING ${quotationColumns('quotation')}`,
        [
          quotationId,
          legalEntityId,
          input.client_id,
          input.title_ar,
          input.valid_from,
          input.valid_to ?? null,
          input.currency ?? null,
          input.tax_rate ?? null,
          ctx.actorId,
          input.notes ?? null,
          input.commercial_contract_id ?? null,
        ],
      )
      const row = rows[0]
      if (!row) throw new Error('quotation insert returned no row')
      const actualEntityId = row.legal_entity_id
      await insertLines(tx, quotationId, actualEntityId, input.lines)
      const response = await responseFromRow(tx, row)
      await writeQuotationAudit({
        ctx,
        quotationId,
        action: 'create',
        before: null,
        after: response.quotation,
      })
      return response
    })
  }

  async update(
    quotationId: string,
    input: QuotationUpdateRequest,
    ctx: WriteContext,
  ): Promise<QuotationResponse> {
    const legalEntityId = entityIdOf(ctx)
    return inTransaction(async (tx) => {
      const current = await loadLockedQuotation(tx, quotationId, legalEntityId)
      if (current.quotation.status !== 'draft') throw stateConflict(current.quotation, 'draft')
      await ensureClient(tx, input.client_id, current.quotation.legal_entity_id)
      await ensureCommercialContractForClient(
        tx,
        input.commercial_contract_id,
        input.client_id,
        current.quotation.legal_entity_id,
      )
      await ensurePeople(tx, input.lines, current.quotation.legal_entity_id)

      const { rows } = await tx.query<QuotationDbRow>(
        `UPDATE quotation
            SET client_id = $2, title_ar = $3, valid_from = $4::date, valid_to = $5::date,
                currency = COALESCE($6, currency), tax_rate = COALESCE($7::numeric, tax_rate),
                notes = $8, commercial_contract_id = $9
          WHERE id = $1 AND legal_entity_id = $10 AND status = 'draft'
          RETURNING ${quotationColumns('quotation')}`,
        [
          quotationId,
          input.client_id,
          input.title_ar,
          input.valid_from,
          input.valid_to ?? null,
          input.currency ?? null,
          input.tax_rate ?? null,
          input.notes ?? null,
          input.commercial_contract_id ?? null,
          current.quotation.legal_entity_id,
        ],
      )
      const row = rows[0]
      if (!row) throw stateConflict(current.quotation, 'draft')
      await tx.query(
        `UPDATE quotation_line
            SET voided_at = now()
          WHERE quotation_id = $1 AND legal_entity_id = $2 AND voided_at IS NULL`,
        [quotationId, current.quotation.legal_entity_id],
      )
      await insertLines(tx, quotationId, current.quotation.legal_entity_id, input.lines)
      const response = await responseFromRow(tx, row)
      await writeQuotationAudit({
        ctx,
        quotationId,
        action: 'update',
        before: current.quotation,
        after: response.quotation,
      })
      return response
    })
  }

  async send(
    quotationId: string,
    input: QuotationTransitionRequest,
    ctx: WriteContext,
  ): Promise<QuotationResponse> {
    return inTransaction(async (tx) => {
      const current = await loadLockedQuotation(tx, quotationId, entityIdOf(ctx))
      if (current.quotation.status !== 'draft') throw stateConflict(current.quotation, 'draft')
      const number = current.quotation.number ?? (await nextQuotationNumber(tx, current.quotation.legal_entity_id))
      const { rows } = await tx.query<QuotationDbRow>(
        `UPDATE quotation
            SET number = $2, status = 'sent', approved_by = $3, sent_at = COALESCE(sent_at, now())
          WHERE id = $1 AND legal_entity_id = $4 AND status = 'draft'
          RETURNING ${quotationColumns('quotation')}`,
        [quotationId, number, ctx.actorId, current.quotation.legal_entity_id],
      )
      const row = rows[0]
      if (!row) throw stateConflict(current.quotation, 'draft')
      const response = await responseFromRow(tx, row)
      await writeQuotationAudit({
        ctx,
        quotationId,
        action: 'approve',
        before: current.quotation,
        after: response.quotation,
        reason: input.reason,
      })
      return response
    })
  }

  async reject(
    quotationId: string,
    input: QuotationTransitionRequest,
    ctx: WriteContext,
  ): Promise<QuotationResponse> {
    return inTransaction(async (tx) => {
      const current = await loadLockedQuotation(tx, quotationId, entityIdOf(ctx))
      if (current.quotation.status !== 'sent') throw stateConflict(current.quotation, 'sent')
      const { rows } = await tx.query<QuotationDbRow>(
        `UPDATE quotation
            SET status = 'rejected'
          WHERE id = $1 AND legal_entity_id = $2 AND status = 'sent'
          RETURNING ${quotationColumns('quotation')}`,
        [quotationId, current.quotation.legal_entity_id],
      )
      const row = rows[0]
      if (!row) throw stateConflict(current.quotation, 'sent')
      const response = await responseFromRow(tx, row)
      await writeQuotationAudit({
        ctx,
        quotationId,
        action: 'reject',
        before: current.quotation,
        after: response.quotation,
        reason: input.reason,
      })
      return response
    })
  }

  async supersede(
    quotationId: string,
    input: QuotationSupersedeRequest,
    ctx: WriteContext,
  ): Promise<QuotationResponse> {
    return inTransaction(async (tx) => {
      if (quotationId === input.replacement_quotation_id) {
        throw validationFailed('a quotation cannot supersede itself')
      }
      const current = await loadLockedQuotation(tx, quotationId, entityIdOf(ctx))
      if (current.quotation.status !== 'sent' && current.quotation.status !== 'accepted') {
        throw stateConflict(current.quotation, 'sent or accepted')
      }
      const replacement = await loadLockedQuotation(
        tx,
        input.replacement_quotation_id,
        current.quotation.legal_entity_id,
      )
      if (replacement.quotation.client_id !== current.quotation.client_id) {
        throw validationFailed('the replacement quotation must target the same client')
      }
      if (replacement.quotation.status !== 'draft' && replacement.quotation.status !== 'sent') {
        throw stateConflict(replacement.quotation, 'draft or sent')
      }

      const oldResult = await tx.query<QuotationDbRow>(
        `UPDATE quotation
            SET status = 'superseded', superseded_by_quotation_id = $2
          WHERE id = $1 AND legal_entity_id = $3
          RETURNING ${quotationColumns('quotation')}`,
        [quotationId, replacement.quotation.id, current.quotation.legal_entity_id],
      )
      const oldRow = oldResult.rows[0]
      if (!oldRow) throw stateConflict(current.quotation, 'sent or accepted')
      await tx.query(
        `UPDATE quotation
            SET supersedes_quotation_id = $2
          WHERE id = $1 AND legal_entity_id = $3`,
        [replacement.quotation.id, quotationId, current.quotation.legal_entity_id],
      )
      const response = await responseFromRow(tx, oldRow)
      await writeQuotationAudit({
        ctx,
        quotationId,
        action: 'update',
        before: current.quotation,
        after: response.quotation,
        reason: ctx.reason,
      })
      return response
    })
  }

  async acceptPreview(
    ctx: ScopeContext,
    quotationId: string,
  ): Promise<QuotationAcceptPreviewResponse> {
    const quotation = await loadScopedQuotation(ctx, quotationId)
    if (quotation.quotation.status !== 'sent') throw stateConflict(quotation.quotation, 'sent')
    const plan = await buildAcceptancePlan(appPool(), quotation)
    return plan.preview
  }

  async accept(
    quotationId: string,
    input: QuotationAcceptRequest,
    ctx: WriteContext,
  ): Promise<QuotationResponse> {
    const evidenceKey = input.accepted_evidence_key.trim()
    if (!evidenceKey) {
      throw validationFailed('accepted_evidence_key is required before a quotation can be accepted', [
        {
          path: 'accepted_evidence_key',
          code: 'required',
          message_ar: 'دليل التوقيع مطلوب لقبول العرض',
          message_en: 'the signed quotation evidence key is required',
        },
      ])
    }
    const contact = input.accepted_by_contact.trim()
    if (!contact) {
      throw validationFailed('accepted_by_contact is required before a quotation can be accepted', [
        {
          path: 'accepted_by_contact',
          code: 'required',
          message_ar: 'اسم ممثل العميل مطلوب لقبول العرض',
          message_en: 'the client signatory is required',
        },
      ])
    }

    return inTransaction(async (tx) => {
      const current = await loadLockedQuotation(tx, quotationId, entityIdOf(ctx))
      if (current.quotation.status !== 'sent') throw stateConflict(current.quotation, 'sent')
      // A client with no contract in force is refused inside the plan (R-24); the thrown
      // error rolls this transaction back, so the quotation stays `sent`.
      const plan = await buildAcceptancePlan(tx, current)

      const priceListContext: EntityWriteContext = {
        ...ctx,
        legalEntityId: current.quotation.legal_entity_id,
      }
      const priceList = await createPriceListService().cloneAndApply(
        plan.sourcePriceListId,
        {
          valid_from: current.quotation.valid_from,
          valid_to: plan.priceListValidTo,
          items: plan.items,
          commercial_contract_id: plan.contractId,
          series_id: plan.priceListSeriesId ?? undefined,
        },
        priceListContext,
      )

      await tx.query(
        `UPDATE commercial_contract
            SET price_list_id = $2, quotation_id = $3
          WHERE id = $1 AND legal_entity_id = $4 AND client_id = $5`,
        [
          plan.contractId,
          priceList.id,
          quotationId,
          current.quotation.legal_entity_id,
          current.quotation.client_id,
        ],
      )

      const { rows } = await tx.query<QuotationDbRow>(
        `UPDATE quotation
            SET status = 'accepted', accepted_at = now(), accepted_by = $2,
                accepted_by_contact = $3, accepted_evidence_key = $4,
                commercial_contract_id = $5
          WHERE id = $1 AND legal_entity_id = $6 AND status = 'sent'
          RETURNING ${quotationColumns('quotation')}`,
        [
          quotationId,
          ctx.actorId,
          contact,
          evidenceKey,
          plan.contractId,
          current.quotation.legal_entity_id,
        ],
      )
      const row = rows[0]
      if (!row) throw stateConflict(current.quotation, 'sent')
      const response = await responseFromRow(tx, row)
      await writeQuotationAudit({
        ctx,
        quotationId,
        action: 'approve',
        before: current.quotation,
        after: response.quotation,
        reason:
          ctx.reason?.trim() || `accepted signed quotation evidence: ${evidenceKey}`,
      })
      return response
    })
  }
}
