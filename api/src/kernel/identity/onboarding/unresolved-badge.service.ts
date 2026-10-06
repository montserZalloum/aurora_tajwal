import {
  DOMAIN_ERROR_CODES,
  DomainError,
  type DismissBadgeSightingInput,
  type MapBadgeSightingInput,
  type MapBadgeSightingResult,
  type MarkForeignBadgeSightingInput,
  type UnresolvedBadgeListQuery,
  type UnresolvedBadgeSighting,
} from '@tajwal/contracts'
import { appPool } from '../../../platform/db/pool.js'
import { inTransaction } from '../../../platform/db/tx.js'
import { insertIdentifier } from '../identifier.repository.js'
import { readPersonRowOrThrow } from '../person.repository.js'
import type { Tx } from '../../../platform/db/tx.js'
import type { WriteContext } from '../../../platform/db/repository.js'
import { reprocessAfterBadgeMapped } from './badge-mapped-hooks.js'
import type { UnresolvedBadgeService } from './index.js'
import { auditAs } from './onboarding.audit.js'
import { requireReason, wrongState } from './onboarding.errors.js'
import {
  listCoveredOpenSightingRows,
  listSightingRows,
  lockSightingRow,
  mapSighting,
  readSightingRowOrThrow,
  resolveSighting,
} from './unresolved-badge.repository.js'
import type { IdentifierCoverage } from './unresolved-badge.repository.js'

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
 *                  created, scoped to the sighting's SITE by default, or to its DEVICE
 *                  when the operator deliberately chooses the exception, with the
 *                  validity the human chooses — not `first_seen_at`, because a badge handed over last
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

/**
 * Closes every still-open sighting fully covered by a newly-created resolver identifier.
 * The caller is already inside the identifier transaction, so the sighting update and
 * its audit are committed or rolled back with the identifier itself. `excludeSightingId`
 * is used by E-4's map action: that endpoint owns its current row's one human-action
 * audit, while this shared pass closes any other covered rows.
 */
export async function closeCoveredOpenBadgeSightings(
  tx: Tx,
  identifier: IdentifierCoverage,
  by: string,
  excludeSightingId?: string,
): Promise<void> {
  const rows = await listCoveredOpenSightingRows(tx, identifier, excludeSightingId)
  for (const row of rows) {
    await resolveSighting(tx, row.id, { status: 'mapped', personId: identifier.person_id, by })
    const after = mapSighting(await readSightingRowOrThrow(tx, row.id))
    await auditAs(tx, by, {
      entityType: 'unresolved_badge_sighting',
      entityId: row.id,
      action: 'update',
      before: mapSighting(row),
      after: { ...after, identifier_id: identifier.id },
    })
  }
}

export class PgUnresolvedBadgeService implements UnresolvedBadgeService {
  async list(query: UnresolvedBadgeListQuery): Promise<{
    rows: UnresolvedBadgeSighting[]
    total_row_count: number
  }> {
    const { rows, total } = await listSightingRows(appPool(), query, {
      limit: query.limit,
      offset: (query.page - 1) * query.limit,
    })
    return { rows: rows.map(mapSighting), total_row_count: total }
  }

  async map(
    id: string,
    input: MapBadgeSightingInput,
    actor: WriteContext,
  ): Promise<MapBadgeSightingResult> {
    const by = actor.actorId
    const mapped = await inTransaction(async (tx) => {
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

      const deviceScope = input.scope === 'device'
      const scopeDeviceSerial = deviceScope ? row.device_serial : null
      const scopeSiteId = deviceScope ? null : row.site_id
      if (!scopeSiteId && !scopeDeviceSerial) {
        throw new DomainError({
          code: DOMAIN_ERROR_CODES.IdentifierScopeInvalid,
          status: 422,
          messageAr: 'لا يمكن ربط البطاقة بموقع غير محدد.',
          messageEn: 'a site-wide badge mapping requires the sighting site',
          details: { sighting_id: id, scope: input.scope },
        })
      }
      const identifierId = await insertIdentifier(tx, {
        personId: input.person_id,
        kind: MAPPED_IDENTIFIER_KIND,
        value: row.raw_badge,
        scopeDeviceSerial,
        scopeSiteId,
        validFrom: input.valid_from,
        validTo: null,
        source: MAPPED_IDENTIFIER_SOURCE,
        createdBy: by,
      })

      const identifier: IdentifierCoverage = {
        id: identifierId,
        person_id: input.person_id,
        kind: MAPPED_IDENTIFIER_KIND,
        value: row.raw_badge,
        scope_device_serial: scopeDeviceSerial,
        scope_site_id: scopeSiteId,
        valid_from: input.valid_from,
        valid_to: null,
      }
      await closeCoveredOpenBadgeSightings(tx, identifier, by, id)

      await resolveSighting(tx, id, { status: 'mapped', personId: input.person_id, by })
      const after = mapSighting(await readSightingRowOrThrow(tx, id))
      await auditAs(tx, by, {
        entityType: 'unresolved_badge_sighting',
        entityId: id,
        action: 'update',
        before: mapSighting(row),
        after: { ...after, identifier_id: identifierId },
      })
      return { sighting: after, identifier }
    })

    // AFTER the commit (`badge-mapped-hooks.ts`): the quarantined punches this badge now
    // covers are re-resolved at once, so the mapper is never sent to T-5 to re-run a batch.
    const reprocess = await reprocessAfterBadgeMapped({ identifier: mapped.identifier, actor })
    return { ...mapped.sighting, reprocess }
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
