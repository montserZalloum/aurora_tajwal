import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { seedThrough } from '../../../db/seed/index.js'
import { departmentChain } from '../../../db/seed/p6/chains.js'
import { CEMENTRA_ADMIN_LOGIN, ESS_DEMO_LOGIN, LAPSED_REP_LOGIN } from '../../../db/seed/p6/keys.js'
import { clientId, personId, userAccountId } from '../../../db/seed/p1/keys.js'
import { departmentIdFor } from '../../../db/seed/p1/org.js'
import { ownerPool, seedOnceForFile, truncateAll } from '../../setup.js'

/**
 * P6-T16a — reads back what `seedThrough('p6')` produces against gate.md §3's ten
 * manual items, the same "one object per item" idiom `gates/p1/seed-witnesses.spec.ts`
 * uses (a population `it.each`es or a chain of `it`s reading real rows, never an
 * idempotency comparison — that is `seed-idempotent.spec.ts`'s file).
 *
 * Grouped into fewer `beforeEach` reseeds than there are gate items (`test/setup.ts`
 * truncates before EVERY case) — the full prefix `seedThrough('p6')` seeds is phase
 * 1-2-3-5-6 in one call, and ten separate reseeds would multiply that cost by ten for
 * no additional coverage.
 */

async function runSeed(): Promise<void> {
  await seedThrough('p6')
}

describe('P6 · seed witnesses (gate.md §3)', () => {
  describe('read-only seed witnesses', () => {
    seedOnceForFile(runSeed, 300_000)

    it('item 1/4/8 · the external cast: U-171 (JPMC), the Cementra admin, the lapsed rep', async () => {
      const u171 = userAccountId('U-171')
      const { rows: linkRows } = await ownerPool().query<{
        client_id: string
        reverify_due_at: string
        sponsor_user_id: string | null
      }>(
        `SELECT client_id, reverify_due_at::text, sponsor_user_id FROM external_user_link WHERE user_account_id = $1`,
        [u171],
      )
      const link = linkRows[0]
      expect(link, 'U-171 has no external_user_link row').toBeTruthy()
      expect(link?.client_id).toBe(clientId('CL-02'))
      expect(link?.sponsor_user_id).toBeTruthy()
      expect(new Date(link?.reverify_due_at ?? 0).getTime(), 'U-171 must be 60 days OUT, not lapsed').toBeGreaterThan(
        Date.now(),
      )

      const { rows: scopeRows } = await ownerPool().query<{ n: string }>(
        `SELECT count(*)::text AS n FROM data_scope WHERE user_account_id = $1 AND scope_kind = 'department'`,
        [u171],
      )
      expect(Number(scopeRows[0]?.n ?? 0), 'the three JPMC mining/maintenance departments').toBeGreaterThanOrEqual(3)

      const { rows: adminRows } = await ownerPool().query<{ status: string; client_id: string }>(
        `SELECT ua.status, l.client_id
           FROM user_account ua JOIN external_user_link l ON l.user_account_id = ua.id
          WHERE ua.login = $1`,
        [CEMENTRA_ADMIN_LOGIN],
      )
      expect(adminRows[0]?.status, 'the Cementra external_client_admin must be active').toBe('active')
      expect(adminRows[0]?.client_id).toBe(clientId('CL-01'))

      const { rows: lapsedRows } = await ownerPool().query<{
        status: string
        reverify_due_at: string
      }>(
        `SELECT ua.status, l.reverify_due_at::text
           FROM user_account ua JOIN external_user_link l ON l.user_account_id = ua.id
          WHERE ua.login = $1`,
        [LAPSED_REP_LOGIN],
      )
      expect(lapsedRows[0]?.status, 'the lapsed rep must be suspended by the real job').toBe('suspended')
      expect(new Date(lapsedRows[0]?.reverify_due_at ?? 0).getTime()).toBeLessThan(Date.now())

      const { rows: auditRows } = await ownerPool().query<{ n: string }>(
        `SELECT count(*)::text AS n FROM audit_event ae
           JOIN user_account ua ON ua.id = ae.entity_id
          WHERE ua.login = $1 AND ae.action = 'suspend'`,
        [LAPSED_REP_LOGIN],
      )
      expect(Number(auditRows[0]?.n ?? 0), 'the lapse job must write its own audit event').toBeGreaterThan(0)
    })

    it('item 2/3 · JPMC / التعدين — شفت A: client path holds the sheet and approval state resets', async () => {
      const departmentId = departmentIdFor('JPMC', 'التعدين — شفت A')
      const { stationIdByKind } = await departmentChain(departmentId)
      const clientStationId = stationIdByKind.client_rep
      expect(clientStationId, 'JPMC chain must carry a client_rep station').toBeTruthy()

      const { rows: clientStation } = await ownerPool().query<{ holds_subject: boolean; required: boolean }>(
        'SELECT holds_subject, required FROM approval_station WHERE id = $1',
        [clientStationId],
      )
      expect(clientStation[0]).toEqual({ holds_subject: true, required: true })

      const { rows: flagRows } = await ownerPool().query<{ n: string }>(
        `SELECT count(DISTINCT attendance_record_id)::text AS n
           FROM approval_subject_flag
          WHERE department_id = $1`,
        [departmentId],
      )
      expect(Number(flagRows[0]?.n ?? 0), 'the seeded department has actor-independent exception evidence').toBeGreaterThanOrEqual(
        2,
      )

      const { rows: kinds } = await ownerPool().query<{ flag: string }>(
        `SELECT DISTINCT flag FROM approval_subject_flag WHERE department_id = $1`,
        [departmentId],
      )
      const flagSet = new Set(kinds.map((k) => k.flag))
      expect(flagSet.has('out_of_roster'), 'one flagged record must be out_of_roster').toBe(true)
      expect(flagSet.has('open_queue_item'), 'one flagged record must have an open review_queue_item').toBe(true)
      const { rows: resetState } = await ownerPool().query<{
        legacy_items: number
        attendance_actions: number
        sheet_actions: number
        instances: number
      }>(
        `SELECT
           (SELECT count(*)::int FROM client_approval ca
             JOIN attendance_record ar ON ar.id = ca.attendance_record_id WHERE ar.department_id = $1) AS legacy_items,
           (SELECT count(*)::int FROM approval_action aa
             JOIN attendance_record ar ON ar.id = aa.subject_ref
            WHERE aa.subject_kind = 'attendance_record' AND ar.department_id = $1) AS attendance_actions,
           (SELECT count(*)::int FROM approval_action aa
             JOIN daily_sheet ds ON ds.id = aa.subject_ref
            WHERE aa.subject_kind = 'daily_sheet' AND ds.department_id = $1) AS sheet_actions,
           (SELECT count(*)::int FROM approval_instance ai
             JOIN daily_sheet ds ON ds.id = ai.daily_sheet_id WHERE ds.department_id = $1) AS instances`,
        [departmentId],
      )
      expect(resetState[0]).toEqual({ legacy_items: 0, attendance_actions: 0, sheet_actions: 0, instances: 0 })
    })

    it('item 3 · the workflow rejection vocabulary: ≥ 3 active reason_code rows with domain = workflow, one requiring a note', async () => {
      const { rows } = await ownerPool().query<{ code: string; requires_note: boolean; retired_at: string | null }>(
        `SELECT code, requires_note, retired_at FROM reason_code WHERE domain = 'workflow'`,
      )
      const active = rows.filter((row) => row.retired_at === null)
      expect(
        active.length,
        'C-1/C-2\'s reject modal (useReasonCodes(\'workflow\')) has nothing to offer without these',
      ).toBeGreaterThanOrEqual(3)
      expect(active.some((row) => row.requires_note), 'at least one workflow code must require a note').toBe(true)
    })

    it('item 5 · a delegation from the JPMC supervisor to a colleague for next week', async () => {
      const departmentId = departmentIdFor('JPMC', 'التعدين — شفت A')
      const { rows } = await ownerPool().query<{
        from_user_id: string
        to_user_id: string
        station_id: string | null
        from_date: string
        to_date: string
      }>(
        `SELECT from_user_id, to_user_id, station_id, from_date::text, to_date::text
           FROM delegation
          WHERE scope_ref = $1 AND revoked_at IS NULL
          ORDER BY from_date DESC LIMIT 1`,
        [departmentId],
      )
      const row = rows[0]
      expect(row, 'no live delegation scoped to JPMC-D01').toBeTruthy()
      expect(row?.from_user_id).toBe(userAccountId('U-112'))
      expect(row?.to_user_id).toBe(userAccountId('U-121'))
      expect(row?.station_id, 'station = that chain\'s supervisor station').toBeTruthy()
      expect(
        (row?.from_date ?? '') >= '2026-09-16',
        'the delegation must cover a date after ANCHOR_NOW',
      ).toBe(true)
    })

    it('item 6 · a Golden internal-only chain leaves captured records and no signed sheets after reset', async () => {
      const departmentId = departmentIdFor('GLD', 'المستودعات')
      const { stationIdByKind } = await departmentChain(departmentId)
      expect(stationIdByKind.client_rep, 'a Golden chain must have NO client_rep station').toBeUndefined()
      const { rows } = await ownerPool().query<{ n: number }>(
        `SELECT count(*)::int AS n FROM attendance_record
          WHERE department_id = $1 AND status = 'captured' AND current_station_id IS NULL`,
        [departmentId],
      )
      expect(rows[0]?.n, 'the phase-6 seed does not submit attendance records').toBeGreaterThan(0)
      const { rows: sheets } = await ownerPool().query<{ n: number }>(
        `SELECT count(*)::int AS n FROM daily_sheet
          WHERE department_id = $1 AND (status <> 'open' OR supervisor_signed_at IS NOT NULL OR client_signed_at IS NOT NULL)`,
        [departmentId],
      )
      expect(sheets[0]?.n, 'the seed may leave this department with no sheets, but none may be submitted').toBe(0)
    })

    it('item 7 · the default close policy: target day 3, payroll_accountant proposes, hr approves', async () => {
      const { rows } = await ownerPool().query<{
        department_id: string | null
        target_day_of_month: number | null
        proposer_role_code: string
        approver_role_code: string
      }>(
        `SELECT cp.department_id, cp.target_day_of_month, pr.code AS proposer_role_code, ar.code AS approver_role_code
           FROM close_policy cp
           JOIN role pr ON pr.id = cp.proposer_role_id
           JOIN role ar ON ar.id = cp.approver_role_id
          WHERE cp.department_id IS NULL
          LIMIT 1`,
      )
      const row = rows[0]
      expect(row, 'no entity-level close_policy row').toBeTruthy()
      expect(row?.target_day_of_month).toBe(3)
      expect(row?.proposer_role_code).toBe('payroll_accountant')
      expect(row?.approver_role_code).toBe('hr')
    })

    it('item 9 · the S-1 employee-portal account, bound to a person with records and a slip', async () => {
      const { rows } = await ownerPool().query<{ person_id: string | null; status: string }>(
        `SELECT person_id, status FROM user_account WHERE login = $1`,
        [ESS_DEMO_LOGIN],
      )
      const row = rows[0]
      expect(row, 'the ESS demo account was not seeded').toBeTruthy()
      expect(row?.status).toBe('active')
      expect(row?.person_id).toBe(personId('80228'))

      const { rows: recordRows } = await ownerPool().query<{ n: string }>(
        `SELECT count(*)::text AS n FROM attendance_record WHERE person_id = $1`,
        [personId('80228')],
      )
      expect(Number(recordRows[0]?.n ?? 0), 'the bound person must carry attendance records').toBeGreaterThan(0)

      const { rows: payslipRows } = await ownerPool().query<{ n: string }>(
        `SELECT count(*)::text AS n FROM payslip WHERE person_id = $1`,
        [personId('80228')],
      )
      expect(Number(payslipRows[0]?.n ?? 0), 'the bound person must carry a phase-5 payslip').toBeGreaterThan(0)
    })

    it('item 10 · N-1 notification fixtures for U-152, U-133 and U-104, mixed read/unread', async () => {
      const walkUsers = [userAccountId('U-152'), userAccountId('U-133'), userAccountId('U-104')]
      const { rows } = await ownerPool().query<{ n: string; read_n: string; kinds: string }>(
        `SELECT count(*)::text AS n,
                count(*) FILTER (WHERE read_at IS NOT NULL)::text AS read_n,
                count(DISTINCT kind)::text AS kinds
           FROM notification
          WHERE recipient_user_id = ANY($1)`,
        [walkUsers],
      )
      const row = rows[0]
      expect(Number(row?.n ?? 0), 'at least a dozen notification rows').toBeGreaterThanOrEqual(10)
      expect(Number(row?.read_n ?? 0), 'some must be read').toBeGreaterThan(0)
      expect(Number(row?.read_n ?? 0), 'some must be unread').toBeLessThan(Number(row?.n ?? 0))
      expect(Number(row?.kinds ?? 0), 'more than one notification kind').toBeGreaterThan(1)
    })

  })

  describe('the seed remains rerunnable', () => {
    beforeEach(async () => {
      await runSeed()
    }, 300_000)

    it('re-running the seed preserves the empty attendance approval reset state', async () => {
      const resetCounts = async () => {
        const { rows } = await ownerPool().query<{
          actions: number
          instances: number
          steps: number
          snapshots: number
          events: number
          client_items: number
          positioned_records: number
          signed_sheets: number
        }>(
          `SELECT
             (SELECT count(*)::int FROM approval_action
               WHERE subject_kind IN ('attendance_record', 'daily_sheet')) AS actions,
             (SELECT count(*)::int FROM approval_instance) AS instances,
             (SELECT count(*)::int FROM approval_instance_step) AS steps,
             (SELECT count(*)::int FROM approval_sheet_snapshot) AS snapshots,
             (SELECT count(*)::int FROM approval_instance_event) AS events,
             (SELECT count(*)::int FROM client_approval) AS client_items,
             (SELECT count(*)::int FROM attendance_record
               WHERE status <> 'captured' OR current_station_id IS NOT NULL) AS positioned_records,
             (SELECT count(*)::int FROM daily_sheet
               WHERE status <> 'open' OR supervisor_signed_at IS NOT NULL OR client_signed_at IS NOT NULL) AS signed_sheets`,
        )
        return rows[0]
      }

      const before = await resetCounts()
      expect(Object.values(before ?? {}).every((count) => count === 0)).toBe(true)
      await runSeed()
      expect(await resetCounts(), 'a second seed must not restore any attendance approval state').toEqual(before)
    }, 300_000)

    afterAll(async () => {
      await truncateAll()
    })
  })
})
