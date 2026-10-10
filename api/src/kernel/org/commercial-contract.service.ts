import { ulid } from 'ulid'
import {
  DOMAIN_ERROR_CODES,
  DomainError,
  type CommercialContractRow,
  type CommercialContractSuccessorInput,
  type CreateCommercialContractInput,
  type UpdateCommercialContractInput,
} from '@tajwal/contracts'
import { Repository, type WriteContext } from '../../platform/db/repository.js'
import { appPool } from '../../platform/db/pool.js'
import { inTransaction, type Tx } from '../../platform/db/tx.js'
import { pagedList, type PageWindow } from '../../platform/http/pagination.js'
import { today } from '../../platform/time.js'
import { createExternalUserService } from '../iam/phase1.js'
import type {
  CommercialContractListQuery,
  CommercialContractService,
  ContractSuccession,
} from './index.js'
import { findOverlappingContract, onlyRow, withOverlapMapped } from './support.js'

/**
 * `commercial_contract` (PRD §3.2.1, migration 0101). Versioned by SUCCESSOR ROWS —
 * see the header comments on migration 0101 and on `kernel/org/index.ts`, which this
 * file is the body of. Two refusals live here and nowhere else in the module:
 *
 *   - `update()` on a row whose `valid_from` has passed may change only its optional
 *     `contract_number` label; dated terms use `createSuccessor` so the July invoice
 *     remains explicable by the version that was live in July.
 *   - a successor (or an edit, while it is still legal) whose period would overlap
 *     another version in the same series is the `commercial_contract_no_overlap`
 *     EXCLUDE (23P01), translated by `withOverlapMapped` into the one envelope.
 *
 * CROSS-LANE CONTRACT WITH P1-T09 (brief): whenever a write here sets or back-dates
 * `valid_to` so the contract is no longer live TODAY, `ExternalUserService.
 * cascadeContractExpiry` runs in the SAME transaction — spec §2.5's "an ex-employee of
 * the client keeps approving attendance sheets" failure. `createExternalUserService`
 * still throws ("P1-T09 has not run") as of this task; the call stays here anyway,
 * on the brief's own instruction, so the day P1-T09 lands this module needs no change.
 */

const COLUMNS = `id, legal_entity_id, client_id, series_id, contract_number,
  valid_from::text AS valid_from, valid_to::text AS valid_to,
  price_list_id, invoice_template_id, holiday_recognition_policy_id,
  special_month_billing_face, billable_default,
  external_reverify_days, supersedes_commercial_contract_id, quotation_id,
  correction_policy, status, created_by, created_at::text AS created_at,
  bills_rest_pay, billing_class_multipliers, cost_basis, tax_rate::text AS tax_rate,
  currency, billing_invoice_basis, billing_terms_unconfirmed`

/** `JobDeps.clock` for the (currently throwing) `ExternalUserService` — see the file note. */
const SYSTEM_CLOCK = { now: () => new Date() }

/**
 * Spec §2.5's cascade, run from INSIDE the caller's transaction whenever `newValidTo`
 * takes the contract out of "live today". Never called when the contract stays live —
 * a renewal effective next year does not suspend anybody today, only the DAILY job
 * (`contract-expiry-cascade`, P1-T09) does that, on the day it actually expires.
 */
async function cascadeIfNoLongerLive(tx: Tx, contractId: string, newValidTo: string | null, by: string): Promise<void> {
  if (newValidTo === null || newValidTo > today()) return
  await createExternalUserService({ clock: SYSTEM_CLOCK }).cascadeContractExpiry(tx, contractId, by)
}

class CommercialContractRepository extends Repository<CommercialContractRow> {
  protected readonly table = 'commercial_contract'

  async updateContractNumber(
    id: string,
    contractNumber: string | null,
    ctx: WriteContext,
    before: CommercialContractRow,
  ): Promise<CommercialContractRow> {
    return this.writeAudited({ ...ctx, action: 'update', before }, async (tx) => {
      const { rows } = await tx.query<CommercialContractRow>(
        `UPDATE commercial_contract SET contract_number = $2
          WHERE id = $1 AND legal_entity_id = COALESCE($3::text, default_legal_entity_id())
          RETURNING ${COLUMNS}`,
        [id, contractNumber, ctx.legalEntityId ?? null],
      )
      return onlyRow(rows, 'commercial contract', id)
    })
  }

  async create(input: CreateCommercialContractInput, ctx: WriteContext): Promise<CommercialContractRow> {
    return this.writeAudited({ ...ctx, action: 'create' }, async (tx) =>
      withOverlapMapped(
        'commercial_contract',
        async () => {
          const id = ulid()
          const { rows } = await tx.query<CommercialContractRow>(
            `INSERT INTO commercial_contract
               (id, legal_entity_id, client_id, series_id, contract_number, valid_from, valid_to, price_list_id, invoice_template_id,
                special_month_billing_face, billable_default,
                external_reverify_days, correction_policy, status, created_by)
             SELECT $1, c.legal_entity_id, $2, $1, $3, $4::date, $5::date, $6, $7, $8, $9, $10, $11, $12, $13
               FROM client c WHERE c.id = $2 AND c.legal_entity_id = COALESCE($14::text, default_legal_entity_id())
             RETURNING ${COLUMNS}`,
            [
              id,
              input.client_id,
              input.contract_number ?? null,
              input.valid_from,
              input.valid_to,
              input.price_list_id,
              input.invoice_template_id,
              input.special_month_billing_face,
              input.billable_default,
              input.external_reverify_days,
              input.correction_policy,
              input.status,
              ctx.actorId,
              ctx.legalEntityId ?? null,
            ],
          )
          return onlyRow(rows, 'commercial contract', id)
        },
        () =>
          findOverlappingContract({
            seriesId: ulid(),
            validFrom: input.valid_from,
            validTo: input.valid_to,
          }),
      ),
    )
  }

  async update(
    id: string,
    input: UpdateCommercialContractInput,
    ctx: WriteContext,
    before: CommercialContractRow,
  ): Promise<CommercialContractRow> {
    return this.writeAudited({ ...ctx, action: 'update', before }, async (tx) => {
      const row = await withOverlapMapped(
        'commercial_contract',
        async () => {
          const { rows } = await tx.query<CommercialContractRow>(
            `UPDATE commercial_contract
                SET contract_number = $2, valid_from = $3::date, valid_to = $4::date, price_list_id = $5,
                    invoice_template_id = $6, special_month_billing_face = $7, billable_default = $8,
                    external_reverify_days = $9, correction_policy = $10, status = $11
              WHERE id = $1 AND legal_entity_id = COALESCE($12::text, default_legal_entity_id())
              RETURNING ${COLUMNS}`,
            [
              id,
              input.contract_number !== undefined ? input.contract_number : before.contract_number,
              input.valid_from,
              input.valid_to,
              input.price_list_id,
              input.invoice_template_id,
              input.special_month_billing_face,
              input.billable_default,
              input.external_reverify_days,
              input.correction_policy,
              input.status,
              ctx.legalEntityId ?? null,
            ],
          )
          return onlyRow(rows, 'commercial contract', id)
        },
        () =>
          findOverlappingContract({
            seriesId: before.series_id,
            validFrom: input.valid_from,
            validTo: input.valid_to,
            excludeId: id,
          }),
      )
      await cascadeIfNoLongerLive(tx, id, row.valid_to, ctx.actorId)
      return row
    })
  }

  /**
   * Closes `predecessor` at `input.effective_from` and opens the successor there, in
   * ONE transaction — two `writeAudited` calls sharing the ambient tx `inTransaction`
   * opened, so both rows (and both audit events) commit or roll back together.
   */
  async createSuccessor(
    predecessor: CommercialContractRow,
    input: CommercialContractSuccessorInput,
    ctx: WriteContext,
  ): Promise<ContractSuccession> {
    const closedPredecessor = await this.writeAudited(
      { ...ctx, action: 'update', before: predecessor },
      async (tx) => {
        const { rows } = await tx.query<CommercialContractRow>(
          `UPDATE commercial_contract SET valid_to = $2::date WHERE id = $1 AND legal_entity_id = COALESCE($3::text, default_legal_entity_id()) RETURNING ${COLUMNS}`,
          [predecessor.id, input.effective_from, ctx.legalEntityId ?? null],
        )
        return onlyRow(rows, 'commercial contract', predecessor.id)
      },
    )

    const validTo = input.valid_to !== undefined ? input.valid_to : null
    const priceListId = input.price_list_id !== undefined ? input.price_list_id : predecessor.price_list_id
    const invoiceTemplateId =
      input.invoice_template_id !== undefined ? input.invoice_template_id : predecessor.invoice_template_id
    const specialMonthBillingFace = input.special_month_billing_face ?? predecessor.special_month_billing_face
    const billableDefault = input.billable_default ?? predecessor.billable_default
    const externalReverifyDays = input.external_reverify_days ?? predecessor.external_reverify_days
    const correctionPolicy = input.correction_policy !== undefined ? input.correction_policy : predecessor.correction_policy
    const status = input.status ?? predecessor.status

    // E16: the seven 0701 commercial parameters follow the predecessor. `predecessor` is
    // read through COLUMNS, which names them, and `CommercialContractRow` now declares
    // them (packages/contracts), so no local shape or cast is needed.
    const terms = predecessor

    const successor = await this.writeAudited({ ...ctx, action: 'create' }, async (tx) =>
      withOverlapMapped(
        'commercial_contract',
        async () => {
          const id = ulid()
          const { rows } = await tx.query<CommercialContractRow>(
            `INSERT INTO commercial_contract
               (id, legal_entity_id, client_id, series_id, contract_number, valid_from, valid_to, price_list_id, invoice_template_id,
                special_month_billing_face, billable_default,
                external_reverify_days, correction_policy, status,
                supersedes_commercial_contract_id, created_by,
                bills_rest_pay, billing_class_multipliers, cost_basis, tax_rate, currency,
                billing_invoice_basis, billing_terms_unconfirmed)
             VALUES ($1, COALESCE($23::text, default_legal_entity_id()), $2, $3, $4, $5::date, $6::date, $7, $8, $9, $10, $11, $12, $13,
                     $14, $15, $16, $17::jsonb, $18, $19::numeric, $20, $21, $22)
             RETURNING ${COLUMNS}`,
            [
              id,
              predecessor.client_id,
              predecessor.series_id,
              input.contract_number !== undefined ? input.contract_number : predecessor.contract_number,
              input.effective_from,
              validTo,
              priceListId,
              invoiceTemplateId,
              specialMonthBillingFace,
              billableDefault,
              externalReverifyDays,
              correctionPolicy,
              status,
              predecessor.id,
              ctx.actorId,
              terms.bills_rest_pay,
              JSON.stringify(terms.billing_class_multipliers ?? {}),
              terms.cost_basis,
              terms.tax_rate,
              terms.currency,
              terms.billing_invoice_basis,
              terms.billing_terms_unconfirmed,
              ctx.legalEntityId ?? null,
            ],
          )
          return onlyRow(rows, 'commercial contract', id)
        },
        () =>
          findOverlappingContract({
            seriesId: predecessor.series_id,
            validFrom: input.effective_from,
            validTo,
          }),
      ),
    )

    await cascadeIfNoLongerLive(this.tx(), closedPredecessor.id, closedPredecessor.valid_to, ctx.actorId)

    return { predecessor: closedPredecessor, successor }
  }
}

export class PgCommercialContractService implements CommercialContractService {
  private readonly repo = new CommercialContractRepository()

  async listPage(
    query: CommercialContractListQuery,
    page: PageWindow,
    legalEntityId?: string,
  ): Promise<{
    rows: CommercialContractRow[]
    total_row_count: number
    totals: Record<string, never>
  }> {
    const conditions: string[] = []
    const values: unknown[] = []
    if (query.clientId) {
      values.push(query.clientId)
      conditions.push(`c.client_id = $${values.length}`)
    }
    if (query.asOf) {
      values.push(query.asOf)
      const asOf = `$${values.length}::date`
      conditions.push(`c.valid_from <= ${asOf} AND (c.valid_to IS NULL OR ${asOf} < c.valid_to)`)
    }
    if (legalEntityId !== undefined) {
      values.push(legalEntityId)
      conditions.push(`c.legal_entity_id = $${values.length}`)
    }
    const response = await pagedList<CommercialContractRow>(appPool(), {
      select: COLUMNS,
      from: 'commercial_contract c',
      where: conditions.length > 0 ? conditions.join(' AND ') : undefined,
      values,
      orderBy: ['contract_number ASC', 'valid_from ASC', 'id ASC'],
      page,
    })
    return { rows: response.rows, total_row_count: response.total_row_count, totals: {} }
  }

  async get(id: string, legalEntityId?: string): Promise<CommercialContractRow> {
    const { rows } = await appPool().query<CommercialContractRow>(
      `SELECT ${COLUMNS} FROM commercial_contract WHERE id = $1 AND ($2::text IS NULL OR legal_entity_id = $2)`,
      [id, legalEntityId ?? null],
    )
    return onlyRow(rows, 'commercial contract', id)
  }

  /** Every row sharing this row's series, oldest first (A-1's timeline). */
  async versions(id: string, legalEntityId?: string): Promise<CommercialContractRow[]> {
    const anchor = await this.get(id, legalEntityId)
    const { rows } = await appPool().query<CommercialContractRow>(
      `SELECT ${COLUMNS} FROM commercial_contract
        WHERE series_id = $1 AND ($2::text IS NULL OR legal_entity_id = $2)
        ORDER BY valid_from`,
      [anchor.series_id, legalEntityId ?? null],
    )
    return rows
  }

  async versionsPage(
    id: string,
    page: PageWindow,
    legalEntityId?: string,
  ): Promise<{
    rows: CommercialContractRow[]
    total_row_count: number
    totals: Record<string, never>
  }> {
    const anchor = await this.get(id, legalEntityId)
    const response = await pagedList<CommercialContractRow>(appPool(), {
      select: COLUMNS,
      from: 'commercial_contract c',
      where: 'c.series_id = $1 AND ($2::text IS NULL OR c.legal_entity_id = $2)',
      values: [anchor.series_id, legalEntityId ?? null],
      orderBy: ['valid_from ASC', 'id ASC'],
      page,
    })
    return { rows: response.rows, total_row_count: response.total_row_count, totals: {} }
  }

  async create(input: CreateCommercialContractInput, ctx: WriteContext): Promise<CommercialContractRow> {
    return inTransaction(() => this.repo.create(input, ctx))
  }

  async update(
    id: string,
    input: UpdateCommercialContractInput,
    ctx: WriteContext,
  ): Promise<CommercialContractRow> {
    const before = await this.get(id, ctx.legalEntityId)
    if (input.client_id !== before.client_id) {
      throw new DomainError({
        code: DOMAIN_ERROR_CODES.ValidationFailed,
        status: 422,
        messageAr: 'لا يمكن نقل العقد التجاري إلى عميل آخر',
        messageEn: `commercial contract ${id} may not move from client ${before.client_id} to ${input.client_id}`,
        details: { fields: [{ path: 'client_id', code: 'immutable', message_ar: 'حقل ثابت', message_en: 'client_id cannot change' }] },
      })
    }
    if (before.valid_from <= today()) {
      const onlyLabelChanged =
        input.valid_from === before.valid_from &&
        input.valid_to === before.valid_to &&
        input.price_list_id === before.price_list_id &&
        input.invoice_template_id === before.invoice_template_id &&
        input.special_month_billing_face === before.special_month_billing_face &&
        input.billable_default === before.billable_default &&
        input.external_reverify_days === before.external_reverify_days &&
        input.correction_policy === before.correction_policy &&
        input.status === before.status
      if (onlyLabelChanged) {
        const contractNumber = input.contract_number !== undefined ? input.contract_number : before.contract_number
        return contractNumber === before.contract_number
          ? before
          : inTransaction(() => this.repo.updateContractNumber(id, contractNumber, ctx, before))
      }
      throw new DomainError({
        code: DOMAIN_ERROR_CODES.DatedRowStarted,
        status: 409,
        messageAr:
          `العقد التجاري «${before.contract_number ?? before.valid_from}» بدأ سريانه بالفعل — ` +
          'أنشئ إصداراً جديداً للعقد بدلاً من التعديل المباشر',
        messageEn: `commercial contract "${before.contract_number ?? before.valid_from}" (reference ${id}) has already started ` +
          `(valid_from ${before.valid_from}); ` +
          'amend it with a successor rather than an in-place edit',
        details: { commercial_contract_id: id, valid_from: before.valid_from },
      })
    }
    return inTransaction(() => this.repo.update(id, input, ctx, before))
  }

  async createSuccessor(
    id: string,
    input: CommercialContractSuccessorInput,
    ctx: WriteContext,
  ): Promise<ContractSuccession> {
    const predecessor = await this.get(id, ctx.legalEntityId)
    if (input.effective_from <= predecessor.valid_from) {
      throw new DomainError({
        code: DOMAIN_ERROR_CODES.ValidationFailed,
        status: 422,
        messageAr: 'يجب أن يبدأ الإصدار الجديد بعد تاريخ بدء العقد الحالي',
        messageEn:
          `successor effective_from (${input.effective_from}) must be after the predecessor's ` +
          `valid_from (${predecessor.valid_from})`,
        details: {
          fields: [
            {
              path: 'effective_from',
              code: 'too_small',
              message_ar: 'تاريخ غير صالح',
              message_en: 'effective_from must be after the predecessor started',
            },
          ],
        },
      })
    }
    return inTransaction(() => this.repo.createSuccessor(predecessor, input, ctx))
  }
}
