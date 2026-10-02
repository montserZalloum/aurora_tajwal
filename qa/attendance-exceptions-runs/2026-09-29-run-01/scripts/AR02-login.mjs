import { openSession, appendJourney, writeData } from './AR-lib.mjs'

appendJourney(
  'AR00', 'Stack/database preflight', 'QA executor', 'DB + migration list + ACL matrix',
  'Clone the named source, snapshot before UI, and verify migrations and ACLs read-only.',
  'Source has zero other sessions; snapshot exists; current and source migration lists match; UI permissions are present.',
  'Clone and start snapshot created; 123/123 migrations match both builds; ACL roles/permissions/role grants/field visibility match matrix; U-104=payroll_accountant and U-133=hr.',
  '../data/AR00-source-clone-preflight.txt, ../data/AR00-snapshot-start.txt, ../data/AR00-migrations-compare.txt, ../data/AR00-acl-compare.txt',
  'PASS',
)
appendJourney(
  'AR01', 'QA stack', 'QA executor', 'API :3600 + app :4773',
  'Start API and static/proxy app from worktree e4e84ab0 against the lane clone.',
  'API health and proxied app health return HTTP 200; ports belong to recorded PIDs.',
  'API health=200; app proxy health=200; DB guard passed.',
  '../data/AR01-stack.txt',
  'PASS',
)
appendJourney(
  'AR02a', 'Login response check', 'QA executor', 'POST /api/auth/login',
  'Classify the first real UI login response and correct the helper check.',
  'A successful login response and authenticated navigation; the helper must accept the actual 2xx status.',
  'The UI authenticated with HTTP 201 and the signed-in shell was visible; the first helper rejected 201 only because it asserted exactly 200. The assertion is corrected to accept 2xx and require visible navigation.',
  '../screenshots/AR02-1790684928103-1-ar02-login-submit-the-real-staff-login-form-and-open-the-authent-after.png',
  'HARNESS-RETRY',
)

const session = await openSession('U-104')
try {
  await session.login('AR03')
  writeData('AR03-login.json', {
    actor: 'U-104',
    loginHttp: session.loginStatus,
    authenticatedNavigation: true,
    appOrigin: new URL(session.page.url()).origin,
  })
} finally {
  await session.close()
}
