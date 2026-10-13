import { mkdirSync, unlinkSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { authStatePath, loginAs } from '../../../../../../../tools/e2e/auth.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { loadConfig } from '../../../../../../../tools/e2e/config.js'
import { HarnessError } from '../../../../../../../tools/e2e/errors.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_gx_b2') throw new HarnessError('CONFIGURATION', 'Auth-me read requires tajwal_qa_gx_b2.')
const actor = 'U-140'
const runDir = config.runDir
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: actor })
const result: Record<string, unknown> = {
  case: 'read-only project-manager permission check before R-5',
  actorRole: 'project_manager',
  authzMatrix: {
    cycleWrite: 'allow',
    assignmentWrite: 'allow',
    source: 'api/test/authz/matrix.ts',
  },
}

try {
  const page = await loginAs(context, actor, config)
  const actual = await page.evaluate(async () => {
    const response = await fetch('/api/auth/me', { credentials: 'include' })
    const body = await response.json() as { roles?: unknown; permissions?: unknown }
    return {
      status: response.status,
      roles: Array.isArray(body.roles) ? body.roles.filter((role): role is string => typeof role === 'string') : [],
      permissions: Array.isArray(body.permissions) ? body.permissions.filter((permission): permission is string => typeof permission === 'string') : [],
    }
  })
  const permissions = new Set(actual.permissions)
  result.httpStatus = actual.status
  result.rolePresent = actual.roles.includes('project_manager')
  result.cycleWrite = permissions.has('rostering.cycle.write')
  result.assignmentWrite = permissions.has('rostering.assignment.write')
  if (actual.status !== 200 || !result.rolePresent || !result.cycleWrite || !result.assignmentWrite) {
    throw new HarnessError('CONFIGURATION', 'U-140 auth/me does not match the project-manager write permissions required by R-2 and R-5.')
  }
} finally {
  const output = path.join(runDir, 'data/scopeux-auth-me-read.json')
  mkdirSync(path.dirname(output), { recursive: true, mode: 0o700 })
  writeFileSync(output, JSON.stringify(result, null, 2) + '\n', { mode: 0o600 })
  await closeContext(context).catch(() => undefined)
  try { unlinkSync(authStatePath(actor, config)) } catch { /* no persisted session */ }
  await browser.close()
}

process.stdout.write('Read-only auth/me permissions ' + String(result.httpStatus) + '; role and requested write permissions recorded as booleans.\n')
