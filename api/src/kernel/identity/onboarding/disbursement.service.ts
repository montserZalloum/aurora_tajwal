import {
  DOMAIN_ERROR_CODES,
  DomainError,
  type DisbursementProfile,
  type FieldError,
  type UpsertDisbursementProfileInput,
} from '@tajwal/contracts'
import { ulid } from 'ulid'
import { appPool } from '../../../platform/db/pool.js'
import { inTransaction, type Tx } from '../../../platform/db/tx.js'
import type { BusinessDate } from '../../../platform/time.js'
import { createLookupService } from '../../lookups/index.js'
import {
  closePredecessorProfile,
  insertProfile,
  listProfileRows,
  listProfileRowsPage,
  lockProfileStartingOn,
  mapDisbursementProfile,
  nextProfileStartAfter,
  readProfileAsOf,
} from './disbursement.repository.js'
import type { DisbursementService } from './index.js'
import { auditAs } from './onboarding.audit.js'

/**
 * `DisbursementService` — where a man's money goes, and when it started going there
 * (P1-T10a, `FR-EMP-9`, spec §1.3 and §4).
 *
 * **A profile is DATED, so a write is a SUCCESSOR and never an edit.** A man who moves
 * from cash to a bank account in March must still be explicable in February: phase 5's
 * payment instruction reads the profile as-of the settlement date, and a channel change
 * that overwrote the row would rewrite last month's payment file. There is no `valid_to`
 * on the payload — an operator who could set one could also leave a gap, and a gap is a
 * settlement with no payment channel.
 *
 * **The per-channel required fields are checked HERE as well as in the schema.** The rule
 * is per channel, the channels will grow (the wallet channel is itself new — requirements
 * §4.6), and a CHECK that has to be migrated every time a payment method is added is a
 * CHECK people work around. The schema's `superRefine` catches an HTTP payload; this
 * catches every other caller, and there will be one.
 *
 * **A bank is a LOOKUP and never free text** (requirements §7-7). `assertReferenceable`
 * is the lookups module's own refusal, called here because this is the module that writes
 * the foreign key — one spelling of `ArchivedReference` (PD-43), not a second.
 */

/** Per-channel required fields (spec §4, `upsertDisbursementProfileSchema`'s own list). */
const REQUIRED_BY_CHANNEL: Record<string, ReadonlyArray<{ field: string; messageEn: string; messageAr: string }>> = {
  bank: [
    { field: 'bank_id', messageEn: 'a bank transfer needs a bank from the lookup', messageAr: 'التحويل البنكي يحتاج بنكًا من القائمة' },
    { field: 'iban', messageEn: 'a bank transfer needs an IBAN', messageAr: 'التحويل البنكي يحتاج رقم آيبان' },
    { field: 'swift', messageEn: 'a bank transfer needs a SWIFT code', messageAr: 'التحويل البنكي يحتاج رمز سويفت' },
  ],
  wallet: [
    { field: 'wallet_provider', messageEn: 'a wallet needs its provider', messageAr: 'المحفظة تحتاج اسم المزوّد' },
    { field: 'wallet_phone', messageEn: 'a wallet needs the phone it is held on', messageAr: 'المحفظة تحتاج رقم الهاتف المرتبط بها' },
  ],
  exchange_house: [
    { field: 'exchange_house', messageEn: 'an exchange-house transfer needs the house', messageAr: 'الحوالة تحتاج اسم شركة الصرافة' },
  ],
}

function assertChannelFields(input: UpsertDisbursementProfileInput): void {
  const required = REQUIRED_BY_CHANNEL[input.channel] ?? []
  const fields: FieldError[] = []
  for (const rule of required) {
    const value = (input as Record<string, unknown>)[rule.field]
    if (value === null || value === undefined || value === '') {
      fields.push({
        path: rule.field,
        code: 'required',
        message_en: rule.messageEn,
        message_ar: rule.messageAr,
      })
    }
  }
  if (fields.length === 0) return
  throw new DomainError({
    code: DOMAIN_ERROR_CODES.ValidationFailed,
    status: 422,
    messageAr: 'بيانات قناة الصرف غير مكتملة',
    messageEn: `the ${input.channel} channel is missing: ${fields.map((f) => f.path).join(', ')}`,
    details: { fields },
  })
}

/**
 * The bank exists and may still be referenced. Archived is 409 `ArchivedReference` — the
 * row stays and every existing reference keeps resolving (INV-10); what is refused is a
 * NEW one, because a screen that keeps offering a bank nobody may be paid through is the
 * screen that created the problem archiving exists to solve (PD-43).
 */
async function assertBankIsUsable(queryable: Tx, bankId: string): Promise<void> {
  const { rows } = await queryable.query<{ archived_at: Date | null }>(
    'SELECT archived_at FROM bank WHERE id = $1',
    [bankId],
  )
  const row = rows[0]
  if (!row) {
    throw new DomainError({
      code: DOMAIN_ERROR_CODES.ValidationFailed,
      status: 422,
      messageAr: 'البنك المحدّد غير موجود في القائمة',
      messageEn: `bank ${bankId} does not exist`,
      details: {
        fields: [
          {
            path: 'bank_id',
            code: 'unknown',
            message_en: `bank ${bankId} does not exist`,
            message_ar: 'البنك المحدّد غير موجود في القائمة',
          },
        ],
      },
    })
  }
  // The lookups module owns this refusal; calling it keeps one envelope rather than a
  // second one spelled the same way by accident.
  await createLookupService().assertReferenceable('banks', [bankId])
}

export class PgDisbursementService implements DisbursementService {
  async get(personId: string, asOf: BusinessDate): Promise<DisbursementProfile | undefined> {
    const row = await readProfileAsOf(appPool(), personId, asOf)
    // `undefined` is a real state and not an error: a man mobilized this morning has no
    // channel yet, and phase 5 has to be able to say so rather than throw.
    return row ? mapDisbursementProfile(row) : undefined
  }

  async history(personId: string): Promise<DisbursementProfile[]> {
    const rows = await listProfileRows(appPool(), personId)
    return rows.map(mapDisbursementProfile)
  }

  async historyPage(
    personId: string,
    page: { page: number; limit: number; offset: number },
  ): Promise<{
    rows: DisbursementProfile[]
    total_row_count: number
    totals: Record<string, never>
  }> {
    const result = await listProfileRowsPage(appPool(), personId, page)
    return {
      rows: result.rows.map(mapDisbursementProfile),
      total_row_count: result.total_row_count,
      totals: {},
    }
  }

  async upsert(
    personId: string,
    input: UpsertDisbursementProfileInput,
    by: string,
  ): Promise<DisbursementProfile> {
    assertChannelFields(input)

    return inTransaction(async (tx) => {
      if (input.bank_id !== null) await assertBankIsUsable(tx, input.bank_id)

      // A row that already STARTS on this day cannot be succeeded on it: `[from, to)`
      // with from = to is a zero-length period the table's own CHECK refuses, and
      // overwriting it in place is the edit this whole design exists to prevent. The
      // operator picks the day the new channel starts.
      const sameDay = await lockProfileStartingOn(tx, personId, input.valid_from)
      if (sameDay) {
        throw new DomainError({
          code: DOMAIN_ERROR_CODES.DatedRowStarted,
          status: 409,
          messageAr: `يوجد سجل صرف يبدأ في ${input.valid_from} — التغيير سجلّ لاحق وليس تعديلًا`,
          messageEn:
            `a disbursement profile already starts on ${input.valid_from}; a channel change ` +
            'is a successor row from a later date, never an edit of this one',
          details: { person_id: personId, profile_id: sameDay.id, valid_from: input.valid_from },
        })
      }

      const closedId = await closePredecessorProfile(tx, personId, input.valid_from)
      // Bounded by whatever is already booked after this date, so the chain stays
      // gapless AND non-overlapping in both directions.
      const validTo = (await nextProfileStartAfter(tx, personId, input.valid_from)) ?? null

      const id = ulid()
      await insertProfile(tx, {
        id,
        personId,
        channel: input.channel,
        bankId: input.bank_id,
        iban: input.iban,
        swift: input.swift,
        accountNameEn: input.account_name_en,
        exchangeHouse: input.exchange_house,
        walletProvider: input.wallet_provider,
        walletPhone: input.wallet_phone,
        validFrom: input.valid_from,
        validTo,
        createdBy: by,
      })

      const written = await readProfileAsOf(tx, personId, input.valid_from)
      if (!written) throw new Error(`disbursement profile ${id} vanished after insert`)
      const profile = mapDisbursementProfile(written)

      await auditAs(tx, by, {
        entityType: 'person_disbursement_profile',
        entityId: id,
        action: 'create',
        before: closedId ? { superseded_profile_id: closedId } : null,
        after: profile,
      })
      return profile
    })
  }
}
