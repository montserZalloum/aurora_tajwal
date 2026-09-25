import { describe, expect, it } from 'vitest'
import {
  AUDIT_EXPLORER_KINDS,
  auditExplorerDiffResponseSchema,
  auditExplorerEntitiesResponseSchema,
  auditExplorerTimelineResponseSchema,
} from '@tajwal/contracts'
import { createAuditExplorerService } from '../../../src/kernel/audit/explorer.service.js'
import { fixtureId } from '../../fixtures/p0/index.js'
import { reportingContext, seedReportingWorld } from '../../fixtures/p8/reporting-world.js'
import { ownerPool } from '../../setup.js'

/**
 * Gate `docs/phases/phase-8-reporting-migration/gate.md:24`; spec §2.7 (244–248);
 * P8-RULINGS R-12/A-13/A-20/A-22. The exact seven picker kinds use instance search;
 * timeline spans two UTC partitions in order with before/after and read toggle; diffs
 * expose only caller-visible changed fields. Owed by P8-T07.
 */

describe('P8 audit explorer', () => {
  it('returns exactly the seven picker kinds and searches real instances within the entity', async () => {
    const world = await seedReportingWorld()
    try {
      expect(AUDIT_EXPLORER_KINDS).toEqual([
        'person', 'employment_contract', 'attendance_record', 'payslip', 'invoice', 'user_account', 'rule_set',
      ])
      const explorer = createAuditExplorerService()
      const matches = auditExplorerEntitiesResponseSchema.parse(await explorer.entities({
        type: 'person', q: '82308', legalEntityId: world.org.legalEntityId,
      }))
      expect(matches.rows.every((row) => row.type === 'person')).toBe(true)
      expect(matches.rows.map((row) => row.id)).toEqual([world.personIds[0]])
      expect(matches.rows.map((row) => row.id)).not.toContain(world.secondEntityPersonId)
    } finally {
      await world.cleanup()
    }
  })

  it('orders a cross-partition timeline oldest first with before/after and reads off by default', async () => {
    const world = await seedReportingWorld()
    try {
      const { rows: partitions } = await ownerPool().query<{ id: string; partition: string }>(
        `SELECT id, tableoid::regclass::text AS partition FROM audit_event WHERE id = ANY($1::text[]) ORDER BY at`,
        [[fixtureId('P8AUDIT', 1), fixtureId('P8AUDIT', 2)]],
      )
      expect(partitions).toHaveLength(2)
      expect(partitions[0]?.partition).not.toBe(partitions[1]?.partition)

      const explorer = createAuditExplorerService()
      const input = { entityType: 'person', entityId: world.personIds[0], legalEntityId: world.org.legalEntityId }
      const withReads = auditExplorerTimelineResponseSchema.parse(await explorer.timeline({ ...input, includeReads: true }))
      expect(withReads.rows.map((row) => row.action)).toEqual(['create', 'update', 'read'])
      expect(withReads.rows[0]?.before).toBeNull()
      expect(withReads.rows[1]?.before).toMatchObject({ name_ar: 'عمر السكري' })
      expect(withReads.rows[1]?.after).toMatchObject({ name_ar: 'عمر السكري — 82308' })
      const withoutReads = auditExplorerTimelineResponseSchema.parse(await explorer.timeline(input))
      expect(withoutReads.total_row_count).toBe(2)
      expect(withoutReads.rows.every((row) => row.action !== 'read')).toBe(true)

      const crossEntity = auditExplorerTimelineResponseSchema.parse(await explorer.timeline({
        entityType: 'person', entityId: world.secondEntityPersonId, legalEntityId: world.org.legalEntityId,
      }))
      expect(crossEntity.total_row_count).toBe(0)
      expect(crossEntity.rows).toHaveLength(0)
    } finally {
      await world.cleanup()
    }
  })

  it('filters actor and action without an entity and returns a projection-safe server diff', async () => {
    const world = await seedReportingWorld()
    const masked = reportingContext(world.actorId, world.org.legalEntityId, undefined, 'masked')
    const hidden = reportingContext(world.actorId, world.org.legalEntityId, undefined, 'hidden')
    const visible = reportingContext(world.actorId, world.org.legalEntityId, undefined, 'visible')
    try {
      const explorer = createAuditExplorerService()
      const byActor = auditExplorerTimelineResponseSchema.parse(await explorer.timeline({
        actorId: world.actorId, action: 'read', includeReads: true, legalEntityId: world.org.legalEntityId,
      }))
      expect(byActor.rows.map((row) => row.entity_id)).toEqual([world.personIds[0]])

      const maskedDiff = auditExplorerDiffResponseSchema.parse(await explorer.diff(
        fixtureId('P8AUDIT', 2), masked,
      ))
      expect(maskedDiff).toEqual({
        event_id: fixtureId('P8AUDIT', 2),
        changed_fields: ['name_ar'],
        before: { name_ar: 'عمر السكري' },
        after: { name_ar: 'عمر السكري — 82308' },
      })
      const hiddenDiff = auditExplorerDiffResponseSchema.parse(await explorer.diff(
        fixtureId('P8AUDIT', 2), hidden,
      ))
      expect(hiddenDiff).toEqual(maskedDiff)
      const visibleDiff = auditExplorerDiffResponseSchema.parse(await explorer.diff(
        fixtureId('P8AUDIT', 2), visible,
      ))
      expect(visibleDiff).toEqual({
        event_id: fixtureId('P8AUDIT', 2),
        changed_fields: ['name_ar', 'national_id'],
        before: { name_ar: 'عمر السكري', national_id: '8800000001' },
        after: { name_ar: 'عمر السكري — 82308', national_id: '8899999999' },
      })
      expect(maskedDiff.changed_fields).not.toContain('national_id')
      await expect(explorer.diff(fixtureId('P8AUDIT', 4), masked)).rejects.toMatchObject({
        code: 'NotFound', status: 404,
      })
    } finally {
      await world.cleanup()
    }
  })
})
