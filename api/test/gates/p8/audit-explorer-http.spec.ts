import { describe, expect, it } from 'vitest'
import { fixtureId, seedFieldVisibility, seedUser } from '../../fixtures/p0/index.js'
import { seedReportingWorld, setReportingSiteScope } from '../../fixtures/p8/reporting-world.js'
import { createTestApp } from '../../support/app.js'
import { ownerPool } from '../../setup.js'
import { businessDateStart, nextBusinessDate, today } from '../../../src/platform/time.js'
import { createAuditWriter } from '../../../src/kernel/audit/index.js'
import { createAuthService } from '../../../src/kernel/iam/index.js'
import { auditExplorerActorsResponseSchema } from '@tajwal/contracts'

/** RP-4 HTTP tenancy, nested projection and legacy query contract (W1-4…W1-9). */
describe('P8 audit explorer HTTP', () => {
  it('scopes entities and event ids, projects nested onboarding people, and keeps /audit ordering and date semantics', async () => {
    const world = await seedReportingWorld()
    const app = await createTestApp()
    const ownedAuditIds = [1, 2, 3].map((index) => fixtureId('P8HTTPAUD', index))
    const onboardingDraftId = fixtureId('P8HTTPDRAFT', 1)
    let secondEntityActorId: string | undefined
    let onboardingEventId: string | undefined
    let outOfScopeEventId: string | undefined

    try {
      const entityA = await app.asStaff()
      const entityB = await app.asStaffOf(world.secondLegalEntityId)
      secondEntityActorId = entityB.userAccountId

      const loginAccount = await seedUser({
        id: fixtureId('P8LOGINB', 1),
        login: 'p8-audit-entity-b-login',
        password: 'P8 audit entity B test password',
      })
      await ownerPool().query('UPDATE user_account SET legal_entity_id = $2 WHERE id = $1', [
        loginAccount.id, world.secondLegalEntityId,
      ])
      await createAuthService().login({
        realm: 'staff', login: 'p8-audit-entity-b-login', password: 'P8 audit entity B test password',
      }, {})
      const loginAudit = await ownerPool().query<{ legal_entity_id: string }>(
        `SELECT legal_entity_id FROM audit_event WHERE actor_id = $1 AND action = 'login'
          ORDER BY at DESC LIMIT 1`,
        [loginAccount.id],
      )
      expect(loginAudit.rows[0]?.legal_entity_id).toBe(world.secondLegalEntityId)

      const actorsAResponse = await entityA.agent.get('/api/audit/actors')
      expect(actorsAResponse.status).toBe(200)
      const actorsA = auditExplorerActorsResponseSchema.parse(actorsAResponse.body)
      expect(actorsA.rows).toContainEqual({ id: world.actorId, display_name: 'P8 Reporting Fixture' })
      expect(actorsA.rows.some((actor) => actor.id === loginAccount.id)).toBe(false)

      const actorsBResponse = await entityB.agent.get('/api/audit/actors')
      expect(actorsBResponse.status).toBe(200)
      const actorsB = auditExplorerActorsResponseSchema.parse(actorsBResponse.body)
      expect(actorsB.rows.some((actor) => actor.id === loginAccount.id)).toBe(true)

      // A real person-service update creates the entity-B event through the normal
      // controller/service/writer path; the writer must stamp B's tenant at source.
      const updatedPerson = await entityB.agent.put(`/api/persons/${world.secondEntityPersonId}`).send({
        name_ar: 'موظف الكيان الثاني بعد التحديث',
      })
      expect(updatedPerson.status).toBe(200)
      const secondEntityEvent = await ownerPool().query<{ id: string; legal_entity_id: string }>(
        `SELECT id, legal_entity_id FROM audit_event
          WHERE actor_id = $1 AND entity_type = 'person' AND entity_id = $2 AND action = 'update'
          ORDER BY at DESC LIMIT 1`,
        [entityB.userAccountId, world.secondEntityPersonId],
      )
      expect(secondEntityEvent.rows[0]?.legal_entity_id).toBe(world.secondLegalEntityId)
      const secondEntityEventId = secondEntityEvent.rows[0]?.id
      if (!secondEntityEventId) throw new Error('entity-B person update did not write an audit event')

      const foreignTimeline = await entityA.agent.get(
        `/api/audit?entity_type=person&entity_id=${encodeURIComponent(world.secondEntityPersonId)}`,
      )
      expect(foreignTimeline.status).toBe(404)
      const foreignAccountTimeline = await entityA.agent.get(
        `/api/audit?entity_type=user_account&entity_id=${encodeURIComponent(entityB.userAccountId)}`,
      )
      expect(foreignAccountTimeline.status).toBe(404)
      const foreignDiff = await entityA.agent.get(`/api/audit/${secondEntityEventId}/diff`)
      expect(foreignDiff.status).toBe(404)

      // The picker requires a kind. A site-only grant sees its own person and
      // contract, while same-tenant ids outside that site's live contracts are 404.
      const missingType = await entityA.agent.get('/api/audit/entities')
      expect(missingType.status).toBe(422)
      outOfScopeEventId = await createAuditWriter().write({
        actorId: entityA.userAccountId,
        actorRole: 'test',
        realm: 'staff',
        legalEntityId: world.org.legalEntityId,
        entityType: 'person',
        entityId: world.personIds[1] as string,
        action: 'read',
        before: null,
        after: null,
        reason: null,
        reasonCodeId: null,
        ip: null,
        station: null,
        requestId: null,
      })
      const siteReader = await app.asStaffWith(['audit.audit_event.read'])
      await setReportingSiteScope(siteReader.userAccountId, world.org.siteId)
      await ownerPool().query(
        `UPDATE person SET name_ar = 'عمر السكري — ' || master_job_number WHERE id = $1`,
        [world.personIds[0]],
      )
      const inScopePicker = await siteReader.agent.get('/api/audit/entities?type=person&q=82308')
      expect(inScopePicker.status).toBe(200)
      expect(inScopePicker.body.rows.map((row: { id: string }) => row.id)).toEqual([world.personIds[0]])
      const personLabel = inScopePicker.body.rows[0]?.label_ar as string
      expect(personLabel).toBe('عمر السكري — 82308 · 82308')
      expect(personLabel).not.toContain(world.personIds[0])
      const accountPicker = await entityA.agent.get(`/api/audit/entities?type=user_account&q=${entityA.userAccountId}`)
      expect(accountPicker.status).toBe(200)
      const accountLabel = accountPicker.body.rows.find((row: { id: string }) => row.id === entityA.userAccountId)?.label_ar as string
      expect(accountLabel).toBeTruthy()
      expect(accountLabel).not.toContain(entityA.userAccountId)
      const outOfScopePicker = await siteReader.agent.get('/api/audit/entities?type=person&q=82309')
      expect(outOfScopePicker.status).toBe(200)
      expect(outOfScopePicker.body.rows).toEqual([])
      const outOfScopePayslipPicker = await siteReader.agent.get(
        `/api/audit/entities?type=payslip&q=${world.payslipIds[1]}`,
      )
      expect(outOfScopePayslipPicker.status).toBe(200)
      expect(outOfScopePayslipPicker.body.rows).toEqual([])
      const outOfScopePerson = await siteReader.agent.get(
        `/api/audit?entity_type=person&entity_id=${encodeURIComponent(world.personIds[1] as string)}`,
      )
      expect(outOfScopePerson.status).toBe(404)
      const outOfScopeContract = await siteReader.agent.get(
        `/api/audit?entity_type=employment_contract&entity_id=${encodeURIComponent(world.contractIds[1] as string)}`,
      )
      expect(outOfScopeContract.status).toBe(404)
      const outOfScopeDiff = await siteReader.agent.get(`/api/audit/${outOfScopeEventId}/diff`)
      expect(outOfScopeDiff.status).toBe(404)
      const outOfScopePayslip = await siteReader.agent.get(
        `/api/audit?entity_type=payslip&entity_id=${world.payslipIds[1]}`,
      )
      expect(outOfScopePayslip.status).toBe(404)
      const missingEntityFilter = await siteReader.agent.get(`/api/audit?actor_id=${entityA.userAccountId}`)
      expect(missingEntityFilter.status).toBe(422)
      expect(missingEntityFilter.body.details.fields.map((field: { path: string }) => field.path))
        .toEqual(expect.arrayContaining(['entity_type', 'entity_id']))

      // A custom role masks national_id. The onboarding snapshot embeds a person,
      // so both the timeline and diff must apply person visibility to that child.
      const maskedAccount = await seedUser({
        id: fixtureId('P8MASKACTOR', 1),
        login: 'p8-audit-mask-reader',
        roles: [{ code: 'p8_audit_mask_reader', permissions: ['audit.audit_event.read'] }],
        scopes: [{ kind: 'legal_entity', ref: world.org.legalEntityId }],
      })
      const maskRoleId = maskedAccount.roleIds[0]
      if (!maskRoleId) throw new Error('masked audit role was not seeded')
      await seedFieldVisibility([{
        roleId: maskRoleId, entity: 'person', field: 'national_id', visibility: 'masked',
      }])
      const maskedAgent = await app.as(maskedAccount.id)
      await createAuditWriter().write({
        actorId: maskedAccount.id,
        actorRole: 'p8_audit_mask_reader',
        realm: 'staff',
        legalEntityId: world.org.legalEntityId,
        entityType: 'onboarding_draft',
        entityId: onboardingDraftId,
        action: 'update',
        before: {
          draft: { status: 'pending' },
          person: { id: world.personIds[0], national_id: '8800000001' },
        },
        after: {
          draft: { status: 'pending' },
          person: { id: world.personIds[0], national_id: '8899999999' },
        },
        reason: null,
        reasonCodeId: null,
        ip: null,
        station: null,
        requestId: null,
      })
      const nestedEvent = await ownerPool().query<{ id: string }>(
        `SELECT id FROM audit_event WHERE actor_id = $1 AND entity_type = 'onboarding_draft'
          AND entity_id = $2 ORDER BY at DESC LIMIT 1`,
        [maskedAccount.id, onboardingDraftId],
      )
      const nestedEventId = nestedEvent.rows[0]?.id
      if (!nestedEventId) throw new Error('synthetic nested onboarding event is missing')
      onboardingEventId = nestedEventId
      const nestedTimeline = await maskedAgent.get(
        `/api/audit?entity_type=onboarding_draft&entity_id=${onboardingDraftId}`,
      )
      expect(nestedTimeline.status).toBe(200)
      expect(JSON.stringify(nestedTimeline.body)).not.toContain('8800000001')
      expect(JSON.stringify(nestedTimeline.body)).not.toContain('8899999999')
      expect(nestedTimeline.body.rows[0]?.after.person).toMatchObject({
        id: world.personIds[0], national_id: '•••', _masked: { national_id: true },
      })
      const nestedDiff = await maskedAgent.get(`/api/audit/${nestedEventId}/diff`)
      expect(nestedDiff.status).toBe(200)
      expect(nestedDiff.body.changed_fields).toEqual([])
      expect(JSON.stringify(nestedDiff.body)).not.toContain('8800000001')
      expect(JSON.stringify(nestedDiff.body)).not.toContain('8899999999')

      // Deterministic three-boundary rows test Amman [from, next day) semantics and
      // default newest-first order. Only the boundary rows below are test inserts;
      // the tenant-B regression above comes from the real person service.
      const businessDay = today()
      const lower = new Date(new Date(businessDateStart(businessDay)).getTime() - 1).toISOString()
      const upper = businessDateStart(nextBusinessDate(businessDay))
      await ownerPool().query(
        `INSERT INTO audit_event (id, at, actor_id, actor_role, realm, legal_entity_id,
                                 entity_type, entity_id, action, before, after)
         VALUES ($1, $2::timestamptz, $5, 'test', 'staff', $6, 'person', $7, 'update', NULL, NULL),
                ($3, $4::timestamptz, $5, 'test', 'staff', $6, 'person', $7, 'update', NULL, NULL)`,
        [ownedAuditIds[0], lower, ownedAuditIds[2], upper,
          entityA.userAccountId, world.org.legalEntityId, world.personIds[0]],
      )
      // Use a second explicit INSERT for the middle boundary row; keeping parameter
      // names positional avoids relying on a test-only SQL identifier interpolation.
      await ownerPool().query(
        `INSERT INTO audit_event (id, at, actor_id, actor_role, realm, legal_entity_id,
                                 entity_type, entity_id, action, before, after)
         VALUES ($1, $2::timestamptz, $3, 'test', 'staff', $4, 'person', $5, 'update', NULL, NULL)`,
        [ownedAuditIds[1], businessDateStart(businessDay), entityA.userAccountId,
          world.org.legalEntityId, world.personIds[0]],
      )
      const allOrders = await entityA.agent.get(
        `/api/audit?entity_type=person&entity_id=${world.personIds[0]}&action=update`,
      )
      expect(allOrders.status).toBe(200)
      expect(allOrders.body.rows[0]?.id).toBe(ownedAuditIds[2])

      const inclusiveDay = await entityA.agent.get(
        `/api/audit?entity_type=person&entity_id=${world.personIds[0]}&action=update&from=${businessDay}&to=${businessDay}`,
      )
      expect(inclusiveDay.status).toBe(200)
      expect(inclusiveDay.body.rows.map((row: { id: string }) => row.id)).toContain(ownedAuditIds[1])
      expect(inclusiveDay.body.rows.map((row: { id: string }) => row.id)).not.toContain(ownedAuditIds[2])
      expect(inclusiveDay.body.rows.map((row: { id: string }) => row.id)).not.toContain(ownedAuditIds[0])
      const invalidDate = await entityA.agent.get(
        `/api/audit?entity_type=person&entity_id=${world.personIds[0]}&from=2026-02-30`,
      )
      expect(invalidDate.status).toBe(422)

      // Explicit action=read is sufficient even though include_reads defaults false.
      const readId = fixtureId('P8HTTPREAD', 1)
      await ownerPool().query(
        `INSERT INTO audit_event (id, actor_id, actor_role, realm, legal_entity_id,
                                 entity_type, entity_id, action)
         VALUES ($1, $2, 'test', 'staff', $3, 'person', $4, 'read')`,
        [readId, entityA.userAccountId, world.org.legalEntityId, world.personIds[0]],
      )
      const explicitRead = await entityA.agent.get(
        `/api/audit?entity_type=person&entity_id=${world.personIds[0]}&action=read`,
      )
      expect(explicitRead.status).toBe(200)
      expect(explicitRead.body.rows.map((row: { id: string }) => row.id)).toContain(readId)

    } finally {
      await app.close()
      await ownerPool().query('DELETE FROM audit_event WHERE id = ANY($1::text[])', [
        [...ownedAuditIds,
          ...(onboardingEventId ? [onboardingEventId] : []),
          ...(outOfScopeEventId ? [outOfScopeEventId] : []),
          fixtureId('P8HTTPREAD', 1)],
      ])
      if (secondEntityActorId) {
        await ownerPool().query('DELETE FROM audit_event WHERE actor_id = $1', [secondEntityActorId])
      }
      await world.cleanup()
    }
  })

  it('projects OCR name/value suggestions through person visibility in timeline and diff', async () => {
    const world = await seedReportingWorld()
    const app = await createTestApp()
    const draftId = fixtureId('P8HTTPOCRDRAFT', 1)
    try {
      const maskedAccount = await seedUser({
        id: fixtureId('P8HTTPOCRACTOR', 1),
        login: 'p8-audit-ocr-mask-reader',
        roles: [{ code: 'p8_audit_ocr_mask_reader', permissions: ['audit.audit_event.read'] }],
        scopes: [{ kind: 'legal_entity', ref: world.org.legalEntityId }],
      })
      const roleId = maskedAccount.roleIds[0]
      if (!roleId) throw new Error('masked OCR role was not seeded')
      await seedFieldVisibility([{
        roleId, entity: 'person', field: 'national_id', visibility: 'masked',
      }])
      const eventId = await createAuditWriter().write({
        actorId: maskedAccount.id,
        actorRole: 'p8_audit_ocr_mask_reader',
        realm: 'staff',
        legalEntityId: world.org.legalEntityId,
        entityType: 'onboarding_draft',
        entityId: draftId,
        action: 'update',
        before: { ocr_suggestions: { fields: [{ field: 'national_id', value: '8800000001' }] } },
        after: { ocr_suggestions: { fields: [{ field: 'national_id', value: '8899999999' }] } },
        reason: null,
        reasonCodeId: null,
        ip: null,
        station: null,
        requestId: null,
      })

      const maskedAgent = await app.as(maskedAccount.id)
      const timeline = await maskedAgent.get(`/api/audit?entity_type=onboarding_draft&entity_id=${draftId}`)
      expect(timeline.status).toBe(200)
      expect(JSON.stringify(timeline.body)).not.toContain('8800000001')
      expect(JSON.stringify(timeline.body)).not.toContain('8899999999')
      expect(timeline.body.rows[0]?.after.ocr_suggestions.fields[0]).toMatchObject({
        field: 'national_id', value: '•••', _masked: { value: true },
      })

      const diff = await maskedAgent.get(`/api/audit/${eventId}/diff`)
      expect(diff.status).toBe(200)
      expect(diff.body.changed_fields).not.toContain('ocr_suggestions')
      expect(JSON.stringify(diff.body)).not.toContain('8800000001')
      expect(JSON.stringify(diff.body)).not.toContain('8899999999')

      const hiddenAccount = await seedUser({
        id: fixtureId('P8HTTPOCRHIDDEN', 1),
        login: 'p8-audit-ocr-hidden-reader',
        roles: [{ code: 'p8_hidden_ocr_reader', permissions: ['audit.audit_event.read'] }],
        scopes: [{ kind: 'legal_entity', ref: world.org.legalEntityId }],
      })
      const hiddenRoleId = hiddenAccount.roleIds[0]
      if (!hiddenRoleId) throw new Error('hidden OCR role was not seeded')
      await seedFieldVisibility([{
        roleId: hiddenRoleId, entity: 'person', field: 'national_id', visibility: 'hidden',
      }])
      const hiddenAgent = await app.as(hiddenAccount.id)
      const hiddenTimeline = await hiddenAgent.get(`/api/audit?entity_type=onboarding_draft&entity_id=${draftId}`)
      expect(hiddenTimeline.status).toBe(200)
      expect(hiddenTimeline.body.rows[0]?.after.ocr_suggestions.fields).toEqual([])
      expect(JSON.stringify(hiddenTimeline.body)).not.toContain('8800000001')
      expect(JSON.stringify(hiddenTimeline.body)).not.toContain('8899999999')
      const hiddenDiff = await hiddenAgent.get(`/api/audit/${eventId}/diff`)
      expect(hiddenDiff.status).toBe(200)
      expect(hiddenDiff.body.changed_fields).not.toContain('ocr_suggestions')
      expect(JSON.stringify(hiddenDiff.body)).not.toContain('8800000001')
      expect(JSON.stringify(hiddenDiff.body)).not.toContain('8899999999')
    } finally {
      await app.close()
      await ownerPool().query('DELETE FROM audit_event WHERE entity_id = $1', [draftId])
      await world.cleanup()
    }
  })

  it('uses InvoiceService scope for the invoice picker', async () => {
    const world = await seedReportingWorld()
    const app = await createTestApp()
    const invoiceId = fixtureId('P8AUDITINV', 1)
    const lineId = fixtureId('P8AUDITBL', 1)
    try {
      const { rows: titleRows } = await ownerPool().query<{ job_title_id: string }>(
        'SELECT job_title_id FROM employment_contract WHERE id = $1',
        [world.contractIds[0]],
      )
      const titleId = titleRows[0]?.job_title_id
      if (!titleId) throw new Error('reporting contract has no title for invoice scope subject')
      await ownerPool().query(
        `INSERT INTO invoice (id, legal_entity_id, client_id, commercial_contract_id, period)
         VALUES ($1, $2, $3, $4, '2026-08')`,
        [invoiceId, world.org.legalEntityId, world.org.clientId, world.org.commercialContractId],
      )
      await ownerPool().query(
        `INSERT INTO billing_line
           (id, legal_entity_id, source_kind, person_id, employment_contract_id, entry_date,
            period_of_work, commercial_contract_id, department_id, billing_title_id, hour_class,
            quantity_seconds, uom, unit_rate, rate_source, exact_amount, amount, invoice_id)
         VALUES ($1, $2, 'rest_pay', $3, $4, DATE '2026-08-01', '2026-08', $5, $6, $7,
                 'rest_pay', 3600, 'hour', '0', 'contract_rate', '0', '0', $8)`,
        [lineId, world.org.legalEntityId, world.personIds[0], world.contractIds[0],
          world.org.commercialContractId, world.org.openDepartmentId, titleId, invoiceId],
      )
      const siteReader = await app.asStaffWith(['audit.audit_event.read'])
      await setReportingSiteScope(siteReader.userAccountId, world.org.siteId)
      const invoices = await siteReader.agent.get('/api/audit/entities?type=invoice')
      expect(invoices.status).toBe(200)
      expect(invoices.body.rows).toEqual([])
    } finally {
      await app.close()
      await ownerPool().query('DELETE FROM billing_line WHERE id = $1', [lineId])
      await ownerPool().query('DELETE FROM invoice WHERE id = $1', [invoiceId])
      await world.cleanup()
    }
  })

  it('allows type-only timelines only to legal-entity-wide callers and 404s foreign ids', async () => {
    const world = await seedReportingWorld()
    const app = await createTestApp()
    const foreignClientId = fixtureId('P8FOREIGNCL', 1)
    const foreignSiteId = fixtureId('P8FOREIGNSI', 1)
    const foreignDepartmentId = fixtureId('P8FOREIGNDE', 1)
    const foreignPeriodId = fixtureId('P8FOREIGNPE', 1)
    try {
      await ownerPool().query(
        `INSERT INTO client (id, legal_entity_id, code, name_ar, name_en, created_by)
         VALUES ($1, $2, 'P8-FOREIGN-CLIENT', 'عميل الكيان الثاني', 'Foreign entity client', 'p8-fixture')`,
        [foreignClientId, world.secondLegalEntityId],
      )
      await ownerPool().query(
        `INSERT INTO site (id, legal_entity_id, client_id, code, name_ar, name_en, created_by)
         VALUES ($1, $2, $3, 'P8-FOREIGN-SITE', 'موقع الكيان الثاني', 'Foreign entity site', 'p8-fixture')`,
        [foreignSiteId, world.secondLegalEntityId, foreignClientId],
      )
      await ownerPool().query(
        `INSERT INTO department (id, legal_entity_id, site_id, series_id, name_ar, opened_on, created_by)
         VALUES ($1, $2, $3, 'P8-FOREIGN-DEPT', 'قسم الكيان الثاني', DATE '2026-01-01', 'p8-fixture')`,
        [foreignDepartmentId, world.secondLegalEntityId, foreignSiteId],
      )
      await ownerPool().query(
        `INSERT INTO accounting_period (id, legal_entity_id, department_id, year_month)
         VALUES ($1, $2, $3, '2026-08')`,
        [foreignPeriodId, world.secondLegalEntityId, foreignDepartmentId],
      )

      const wideReader = await app.asStaff()
      const typeOnly = await wideReader.agent.get('/api/audit?entity_type=person')
      expect(typeOnly.status).toBe(200)
      const legacyTypeOnly = await wideReader.agent.get('/api/audit?entity_type=accounting_period')
      expect(legacyTypeOnly.status).toBe(200)

      const foreignEntity = await wideReader.agent.get(
        `/api/audit?entity_type=person&entity_id=${encodeURIComponent(world.secondEntityPersonId)}`,
      )
      expect(foreignEntity.status).toBe(404)
      const foreignLegacyEntity = await wideReader.agent.get(
        `/api/audit?entity_type=accounting_period&entity_id=${encodeURIComponent(foreignPeriodId)}`,
      )
      expect(foreignLegacyEntity.status).toBe(404)

      const siteReader = await app.asStaffWith(['audit.audit_event.read'])
      await setReportingSiteScope(siteReader.userAccountId, world.org.siteId)
      const narrowTypeOnly = await siteReader.agent.get('/api/audit?entity_type=person')
      expect(narrowTypeOnly.status).toBe(422)
    } finally {
      await app.close()
      await ownerPool().query('DELETE FROM accounting_period WHERE id = $1', [foreignPeriodId])
      await world.cleanup()
    }
  })
})
