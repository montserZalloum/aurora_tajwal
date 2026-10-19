// Build commit: 5faacc3e6f0d9153f991ae3331cb99560105f2ea
import { randomBytes } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { a13, a18, c1 } from '@tajwal/e2e/actions'
import { closeContext, createContext, launchBrowser } from '@tajwal/e2e/browser'
import { loginAs } from '@tajwal/e2e/auth'
import { loadConfig } from '@tajwal/e2e/config'
import { readonlyQuery } from '@tajwal/e2e/sql'

const worktree = '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-e20'
const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/phosphate-coverage-runs/2026-10-09-e20-july'
const buildCommit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: worktree, encoding: 'utf8' }).trim()
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e20jul') throw new Error('Client-representative setup refuses a non-E20 QA database.')

const login = 'qa-e20-july-client2'
const clientName = 'شركة مناجم الفوسفات الأردنية'
const u171Sql = `SELECT json_build_object(
  'active', ua.status = 'active',
  'external', ua.realm = 'external',
  'linkedClient', el.client_id = c.id,
  'clientScope', EXISTS (
    SELECT 1 FROM data_scope ds
    WHERE ds.user_account_id = ua.id AND ds.scope_kind = 'client'
      AND ds.scope_ref = c.id AND ds.withdrawn_at IS NULL
  ),
  'clientRole', EXISTS (
    SELECT 1 FROM user_role ur JOIN role r ON r.id = ur.role_id
    WHERE ur.user_account_id = ua.id AND r.code = 'external_client_rep' AND ur.withdrawn_at IS NULL
  )
)
FROM user_account ua
JOIN client c ON c.code = 'PHOSPHATE'
LEFT JOIN external_user_link el ON el.user_account_id = ua.id
WHERE ua.login = 'U-171'`
const createdUserSql = `SELECT json_build_object(
  'active', ua.status = 'active',
  'external', ua.realm = 'external',
  'linkedClient', el.client_id = c.id,
  'clientScope', EXISTS (
    SELECT 1 FROM data_scope ds
    WHERE ds.user_account_id = ua.id AND ds.scope_kind = 'client'
      AND ds.scope_ref = c.id AND ds.withdrawn_at IS NULL
  ),
  'clientRole', EXISTS (
    SELECT 1 FROM user_role ur JOIN role r ON r.id = ur.role_id
    WHERE ur.user_account_id = ua.id AND r.code = 'external_client_rep' AND ur.withdrawn_at IS NULL
  )
)
FROM user_account ua
JOIN client c ON c.code = 'PHOSPHATE'
LEFT JOIN external_user_link el ON el.user_account_id = ua.id
WHERE ua.login = '${login}'`

const u171State = JSON.parse(readonlyQuery(u171Sql, { name: 'e20-u171-client-link-probe', config }).result.trim()) as Record<string, boolean>
writeFileSync(`${runDir}/sql/16-u171-client-link-probe.sql`, `-- Build commit: ${buildCommit}\n-- Read-only only; no personal names or identifiers returned.\n${u171Sql};\n`)

const result: Record<string, unknown> = {
  build_commit: buildCommit,
  database: config.expectedDb,
  screen: 'A-18 → A-13 → C-1',
  seeded_actor_alias: 'U-171',
  seeded_actor_readback: u171State,
}

let externalLogin = 'U-171'
let externalPassword: string | undefined
let externalUserId: string | undefined
let invitationToken: string | undefined
const originalDefaultPassword = process.env.SEED_DEFAULT_PASSWORD
let adminContext: Awaited<ReturnType<typeof createContext>> | undefined
let externalContext: Awaited<ReturnType<typeof createContext>> | undefined
const browser = await launchBrowser(config)
try {
  if (u171State.active && u171State.external && u171State.linkedClient && u171State.clientScope && u171State.clientRole) {
    result.verdict = 'PASS'
    result.actor_role = 'external_client_rep'
    result.client_alias = 'U-171'
  } else {
    externalLogin = login
    externalPassword = randomBytes(24).toString('base64url')
    adminContext = await createContext(browser, { config, userId: 'U-152' })
    const adminPage = await loginAs(adminContext, 'U-152', config)
    const invited = await a18.inviteClientRepresentative(adminPage, {
      client: clientName,
      displayName: 'QA E20 July Client Representative',
      email: `${login}@qa.invalid`,
      includeInvitationToken: true,
    }, { config })
    if (invited.status !== 201 || invited.accountStatus !== 'invited' || !invited.userId || !invited.invitationToken) {
      throw new Error('A-18 client-representative invitation did not return the expected invited state.')
    }
    externalUserId = invited.userId
    invitationToken = invited.invitationToken
    const accepted = await a13.acceptInvitation(adminPage, {
      userId: externalUserId,
      token: invitationToken,
      password: externalPassword,
    }, { config })
    if (accepted.status < 200 || accepted.status >= 300) throw new Error('A-13 invitation activation did not succeed.')
    const linked = JSON.parse(readonlyQuery(createdUserSql, { name: 'e20-client-rep-link-readback', config }).result.trim()) as Record<string, boolean>
    writeFileSync(`${runDir}/sql/17-created-client-rep-link-readback.sql`, `-- Build commit: ${buildCommit}\n-- Read-only only; filters by the run's QA alias.\n${createdUserSql};\n`)
    if (!linked.active || !linked.external || !linked.linkedClient || !linked.clientScope || !linked.clientRole) {
      throw new Error('A-18/A-13 readback did not show an active linked external representative with client scope.')
    }
    externalContext = await createContext(browser, { config, userId: externalLogin })
    process.env.SEED_DEFAULT_PASSWORD = externalPassword
    const externalPage = await loginAs(externalContext, externalLogin, config, 'external')
    process.env.SEED_DEFAULT_PASSWORD = originalDefaultPassword
    await c1.readClientSheets(externalPage, { date: '2026-07-04', department: 'الفوسفات' }, { config, evidence: 'none' })
    result.verdict = 'PASS'
    result.actor_role = 'external_client_rep'
    result.client_alias = 'CR-E20-1'
    result.invite_status = invited.status
    result.activation_status = accepted.status
    result.link_readback = linked
    result.login_verified = true
  }
  mkdirSync(`${runDir}/data`, { recursive: true, mode: 0o700 })
  writeFileSync(`${runDir}/data/e20-client-rep-setup.json`, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(result)}\n`)
} finally {
  invitationToken = undefined
  externalPassword = undefined
  externalUserId = undefined
  if (originalDefaultPassword === undefined) delete process.env.SEED_DEFAULT_PASSWORD
  else process.env.SEED_DEFAULT_PASSWORD = originalDefaultPassword
  if (externalContext) await closeContext(externalContext)
  if (adminContext) await closeContext(adminContext)
  await browser.close()
}
