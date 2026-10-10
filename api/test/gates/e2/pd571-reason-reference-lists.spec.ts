import { DOMAIN_ERROR_CODES, type ErrorEnvelope } from '@tajwal/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { seedReasonCode } from '../../fixtures/p0/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'
import { loadPayrollReasonCodes } from '../../../db/seed/p5/reason-codes.js'

/**
 * PD-571 (owner decision, 27 Sep 2026) — SS reasons and advance reasons are managed through
 * A-6's generic reference lists, `/lookups/ss-reasons` and `/lookups/advance-reasons`; OT
 * authorisation reasons stay on A-21. The two kinds are `reason_code` rows scoped to the
 * `ss` / `advance` domain (the columns that cite them already point at `reason_code`), so
 * every statement the lookup family runs must stay inside that domain: a create lands in
 * it, a list shows only it, and an edit or archive cannot reach an OT code by its id.
 */

type ReasonRow = { id: string; name_ar: string; name_en: string | null; archived_at: string | null; usage_count: number }

async function reasonRow(id: string): Promise<{ domain: string; name_ar: string; retired_at: Date | null } | undefined> {
  const { rows } = await ownerPool().query<{ domain: string; name_ar: string; retired_at: Date | null }>(
    'SELECT domain, name_ar, retired_at FROM reason_code WHERE id = $1',
    [id],
  )
  return rows[0]
}

describe('PD-571 · SS and advance reasons are A-6 reference lists over reason_code', () => {
  let app: TestApp

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app.close()
  })

  it('a. create lands in the kind\'s domain, is audited, and the list shows only that domain', async () => {
    const { agent } = await app.asStaff()
    const otCode = await seedReasonCode({ domain: 'overtime_authorization', code: 'PD571-OT' })

    const created = await agent.post('/api/lookups/ss-reasons').send({ name_ar: 'سبب ضمان تجريبي', name_en: null })
    expect(created.status, created.text).toBe(201)
    const row = created.body as ReasonRow
    expect(row).toMatchObject({ name_ar: 'سبب ضمان تجريبي', archived_at: null, usage_count: 0 })
    expect((await reasonRow(row.id))?.domain).toBe('ss')

    const { rows: audit } = await ownerPool().query<{ action: string }>(
      `SELECT action FROM audit_event WHERE entity_type = 'reason_code' AND entity_id = $1`,
      [row.id],
    )
    expect(audit.map((event) => event.action)).toEqual(['create'])

    const list = await agent.get('/api/lookups/ss-reasons')
    expect(list.status, list.text).toBe(200)
    const ids = (list.body.rows as ReasonRow[]).map((r) => r.id)
    expect(ids).toContain(row.id)
    expect(ids, 'an OT code never appears on the SS list').not.toContain(otCode)

    const advanceList = await agent.get('/api/lookups/advance-reasons')
    expect((advanceList.body.rows as ReasonRow[]).map((r) => r.id), 'nor an SS code on the advance list').not.toContain(row.id)
  })

  it('b. edit, archive and unarchive work on the row and cannot reach another domain\'s code', async () => {
    const { agent } = await app.asStaff()
    const created = await agent.post('/api/lookups/advance-reasons').send({ name_ar: 'سبب سلفة تجريبي', name_en: null })
    expect(created.status, created.text).toBe(201)
    const id = (created.body as ReasonRow).id

    const edited = await agent.put(`/api/lookups/advance-reasons/${id}`).send({ name_ar: 'سبب سلفة معدّل', name_en: 'Edited' })
    expect(edited.status, edited.text).toBe(200)
    expect((await reasonRow(id))?.name_ar).toBe('سبب سلفة معدّل')

    const archived = await agent.post(`/api/lookups/advance-reasons/${id}/archive`).send({ reason: null })
    expect(archived.status, archived.text).toBe(201)
    expect((archived.body as ReasonRow).archived_at).not.toBeNull()
    expect((await reasonRow(id))?.retired_at, 'archive is reason_code.retired_at').not.toBeNull()
    const live = await agent.get('/api/lookups/advance-reasons')
    expect((live.body.rows as ReasonRow[]).map((r) => r.id), 'an archived reason leaves the default list').not.toContain(id)
    const all = await agent.get('/api/lookups/advance-reasons?include_archived=true')
    expect((all.body.rows as ReasonRow[]).map((r) => r.id)).toContain(id)
    expect(all.body.totals.archived_count).toBeGreaterThanOrEqual(1)

    const restored = await agent.post(`/api/lookups/advance-reasons/${id}/unarchive`).send({ reason: null })
    expect(restored.status, restored.text).toBe(201)
    expect((await reasonRow(id))?.retired_at).toBeNull()

    // The scope: an OT code's id through either reason kind is a 404, and the code is untouched.
    const otCode = await seedReasonCode({ domain: 'overtime_authorization', code: 'PD571-OT2' })
    const cross = await agent.put(`/api/lookups/advance-reasons/${otCode}`).send({ name_ar: 'اختطاف', name_en: null })
    expect(cross.status, cross.text).toBe(404)
    const crossArchive = await agent.post(`/api/lookups/ss-reasons/${otCode}/archive`).send({ reason: null })
    expect(crossArchive.status, crossArchive.text).toBe(404)
    const crossGet = await agent.get(`/api/lookups/ss-reasons/${otCode}`)
    expect(crossGet.status, crossGet.text).toBe(404)
    const ot = await reasonRow(otCode)
    expect(ot?.name_ar).toMatch(/^سبب تجريبي لقائمة الإضافي رقم [\d,]+$/u)
    expect(ot?.retired_at).toBeNull()

    // The same wording fix reaches every lookup: an unknown id is a 404, never a 500.
    const unknownBank = await agent.put('/api/lookups/banks/NO-SUCH-BANK').send({ name_ar: 'لا يوجد', name_en: null, swift: null })
    expect(unknownBank.status, unknownBank.text).toBe(404)
  })

  it('c. a duplicate active Arabic name within the domain is a 409 and writes nothing', async () => {
    const { agent } = await app.asStaff()
    const first = await agent.post('/api/lookups/ss-reasons').send({ name_ar: 'اسم مكرر', name_en: null })
    expect(first.status, first.text).toBe(201)
    const second = await agent.post('/api/lookups/ss-reasons').send({ name_ar: ' اسم مكرر ', name_en: null })
    expect(second.status, `a duplicate is a 409, not the generic 500 — got ${second.text}`).toBe(409)
    expect((second.body as ErrorEnvelope).code).toBe(DOMAIN_ERROR_CODES.LookupCodeExists)
    expect((second.body as ErrorEnvelope).details?.['name_ar']).toBe(' اسم مكرر ')
    // The same name in ANOTHER reason domain remains a separate row.
    const elsewhere = await agent.post('/api/lookups/advance-reasons').send({ name_ar: 'اسم مكرر', name_en: null })
    expect(elsewhere.status, elsewhere.text).toBe(201)
    const { rows } = await ownerPool().query<{ count: string }>(
      `SELECT count(*)::text AS count FROM reason_code WHERE domain = 'ss' AND name_ar = 'اسم مكرر'`,
    )
    expect(rows[0]?.count).toBe('1')
  })

  it('refuses to retire a reserved system reason and leaves the row active', async () => {
    await loadPayrollReasonCodes()
    const { rows } = await ownerPool().query<{ id: string }>(
      `SELECT id FROM reason_code WHERE system_key = 'payroll.classification_override' AND retired_at IS NULL`,
    )
    expect(rows).toHaveLength(1)
    const { agent } = await app.asStaff()
    const response = await agent.post(`/api/lookups/advance-reasons/${rows[0]!.id}/archive`).send({ reason: null })
    expect(response.status, response.text).toBe(409)
    expect(response.body).toMatchObject({ message_ar: 'سبب يستخدمه النظام ولا يمكن إيقافه' })
    expect((await reasonRow(rows[0]!.id))?.retired_at).toBeNull()
  })

  it('d. the lookup permissions gate the lists: read opens the selector, create needs lookups.lookup.create', async () => {
    const { agent } = await app.asStaffWith(['lookups.lookup.read'])
    const list = await agent.get('/api/lookups/advance-reasons')
    expect(list.status, list.text).toBe(200)
    const denied = await agent.post('/api/lookups/advance-reasons').send({ code: 'PD571-NOPE', name_ar: 'ممنوع', name_en: null })
    expect(denied.status, denied.text).toBe(403)
    expect((denied.body as ErrorEnvelope).code).not.toBe(DOMAIN_ERROR_CODES.ValidationFailed)
  })
})
