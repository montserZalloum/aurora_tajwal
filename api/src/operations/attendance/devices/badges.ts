import type {
  DeviceBadgeListResponse,
  DeviceBadgeRow,
  IdentifierKind,
  ListDeviceBadgesQuery,
} from '@tajwal/contracts'
import type { ScopeContext } from '../../../kernel/iam/index.js'
import { appPool } from '../../../platform/db/pool.js'
import { pageOf } from '../../../platform/http/pagination.js'
import { scopedByLegalEntity } from './devices-support.js'

/**
 * `GET /api/devices/badges?device=&site=&value=` — A-15's «البطاقات المسجّلة» panel, its
 * «عدد البطاقات» column and its «بطاقات مسجّلة» KPI, all out of one answer; and E-4's
 * «who already holds this value on this serial» check before a pre-import mapping (PD-527).
 *
 * THE SERIAL IS THE JOIN. `person_identifier.scope_device_serial` is a SERIAL, not a
 * device id (`0103:106`), so this query joins `device` on `d.serial = pi.scope_device_serial`.
 * The join is an INNER one and loses nothing: `0304:76-78` puts a FOREIGN KEY on that column
 * to `device(serial)`, so a badge scoped to a serial nobody enrolled cannot be written at
 * all. That key is also what makes this answer possible — the device is where the badge's
 * site and its `legal_entity_id` come from, and `person_identifier` carries neither.
 *
 * THE `scoped()` TRAP, and why the WHERE below is unconditional. `scoped()`
 * (`kernel/iam/index.ts:160`) picks its connector by testing the WHOLE query text for the
 * word `where` and then appends its predicate at the LITERAL END. The LATERAL below
 * contains a `WHERE` of its own, so without a WHERE of our own the helper would append
 * `AND d.legal_entity_id IN (…)` after `LEFT JOIN job_title … ON …` — turning the tenancy
 * predicate into part of a LEFT JOIN's ON clause, which filters NOTHING and hands every
 * entity's badges to every caller. `WHERE TRUE` is therefore load-bearing: it guarantees
 * the appended predicate lands in the outer WHERE. `device-enrolled-badges.spec.ts`'s
 * tenancy probe is what caught it, and is what keeps it caught.
 *
 * INV-9, the same shape `list.ts` keeps. ONE plain, scoped SELECT of the site-narrowed
 * join is fetched once and sorted by the database; `rows` is that array narrowed by
 * `device` and paged, and `totals` is derived from the WHOLE of it. `device` narrows the
 * rows and never the totals, so `by_device_serial` answers the column for every device on
 * A-15's page — not only for the one the operator has selected.
 *
 * THE TITLE IS QUALIFIED BY THE DEVICE'S SITE. One man may hold two live contracts at two
 * sites under two titles (FR-EMP-1, case A1), so the LATERAL below asks the only question
 * that has one answer: what is he called where this device stands, as of the caller's
 * as-of date. No contract there is a null and not an omitted row — the badge is still
 * enrolled, and a panel that hid it would hide exactly the case worth seeing.
 */

type BadgeDbRow = {
  id: string
  device_serial: string
  value: string
  kind: IdentifierKind
  person_id: string
  person_name_ar: string
  master_job_number: string | null
  job_title_ar: string | null
  /** A DATE arrives as a STRING: `platform/db/pool.ts:30` parses OID 1082 to the raw text
   *  precisely so pg's default cannot turn `2026-01-01` into a local-midnight `Date` that
   *  renders as the 31st of December east of UTC. So no `::text` cast and no conversion —
   *  `identifier.repository.ts` reads the same two columns the same way. */
  valid_from: string
  valid_to: string | null
  source: string | null
  /** A `timestamptz` IS still a `Date` (only DATE and NUMERIC are re-parsed), so this one
   *  keeps `list.ts`'s rule: `.toISOString()` explicitly, never `::text`. */
  created_at: Date
}

function mapBadgeRow(row: BadgeDbRow): DeviceBadgeRow {
  return {
    id: row.id,
    device_serial: row.device_serial,
    value: row.value,
    kind: row.kind,
    person_id: row.person_id,
    person_name_ar: row.person_name_ar,
    master_job_number: row.master_job_number,
    job_title_ar: row.job_title_ar,
    valid_from: row.valid_from,
    valid_to: row.valid_to,
    source: row.source,
    created_at: row.created_at.toISOString(),
  }
}

export async function badges(
  ctx: ScopeContext,
  query: ListDeviceBadgesQuery,
): Promise<DeviceBadgeListResponse> {
  const values: unknown[] = [ctx.asOf]
  const clauses: string[] = []
  if (query.site) {
    values.push(query.site)
    clauses.push(`d.site_id = $${values.length}`)
  }

  let base = {
    text: `SELECT pi.id, d.serial AS device_serial, pi.value, pi.kind, pi.person_id,
                  p.name_ar AS person_name_ar, p.master_job_number, jt.name_ar AS job_title_ar,
                  pi.valid_from, pi.valid_to, pi.source, pi.created_at
             FROM person_identifier pi
             JOIN device d ON d.serial = pi.scope_device_serial
             JOIN person p ON p.id = pi.person_id
             LEFT JOIN LATERAL (
               SELECT ec.job_title_id
                 FROM employment_contract ec
                WHERE ec.person_id = pi.person_id
                  AND ec.site_id = d.site_id
                  AND ec.effective_from <= $1::date
                  AND (ec.effective_to IS NULL OR $1::date < ec.effective_to)
                ORDER BY ec.is_primary DESC, ec.effective_from DESC, ec.id
                LIMIT 1
             ) live_contract ON TRUE
             LEFT JOIN job_title jt ON jt.id = live_contract.job_title_id
            WHERE ${clauses.length > 0 ? clauses.join(' AND ') : 'TRUE'}`,
    values,
  }
  // Scoped on the DEVICE's entity: the device registry is what gives the badge its site,
  // and `person_identifier` carries no `legal_entity_id` of its own to scope by.
  base = scopedByLegalEntity(base, ctx, 'd.legal_entity_id')

  const { rows: enrolled } = await appPool().query<BadgeDbRow>(
    // The estate's own reading order: by serial, then the chain's own history oldest-first,
    // then `id` so two links opened on one day never swap between two identical requests.
    `${base.text} ORDER BY d.serial, pi.valid_from, pi.id`,
    base.values,
  )

  const totals = {
    live: 0,
    ended: 0,
    by_device_serial: {} as Record<string, number>,
  }
  for (const badge of enrolled) {
    if (badge.valid_to === null) totals.live += 1
    else totals.ended += 1
    totals.by_device_serial[badge.device_serial] = (totals.by_device_serial[badge.device_serial] ?? 0) + 1
  }

  const page = pageOf(query)
  // `device` and `value` narrow the rows only (INV-9) — the totals above are already taken.
  const filtered = enrolled.filter((badge) =>
    (!query.device || badge.device_serial === query.device) &&
    (!query.value || badge.value === query.value),
  )
  const rows = filtered.slice(page.offset, page.offset + page.limit).map(mapBadgeRow)

  return { rows, total_row_count: filtered.length, totals }
}
