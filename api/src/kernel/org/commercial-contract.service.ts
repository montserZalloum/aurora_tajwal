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
 *   - `update()` on a row whose `valid_from` has passed is `DatedRowStarted` (409):
 *     the July invoice must still be explicable by the contract version that was live
 *     in July, so a started row is amended by `createSuccessor`, never edited.
 *   - a successor (or an edit, while it is still legal) whose period would overlap
 *     another version of the same `(client_id, code)` is the `commercial_contract_no_overlap`
 *     EXCLUDE (23P01), translated by `withOverlapMapped` into the one envelope.
 *
 * CROSS-LANE CONTRACT WITH P1-T09 (brief): whenever a write here sets or back-dates
 * `valid_to` so the contract is no longer live TODAY, `ExternalUserService.
 * cascadeContractExpiry` runs in the SAME transaction — spec §2.5's "an ex-employee of
 * the client keeps approving attendance sheets" failure. `createExternalUserService`
 * still throws ("P1-T09 has not run") as of this task; the call stays here anyway,
 * on the brief's own instruction, so the day P1-T09 lands this module needs no change.
 */

const COLUMNS = `id, legal_entity_id, client_id, code,
  valid_from::text AS valid_from, valid_to::text AS valid_to,
  price_list_id, invoice_template_id, holiday_recognition_policy_id,
  special_month_billing_face, billable_default, client_approval_enabled,
  external_reverify_days, supersedes_commercial_contract_id, quotation_id,
  correction_policy, status, created_by, created_at::text AS created_at,
  bills_rest_pay, billing_class_multipliers, cost_basis, tax_rate::text AS tax_rate,
  currency, billing_invoice_basis, billing_terms_unconfirmed`

/**
 * The seven phase-7 commercial parameters (migration 0701). `CommercialContractRow`
 * (packages/contracts) does not declare them yet, so they are read through this local
 * shape. E16: an amendment that omitted them would silently reset tax, currency and the
 * invoice basis to their shipped defaults on EVERY new version, so `createSuccessor` reads
 * them off the predecessor and carries them onto the successor.
 */
type CommercialContractBillingTerms = {
  bills_rest_pay: boolean
  billing_class_multipliers: Record<string, string>
  cost_basis: string
  tax_rate: string
  currency: string
  billing_invoice_basis: string
  billing_terms_unconfirmed: boolean
}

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

  async create(input: CreateCommercialContractInput, ctx: WriteContext): Promise<CommercialContractRow> {
    return this.writeAudited({ ...ctx, action: 'create' }, async (tx) =>
      withOverlapMapped(
        'commercial_contract',
        async () => {
          const id = ulid()
          const { rows } = await tx.query<CommercialContractRow>(
            `INSERT INTO commercial_contract
               (id, client_id, code, valid_from, valid_to, price_list_id, invoice_template_id,
                special_month_billing_face, billable_default, client_approval_enabled,
                external_reverify_days, correction_policy, status, created_by)
             VALUES ($1, $2, $3, $4::date, $5::date, $6, $7, $8, $9, $10, $11, $12, $13, $14)
             RETURNING ${COLUMNS}`,
            [
              id,
              input.client_id,
              input.code,
              input.valid_from,
              input.valid_to,
              input.price_list_id,
              input.invoice_template_id,
              input.special_month_billing_face,
              input.billable_default,
              input.client_approval_enabled,
              input.external_reverify_days,
              input.correction_policy,
              input.status,
              ctx.actorId,
            ],
          )
          return onlyRow(rows, 'commercial contract', id)
        },
        () =>
          findOverlappingContract({
            clientId: input.client_id,
            code: input.code,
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
                SET code = $2, valid_from = $3::date, valid_to = $4::date, price_list_id = $5,
                    invoice_template_id = $6, special_month_billing_face = $7, billable_default = $8,
                    client_approval_enabled = $9, external_reverify_days = $10,
                    correction_policy = $11, status = $12
              WHERE id = $1
              RETURNING ${COLUMNS}`,
            [
              id,
              input.code,
              input.valid_from,
              input.valid_to,
              input.price_list_id,
              input.invoice_template_id,
              input.special_month_billing_face,
              input.billable_default,
              input.client_approval_enabled,
              input.external_reverify_days,
              input.correction_policy,
              input.status,
            ],
          )
          return onlyRow(rows, 'commercial contract', id)
        },
        () =>
          findOverlappingContract({
            clientId: before.client_id,
            code: input.code,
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
          `UPDATE commercial_contract SET valid_to = $2::date WHERE id = $1 RETURNING ${COLUMNS}`,
          [predecessor.id, input.effective_from],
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
    const clientApprovalEnabled = input.client_approval_enabled ?? predecessor.client_approval_enabled
    const externalReverifyDays = input.external_reverify_days ?? predecessor.external_reverify_days
    const correctionPolicy = input.correction_policy !== undefined ? input.correction_policy : predecessor.correction_policy
    const status = input.status ?? predecessor.status

    // E16: the seven 0701 commercial parameters follow the predecessor. `predecessor` was
    // read through COLUMNS, which now names them; the cast is only because the shared row
    // type has not declared them yet (packages/contracts is another lane's).
    const terms = predecessor as unknown as CommercialContractBillingTerms

    const successor = await this.writeAudited({ ...ctx, action: 'create' }, async (tx) =>
      withOverlapMapped(
        'commercial_contract',
        async () => {
          const id = ulid()
          const { rows } = await tx.query<CommercialContractRow>(
            `INSERT INTO commercial_contract
               (id, client_id, code, valid_from, valid_to, price_list_id, invoice_template_id,
                special_month_billing_face, billable_default, client_approval_enabled,
                external_reverify_days, correction_policy, status,
                supersedes_commercial_contract_id, created_by,
                bills_rest_pay, billing_class_multipliers, cost_basis, tax_rate, currency,
                billing_invoice_basis, billing_terms_unconfirmed)
             VALUES ($1, $2, $3, $4::date, $5::date, $6, $7, $8, $9, $10, $11, $12, $13, $14,
                     $15, $16, $17::jsonb, $18, $19::numeric, $20, $21, $22)
             RETURNING ${COLUMNS}`,
            [
              id,
              predecessor.client_id,
              predecessor.code,
              input.effective_from,
              validTo,
              priceListId,
              invoiceTemplateId,
              specialMonthBillingFace,
              billableDefault,
              clientApprovalEnabled,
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
            ],
          )
          return onlyRow(rows, 'commercial contract', id)
        },
        () =>
          findOverlappingContract({
            clientId: predecessor.client_id,
            code: predecessor.code,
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
  ): Promise<{
    rows: CommercialContractRow[]
    total_row_count: number
    totals: Record<string, never>
  }> {
    const conditions = ['c.client_id = $1']
    const values: unknown[] = [query.clientId]
    if (query.asOf) {
      values.push(query.asOf)
      conditions.push('c.valid_from <= $2::date AND (c.valid_to IS NULL OR $2::date < c.valid_to)')
    }
    const response = await pagedList<CommercialContractRow>(appPool(), {
      select: COLUMNS,
      from: 'commercial_contract c',
      where: conditions.join(' AND '),
      values,
      orderBy: ['code ASC', 'valid_from ASC', 'id ASC'],
      page,
    })
    return { rows: response.rows, total_row_count: response.total_row_count, totals: {} }
  }

  async get(id: string): Promise<CommercialContractRow> {
    const { rows } = await appPool().query<CommercialContractRow>(
      `SELECT ${COLUMNS} FROM commercial_contract WHERE id = $1`,
      [id],
    )
    return onlyRow(rows, 'commercial contract', id)
  }

  /** Every row sharing this row's `(client_id, code)`, oldest first (A-1's timeline). */
  async versions(id: string): Promise<CommercialContractRow[]> {
    const anchor = await this.get(id)
    const { rows } = await appPool().query<CommercialContractRow>(
      `SELECT ${COLUMNS} FROM commercial_contract
        WHERE client_id = $1 AND code = $2
        ORDER BY valid_from`,
      [anchor.client_id, anchor.code],
    )
    return rows
  }

  async versionsPage(
    id: string,
    page: PageWindow,
  ): Promise<{
    rows: CommercialContractRow[]
    total_row_count: number
    totals: Record<string, never>
  }> {
    const anchor = await this.get(id)
    const response = await pagedList<CommercialContractRow>(appPool(), {
      select: COLUMNS,
      from: 'commercial_contract c',
      where: 'c.client_id = $1 AND c.code = $2',
      values: [anchor.client_id, anchor.code],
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
    const before = await this.get(id)
    if (before.valid_from <= today()) {
      throw new DomainError({
        code: DOMAIN_ERROR_CODES.DatedRowStarted,
        status: 409,
        messageAr:
          `العقد التجاري «${before.code}» بدأ سريانه بالفعل — ` +
          'أنشئ إصداراً جديداً للعقد بدلاً من التعديل المباشر',
        messageEn: `commercial contract "${before.code}" (reference ${id}) has already started ` +
          `(valid_from ${before.valid_from}); ` +
          'amend it with a successor rather than an in-place edit',
        details: { commercial_contract_id: id, valid_from: before.valid_from },
      })
    }
    if (input.client_id !== before.client_id) {
      throw new DomainError({
        code: DOMAIN_ERROR_CODES.ValidationFailed,
        status: 422,
        messageAr: 'لا يمكن نقل العقد التجاري إلى عميل آخر',
        messageEn: `commercial contract ${id} may not move from client ${before.client_id} to ${input.client_id}`,
        details: { fields: [{ path: 'client_id', code: 'immutable', message_ar: 'حقل ثابت', message_en: 'client_id cannot change' }] },
      })
    }
    return inTransaction(() => this.repo.update(id, input, ctx, before))
  }

  async createSuccessor(
    id: string,
    input: CommercialContractSuccessorInput,
    ctx: WriteContext,
  ): Promise<ContractSuccession> {
    const predecessor = await this.get(id)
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
