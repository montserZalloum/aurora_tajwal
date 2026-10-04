import { describe, expect, it } from 'vitest'
import { ulid } from 'ulid'
import { ammanInstant } from '../../fixtures/corpus/index.js'
import { seedContractFixture, seedOrgFixture } from '../../fixtures/p1/index.js'
import { ownerPool } from '../../setup.js'

const PRE_2000_DAY = '2004-03-11'

describe('PD-673 WS-G · the immediate segment model has no legacy row shape', () => {
  it('drops the four retired attendance_record columns and their dedicated checks', async () => {
    const { rows: columns } = await ownerPool().query<{ column_name: string }>(
      `SELECT column_name FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'attendance_record'
          AND column_name = ANY($1::text[])
        ORDER BY column_name`,
      [['times_unknown', 'manual_in_at', 'manual_out_at', 'suggested_seconds']],
    )
    expect(columns).toEqual([])

    const { rows: checks } = await ownerPool().query<{ conname: string }>(
      `SELECT conname FROM pg_constraint
        WHERE conrelid = 'public.attendance_record'::regclass
          AND conname = ANY($1::text[])
        ORDER BY conname`,
      [[
        'attendance_record_manual_pair',
        'attendance_record_times_unknown_has_no_times',
        'attendance_record_suggested_seconds_check',
      ]],
    )
    expect(checks).toEqual([])
  })

  it('keeps the fixed cut-over row and R1 trigger, with no runtime gate or GUC escape', async () => {
    const { rows: cutover } = await ownerPool().query<{ required_from: string | null }>(
      'SELECT segments_required_from::text AS required_from FROM attendance_segment_cutover WHERE id',
    )
    expect(cutover).toEqual([{ required_from: '2000-01-01' }])

    const { rows: trigger } = await ownerPool().query<{ enabled: string; deferrable: boolean; initially_deferred: boolean }>(
      `SELECT t.tgenabled AS enabled, t.tgdeferrable AS deferrable,
              t.tginitdeferred AS initially_deferred
         FROM pg_trigger t
        WHERE t.tgrelid = 'public.attendance_record'::regclass
          AND t.tgname = 'attendance_record_has_effective_segment'
          AND NOT t.tgisinternal`,
    )
    expect(trigger).toEqual([{ enabled: 'O', deferrable: true, initially_deferred: true }])

    const { rows: functionRows } = await ownerPool().query<{ body: string }>(
      `SELECT pg_get_functiondef('public.attendance_record_has_effective_segment()'::regprocedure) AS body`,
    )
    expect(functionRows[0]?.body).toContain('p.held_by_item_id IS NULL')
    expect(functionRows[0]?.body).toContain('p.superseded_by_pair_id IS NULL')
    expect(functionRows[0]?.body).not.toContain('attendance_segment_cutover')
    expect(functionRows[0]?.body).not.toContain('times_unknown')

    const { rows: r5 } = await ownerPool().query<{ body: string }>(
      `SELECT pg_get_functiondef('public.punch_pair_acceptance_is_recorded()'::regprocedure) AS body`,
    )
    expect(r5[0]?.body).toContain("NEW.origin IN ('roster_suggestion_accepted', 'supervisor_typed')")
    expect(r5[0]?.body).not.toContain('attendance_segment_cutover')
    expect(r5[0]?.body).not.toContain('required_from')

    const { rows: retired } = await ownerPool().query<{ old_trigger: boolean; old_function: string | null }>(
      `SELECT EXISTS (
                SELECT 1 FROM pg_trigger t
                 WHERE t.tgrelid = 'public.attendance_record'::regclass
                   AND t.tgname = 'attendance_record_refuses_times_unknown'
                   AND NOT t.tgisinternal
              ) AS old_trigger,
              to_regprocedure('public.attendance_record_refuses_times_unknown()')::text AS old_function`,
    )
    expect(retired).toEqual([{ old_trigger: false, old_function: null }])

    const { rows: grants } = await ownerPool().query<{ can_select: boolean; can_update: boolean; can_insert: boolean }>(
      `SELECT has_table_privilege(rolname, 'attendance_segment_cutover', 'SELECT') AS can_select,
              has_table_privilege(rolname, 'attendance_segment_cutover', 'UPDATE') AS can_update,
              has_table_privilege(rolname, 'attendance_segment_cutover', 'INSERT') AS can_insert
         FROM pg_roles WHERE rolname = 'tajwal_app'`,
    )
    expect(grants).toEqual([{ can_select: false, can_update: false, can_insert: false }])
  })

  it('R1 refuses a record without a complete segment even on a 2004 date', async () => {
    const org = await seedOrgFixture({ n: 71 })
    const contract = await seedContractFixture({
      n: 71,
      orgN: 71,
      siteId: org.siteId,
      departmentId: org.openDepartmentId,
    })
    const client = await ownerPool().connect()
    let code = 'NO_ERROR'
    try {
      await client.query('BEGIN')
      await client.query(
        `INSERT INTO attendance_record
           (id, person_id, employment_contract_id, site_id, department_id, entry_date,
            device_seconds, payable_seconds, source_flag)
         VALUES ($1, $2, $3, $4, $5, $6::date, 0, 0, 'آلي')`,
        [ulid(), contract.personId, contract.id, org.siteId, org.openDepartmentId, PRE_2000_DAY],
      )
      try {
        await client.query('COMMIT')
      } catch (error) {
        code = String((error as { code?: string }).code ?? 'NO_CODE')
      }
    } finally {
      await client.query('ROLLBACK').catch(() => {})
      client.release()
    }
    expect(code, 'the deferred R1 constraint is unconditional after WS-G').toBe('23514')
  })

  it('accepts a complete segment-backed record on the same historical date', async () => {
    const org = await seedOrgFixture({ n: 72 })
    const contract = await seedContractFixture({
      n: 72,
      orgN: 72,
      siteId: org.siteId,
      departmentId: org.openDepartmentId,
    })
    const client = await ownerPool().connect()
    try {
      await client.query('BEGIN')
      await client.query(
        `INSERT INTO punch_pair
           (id, in_at, out_at, entry_date, duration_seconds, pairing_method, origin,
            person_id, employment_contract_id)
         VALUES ($1, $2::timestamptz, $3::timestamptz, $4::date, 14400,
                 'state_machine', 'device', $5, $6)`,
        [
          ulid(),
          ammanInstant(PRE_2000_DAY, '08:00'),
          ammanInstant(PRE_2000_DAY, '12:00'),
          PRE_2000_DAY,
          contract.personId,
          contract.id,
        ],
      )
      await client.query(
        `INSERT INTO attendance_record
           (id, person_id, employment_contract_id, site_id, department_id, entry_date,
            device_seconds, payable_seconds, source_flag)
         VALUES ($1, $2, $3, $4, $5, $6::date, 14400, 0, 'آلي')`,
        [ulid(), contract.personId, contract.id, org.siteId, org.openDepartmentId, PRE_2000_DAY],
      )
      await client.query('COMMIT')
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {})
      throw error
    } finally {
      client.release()
    }
  })
})
