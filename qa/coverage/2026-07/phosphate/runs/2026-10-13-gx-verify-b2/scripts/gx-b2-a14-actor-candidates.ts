import { loadConfig } from '../../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_gx_b2') throw new Error('A-14 role inventory refuses a non-b2 database.')

const result = readonlyQuery(`
  SELECT ua.login, ua.status, ua.is_system, r.code AS role_code,
         ur.valid_from, ur.valid_to, (ur.withdrawn_at IS NULL) AS active_grant
  FROM user_account ua
  JOIN user_role ur ON ur.user_account_id = ua.id
  JOIN role r ON r.id = ur.role_id
  JOIN role_permission rp ON rp.role_id = r.id
  JOIN permission p ON p.id = rp.permission_id
  WHERE p.code = 'workflow.approval_chain.update'
    AND ua.realm = 'staff'
    AND r.realm = 'staff'
    AND ua.status = 'active'
    AND ua.login ~ '^U-[0-9]+$'
    AND ur.valid_from <= CURRENT_DATE
    AND (ur.valid_to IS NULL OR ur.valid_to >= CURRENT_DATE)
    AND ur.withdrawn_at IS NULL
  ORDER BY ua.login, r.code
`, { name: 'gx-b2-a14-role-candidates', config })
process.stdout.write(`${result.result}\n`)
