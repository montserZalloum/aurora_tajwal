import { mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { authStatePath, loginAs } from '../../../../../../../tools/e2e/auth.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { loadConfig } from '../../../../../../../tools/e2e/config.js'
import { HarnessError } from '../../../../../../../tools/e2e/errors.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_gx_b2') throw new HarnessError('CONFIGURATION', 'Fixture permission check requires tajwal_qa_gx_b2.')

const cases = [
  { user: 'U-140', role: 'project_manager', permissions: ['attendance.device.manage', 'attendance.import.run'] },
  { user: 'QA-B2-HR', role: 'hr', permissions: ['identity.identifier.create'] },
  { user: 'QA-B2-HR-SUPERVISOR', role: 'site_supervisor', permissions: ['attendance.attendance_record.manage', 'workflow.approval.act'], departmentScope: true },
] as const
const org = JSON.parse(readFileSync(path.join(config.runDir, 'data/scopeux-qa-org.json'), 'utf8')) as { departmentId: string }
const browser = await launchBrowser(config)
const contexts: Array<{ user: string; context: Awaited<ReturnType<typeof createContext>> }> = []
const results: Array<{ persona: string; status: number; rolePresent: boolean; permissions: Record<string, boolean>; exactDepartmentScope?: boolean }> = []

try {
  for (const item of cases) {
    const context = await createContext(browser, { config, userId: item.user })
    contexts.push({ user: item.user, context })
    const page = await loginAs(context, item.user, config)
    const response = await page.evaluate(async () => {
      const result = await fetch('/api/auth/me', { credentials: 'include' })
      const body = await result.json().catch(() => ({})) as { roles?: unknown; permissions?: unknown; scopes?: unknown }
      return {
        status: result.status,
        roles: Array.isArray(body.roles) ? body.roles.filter((role): role is string => typeof role === 'string') : [],
        permissions: Array.isArray(body.permissions) ? body.permissions.filter((permission): permission is string => typeof permission === 'string') : [],
        scopes: Array.isArray(body.scopes) ? body.scopes.filter((scope): scope is { kind: string; ref: string } => Boolean(scope && typeof scope === 'object' && typeof (scope as { kind?: unknown }).kind === 'string' && typeof (scope as { ref?: unknown }).ref === 'string')) : [],
      }
    })
    const permissionSet = new Set(response.permissions)
    const observed = {
      persona: item.user,
      status: response.status,
      rolePresent: response.roles.includes(item.role),
      permissions: Object.fromEntries(item.permissions.map(permission => [permission, permissionSet.has(permission)])),
      ...('departmentScope' in item && item.departmentScope ? {
        exactDepartmentScope: response.scopes.some(scope => scope.kind === 'department' && scope.ref === org.departmentId)
          && response.scopes.length === 1,
      } : {}),
    }
    results.push(observed)
    if (response.status !== 200 || !observed.rolePresent || Object.values(observed.permissions).some(value => !value)
      || ('exactDepartmentScope' in observed && !observed.exactDepartmentScope)) {
      throw new HarnessError('CONFIGURATION', `${item.user} auth/me does not match the owning permissions required for its fixture actions.`)
    }
  }
} finally {
  const output = path.join(config.runDir, 'data/scopeux-fixture-auth-me.json')
  mkdirSync(path.dirname(output), { recursive: true, mode: 0o700 })
  writeFileSync(output, `${JSON.stringify({
    case: 'read-only fixture actor permission check before A-15/T-5/E-4/T-1',
    matrixSource: 'api/test/authz/matrix.ts',
    matrixExpected: {
      project_manager: ['attendance.device.manage', 'attendance.import.run'],
      hr: ['identity.identifier.create'],
      site_supervisor: ['attendance.attendance_record.manage', 'workflow.approval.act'],
    },
    requiredScope: 'one exact department scope for the typed attendance persona',
    actors: results,
    privacy: { scopes: false, personIds: false, names: false, nationalIds: false },
  }, null, 2)}\n`, { mode: 0o600 })
  for (const item of contexts.reverse()) {
    await closeContext(item.context).catch(() => undefined)
    try { unlinkSync(authStatePath(item.user, config)) } catch { /* no saved auth state */ }
  }
  await browser.close()
}

process.stdout.write('Read-only fixture auth/me checks passed for project manager, HR, and exact-department HR supervisor.\n')
