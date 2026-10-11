import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { a13, a18 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_amco_202607_r2' || config.apiPort !== 3560 || config.appPort !== 4733) {
  throw new Error('AMCO client-representative activation requires the guarded 3560/4733 stack.')
}
const login = 'qa-amco-july-client-rep'
const email = `${login}@qa.invalid`
const seedPassword = process.env.SEED_DEFAULT_PASSWORD
if (!seedPassword) throw new Error('SEED_DEFAULT_PASSWORD is required to activate the local QA representative.')
const password = process.env.TAJWAL_QA_INVITED_PASSWORD ?? `${seedPassword}-AMCO`
if (password.length < 12) throw new Error('The local QA representative password must satisfy the invitation minimum.')
const sql = (value: string) => value.replaceAll("'", "''")
const existingRaw = readonlyQuery(`
  SELECT json_build_object('id', ua.id, 'status', ua.status, 'client_id', el.client_id)
    FROM user_account ua
    LEFT JOIN external_user_link el ON el.user_account_id=ua.id
   WHERE ua.login='${sql(login)}'
   LIMIT 1
`, { name: 'amco-client-rep-existing', config }).result.trim()

const browser = await launchBrowser(config)
let invited: { status: number; login: string; accountStatus: string; userId: string; invitationToken?: string } | null = null
let activated: unknown = null
try {
  const admin = await createContext(browser, { config, userId: 'U-152' })
  try {
    const page = await loginAs(admin, 'U-152', config)
    let userId = ''
    let invitationToken = ''
    if (existingRaw) {
      const existing = JSON.parse(existingRaw) as { id: string; status: string; client_id: string | null }
      if (existing.status !== 'invited') throw new Error(`Existing AMCO representative account has unexpected status ${existing.status}.`)
      userId = existing.id
      const resent = await a13.resendInvitation(page, { login, includeInvitationToken: true }, { config })
      invitationToken = String(resent.json.invitationToken ?? '')
      invited = { status: resent.status, login, accountStatus: 'invited', userId, invitationToken }
    } else {
      invited = await a18.inviteClientRepresentative(page, {
        client: 'AMCO',
        displayName: 'AMCO July QA Client Representative',
        email,
        includeInvitationToken: true,
      }, { config, evidence: 'shot', evidenceKey: 'r2-client-rep-invited' })
      userId = invited.userId
      invitationToken = String(invited.invitationToken ?? '')
    }
    if (!userId || !invitationToken) throw new Error('A-18/A-13 did not yield a client-representative activation token.')
    activated = await a13.acceptInvitation(page, { userId, token: invitationToken, password }, {
      config, evidence: 'shot', evidenceKey: 'r2-client-rep-activated',
    })
  } finally { await closeContext(admin) }
} finally { await browser.close() }

const readbackRaw = readonlyQuery(`
  SELECT json_build_object(
    'login', ua.login, 'status', ua.status, 'realm', ua.realm,
    'client_id', el.client_id, 'contact_email', el.contact_email,
    'client_scope', EXISTS (
      SELECT 1 FROM data_scope ds
       WHERE ds.user_account_id=ua.id AND ds.scope_kind='client'
         AND ds.scope_ref=el.client_id AND ds.withdrawn_at IS NULL
    ),
    'external_role', EXISTS (
      SELECT 1 FROM user_role ur JOIN role r ON r.id=ur.role_id
       WHERE ur.user_account_id=ua.id AND r.code='external_client_rep'
         AND ur.withdrawn_at IS NULL
    )
  )
    FROM user_account ua
    JOIN external_user_link el ON el.user_account_id=ua.id
   WHERE ua.login='${sql(login)}' AND el.client_id=(SELECT id FROM client WHERE code='AMCO')
   LIMIT 1
`, { name: 'amco-client-rep-active-link-readback', config }).result.trim()
if (!readbackRaw) throw new Error('A-18/A-13 read-back found no AMCO-linked external account.')
const readback = JSON.parse(readbackRaw) as Record<string, unknown>
if (readback.status !== 'active' || readback.realm !== 'external' || readback.client_scope !== true || readback.external_role !== true) {
  throw new Error(`AMCO client-representative activation read-back mismatch: ${JSON.stringify(readback)}`)
}
const output = { invite_status: invited?.status ?? 'existing', activation: activated ?? 'existing-active', readback }
mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(config.runDir, 'data/client-representative-r2.json'), `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`PASS A-18 invite + A-13 activation + read-only SQL ${JSON.stringify(output)}\n`)
