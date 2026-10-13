import { mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { authStatePath, loginAs } from '../../../../../../../tools/e2e/auth.js'
import { loadConfig } from '../../../../../../../tools/e2e/config.js'
import { HarnessError } from '../../../../../../../tools/e2e/errors.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_gx_b2') throw new HarnessError('CONFIGURATION', 'Optional persona scope readback requires tajwal_qa_gx_b2.')
const org = JSON.parse(readFileSync(path.join(config.runDir, 'data/scopeux-qa-org.json'), 'utf8')) as { departmentId: string }
const browser = await launchBrowser(config)
const results: Record<string, unknown> = {}
const opened: Array<{ user: string; context: Awaited<ReturnType<typeof createContext>> }> = []

try {
  for (const user of ['QA-B2-HR-SUPERVISOR', 'QA-B2-DEPARTMENT-HEAD']) {
    const context = await createContext(browser, { config, userId: user })
    opened.push({ user, context })
    const page = await loginAs(context, user, config)
    const result = await page.evaluate(async (departmentId) => {
      const response = await fetch('/api/auth/me', { credentials: 'include' })
      const body = await response.json().catch(() => ({})) as {
        roles?: string[]; permissions?: string[]; scopes?: Array<{ kind?: string; ref?: string }>
      }
      const scopes = Array.isArray(body.scopes) ? body.scopes : []
      return {
        httpStatus: response.status,
        roles: Array.isArray(body.roles) ? body.roles : [],
        permissions: Array.isArray(body.permissions) ? body.permissions.filter((permission) =>
          permission === 'attendance.attendance_record.manage' || permission === 'attendance.punch.manage'
            || permission === 'workflow.approval.act' || permission === 'iam.users.grant_role',
        ) : [],
        scopeCount: scopes.length,
        departmentScopeCount: scopes.filter((scope) => scope.kind === 'department').length,
        exactDepartmentScope: scopes.some((scope) => scope.kind === 'department' && scope.ref === departmentId),
        legalEntityScope: scopes.some((scope) => scope.kind === 'legal_entity'),
        otherScope: scopes.some((scope) => scope.kind !== 'department'),
      }
    }, org.departmentId)
    results[user] = result
  }

  const output = path.join(config.runDir, 'data/scopeux-optional-scope-readback.json')
  mkdirSync(path.dirname(output), { recursive: true, mode: 0o700 })
  writeFileSync(output, `${JSON.stringify({ database: config.expectedDb, optionalPersonaScopes: results }, null, 2)}\n`, { mode: 0o600 })
  const composite = results['QA-B2-HR-SUPERVISOR'] as { httpStatus?: number; scopeCount?: number; exactDepartmentScope?: boolean; legalEntityScope?: boolean }
  const head = results['QA-B2-DEPARTMENT-HEAD'] as { httpStatus?: number; scopeCount?: number; exactDepartmentScope?: boolean; legalEntityScope?: boolean }
  process.stdout.write(`Optional persona scope readback: composite HTTP ${composite.httpStatus}, one department scope=${composite.scopeCount === 1 && composite.exactDepartmentScope}, entity scope=${composite.legalEntityScope}; head HTTP ${head.httpStatus}, one department scope=${head.scopeCount === 1 && head.exactDepartmentScope}, entity scope=${head.legalEntityScope}.\n`)
} finally {
  for (const item of opened.reverse()) {
    await closeContext(item.context).catch(() => undefined)
    try { unlinkSync(authStatePath(item.user, config)) } catch { /* no saved session */ }
  }
  await browser.close()
}
