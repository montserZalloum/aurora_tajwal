import { ownerPool } from '../owner-pool.js'
import { userAccountId } from '../p1/keys.js'
import { seedId } from '../ids.js'

export async function closeP8SeedPeriod(): Promise<void> {
  // A-14: the p5 walk closes TAD-D03 for August; pin September so a seeded person can exercise the close guard.
  const { rows } = await ownerPool().query<{ id: string }>(
    `SELECT d.id
       FROM department d
      WHERE d.legal_entity_id = default_legal_entity_id()
        AND d.code = 'TAD-D03'
      LIMIT 1`,
  )
  const department = rows[0]
  if (!department) throw new Error('phase 8 closed-period seed requires the named TAD-D03 department')
  const openedBy = userAccountId('U-104')
  const approvedBy = userAccountId('U-133')
  await ownerPool().query(
    `INSERT INTO accounting_period
       (id,department_id,year_month,status,proposed_by,approved_by,target_day_of_month,proposed_at,approved_at,closed_at,reopened_count)
     VALUES ($1,$2,'2026-09','closed',$3,$4,5,'2026-09-01T10:00:00+03:00','2026-09-02T10:00:00+03:00','2026-09-02T10:00:00+03:00',0)
     ON CONFLICT (department_id,year_month) DO NOTHING`,
    [seedId('accounting_period',`p8:TAD-D03:2026-09`), department.id, openedBy, approvedBy],
  )
}
