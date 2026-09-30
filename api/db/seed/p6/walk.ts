import { hash } from 'argon2'
import { ROLE_ID } from '../access-control.js'
import { seedId } from '../ids.js'
import { ownerPool } from '../owner-pool.js'
import { personId } from '../p1/keys.js'
import { ESS_DEMO_LOGIN, p6Id } from './keys.js'

/**
 * Attendance approval is deliberately not walked by the seed anymore. PD-650/634
 * reset keeps seeded records unsubmitted so QA can exercise the dated sheet engine
 * from its real sign boundary. This retained non-approval fixture is the demo ESS
 * account used by phase 6's employee portal.
 */
async function ensureEssAccount(): Promise<void> {
  const { rowCount } = await ownerPool().query(`SELECT 1 FROM user_account WHERE login = $1`, [ESS_DEMO_LOGIN])
  if ((rowCount ?? 0) > 0) return
  const password = process.env.SEED_DEFAULT_PASSWORD
  if (!password) {
    throw new Error('SEED_DEFAULT_PASSWORD is not set — copy .env.example to .env and set it')
  }
  const passwordHash = await hash(password)
  const id = p6Id('user_account', ESS_DEMO_LOGIN)
  await ownerPool().query(
    `INSERT INTO user_account
       (id, legal_entity_id, realm, login, display_name, status, password_hash, person_id, created_by)
     VALUES ($1, default_legal_entity_id(), 'staff', $2, $3, 'active', $4, $5, 'seed')
     ON CONFLICT (id) DO NOTHING`,
    [id, ESS_DEMO_LOGIN, 'إبراهيم علي السعودي', passwordHash, personId('80228')],
  )
  await ownerPool().query(
    `INSERT INTO user_role (id, user_account_id, role_id, granted_by, valid_from)
     VALUES ($1, $2, $3, 'seed', '2026-01-01')
     ON CONFLICT (id) DO NOTHING`,
    [seedId('user_role', `${ESS_DEMO_LOGIN}:employee_self_service`), id, ROLE_ID('employee_self_service')],
  )
}

export async function loadWalk(): Promise<void> {
  await ensureEssAccount()
}
