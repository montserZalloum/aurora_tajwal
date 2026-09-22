import type { DisbursementChannel, DisbursementProfile } from '@tajwal/contracts'
import type { Tx } from '../../../platform/db/tx.js'
import { pagedList } from '../../../platform/http/pagination.js'
import type { Queryable } from '../person.repository.js'

/**
 * `person_disbursement_profile` reads and writes (P1-T10a, `FR-EMP-9`, spec §1.3,
 * migration 0104).
 *
 * The table is DATED and carries `EXCLUDE USING gist (person_id,
 * daterange(valid_from, valid_to, '[)'))`: exactly one profile is live on any day, and no
 * two overlap. Every query below is half-open `[from, to)` for that reason — a closed
 * upper bound is how two "current" rows end up valid on the same day, and one of them is
 * the account last month's payment file was written against.
 *
 * `valid_from` and `valid_to` are cast `::text`: they are business DATES, and pg's
 * default parser would hand them back as instants at UTC midnight.
 *
 * `swift` and `exchange_house` are columns this file WRITES and never reads a payload
 * for: the service derives both from the chosen reference row (0611), so the two fields
 * that decide where money lands are a copy of the catalogue, not of a form.
 */

export type DisbursementProfileDbRow = {
  id: string
  person_id: string
  channel: DisbursementChannel
  bank_id: string | null
  iban: string | null
  swift: string | null
  account_name_en: string | null
  exchange_house_id: string | null
  exchange_house: string | null
  wallet_provider: string | null
  wallet_phone: string | null
  valid_from: string
  valid_to: string | null
}

const PROFILE_COLUMNS = `
  dp.id, dp.person_id, dp.channel, dp.bank_id, dp.iban, dp.swift, dp.account_name_en,
  dp.exchange_house_id, dp.exchange_house, dp.wallet_provider, dp.wallet_phone,
  dp.valid_from::text AS valid_from, dp.valid_to::text AS valid_to
`

export function mapDisbursementProfile(row: DisbursementProfileDbRow): DisbursementProfile {
  return {
    id: row.id,
    person_id: row.person_id,
    channel: row.channel,
    bank_id: row.bank_id,
    iban: row.iban,
    swift: row.swift,
    account_name_en: row.account_name_en,
    exchange_house_id: row.exchange_house_id,
    exchange_house: row.exchange_house,
    wallet_provider: row.wallet_provider,
    wallet_phone: row.wallet_phone,
    valid_from: row.valid_from,
    valid_to: row.valid_to,
  }
}

/**
 * The profile live on `asOf` — the shape phase 5's payment instruction reads with the
 * SETTLEMENT date, which is why the predicate is the row's own validity and never
 * "the newest one".
 */
export async function readProfileAsOf(
  queryable: Queryable,
  personId: string,
  asOf: string,
): Promise<DisbursementProfileDbRow | undefined> {
  const { rows } = await queryable.query<DisbursementProfileDbRow>(
    `SELECT ${PROFILE_COLUMNS}
       FROM person_disbursement_profile dp
      WHERE dp.person_id = $1
        AND dp.valid_from <= $2::date
        AND (dp.valid_to IS NULL OR $2::date < dp.valid_to)`,
    [personId, asOf],
  )
  return rows[0]
}

/** Every version, newest first. E-2's disbursement tab shows the change as HISTORY. */
export async function listProfileRows(
  queryable: Queryable,
  personId: string,
): Promise<DisbursementProfileDbRow[]> {
  const { rows } = await queryable.query<DisbursementProfileDbRow>(
    `SELECT ${PROFILE_COLUMNS}
       FROM person_disbursement_profile dp
      WHERE dp.person_id = $1
      ORDER BY dp.valid_from DESC, dp.id DESC`,
    [personId],
  )
  return rows
}

export async function listProfileRowsPage(
  queryable: Queryable,
  personId: string,
  page: { page: number; limit: number; offset: number },
): Promise<{ rows: DisbursementProfileDbRow[]; total_row_count: number }> {
  const response = await pagedList<DisbursementProfileDbRow>(queryable, {
    select: PROFILE_COLUMNS,
    from: 'person_disbursement_profile dp',
    where: 'dp.person_id = $1',
    values: [personId],
    orderBy: ['valid_from DESC', 'id DESC'],
    page,
  })
  return { rows: response.rows, total_row_count: response.total_row_count }
}

/** The row that starts on exactly this day, if there is one. Locked: a successor is next. */
export async function lockProfileStartingOn(
  tx: Tx,
  personId: string,
  validFrom: string,
): Promise<DisbursementProfileDbRow | undefined> {
  const { rows } = await tx.query<DisbursementProfileDbRow>(
    `SELECT ${PROFILE_COLUMNS}
       FROM person_disbursement_profile dp
      WHERE dp.person_id = $1 AND dp.valid_from = $2::date
      FOR UPDATE`,
    [personId, validFrom],
  )
  return rows[0]
}

/**
 * Closes the predecessor AT `validFrom` — not the day before. `[from, to)` makes the
 * upper bound the first day NOT covered, so the successor's first day is the
 * predecessor's last plus one and there are zero overlapping days and zero gap. Closing
 * at `validFrom - 1` would leave a day with no payment channel, which is a settlement
 * nobody can pay.
 */
export async function closePredecessorProfile(
  tx: Tx,
  personId: string,
  validFrom: string,
): Promise<string | undefined> {
  const { rows } = await tx.query<{ id: string }>(
    `UPDATE person_disbursement_profile
        SET valid_to = $2::date
      WHERE person_id = $1
        AND valid_from < $2::date
        AND (valid_to IS NULL OR valid_to > $2::date)
      RETURNING id`,
    [personId, validFrom],
  )
  return rows[0]?.id
}

/**
 * The start of the next profile already on file after `validFrom`, if any — the new row's
 * `valid_to`. A man who has a bank account booked from July and a wallet inserted for June
 * gets June closed at July, rather than an EXCLUDE violation or an overwritten future.
 */
export async function nextProfileStartAfter(
  tx: Tx,
  personId: string,
  validFrom: string,
): Promise<string | undefined> {
  const { rows } = await tx.query<{ valid_from: string }>(
    `SELECT valid_from::text AS valid_from
       FROM person_disbursement_profile
      WHERE person_id = $1 AND valid_from > $2::date
      ORDER BY valid_from ASC
      LIMIT 1`,
    [personId, validFrom],
  )
  return rows[0]?.valid_from
}

export type InsertProfileInput = {
  id: string
  personId: string
  channel: DisbursementChannel
  bankId: string | null
  iban: string | null
  swift: string | null
  accountNameEn: string | null
  exchangeHouseId: string | null
  /** DERIVED from the house's catalogue row by the service, never taken from a payload. */
  exchangeHouse: string | null
  walletProvider: string | null
  walletPhone: string | null
  validFrom: string
  validTo: string | null
  createdBy: string
}

export async function insertProfile(tx: Tx, input: InsertProfileInput): Promise<void> {
  await tx.query(
    `INSERT INTO person_disbursement_profile
       (id, person_id, channel, bank_id, iban, swift, account_name_en, exchange_house_id,
        exchange_house, wallet_provider, wallet_phone, valid_from, valid_to, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::date, $13::date, $14)`,
    [
      input.id,
      input.personId,
      input.channel,
      input.bankId,
      input.iban,
      input.swift,
      input.accountNameEn,
      input.exchangeHouseId,
      input.exchangeHouse,
      input.walletProvider,
      input.walletPhone,
      input.validFrom,
      input.validTo,
      input.createdBy,
    ],
  )
}
