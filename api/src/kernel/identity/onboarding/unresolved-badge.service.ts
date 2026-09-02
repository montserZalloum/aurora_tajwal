import {
  DOMAIN_ERROR_CODES,
  DomainError,
  type DismissBadgeSightingInput,
  type MapBadgeSightingInput,
  type MarkForeignBadgeSightingInput,
  type UnresolvedBadgeListQuery,
  type UnresolvedBadgeSighting,
} from '@tajwal/contracts'
import { appPool } from '../../../platform/db/pool.js'
import { inTransaction } from '../../../platform/db/tx.js'
import { insertIdentifier } from '../identifier.repository.js'
import { readPersonRowOrThrow } from '../person.repository.js'
import type { UnresolvedBadgeService } from './index.js'
import { auditAs } from './onboarding.audit.js'
import { requireReason, wrongState } from './onboarding.errors.js'
import {
  listSightingRows,
  lockSightingRow,
  mapSighting,
  readSightingRowOrThrow,
  resolveSighting,
} from './unresolved-badge.repository.js'

/**
 * `UnresolvedBadgeService` — E-4's unresolved badges (P1-T10a, spec §1.3 and §4).
 *
 * Phase 3's importer WRITES these rows from quarantined punches; this module owns the
 * table, the screen and the three HUMAN actions on it. There is no `create()` here on
 * purpose: a badge is never turned into a person by a machine (requirements §7-13), and
 * the whole reason a quarantined punch becomes a row instead of a new employee is that
 * somebody has to look at it.
 *
 * Each of the three ends the sighting differently, and the differences are the design:
 *
 *   `map`          the badge is one of ours and this is the man. A `person_identifier` is
 *                  created, scoped to the sighting's own DEVICE, with the validity the
 *                  human chooses — not `first_seen_at`, because a badge handed over last
 *                  Tuesday must not silently claim the punches of the man who carried it
 *                  before (`gates/p1/identity-resolution.spec.ts`).
 *   `mark_foreign` another company's badge on our device. The row STAYS as
 *                  `foreign_candidate` rather than being dismissed, because the same
 *                  badge will be back tomorrow and the count of how often is what gets a
 *                  device moved.
 *   `dismiss`      these punches belong to nobody. The one action that ends the evidence,
 *                  so the reason is mandatory: «تم» on a badge that punched forty times
 *                  is the kind of record that is questioned a year later with nobody left
 *                  to ask.
 */

const PAGE_SIZE = 50

/**
 * The kind a mapped sighting becomes. A device reported these digits off a card a man was
 * holding, which is what `client_badge` means; `biotime_id` is the device's own internal
 * enrolment number and is never what a raw badge string is (case A1: the two are disjoint
 * spaces that can nonetheless collide, which is exactly why the kind is fixed here rather
 * than guessed from the digits).
 */
const MAPPED_IDENTIFIER_KIND = 'client_badge'

/** Provenance on the identifier row, so a chain created from E-4 is recognisable later. */
const MAPPED_IDENTIFIER_SOURCE = 'unresolved_badge_map'

/** Only an OPEN sighting can be acted on; a resolved one is a record, not a queue item. */
function assertOpen(id: string, status: string, action: string): void {
  if (status === 'open') return
  throw wrongState({
    entity: 'badge sighting',
    id,
    action,
    status,
    expected: ['open'],
  })
}

export class PgUnresolvedBadgeService implements UnresolvedBadgeService {
  async list(query: UnresolvedBadgeListQuery): Promise<{
    rows: UnresolvedBadgeSighting[]
    total_row_count: number
  }> {
    const offset = (Math.max(query.page, 1) - 1) * PAGE_SIZE
    const { rows, total } = await listSightingRows(appPool(), query, {
      limit: PAGE_SIZE,
      offset,
    })
    return { rows: rows.map(mapSighting), total_row_count: total }
  }

  async map(
    id: string,
    input: MapBadgeSightingInput,
    by: string,
  ): Promise<UnresolvedBadgeSighting> {
    return inTransaction(async (tx) => {
      const row = await lockSightingRow(tx, id)
      assertOpen(id, row.status, 'map')

      const person = await readPersonRowOrThrow(tx, input.person_id)
      // A draft has not been approved by anybody, and giving him a badge would be the
      // machine deciding that a quarantined punch belongs to a man nobody has accepted
      // (FR-EMP-8). Approve him first, then map.
      if (person.status === 'draft' || person.status === 'archived') {
        throw new DomainError({
          code: DOMAIN_ERROR_CODES.ValidationFailed,
          status: 422,
          messageAr: 'لا يمكن ربط بصمة بشخص مسودة أو مؤرشف',
          messageEn: `person ${input.person_id} is ${person.status} and cannot take a badge`,
          details: { person_id: input.person_id, status: person.status, sighting_id: id },
        })
      }

      // Scoped to the SIGHTING's own device and to nothing wider. The same digits belong
      // to different people on different devices, and that is not a defect to be
      // normalised away — it is how the client's hardware works (0103's own comment).
      const identifierId = await insertIdentifier(tx, {
        personId: input.person_id,
        kind: MAPPED_IDENTIFIER_KIND,
        value: row.raw_badge,
        scopeDeviceSerial: row.device_serial,
        scopeSiteId: null,
        validFrom: input.valid_from,
        validTo: null,
        source: MAPPED_IDENTIFIER_SOURCE,
        createdBy: by,
      })

      await resolveSighting(tx, id, { status: 'mapped', personId: input.person_id, by })
      const after = mapSighting(await readSightingRowOrThrow(tx, id))
      await auditAs(tx, by, {
        entityType: 'unresolved_badge_sighting',
        entityId: id,
        action: 'update',
        before: mapSighting(row),
        after: { ...after, identifier_id: identifierId },
      })
      return after
    })
  }

  async markForeign(
    id: string,
    input: MarkForeignBadgeSightingInput,
    by: string,
  ): Promise<UnresolvedBadgeSighting> {
    return inTransaction(async (tx) => {
      const row = await lockSightingRow(tx, id)
      assertOpen(id, row.status, 'mark-foreign')

      // No `resolved_person_id`: this badge belongs to somebody else's payroll, and the
      // column is for the man we decided it was.
      await resolveSighting(tx, id, { status: 'foreign_candidate', personId: null, by })
      const after = mapSighting(await readSightingRowOrThrow(tx, id))
      await auditAs(tx, by, {
        entityType: 'unresolved_badge_sighting',
        entityId: id,
        action: 'update',
        before: mapSighting(row),
        after,
        reason: input.note,
      })
      return after
    })
  }

  async dismiss(
    id: string,
    input: DismissBadgeSightingInput,
    by: string,
  ): Promise<UnresolvedBadgeSighting> {
    const reason = requireReason('unresolved_badge.dismiss', input.reason, { sighting_id: id })

    return inTransaction(async (tx) => {
      const row = await lockSightingRow(tx, id)
      assertOpen(id, row.status, 'dismiss')

      await resolveSighting(tx, id, { status: 'dismissed', personId: null, by })
      const after = mapSighting(await readSightingRowOrThrow(tx, id))
      await auditAs(tx, by, {
        entityType: 'unresolved_badge_sighting',
        entityId: id,
        action: 'update',
        before: mapSighting(row),
        after,
        reason,
      })
      return after
    })
  }
}
