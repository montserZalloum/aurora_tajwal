import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { appRolePool } from '../../setup.js'

/** Re-pinned by PD-653/PD-655: approval actions, snapshots, and events are append-only. */

describe('gates/p6 · sheet approval evidence is append-only', () => {
  let pool: ReturnType<typeof appRolePool>

  beforeAll(() => { pool = appRolePool() })
  afterAll(async () => { await pool?.end() })

  it.each(['approval_action', 'approval_sheet_snapshot', 'approval_instance_event'])(
    '%s permits read/insert and refuses update/delete/truncate for the app role',
    async (table) => {
      const { rows } = await pool.query<{
        sel: boolean
        ins: boolean
        upd: boolean
        del: boolean
        trunc: boolean
      }>(
        `SELECT has_table_privilege(current_user, $1, 'SELECT') AS sel,
                has_table_privilege(current_user, $1, 'INSERT') AS ins,
                has_table_privilege(current_user, $1, 'UPDATE') AS upd,
                has_table_privilege(current_user, $1, 'DELETE') AS del,
                has_table_privilege(current_user, $1, 'TRUNCATE') AS trunc`,
        [table],
      )
      expect(rows[0]).toEqual({ sel: true, ins: true, upd: false, del: false, trunc: false })
    },
  )

  it('allows one pop of a path step while protecting its identity and entry evidence', async () => {
    const { rows } = await pool.query<{
      update_table: boolean
      pop_time: boolean
      pop_action: boolean
      station: boolean
      step_group: boolean
      can_delete: boolean
    }>(
      `SELECT has_table_privilege(current_user, 'approval_instance_step', 'UPDATE') AS update_table,
              has_column_privilege(current_user, 'approval_instance_step', 'popped_at', 'UPDATE') AS pop_time,
              has_column_privilege(current_user, 'approval_instance_step', 'popped_by_action_id', 'UPDATE') AS pop_action,
              has_column_privilege(current_user, 'approval_instance_step', 'station_id', 'UPDATE') AS station,
              has_column_privilege(current_user, 'approval_instance_step', 'group_id', 'UPDATE') AS step_group,
              has_table_privilege(current_user, 'approval_instance_step', 'DELETE') AS can_delete`,
    )
    expect(rows[0]).toEqual({
      update_table: false,
      pop_time: true,
      pop_action: true,
      station: false,
      step_group: false,
      can_delete: false,
    })
  })

  it('keeps approval_batch rows append-only for the app role', async () => {
    const { rows } = await pool.query<{ update_table: boolean; delete_table: boolean }>(
      `SELECT has_table_privilege(current_user, 'approval_batch', 'UPDATE') AS update_table,
              has_table_privilege(current_user, 'approval_batch', 'DELETE') AS delete_table`,
    )
    expect(rows[0]).toEqual({ update_table: false, delete_table: false })
  })
})
